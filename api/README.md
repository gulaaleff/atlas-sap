# Atlas SAP · Sync API (Cloudflare Workers + D1)

API opcional para sincronização de progresso de estudo por e-mail (código OTP de 6 dígitos), mantendo o **Atlas SAP** 100% offline-first.

## Estrutura

```
api/
├── wrangler.toml              Configuração do Worker, D1 e variáveis
├── package.json               Scripts de dev, deploy e migrations
├── tsconfig.json              Configuração TypeScript
├── .dev.vars.example          Exemplo de variáveis locais
├── migrations/
│   └── 0001_init.sql          Tabelas: users, auth_codes, sessions, progress, rate_limits
└── src/
    ├── index.ts               Rotas, CORS, rate limit e concorrência otimista
    ├── crypto.ts              CSPRNG, SHA-256 e comparação em tempo constante
    ├── email.ts               Adapter de envio de e-mail (Resend + fallback dev)
    ├── validate.ts            Validação de e-mail, OTP, limite 128 KB e state
    └── env.d.ts               Tipos dos bindings (atualizáveis via `wrangler types`)
```

## Endpoints

| Método | Rota | Auth | Descrição |
| --- | --- | --- | --- |
| `GET` | `/health` | Não | Checagem rápida de disponibilidade |
| `POST` | `/auth/request` | Não | Envia código de 6 dígitos (TTL 15 min) com rate limit por IP e e-mail |
| `POST` | `/auth/verify` | Não | Valida código (máx. 5 tentativas) e retorna `{ token, email }` (sessão 90 dias) |
| `GET` | `/auth/me` | Bearer | Retorna `{ email }` da sessão ativa |
| `POST` | `/auth/logout` | Bearer | Revoga a sessão atual no D1 |
| `GET` | `/progress` | Bearer | Retorna `{ schemaVersion, revision, state, updatedAt }` |
| `PUT` | `/progress` | Bearer | Salva estado (máx. 128 KB) com controle otimista (`409 Conflict` se divergir) |

## Setup passo a passo (produção)

### 1. Instalar dependências e autenticar no Cloudflare

```bash
cd atlas-sap/api
npm install
npx wrangler login
```

### 2. Criar o banco D1

```bash
npx wrangler d1 create atlas-sap-sync
```

Copie o `database_id` retornado pelo comando e substitua `REPLACE_WITH_YOUR_D1_DATABASE_ID` em `wrangler.toml`.

### 3. Aplicar as migrations

```bash
# Local (para testar com wrangler dev)
npx wrangler d1 migrations apply atlas-sap-sync --local

# Remoto (produção)
npx wrangler d1 migrations apply atlas-sap-sync --remote
```

### 4. Configurar variáveis e segredos

Em `wrangler.toml`:
- Ajuste `ALLOWED_ORIGINS` com a URL do seu GitHub Pages (ex.: `https://aleffgula.github.io`, sem barra final e sem caminho do repositório).
- Ajuste `EMAIL_FROM` com um remetente verificado no [Resend](https://resend.com).
- Mantenha `DEV_LOG_CODES = "false"`.

Configure a chave da API do Resend como **segredo** (nunca no código nem no `wrangler.toml`):

```bash
npx wrangler secret put RESEND_API_KEY
```

### 5. Sincronizar tipos e fazer deploy

```bash
npm run types
npm run typecheck
npx wrangler deploy
```

Ao final, o Wrangler exibirá a URL pública da API (ex.: `https://atlas-sap-sync-api.<subdominio>.workers.dev`).

### 6. Ligar o frontend à API

No `index.html` (ou antes de `assets/sync.js`), configure:

```html
<script>window.ATLAS_SYNC_API = 'https://atlas-sap-sync-api.<subdominio>.workers.dev';</script>
```

> Enquanto `ATLAS_SYNC_API` não estiver definida, o Atlas SAP funciona normalmente 100% offline. Em `localhost`/`127.0.0.1`, você pode testar apontando para `http://127.0.0.1:8787`.

## Desenvolvimento local

1. Copie `.dev.vars.example` para `.dev.vars` (`DEV_LOG_CODES=true` imprime os códigos no console em vez de enviar e-mail).
2. Aplique a migration local:
   ```bash
   npx wrangler d1 migrations apply atlas-sap-sync --local
   ```
3. Suba o Worker:
   ```bash
   npm run dev
   ```

## Trocando o provedor de e-mail

O envio está isolado em `src/email.ts` atrás da interface `EmailSender`. Para usar outro provedor (Brevo, Postmark, AWS SES, Mailgun etc.), implemente `sendAuthCode({ to, code, ttlMinutes })` e troque a instância retornada em `createEmailSender(env)`.

## Segurança

- Códigos de 6 dígitos são gerados via CSPRNG (`crypto.getRandomValues`) com *rejection sampling* e armazenados apenas como hash SHA-256 vinculado ao e-mail.
- Tokens de sessão (256 bits) nunca são armazenados em texto puro — apenas seu hash SHA-256.
- Comparação de hashes usa `crypto.subtle.timingSafeEqual`.
- Payloads de progresso são lidos em streaming com limite rígido de 128 KB UTF-8.
- Erros internos retornam `{ error: "internal_error" }` sem vazar stack trace ou segredos.
