import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmailDeliverer } from './email.mjs';

const message = { to: 'pessoa@example.test', subject: 'Assunto', text: 'Corpo' };

test('sem provedor configurado não envia e informa que não está configurado', async () => {
  const email = createEmailDeliverer({}, () => assert.fail('não deveria chamar a rede'));
  assert.equal(email.configured, false);
  assert.equal(await email.deliver(message), false);
});

test('Resend: exige chave E remetente, usa Bearer e payload oficial', async () => {
  assert.equal(createEmailDeliverer({ CACTOS_RESEND_API_KEY: 're_x' }).configured, false);
  assert.equal(
    createEmailDeliverer({ CACTOS_EMAIL_FROM: 'Cactos <no-reply@exemplo.test>' }).configured,
    false,
  );
  const calls = [];
  const email = createEmailDeliverer(
    { CACTOS_RESEND_API_KEY: 're_segredo', CACTOS_EMAIL_FROM: 'Cactos <no-reply@exemplo.test>' },
    async (url, init) => {
      calls.push({ url, init });
      return new Response('{"id":"1"}', { status: 200 });
    },
  );
  assert.equal(email.provider, 'resend');
  assert.equal(await email.deliver({ ...message, idempotencyKey: 'abc' }), true);
  assert.equal(calls[0].url, 'https://api.resend.com/emails');
  assert.equal(calls[0].init.headers.authorization, 'Bearer re_segredo');
  assert.equal(calls[0].init.headers['idempotency-key'], 'abc');
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    from: 'Cactos <no-reply@exemplo.test>',
    to: ['pessoa@example.test'],
    subject: 'Assunto',
    text: 'Corpo',
  });
});

test('Resend: erro do provedor vira código genérico, sem corpo nem chave', async () => {
  const email = createEmailDeliverer(
    { CACTOS_RESEND_API_KEY: 're_segredo', CACTOS_EMAIL_FROM: 'a@b.test' },
    async () => new Response('{"message":"re_segredo inválida"}', { status: 401 }),
  );
  await assert.rejects(
    email.deliver(message),
    (error) =>
      error.message === 'email_delivery_401' && !String(error.stack).includes('re_segredo'),
  );
});

test('Resend tem precedência sobre o webhook; webhook continua funcionando sozinho', async () => {
  const urls = [];
  const fetchImpl = async (url) => (urls.push(url), new Response('{}', { status: 200 }));
  await createEmailDeliverer(
    {
      CACTOS_RESEND_API_KEY: 'k',
      CACTOS_EMAIL_FROM: 'a@b.test',
      CACTOS_EMAIL_WEBHOOK_URL: 'https://hook.test/x',
    },
    fetchImpl,
  ).deliver(message);
  await createEmailDeliverer(
    { CACTOS_EMAIL_WEBHOOK_URL: 'https://hook.test/x', CACTOS_EMAIL_WEBHOOK_TOKEN: 't' },
    fetchImpl,
  ).deliver(message);
  assert.deepEqual(urls, ['https://api.resend.com/emails', 'https://hook.test/x']);
});
