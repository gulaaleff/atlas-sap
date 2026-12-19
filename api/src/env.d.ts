/*
 * Contrato de bindings do Worker.
 * Após rodar `npm install` e configurar o `database_id` em wrangler.toml,
 * execute `npm run types` (wrangler types) para manter os tipos sincronizados.
 */
interface Env {
  DB: D1Database;
  ALLOWED_ORIGINS: string;
  EMAIL_FROM: string;
  DEV_LOG_CODES?: string;
  RESEND_API_KEY?: string;
}
