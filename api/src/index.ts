/*
 * Atlas SAP Sync API — Cloudflare Workers + D1
 * Endpoints:
 *   POST /auth/request
 *   POST /auth/verify
 *   GET  /auth/me
 *   POST /auth/logout
 *   GET  /progress
 *   PUT  /progress
 */

import {
  generateOtpCode,
  generateSessionToken,
  sha256Hex,
  timingSafeEqualStr,
} from './crypto';
import { createEmailSender } from './email';
import {
  isPlainObject,
  isValidOtpCode,
  MAX_AUTH_BODY_BYTES,
  MAX_PROGRESS_BYTES,
  normalizeEmail,
  readJsonWithLimit,
  SUPPORTED_SCHEMA_VERSION,
  validateProgressPut,
} from './validate';

const CODE_TTL_SECONDS = 15 * 60;         // 15 minutos
const SESSION_TTL_SECONDS = 90 * 86_400;  // 90 dias
const MAX_CODE_ATTEMPTS = 5;
const RATE_WINDOW_SECONDS = 15 * 60;      // janela de 15 minutos
const RATE_LIMIT_IP = 10;                 // máx. 10 pedidos por IP / 15 min
const RATE_LIMIT_EMAIL = 3;               // máx. 3 pedidos por e-mail / 15 min

const nowSec = (): number => Math.floor(Date.now() / 1000);

function parseAllowedOrigins(raw: string): Set<string> {
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean),
  );
}

function corsHeaders(request: Request, env: Env): Headers {
  const headers = new Headers({
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  const origin = request.headers.get('Origin');
  if (!origin) return headers;

  const allowed = parseAllowedOrigins(env.ALLOWED_ORIGINS || '');
  if (allowed.has(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Vary', 'Origin');
    headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    headers.set('Access-Control-Max-Age', '86400');
  }
  return headers;
}

function json(
  data: unknown,
  status: number,
  baseHeaders: Headers,
): Response {
  const headers = new Headers(baseHeaders);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  return new Response(JSON.stringify(data), { status, headers });
}

interface AuthSession {
  tokenHash: string;
  userId: string;
  email: string;
}

async function authenticate(request: Request, env: Env): Promise<AuthSession | null> {
  const auth = request.headers.get('Authorization');
  if (!auth || !auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7).trim();
  if (!token || token.length > 256) return null;

  const tokenHash = await sha256Hex(token);
  const now = nowSec();

  const row = await env.DB.prepare(
    `SELECT s.token_hash, s.user_id, u.email
     FROM sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`,
  )
    .bind(tokenHash, now)
    .first<{ token_hash: string; user_id: string; email: string }>();

  if (!row) return null;
  return {
    tokenHash: row.token_hash,
    userId: row.user_id,
    email: row.email,
  };
}

/** Rate limit em janela fixa persistida no D1 (compartilhada entre isolates). */
async function checkRateLimit(
  env: Env,
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<{ allowed: boolean; retryAfter: number }> {
  const now = nowSec();
  const resetAt = now + windowSeconds;

  const existing = await env.DB.prepare(
    'SELECT count, reset_at FROM rate_limits WHERE key = ?',
  )
    .bind(key)
    .first<{ count: number; reset_at: number }>();

  if (!existing || existing.reset_at <= now) {
    await env.DB.prepare(
      `INSERT INTO rate_limits (key, count, reset_at)
       VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET count = 1, reset_at = excluded.reset_at`,
    )
      .bind(key, resetAt)
      .run();
    return { allowed: true, retryAfter: 0 };
  }

  if (existing.count >= limit) {
    return { allowed: false, retryAfter: Math.max(1, existing.reset_at - now) };
  }

  await env.DB.prepare(
    'UPDATE rate_limits SET count = count + 1 WHERE key = ?',
  )
    .bind(key)
    .run();

  return { allowed: true, retryAfter: 0 };
}

async function handleAuthRequest(
  request: Request,
  env: Env,
  headers: Headers,
): Promise<Response> {
  const body = await readJsonWithLimit(request, MAX_AUTH_BODY_BYTES);
  if (!body.ok) {
    return json(
      { error: body.reason === 'too_large' ? 'payload_too_large' : 'invalid_json' },
      body.reason === 'too_large' ? 413 : 400,
      headers,
    );
  }
  if (!isPlainObject(body.data)) {
    return json({ error: 'invalid_payload' }, 400, headers);
  }

  const email = normalizeEmail(body.data.email);
  if (!email) {
    return json({ error: 'invalid_email' }, 400, headers);
  }

  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  const ipLimit = await checkRateLimit(env, `ip:${ip}`, RATE_LIMIT_IP, RATE_WINDOW_SECONDS);
  if (!ipLimit.allowed) {
    headers.set('Retry-After', String(ipLimit.retryAfter));
    return json({ error: 'rate_limited', retryAfter: ipLimit.retryAfter }, 429, headers);
  }

  const emailLimit = await checkRateLimit(
    env,
    `email:${email}`,
    RATE_LIMIT_EMAIL,
    RATE_WINDOW_SECONDS,
  );
  if (!emailLimit.allowed) {
    headers.set('Retry-After', String(emailLimit.retryAfter));
    return json({ error: 'rate_limited', retryAfter: emailLimit.retryAfter }, 429, headers);
  }

  const now = nowSec();
  const code = generateOtpCode();
  // Hash vinculado ao e-mail para evitar colisão/reuso entre contas
  const codeHash = await sha256Hex(`${email}:${code}`);
  const id = crypto.randomUUID();

  // Invalida códigos anteriores não utilizados e grava o novo
  await env.DB.batch([
    env.DB.prepare(
      'UPDATE auth_codes SET used_at = ? WHERE email = ? AND used_at IS NULL',
    ).bind(now, email),
    env.DB.prepare(
      `INSERT INTO auth_codes (id, email, code_hash, expires_at, attempts, used_at)
       VALUES (?, ?, ?, ?, 0, NULL)`,
    ).bind(id, email, codeHash, now + CODE_TTL_SECONDS),
  ]);

  const sender = createEmailSender(env);
  await sender.sendAuthCode({
    to: email,
    code,
    ttlMinutes: Math.floor(CODE_TTL_SECONDS / 60),
  });

  return json({ ok: true }, 200, headers);
}

async function handleAuthVerify(
  request: Request,
  env: Env,
  headers: Headers,
): Promise<Response> {
  const body = await readJsonWithLimit(request, MAX_AUTH_BODY_BYTES);
  if (!body.ok) {
    return json(
      { error: body.reason === 'too_large' ? 'payload_too_large' : 'invalid_json' },
      body.reason === 'too_large' ? 413 : 400,
      headers,
    );
  }
  if (!isPlainObject(body.data)) {
    return json({ error: 'invalid_payload' }, 400, headers);
  }

  const email = normalizeEmail(body.data.email);
  const codeRaw = body.data.code;
  if (!email || !isValidOtpCode(codeRaw)) {
    return json({ error: 'invalid_code_format' }, 400, headers);
  }
  const code = codeRaw.trim();
  const now = nowSec();

  const row = await env.DB.prepare(
    `SELECT id, code_hash, expires_at, attempts
     FROM auth_codes
     WHERE email = ? AND used_at IS NULL
     ORDER BY rowid DESC
     LIMIT 1`,
  )
    .bind(email)
    .first<{ id: string; code_hash: string; expires_at: number; attempts: number }>();

  if (!row || row.expires_at <= now || row.attempts >= MAX_CODE_ATTEMPTS) {
    return json({ error: 'invalid_or_expired_code' }, 401, headers);
  }

  const candidateHash = await sha256Hex(`${email}:${code}`);
  const match = await timingSafeEqualStr(candidateHash, row.code_hash);

  if (!match) {
    const newAttempts = row.attempts + 1;
    await env.DB.prepare(
      'UPDATE auth_codes SET attempts = ?, used_at = CASE WHEN ? >= ? THEN ? ELSE used_at END WHERE id = ?',
    )
      .bind(newAttempts, newAttempts, MAX_CODE_ATTEMPTS, now, row.id)
      .run();
    return json(
      {
        error: 'invalid_code',
        attemptsRemaining: Math.max(0, MAX_CODE_ATTEMPTS - newAttempts),
      },
      401,
      headers,
    );
  }

  // Marca o código como utilizado (evita replay)
  const consume = await env.DB.prepare(
    'UPDATE auth_codes SET used_at = ? WHERE id = ? AND used_at IS NULL',
  )
    .bind(now, row.id)
    .run();

  if (!consume.meta.changes) {
    return json({ error: 'invalid_or_expired_code' }, 401, headers);
  }

  // Cria usuário se ainda não existir
  const createdAt = new Date().toISOString();
  await env.DB.prepare(
    'INSERT OR IGNORE INTO users (id, email, created_at) VALUES (?, ?, ?)',
  )
    .bind(crypto.randomUUID(), email, createdAt)
    .run();

  const user = await env.DB.prepare('SELECT id, email FROM users WHERE email = ?')
    .bind(email)
    .first<{ id: string; email: string }>();

  if (!user) {
    return json({ error: 'user_creation_failed' }, 500, headers);
  }

  // Cria sessão de 90 dias guardando apenas o SHA-256 do token
  const token = generateSessionToken();
  const tokenHash = await sha256Hex(token);
  await env.DB.prepare(
    'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
  )
    .bind(tokenHash, user.id, now + SESSION_TTL_SECONDS, createdAt)
    .run();

  return json({ token, email: user.email }, 200, headers);
}

async function handleAuthMe(
  request: Request,
  env: Env,
  headers: Headers,
): Promise<Response> {
  const session = await authenticate(request, env);
  if (!session) return json({ error: 'unauthorized' }, 401, headers);
  return json({ email: session.email }, 200, headers);
}

async function handleAuthLogout(
  request: Request,
  env: Env,
  headers: Headers,
): Promise<Response> {
  const session = await authenticate(request, env);
  if (!session) return json({ error: 'unauthorized' }, 401, headers);
  await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?')
    .bind(session.tokenHash)
    .run();
  return json({ ok: true }, 200, headers);
}

interface ProgressRow {
  schema_version: number;
  revision: number;
  state_json: string;
  updated_at: string;
}

function serializeProgressRow(row: ProgressRow) {
  return {
    schemaVersion: row.schema_version,
    revision: row.revision,
    state: JSON.parse(row.state_json) as Record<string, unknown>,
    updatedAt: row.updated_at,
  };
}

async function handleGetProgress(
  request: Request,
  env: Env,
  headers: Headers,
): Promise<Response> {
  const session = await authenticate(request, env);
  if (!session) return json({ error: 'unauthorized' }, 401, headers);

  const row = await env.DB.prepare(
    'SELECT schema_version, revision, state_json, updated_at FROM progress WHERE user_id = ?',
  )
    .bind(session.userId)
    .first<ProgressRow>();

  if (!row) {
    return json(
      {
        schemaVersion: SUPPORTED_SCHEMA_VERSION,
        revision: 0,
        state: null,
        updatedAt: null,
      },
      200,
      headers,
    );
  }

  return json(serializeProgressRow(row), 200, headers);
}

async function handlePutProgress(
  request: Request,
  env: Env,
  headers: Headers,
): Promise<Response> {
  const session = await authenticate(request, env);
  if (!session) return json({ error: 'unauthorized' }, 401, headers);

  const body = await readJsonWithLimit(request, MAX_PROGRESS_BYTES + 1024);
  if (!body.ok) {
    return json(
      { error: body.reason === 'too_large' ? 'payload_too_large' : 'invalid_json' },
      body.reason === 'too_large' ? 413 : 400,
      headers,
    );
  }

  const parsed = validateProgressPut(body.data);
  if (!parsed.ok) {
    return json({ error: parsed.error }, parsed.status, headers);
  }

  const { schemaVersion, baseRevision, stateJson } = parsed.value;
  const updatedAt = new Date().toISOString();

  if (baseRevision === 0) {
    const insert = await env.DB.prepare(
      `INSERT OR IGNORE INTO progress (user_id, schema_version, revision, state_json, updated_at)
       VALUES (?, ?, 1, ?, ?)`,
    )
      .bind(session.userId, schemaVersion, stateJson, updatedAt)
      .run();

    if (insert.meta.changes) {
      return json({ schemaVersion, revision: 1, updatedAt }, 200, headers);
    }
  } else {
    const update = await env.DB.prepare(
      `UPDATE progress
       SET schema_version = ?, revision = revision + 1, state_json = ?, updated_at = ?
       WHERE user_id = ? AND revision = ?`,
    )
      .bind(schemaVersion, stateJson, updatedAt, session.userId, baseRevision)
      .run();

    if (update.meta.changes) {
      return json(
        { schemaVersion, revision: baseRevision + 1, updatedAt },
        200,
        headers,
      );
    }
  }

  // Conflito de revisão (409): retorna registro atual para merge no cliente
  const current = await env.DB.prepare(
    'SELECT schema_version, revision, state_json, updated_at FROM progress WHERE user_id = ?',
  )
    .bind(session.userId)
    .first<ProgressRow>();

  if (!current) {
    return json(
      {
        error: 'conflict',
        current: {
          schemaVersion: SUPPORTED_SCHEMA_VERSION,
          revision: 0,
          state: null,
          updatedAt: null,
        },
      },
      409,
      headers,
    );
  }

  return json(
    {
      error: 'conflict',
      current: serializeProgressRow(current),
    },
    409,
    headers,
  );
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const headers = corsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers });
    }

    const route = `${request.method} ${url.pathname.replace(/\/+$/, '') || '/'}`;

    try {
      switch (route) {
        case 'GET /health':
          return json({ ok: true }, 200, headers);
        case 'POST /auth/request':
          return await handleAuthRequest(request, env, headers);
        case 'POST /auth/verify':
          return await handleAuthVerify(request, env, headers);
        case 'GET /auth/me':
          return await handleAuthMe(request, env, headers);
        case 'POST /auth/logout':
          return await handleAuthLogout(request, env, headers);
        case 'GET /progress':
          return await handleGetProgress(request, env, headers);
        case 'PUT /progress':
          return await handlePutProgress(request, env, headers);
        default:
          return json({ error: 'not_found' }, 404, headers);
      }
    } catch (error) {
      console.error(
        JSON.stringify({
          level: 'error',
          message: 'unhandled request error',
          route,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return json({ error: 'internal_error' }, 500, headers);
    }
  },
} satisfies ExportedHandler<Env>;
