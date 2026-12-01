const { DatabaseSync } = require('node:sqlite');
const { randomUUID } = require('node:crypto');
const { mkdirSync } = require('node:fs');
const { dirname } = require('node:path');

const DAY = 86400000;
const STATUS = ['Draf', 'Dihantar', 'Dibalas', 'Temuduga', 'Diterima', 'Ditolak'];

function openDatabase(path, now = Date.now) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const sql = new DatabaseSync(path);
  sql.exec(`PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, nama TEXT NOT NULL,
      password_hash TEXT NOT NULL, salt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires);
    CREATE TABLE IF NOT EXISTS applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      syarikat TEXT NOT NULL, jawatan TEXT NOT NULL, bahasa TEXT NOT NULL, nada TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Draf' CHECK(status IN ('Draf','Dihantar','Dibalas','Temuduga','Diterima','Ditolak')),
      created INTEGER NOT NULL, sent INTEGER, reminded INTEGER, next_reminder_attempt INTEGER,
      cover_letter TEXT NOT NULL, cadangan TEXT NOT NULL, ats TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS applications_user ON applications(user_id, id);
    CREATE TABLE IF NOT EXISTS automation_reminders (
      application_id INTEGER PRIMARY KEY REFERENCES applications(id) ON DELETE CASCADE,
      event_id TEXT NOT NULL, attempt_after INTEGER NOT NULL, delivered INTEGER
    );
    CREATE TABLE IF NOT EXISTS research_cache (
      key TEXT PRIMARY KEY, id TEXT NOT NULL, result TEXT NOT NULL, expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS research_expiry ON research_cache(expires);
  `);
  const statements = new Map();
  function query(text) {
    if (!statements.has(text)) statements.set(text, sql.prepare(text));
    return statements.get(text);
  }
  const iso = time => time == null ? null : new Date(time).toISOString();
  function publicApp(row) {
    return {
      id: row.id, syarikat: row.syarikat, jawatan: row.jawatan, bahasa: row.bahasa, nada: row.nada, status: row.status,
      dicipta: iso(row.created), tarikh_hantar: iso(row.sent), follow_up_dihantar: row.reminded != null,
      cover_letter: row.cover_letter, cadangan: JSON.parse(row.cadangan), ats: JSON.parse(row.ats),
    };
  }
  return {
    close: () => sql.close(),
    user: email => query('SELECT * FROM users WHERE email = ?').get(email),
    createUser(email, nama, hash, salt) {
      return query('INSERT INTO users (email,nama,password_hash,salt) VALUES (?,?,?,?) ON CONFLICT(email) DO NOTHING RETURNING id,email,nama').get(email, nama, hash, salt);
    },
    startSession(hash, user, expires) {
      query('DELETE FROM sessions WHERE expires <= ?').run(now());
      query('INSERT INTO sessions (token_hash,user_id,expires) VALUES (?,?,?)').run(hash, user, expires);
    },
    session(hash) {
      return query('SELECT u.id,u.email,u.nama,s.expires FROM sessions s JOIN users u ON s.user_id = u.id WHERE s.token_hash = ? AND s.expires > ?').get(hash, now());
    },
    endSession: hash => query('DELETE FROM sessions WHERE token_hash = ?').run(hash),
    cacheKey(mode, target) {
      return JSON.stringify([mode, target.syarikat, target.jawatan, target.lokasi].map(value => value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ')));
    },
    cachedResearch(key) {
      const row = query('SELECT id,result FROM research_cache WHERE key = ? AND expires > ?').get(key, now());
      return row && { ...JSON.parse(row.result), research_id: row.id };
    },
    saveResearch(key, result) {
      const id = randomUUID();
      query('DELETE FROM research_cache WHERE expires <= ?').run(now());
      query('INSERT INTO research_cache (key,id,result,expires) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET id=excluded.id,result=excluded.result,expires=excluded.expires').run(key, id, JSON.stringify(result), now() + (result.requirements.length ? 12 * 3600000 : 15 * 60000));
      return { ...result, research_id: id };
    },
    addApplication(user, target, result) {
      return Number(query(`INSERT INTO applications (user_id,syarikat,jawatan,bahasa,nada,created,cover_letter,cadangan,ats)
        VALUES (?,?,?,?,?,?,?,?,?)`).run(user, target.syarikat, target.jawatan, target.bahasa, target.nada, now(), result.cover_letter, JSON.stringify(result.cadangan_resume), JSON.stringify(result.ats)).lastInsertRowid);
    },
    list: user => query('SELECT * FROM applications WHERE user_id = ? ORDER BY id DESC').all(user).map(publicApp),
    application: (user, id) => query('SELECT * FROM applications WHERE user_id = ? AND id = ?').get(user, id),
    update(user, id, status) {
      const row = query(`UPDATE applications SET status = ?, sent = CASE WHEN ? = 'Dihantar' THEN COALESCE(sent, ?) ELSE sent END
        WHERE user_id = ? AND id = ? RETURNING *`).get(status, status, now(), user, id);
      return row && publicApp(row);
    },
    markSent(user, id) {
      const row = query(`UPDATE applications SET status = 'Dihantar', sent = COALESCE(sent, ?)
        WHERE user_id = ? AND id = ? AND status IN ('Draf','Dihantar') RETURNING *`).get(now(), user, id);
      return row && publicApp(row);
    },
    claimReminder() {
      const time = now();
      return query(`UPDATE applications SET next_reminder_attempt = ? WHERE id = (
        SELECT id FROM applications WHERE status = 'Dihantar' AND reminded IS NULL AND sent <= ?
        AND (next_reminder_attempt IS NULL OR next_reminder_attempt <= ?) ORDER BY sent, id LIMIT 1
      ) RETURNING id,user_id,syarikat,jawatan,bahasa,sent`).get(time + 15 * 60000, time - 7 * DAY, time);
    },
    reminderRecipient(user) { return query('SELECT nama,email FROM users WHERE id = ?').get(user); },
    markReminded: id => query('UPDATE applications SET reminded = ? WHERE id = ?').run(now(), id),
    claimAutomationReminder() {
      const time = now();
      return query(`INSERT INTO automation_reminders (application_id, event_id, attempt_after)
        SELECT a.id, ?, ? FROM applications a LEFT JOIN automation_reminders r ON r.application_id = a.id
        WHERE a.status = 'Dihantar' AND a.sent <= ? AND r.delivered IS NULL AND (r.attempt_after IS NULL OR r.attempt_after <= ?)
        ORDER BY a.sent, a.id LIMIT 1
        ON CONFLICT(application_id) DO UPDATE SET attempt_after = excluded.attempt_after
        RETURNING application_id, event_id`).get(randomUUID(), time + 15 * 60000, time - 7 * DAY, time);
    },
    markAutomationReminded: id => query('UPDATE automation_reminders SET delivered = ? WHERE application_id = ?').run(now(), id),
  };
}

module.exports = { openDatabase, STATUS, DAY };
