const nodemailer = require('nodemailer');

function startReminders(db, env, { reportError = () => {}, transport } = {}) {
  if (!transport && (!env.SMTP_URL || !env.SMTP_FROM)) return null;
  const mail = transport || nodemailer.createTransport(env.SMTP_URL, { connectionTimeout: 20000, greetingTimeout: 15000, socketTimeout: 30000 });
  let busy = false;
  let closed = false;
  let pending = Promise.resolve();
  async function run() {
    if (busy || closed) return;
    busy = true;
    try {
      // Lease each due reminder in SQLite. Failures stay due and become eligible for retry.
      for (let index = 0; index < 20 && !closed; index++) {
        const entry = db.claimReminder();
        if (!entry) break;
        const recipient = db.reminderRecipient(entry.user_id);
        const current = db.application(entry.user_id, entry.id);
        if (!recipient || current?.status !== 'Dihantar') continue;
        const english = entry.bahasa === 'BI';
        try {
          await mail.sendMail({
            from: env.SMTP_FROM, to: { address: recipient.email, name: recipient.nama },
            subject: english ? 'LIPintar: Time to follow up' : 'LIPintar: Masa untuk membuat susulan',
            text: english ? `Hello ${recipient.nama},\n\nIt has been at least seven days since you marked your ${entry.jawatan} application at ${entry.syarikat} as sent. Open LIPintar to review it or draft a follow-up.`
              : `Hai ${recipient.nama},\n\nSudah sekurang-kurangnya tujuh hari sejak anda menanda permohonan ${entry.jawatan} di ${entry.syarikat} sebagai dihantar. Buka LIPintar untuk menyemak atau menyediakan draf susulan.`,
          });
          db.markReminded(entry.id);
        } catch { reportError('E-mel peringatan gagal. Peringatan akan dicuba lagi.'); }
      }
    } finally { busy = false; }
  }
  function tick() {
    if (!busy && !closed) pending = run().catch(() => reportError('Penjadual peringatan tidak dapat dijalankan.'));
    return pending;
  }
  const timer = setInterval(tick, 60000);
  timer.unref();
  tick();
  return { tick, async close() { closed = true; clearInterval(timer); await pending; mail.close?.(); } };
}

module.exports = { startReminders };
