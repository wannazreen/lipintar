const { randomUUID } = require('node:crypto');

function createAutomation(env, { request = fetch, reportError = () => {} } = {}) {
  if (env.N8N_ENABLED !== 'true') return null;
  const token = env.N8N_WEBHOOK_TOKEN?.trim();
  function endpoint(value) {
    if (!value) return null;
    try {
      const url = new URL(value);
      if (url.username || url.password || url.search || url.hash) return null;
      if (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) return url;
    } catch {}
    return null;
  }
  const events = endpoint(env.N8N_EVENTS_URL);
  const reminders = endpoint(env.N8N_REMINDERS_URL);
  if (!token || token.length < 32 || (!events && !reminders)) {
    reportError('Integrasi n8n dilangkau kerana konfigurasi tidak lengkap.');
    return null;
  }
  let inFlight = 0;
  async function deliver(url, type, eventId = randomUUID()) {
    if (!url || inFlight >= 8) return false;
    inFlight++;
    try {
      const response = await request(url, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ type, event_id: eventId }),
      });
      if (response.ok) return true;
    } catch {}
    finally { inFlight--; }
    reportError('Penghantaran acara n8n gagal.');
    return false;
  }
  return {
    emit: type => deliver(events, type),
    remind: reminders ? id => deliver(reminders, 'followup.due', id) : null,
  };
}

function startAutomationReminders(db, automation, reportError = () => {}) {
  if (!automation?.remind) return null;
  let pending;
  let closed = false;
  async function run() {
    for (let index = 0; index < 20 && !closed; index++) {
      const reminder = db.claimAutomationReminder();
      if (!reminder) return;
      if (await automation.remind(reminder.event_id)) db.markAutomationReminded(reminder.application_id);
    }
  }
  function tick() {
    if (!pending && !closed) pending = run().catch(() => reportError('Penjadual n8n gagal.')).finally(() => { pending = null; });
    return pending;
  }
  const timer = setInterval(tick, 60000);
  timer.unref();
  tick();
  return { tick, async close() { closed = true; clearInterval(timer); await pending; } };
}

module.exports = { createAutomation, startAutomationReminders };
