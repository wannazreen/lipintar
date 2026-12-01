const { resolve } = require('node:path');
const { createApp } = require('./app.cjs');
const { openDatabase } = require('./database.cjs');
const { startReminders } = require('./reminders.cjs');
const { createAutomation, startAutomationReminders } = require('./automation.cjs');

const env = process.env;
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
  console.log(`LIPintar: http://${host}:${port}${env.AI_MODE === 'mock' ? ' (MOCK providers)' : ''}`);
});
const reminders = startReminders(db, env, { reportError });
const automationReminders = startAutomationReminders(db, automation, reportError);
function stop() {
  server.close(async () => { await Promise.all([reminders?.close(), automationReminders?.close()]); db.close(); });
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
