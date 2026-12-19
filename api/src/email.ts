/* Adapter de envio de e-mail — isolado para facilitar troca de provedor (Resend, Brevo, SES, etc.). */

export interface AuthEmailPayload {
  to: string;
  code: string;
  ttlMinutes: number;
}

export interface EmailSender {
  sendAuthCode(payload: AuthEmailPayload): Promise<void>;
}

export class ResendEmailSender implements EmailSender {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
  ) {}

  async sendAuthCode({ to, code, ttlMinutes }: AuthEmailPayload): Promise<void> {
    const subject = `${code} — seu código de acesso ao Atlas SAP`;
    const text = [
      `Seu código de verificação para sincronizar o Atlas SAP é: ${code}`,
      '',
      `Ele expira em ${ttlMinutes} minutos.`,
      'Se você não solicitou este código, ignore este e-mail.',
    ].join('\n');

    const html = `
      <div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#131A26">
        <h2 style="margin:0 0 12px;font-size:20px;color:#0B6E79">Atlas SAP · Sincronização</h2>
        <p style="margin:0 0 16px;font-size:15px;line-height:1.5">Use o código abaixo para entrar e sincronizar seu progresso de estudo:</p>
        <div style="font-family:ui-monospace,Consolas,monospace;font-size:28px;font-weight:700;letter-spacing:0.2em;background:#DCEFF1;color:#0B6E79;padding:14px 18px;border-radius:8px;text-align:center;margin:0 0 16px">${code}</div>
        <p style="margin:0;font-size:13px;color:#5A6475">Este código expira em ${ttlMinutes} minutos. Se você não solicitou este acesso, ignore este e-mail.</p>
      </div>
    `.trim();

    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: this.from,
        to: [to],
        subject,
        text,
        html,
      }),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Email provider error (${res.status}): ${detail.slice(0, 200)}`);
    }
  }
}

export class ConsoleEmailSender implements EmailSender {
  async sendAuthCode({ to, code, ttlMinutes }: AuthEmailPayload): Promise<void> {
    console.log(
      JSON.stringify({
        level: 'info',
        message: 'dev auth code generated',
        to,
        code,
        ttlMinutes,
      }),
    );
  }
}

export function createEmailSender(env: Env): EmailSender {
  if (env.DEV_LOG_CODES === 'true') {
    return new ConsoleEmailSender();
  }
  if (!env.RESEND_API_KEY) {
    throw new Error('RESEND_API_KEY secret is not configured');
  }
  return new ResendEmailSender(env.RESEND_API_KEY, env.EMAIL_FROM);
}
