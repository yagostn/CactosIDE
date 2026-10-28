/**
 * Entrega de e-mail transacional. Dois provedores, escolhidos pelo ambiente:
 * - Resend (https://resend.com/docs/api-reference/emails/send-email): `CACTOS_RESEND_API_KEY` + `CACTOS_EMAIL_FROM`.
 * - Webhook genérico: `CACTOS_EMAIL_WEBHOOK_URL` (+ `CACTOS_EMAIL_WEBHOOK_TOKEN`).
 * A chave nunca é registrada em log nem aparece em erros; o corpo de erro do provedor também não é repassado.
 */
const RESEND_ENDPOINT = 'https://api.resend.com/emails';

export function createEmailDeliverer(env = process.env, fetchImpl = fetch) {
  const resendKey = String(env.CACTOS_RESEND_API_KEY ?? '').trim();
  const from = String(env.CACTOS_EMAIL_FROM ?? '').trim();
  const webhookUrl = String(env.CACTOS_EMAIL_WEBHOOK_URL ?? '').trim();
  // Origem alternativa só para testes automatizados com servidor local.
  const resendEndpoint =
    env.NODE_ENV === 'test' && env.CACTOS_TEST_RESEND_ENDPOINT
      ? env.CACTOS_TEST_RESEND_ENDPOINT
      : RESEND_ENDPOINT;
  const resendConfigured = Boolean(resendKey && from);
  const provider = resendConfigured ? 'resend' : webhookUrl ? 'webhook' : null;

  async function deliver({ to, subject, text, idempotencyKey }) {
    if (provider === 'resend') {
      const headers = { 'content-type': 'application/json', authorization: `Bearer ${resendKey}` };
      if (idempotencyKey) headers['idempotency-key'] = String(idempotencyKey).slice(0, 256);
      const response = await fetchImpl(resendEndpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({ from, to: [to], subject, text }),
        signal: AbortSignal.timeout(8_000),
      });
      if (!response.ok) throw new Error(`email_delivery_${response.status}`);
      return true;
    }
    if (provider === 'webhook') {
      const headers = { 'content-type': 'application/json' };
      if (env.CACTOS_EMAIL_WEBHOOK_TOKEN)
        headers.authorization = `Bearer ${env.CACTOS_EMAIL_WEBHOOK_TOKEN}`;
      const response = await fetchImpl(webhookUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({ to, subject, text }),
        signal: AbortSignal.timeout(8_000),
      });
      if (!response.ok) throw new Error(`email_delivery_${response.status}`);
      return true;
    }
    return false;
  }
  return { deliver, configured: provider !== null, provider };
}
