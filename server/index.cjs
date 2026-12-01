const { resolve } = require('node:path');
const { networkInterfaces } = require('node:os');
const { createApp } = require('./app.cjs');
const { openDatabase } = require('./database.cjs');
const { startReminders } = require('./reminders.cjs');
const { createAutomation, startAutomationReminders } = require('./automation.cjs');

const [, , mode, lanAddress] = process.argv;
const lan = mode === '--lan';
if (lan) {
  const privateAddresses = Object.values(networkInterfaces()).flat().filter(({ internal, family, address }) =>
    !internal && family === 'IPv4' && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2[0-9]|3[01])\.)/.test(address)
  ).map(({ address }) => address);
  if (!privateAddresses.includes(lanAddress)) {
    console.error(`Usage: npm run demo:lan -- <your Wi-Fi IPv4 address>\nAvailable private IPv4 addresses: ${privateAddresses.join(', ') || 'none'}`);
    process.exit(1);
  }
}
const env = lan ? {
  HOST: lanAddress, APP_ORIGIN: `http://${lanAddress}:5500`, PORT: '5500',
  AI_MODE: 'mock', DATABASE_PATH: ':memory:', N8N_ENABLED: 'false',
} : process.env;
const host = env.HOST || '127.0.0.1';
const port = Number(env.PORT || 5500);
const reportError = message => process.stderr.write(`${message}\n`);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be between 1 and 65535.');
if (env.AI_MODE && !['mock', 'live'].includes(env.AI_MODE)) throw new Error('AI_MODE must be mock or live.');
const databasePath = env.DATABASE_PATH || 'data/lipintar.sqlite';
const db = openDatabase(databasePath === ':memory:' ? databasePath : resolve(databasePath));
const automation = createAutomation(env, { reportError });
const app = createApp({ db, env, automation, reportError });
const server = app.listen(port, host, () => {
  console.log(`LIPintar: http://${host}:${port}${lan ? '/index.html (Wi-Fi demo, temporary accounts)' : env.AI_MODE === 'mock' ? ' (MOCK providers)' : ''}`);
});
const reminders = startReminders(db, env, { reportError });
const automationReminders = startAutomationReminders(db, automation, reportError);
function stop() {
  server.close(async () => { await Promise.all([reminders?.close(), automationReminders?.close()]); db.close(); });
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
