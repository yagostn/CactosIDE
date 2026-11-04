// Sobe um app de QA isolado e mantém rodando; imprime a porta/token da ponte. Uso: node scripts/qa/start-app.mjs <id>
import { QaApp } from './qa-app.mjs';
const flag = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const app = await QaApp.start({
  id: process.argv[2] ?? 'qa.manual',
  wipe: process.argv.includes('--wipe'),
  apiUrl: flag('--api'),
  requireAuth: process.argv.includes('--auth'),
});
console.log(JSON.stringify({ port: app.port, token: app.token, dataDir: app.dataDir }));
process.on('SIGTERM', async () => {
  await app.stop();
  process.exit(0);
});
setInterval(() => {}, 1 << 30);
