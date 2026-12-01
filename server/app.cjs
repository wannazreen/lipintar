const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { createHash, randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { promisify } = require('node:util');
const { DAY, STATUS } = require('./database.cjs');
const { createProviders, createResearch, researchCacheKey, ServiceError } = require('./providers.cjs');
const { generate, followup, FOLLOWUP_PROMPT } = require('./documents.cjs');

const root = join(__dirname, '..');
const derive = promisify(scrypt);
const cookieName = 'lipintar_session';
const hashToken = token => createHash('sha256').update(token).digest('hex');
const scryptOptions = { N: 32768, r: 8, p: 2, maxmem: 64 * 1024 * 1024 };
const defaultSalt = randomBytes(16).toString('hex');
const fieldError = () => new ServiceError(400, 'Semak maklumat yang dimasukkan.');

function text(value, max, { optional = false, multiline = false } = {}) {
  if (optional && value == null) return '';
  const controls = multiline ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/ : /[\x00-\x1f\x7f]/;
  if (typeof value !== 'string' || value.length > max || controls.test(value) || (!optional && !value.trim())) throw fieldError();
  return value.trim();
}

function targetFields(body, requireRole = true) {
  const publicText = (value, optional) => {
    const result = text(value, 120, { optional });
    if (/[@<>]|\b(?:https?|mailto):|\b\d{7,}\b/i.test(result)) throw fieldError();
    return result;
  };
  return { syarikat: publicText(body.syarikat, false), jawatan: publicText(body.jawatan, !requireRole), lokasi: publicText(body.lokasi, true) };
}

function applicationId(body) {
  if (!Number.isSafeInteger(body.id) || body.id <= 0) throw fieldError();
  return body.id;
}

function sessionHash(req) {
  const entry = req.headers.cookie?.split(';').map(pair => pair.trim()).find(pair => pair.startsWith(cookieName + '='));
  const token = entry?.slice(cookieName.length + 1);
  return typeof token === 'string' && /^[0-9a-f]{64}$/.test(token) ? hashToken(token) : null;
}

function createApp({ db, env = process.env, providers = createProviders(env), automation, now = Date.now, reportError = () => {} }) {
  const app = express();
  app.disable('x-powered-by');
  app.enable('case sensitive routing');
  const configuredOrigin = env.APP_ORIGIN ? new URL(env.APP_ORIGIN).origin : null;
  const cookie = { httpOnly: true, secure: configuredOrigin?.startsWith('https:') || false, sameSite: 'strict', path: '/api' };
  const domains = { intel: ['jobs.intel.com'], ...Object.fromEntries(Object.entries(JSON.parse(env.COMPANY_CAREER_DOMAINS || '{}')).map(([company, hosts]) => [company.trim().toLowerCase(), Array.isArray(hosts) ? hosts.filter(host => typeof host === 'string').map(host => host.trim().toLowerCase()) : []])) };
  const research = createResearch(db, providers, domains);

  app.use((req, res, next) => {
    const host = req.get('host') || '';
    if (configuredOrigin ? host !== new URL(configuredOrigin).host : !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host)) return res.status(403).end();
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    if (req.path.startsWith('/api/')) {
      res.set('Cache-Control', 'no-store');
      if (req.method === 'POST' && ((req.get('origin') && req.get('origin') !== (configuredOrigin || `http://${host}`)) || req.get('sec-fetch-site') === 'cross-site')) {
        return next(new ServiceError(403, 'Permintaan daripada origin ini tidak dibenarkan.'));
      }
      if (req.method === 'POST' && !req.is('application/json')) return next(new ServiceError(415, 'Gunakan application/json.'));
    }
    next();
  });

  app.get(['/', '/index.html'], (req, res) => {
    const index = readFileSync(join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
    const hashes = [...index.matchAll(/<script>([\s\S]*?)<\/script>/gi)].map(([, script]) => `'sha256-${createHash('sha256').update(script).digest('base64')}'`);
    res.set('Content-Security-Policy', `default-src 'self'; script-src 'self' ${hashes.join(' ')}; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`);
    res.type('html').send(index);
  });
  for (const [url, file] of Object.entries({
    '/js/job-research.js': 'js/job-research.js',
    '/vendor/pdf.mjs': 'node_modules/pdfjs-dist/build/pdf.mjs',
    '/vendor/pdf.worker.mjs': 'node_modules/pdfjs-dist/build/pdf.worker.mjs',
    '/vendor/mammoth.js': 'node_modules/mammoth/mammoth.browser.min.js',
    '/vendor/docx.js': 'node_modules/docx/dist/index.iife.js',
  })) app.get(url, (req, res) => res.sendFile(join(root, file)));
  app.use('/vendor/pdf-fonts', express.static(join(root, 'node_modules/pdfjs-dist/standard_fonts'), { index: false }));

  const api = express.Router();
  app.use('/api', api);
  api.use(express.json({ limit: '32kb' }));
  api.use((req, res, next) => {
    if (req.method === 'POST' && (!req.body || typeof req.body !== 'object' || Array.isArray(req.body))) return next(fieldError());
    next();
  });
  const limit = (max, windowMs, keyGenerator) => rateLimit({
    limit: max, windowMs, standardHeaders: 'draft-8', legacyHeaders: false,
    ...(keyGenerator ? { keyGenerator } : {}),
    handler: (req, res) => res.status(429).json({ ok: false, error: 'Terlalu banyak permintaan. Cuba lagi kemudian.' }),
  });
  const authIpLimit = limit(20, 15 * 60000);
  const accountLoginLimit = limit(8, 15 * 60000, req => String(req.body.email || '').toLowerCase().trim());
  const providerIpLimit = limit(45, 60 * 60000);
  const providerUserLimit = limit(20, 60 * 60000, req => String(req.user.id));
  function startSession(req, res, user) {
    const previous = sessionHash(req);
    if (previous) db.endSession(previous);
    const token = randomBytes(32).toString('hex');
    const expires = now() + 30 * DAY;
    db.startSession(hashToken(token), user.id, expires);
    res.cookie(cookieName, token, { ...cookie, maxAge: 30 * DAY });
    return { id: user.id, email: user.email, nama: user.nama, tamat: new Date(expires).toISOString() };
  }
  function authInput(req, res, next) {
    const email = text(req.body.email, 120).toLowerCase();
    const password = req.body.kata_laluan;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || typeof password !== 'string' || !password.length || password.length > 128) throw fieldError();
    req.authInput = { email, password };
    next();
  }
  api.get('/config', (req, res) => res.json({ mode: providers.mode }));
  api.post('/daftar', authIpLimit, authInput, async (req, res) => {
    const { email, password } = req.authInput;
    const name = text(req.body.nama, 100);
    if (password.length < 8 || name.length < 2) throw fieldError();
    const salt = randomBytes(16).toString('hex');
    const hash = await derive(password, salt, 64, scryptOptions);
    const user = db.createUser(email, name, hash.toString('hex'), salt);
    if (!user) throw new ServiceError(409, 'Akaun tidak dapat didaftarkan. Cuba log masuk.');
    res.status(201).json(startSession(req, res, user));
  });
  api.post('/login', authIpLimit, authInput, accountLoginLimit, async (req, res) => {
    const { email, password } = req.authInput;
    const user = db.user(email);
    const hash = await derive(password, user?.salt || defaultSalt, 64, scryptOptions);
    if (!timingSafeEqual(hash, user ? Buffer.from(user.password_hash, 'hex') : Buffer.alloc(64)) || !user) throw new ServiceError(401, 'E-mel atau kata laluan tidak sah.');
    res.json(startSession(req, res, user));
  });
  api.post('/logout', (req, res) => {
    const hash = sessionHash(req);
    if (hash) db.endSession(hash);
    res.clearCookie(cookieName, cookie).json({ ok: true });
  });
  api.use((req, res, next) => {
    req.sessionHash = sessionHash(req);
    req.user = req.sessionHash && db.session(req.sessionHash);
    if (!req.user) return next(new ServiceError(401, 'Sesi anda telah tamat. Sila log masuk semula.'));
    const expected = req.get('X-Lipintar-User');
    if (expected && expected !== String(req.user.id)) return next(new ServiceError(401, 'Sesi anda telah berubah. Sila log masuk semula.'));
    next();
  });
  api.get('/sesi', (req, res) => res.json({ id: req.user.id, email: req.user.email, nama: req.user.nama, tamat: new Date(req.user.expires).toISOString() }));
  api.get('/senarai', (req, res) => res.json({ senarai: db.list(req.user.id) }));
  api.post('/cari-jawatan', providerIpLimit, providerUserLimit, async (req, res) => {
    const result = await research(targetFields(req.body));
    if (!db.session(req.sessionHash)) throw new ServiceError(401, 'Sesi anda telah tamat.');
    res.json({ ok: true, ...result });
  });
  api.post('/jana', providerIpLimit, providerUserLimit, async (req, res) => {
    const body = req.body;
    const manual = text(body.maklumat_syarikat, 6000, { optional: true, multiline: true });
    const target = targetFields(body, !manual);
    target.jawatan ||= 'Pelatih Latihan Industri';
    if (!['BM', 'BI'].includes(body.bahasa) || !['formal', 'mesra'].includes(body.nada)) throw fieldError();
    target.bahasa = body.bahasa;
    target.nada = body.nada;
    const profile = { nama: text(body.nama, 120), kursus: text(body.kursus, 245), resume: text(body.resume, 8000, { multiline: true }) };
    let reviewed;
    if (!manual && body.spekulatif !== true) {
      reviewed = db.cachedResearch(researchCacheKey(db, providers, target));
      if (body.disemak !== true || !reviewed?.requirements.length || reviewed.research_id !== body.research_id) {
        throw new ServiceError(409, 'Carian belum disemak atau telah tamat. Cari dan semak sumber semula.');
      }
    }
    const result = await generate(providers, target, profile, reviewed, manual);
    if (!db.session(req.sessionHash)) throw new ServiceError(401, 'Sesi anda telah tamat.');
    const id = db.addApplication(req.user.id, target, result);
    res.status(201).json({ id, ...result });
    void automation?.emit('application.generated');
  });
  api.post('/status', (req, res) => {
    const id = applicationId(req.body);
    if (!STATUS.includes(req.body.status)) throw fieldError();
    const previous = db.application(req.user.id, id);
    const updated = db.update(req.user.id, id, req.body.status);
    if (!updated) throw new ServiceError(404, 'Permohonan tidak dijumpai.');
    res.json(updated);
    if (updated.status === 'Dihantar' && previous?.sent == null) void automation?.emit('application.submitted');
  });
  api.post('/hantar', (req, res) => {
    const id = applicationId(req.body);
    const previous = db.application(req.user.id, id);
    const app = db.markSent(req.user.id, id);
    if (!app) throw new ServiceError(db.application(req.user.id, id) ? 409 : 404, 'Permohonan tidak boleh ditanda sebagai dihantar.');
    res.json(app);
    if (previous?.sent == null) void automation?.emit('application.submitted');
  });
  api.post('/followup', providerIpLimit, providerUserLimit, async (req, res) => {
    const record = db.application(req.user.id, applicationId(req.body));
    if (!record) throw new ServiceError(404, 'Permohonan tidak dijumpai.');
    if (!record.sent) throw new ServiceError(409, 'Tandakan permohonan sebagai dihantar dahulu.');
    const choice = await providers.complete('followup', FOLLOWUP_PROMPT, { language: record.bahasa, tone: record.nada });
    if (!db.session(req.sessionHash)) throw new ServiceError(401, 'Sesi anda telah tamat.');
    res.json({ text: followup(record, req.user.nama, choice?.style) });
  });
  app.use((req, res) => res.status(404).json({ ok: false, error: 'Laluan tidak dijumpai.' }));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof ServiceError) return res.status(err.status).json({ ok: false, error: err.message });
    if ([400, 413, 415].includes(err.status)) return res.status(err.status).json({ ok: false, error: 'Kandungan permintaan tidak sah atau terlalu panjang.' });
    reportError('Ralat pelayan dalaman.');
    res.status(err.status === 404 ? 404 : 500).json({ ok: false, error: 'Permintaan tidak dapat diselesaikan.' });
  });
  return app;
}

module.exports = { createApp };
