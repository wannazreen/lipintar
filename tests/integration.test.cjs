const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { mkdtemp, rm, rmdir } = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { openDatabase, DAY } = require('../server/database.cjs');
const { createApp } = require('../server/app.cjs');
const { startReminders } = require('../server/reminders.cjs');
const { createAutomation } = require('../server/automation.cjs');

test('Express and SQLite enforce sessions, review, ownership and reminders', async t => {
  let clock = Date.now();
  const now = () => clock;
  const db = openDatabase(':memory:', now);
  const events = [];
  const automation = createAutomation({ N8N_ENABLED: 'true', N8N_EVENTS_URL: 'https://mock.example.invalid/events', N8N_WEBHOOK_TOKEN: 'test-only-session-independent-token' }, { request: async (url, options) => {
    events.push(JSON.parse(options.body).type);
    throw new Error('Simulated unavailable n8n');
  } });
  const server = createApp({ db, env: { AI_MODE: 'mock' }, now, automation }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise(resolve => server.close(resolve)); db.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function call(path, { body, cookie, origin, expectedUser } = {}) {
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    if (origin) headers.Origin = origin;
    if (expectedUser) headers['X-Lipintar-User'] = expectedUser;
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetch(`${base}/api/${path}`, { headers, method: body ? 'POST' : 'GET', body: body && JSON.stringify(body) });
    return { status: response.status, data: await response.json(), cookie: response.headers.get('set-cookie') };
  }
  const first = { nama: 'Mock Student', email: 'first@example.invalid', kata_laluan: 'mock-password-1' };
  const second = { ...first, email: 'second@example.invalid' };
  assert.equal((await call('senarai')).status, 401);
  assert.equal((await call('sesi', { cookie: 'lipintar_session=' + 'a'.repeat(64) })).status, 401);
  assert.equal((await call('daftar', { body: first, origin: 'https://example.invalid' })).status, 403);
  const login = await call('daftar', { body: first, origin: base });
  assert.equal(login.status, 201);
  assert.match(login.cookie, /HttpOnly.*SameSite=Strict/i);
  assert.equal(login.data.token, undefined);
  const cookie = login.cookie.split(';')[0];
  const other = (await call('daftar', { body: second })).cookie.split(';')[0];
  assert.equal((await call('login', { body: { ...first, kata_laluan: 'wrong' } })).status, 401);
  const target = { syarikat: 'Mock Studio', jawatan: 'Software Developer Intern' };
  const input = { ...target, bahasa: 'BI', nada: 'formal', nama: first.nama, kursus: 'IT', resume: 'Built a Python project with a small student team.' };
  assert.equal((await call('cari-jawatan', { cookie, body: { syarikat: first.email, jawatan: 'Developer' } })).status, 400);
  const search = await call('cari-jawatan', { cookie, body: target });
  assert.equal(search.data.sources[0].type, 'mock');
  assert.equal((await call('cari-jawatan', { cookie: other, body: target })).data.research_id, search.data.research_id);
  assert.equal((await call('cari-jawatan', { cookie, body: { ...target, syarikat: 'Mock search error' } })).status, 502);
  assert.deepEqual((await call('cari-jawatan', { cookie, body: { ...target, jawatan: 'Unknown role' } })).data.requirements, []);
  assert.equal((await call('jana', { cookie, body: input })).status, 409);
  assert.equal((await call('jana', { cookie, body: { ...input, lokasi: 'Penang', research_id: search.data.research_id, disemak: true } })).status, 409);
  const made = await call('jana', { cookie, body: { ...input, research_id: search.data.research_id, disemak: true } });
  assert.equal(made.status, 201);
  assert.match(made.data.cover_letter, /Mock Studio/);
  assert.deepEqual(made.data.ats.kata_kunci, { ada: ['Python'], tiada: ['SQL'] });
  assert.match(made.data.resume_ats, /student team/);
  const id = made.data.id;
  const manual = await call('jana', { cookie, body: { ...input, jawatan: '', bahasa: 'BM', maklumat_syarikat: 'Python is required.' } });
  assert.match(manual.data.cover_letter, /Tuan\/Puan/);
  const speculative = await call('jana', { cookie, body: { ...input, spekulatif: true } });
  assert.equal(speculative.data.ats.skor, null);
  assert.equal((await call('senarai', { cookie })).data.senarai[0].resume_ats, undefined);
  assert.equal((await call('senarai', { cookie: other })).data.senarai.length, 0);
  assert.equal((await call('senarai', { cookie: other, expectedUser: String(login.data.id) })).status, 401);
  for (const path of ['status', 'hantar', 'followup']) assert.equal((await call(path, { cookie: other, body: { id, status: 'Dibalas' } })).status, 404);
  assert.equal((await call('followup', { cookie, body: { id } })).status, 409);
  const sent = await call('hantar', { cookie, body: { id } });
  assert.equal(sent.data.status, 'Dihantar');
  assert.equal((await call('hantar', { cookie, body: { id } })).status, 200);
  assert.deepEqual(events, ['application.generated', 'application.generated', 'application.generated', 'application.submitted']);
  assert.match((await call('followup', { cookie, body: { id } })).data.text, /Mock Studio/);
  assert.equal(startReminders(db, {}), null);
  clock += 8 * DAY;
  const messages = [];
  const reminders = startReminders(db, { SMTP_FROM: 'test@example.invalid' }, { transport: { sendMail: async message => messages.push(message) } });
  await reminders.tick();
  await reminders.tick();
  await reminders.close();
  assert.equal(messages.length, 1);
  assert.equal(messages[0].to.address, first.email);
  assert.equal((await call('status', { cookie, body: { id, status: 'Dibalas' } })).data.status, 'Dibalas');
  assert.equal((await call('logout', { cookie, body: {} })).status, 200);
  assert.equal((await call('sesi', { cookie })).status, 401);
  const replacement = await call('login', { body: first });
  assert.equal(replacement.status, 200);
  clock += 31 * DAY;
  assert.equal((await call('sesi', { cookie: replacement.cookie.split(';')[0] })).status, 401);
});

test('SQLite persists account data and the API throttles repeated provider requests', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'lipintar-test-'));
  const path = join(folder, 'test.sqlite');
  t.after(async () => { await rm(path, { force: true }); await rmdir(folder); });
  const initial = openDatabase(path);
  const user = initial.createUser('persistence@example.invalid', 'Mock persistence', 'test-hash', 'test-salt');
  initial.close();
  const db = openDatabase(path);
  const token = 'b'.repeat(64);
  const tokenHash = createHash('sha256').update(token).digest('hex');
  db.startSession(tokenHash, user.id, Date.now() + DAY);
  assert.equal(db.user(user.email).nama, 'Mock persistence');
  const server = createApp({ db, env: { AI_MODE: 'mock' } }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = `http://127.0.0.1:${server.address().port}/api/cari-jawatan`;
    const statuses = [];
    for (let index = 0; index < 21; index++) {
      const response = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: `lipintar_session=${token}` },
        body: JSON.stringify({ syarikat: 'Mock Studio', jawatan: 'Software Developer Intern' }),
      });
      statuses.push(response.status);
      await response.json();
    }
    assert.deepEqual(statuses, [...Array(20).fill(200), 429]);
  } finally { await new Promise(resolve => server.close(resolve)); db.close(); }
});
