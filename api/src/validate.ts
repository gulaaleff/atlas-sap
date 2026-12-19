/* Validação de entrada e leitura segura de corpo JSON com limite de tamanho. */

export const MAX_PROGRESS_BYTES = 128 * 1024; // 128 KB
export const MAX_AUTH_BODY_BYTES = 4 * 1024;  // 4 KB
export const SUPPORTED_SCHEMA_VERSION = 2;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const OTP_RE = /^\d{6}$/;

const textEncoder = new TextEncoder();

export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const email = raw.trim().toLowerCase();
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) return null;
  return email;
}

export function isValidOtpCode(raw: unknown): raw is string {
  return typeof raw === 'string' && OTP_RE.test(raw.trim());
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Lê o corpo da requisição em streaming respeitando um limite rígido em bytes UTF-8.
 * Retorna `too_large` antes de bufferizar payloads abusivos na memória.
 */
export async function readJsonWithLimit(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; data: unknown } | { ok: false; reason: 'too_large' | 'invalid_json' }> {
  const lenHeader = request.headers.get('Content-Length');
  if (lenHeader) {
    const parsed = Number(lenHeader);
    if (Number.isFinite(parsed) && parsed > maxBytes) {
      return { ok: false, reason: 'too_large' };
    }
  }

  if (!request.body) {
    return { ok: false, reason: 'invalid_json' };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return { ok: false, reason: 'too_large' };
    }
    chunks.push(value);
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const text = new TextDecoder().decode(combined);
    return { ok: true, data: JSON.parse(text) };
  } catch {
    return { ok: false, reason: 'invalid_json' };
  }
}

export interface ProgressPutPayload {
  schemaVersion: number;
  baseRevision: number;
  state: Record<string, unknown>;
  stateJson: string;
}

const VALID_THEMES = new Set(['system', 'light', 'dark']);
const VALID_LANGS = new Set(['pt', 'en', 'es']);

/** Validação mínima da estrutura do estado do Atlas SAP (atlas-sap-v1 / v: 2). */
export function validateProgressState(raw: unknown): raw is Record<string, unknown> {
  if (!isPlainObject(raw)) return false;

  if (raw.v !== undefined && raw.v !== SUPPORTED_SCHEMA_VERSION) return false;
  if (typeof raw.xp !== 'number' || !Number.isFinite(raw.xp) || raw.xp < 0) return false;
  if (!Array.isArray(raw.days) || !raw.days.every((d) => typeof d === 'string' && d.length <= 16)) return false;

  for (const key of ['ch', 'tq', 'tqSeen', 'cards', 'chal', 'chalSeen', 'order'] as const) {
    if (raw[key] !== undefined && !isPlainObject(raw[key])) return false;
  }

  if (raw.theme !== undefined && (typeof raw.theme !== 'string' || !VALID_THEMES.has(raw.theme))) return false;
  if (raw.lang !== undefined && (typeof raw.lang !== 'string' || !VALID_LANGS.has(raw.lang))) return false;
  if (raw.seenVer !== undefined && raw.seenVer !== null && (typeof raw.seenVer !== 'string' || raw.seenVer.length > 32)) {
    return false;
  }
  if (raw.curMod !== undefined && (typeof raw.curMod !== 'string' || raw.curMod.length > 32)) return false;
  if (raw.prefUpdatedAt !== undefined && (typeof raw.prefUpdatedAt !== 'number' || !Number.isFinite(raw.prefUpdatedAt))) {
    return false;
  }

  return true;
}

export function validateProgressPut(
  data: unknown,
): { ok: true; value: ProgressPutPayload } | { ok: false; error: string; status: number } {
  if (!isPlainObject(data)) {
    return { ok: false, error: 'invalid_payload', status: 400 };
  }

  const schemaVersion = data.schemaVersion;
  const baseRevision = data.baseRevision;
  const state = data.state;

  if (typeof schemaVersion !== 'number' || !Number.isInteger(schemaVersion) || schemaVersion !== SUPPORTED_SCHEMA_VERSION) {
    return { ok: false, error: 'unsupported_schema_version', status: 400 };
  }

  if (typeof baseRevision !== 'number' || !Number.isInteger(baseRevision) || baseRevision < 0) {
    return { ok: false, error: 'invalid_base_revision', status: 400 };
  }

  if (!validateProgressState(state)) {
    return { ok: false, error: 'invalid_state', status: 400 };
  }

  const stateJson = JSON.stringify(state);
  if (textEncoder.encode(stateJson).byteLength > MAX_PROGRESS_BYTES) {
    return { ok: false, error: 'payload_too_large', status: 413 };
  }

  return {
    ok: true,
    value: { schemaVersion, baseRevision, state, stateJson },
  };
}
