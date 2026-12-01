const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createAutomation, startAutomationReminders } = require('../server/automation.cjs');
const { openDatabase, DAY } = require('../server/database.cjs');

test('optional n8n emits authenticated minimal events and retries due reminders with stable IDs', async t => {
  const token = 'fixture-only-shared-token-1234567890';
  const eventUrl = 'https://automation.example.invalid/webhook/lipintar-standalone-application';
  const reminderUrl = 'https://automation.example.invalid/webhook/lipintar-standalone-followup';
  const calls = [];
  const request = async (url, opts) => {
    assert.equal(opts.headers.Authorization, `Bearer ${token}`);
    assert.equal(opts.redirect, 'error');
    calls.push({ url: url.href, body: JSON.parse(opts.body) });
    return new Response(null, { status: calls.length === 1 || calls.length === 3 ? 503 : 204 });
  };
  assert.equal(createAutomation({ N8N_ENABLED: 'false', N8N_EVENTS_URL: eventUrl }, { request }), null);
  const automation = createAutomation({ N8N_ENABLED: 'true', N8N_EVENTS_URL: eventUrl, N8N_REMINDERS_URL: reminderUrl, N8N_WEBHOOK_TOKEN: token }, { request });
  assert.equal(await automation.emit('application.generated'), false);
  assert.equal(await automation.emit('application.submitted'), true);
  let clock = Date.now();
  const db = openDatabase(':memory:', () => clock);
  t.after(() => db.close());
  const user = db.createUser('private@example.invalid', 'Private Student', 'test', 'test');
  const id = db.addApplication(user.id, { syarikat: 'Private company', jawatan: 'Role', bahasa: 'BI', nada: 'formal' }, { cover_letter: 'private content', cadangan_resume: [], ats: {} });
  db.markSent(user.id, id);
  const worker = startAutomationReminders(db, automation);
  try {
    await worker.tick();
    assert.equal(calls.length, 2);
    clock += 8 * DAY;
    await worker.tick();
    assert.equal(calls.length, 3);
    clock += 16 * 60000;
    await worker.tick();
    await worker.tick();
    assert.deepEqual(calls.map(call => call.body.type), ['application.generated', 'application.submitted', 'followup.due', 'followup.due']);
    assert.equal(calls[2].body.event_id, calls[3].body.event_id);
    for (const call of calls) assert.deepEqual(Object.keys(call.body).sort(), ['event_id', 'type']);
    assert.doesNotMatch(JSON.stringify(calls), /private|fixture-only/i);
  } finally { await worker.close(); }
});

test('standalone n8n workflow files declare authenticated webhooks and Gmail without keys or account data', () => {
  for (const file of ['standalone-application-events', 'standalone-followup-reminders']) {
    const workflow = require(`../n8n-workflows/${file}.json`);
    assert.equal(workflow.active, false);
    assert.equal(workflow.nodes.find(node => node.type === 'n8n-nodes-base.webhook').parameters.authentication, 'headerAuth');
    assert.equal(workflow.nodes.find(node => node.type === 'n8n-nodes-base.gmail').parameters.sendTo, 'configure-recipient@example.invalid');
    assert.ok(workflow.nodes.every(node => !node.credentials));
    assert.equal(workflow.settings.saveDataErrorExecution, 'none');
  }
});
