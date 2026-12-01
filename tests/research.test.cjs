const { test } = require('node:test');
const assert = require('node:assert/strict');
const J = require('../js/job-research.js');
const { createProviders, createResearch } = require('../server/providers.cjs');
const { generate, analyse } = require('../server/documents.cjs');
const { openDatabase } = require('../server/database.cjs');

const sources = [{ id: 1, url: 'https://example.invalid/mock', content: 'Python is required. SQL is preferred.', type: 'mock' }];
const requirements = [{ label: 'Python', quote: 'Python is required.', kind: 'required', source: 1 }, { label: 'SQL', quote: 'SQL is preferred.', kind: 'preferred', source: 1 }];
test('evidence requires a safe provider URL, an exact quote and a whole skill label', () => {
  const r = J.validate({ sources: [...sources, null, { id: 2, url: 'javascript:alert(1)' }], requirements: [null, { ...requirements[0], label: 'Pyth' }, { ...requirements[0], quote: 'python is required.' }, { ...requirements[0], source: 2 }, ...requirements] });
  assert.equal(r.sources.length, 1);
  assert.deepEqual(r.requirements.map(item => [item.label, item.type]), [['Python', 'mock'], ['SQL', 'mock']]);
  assert.equal(J.safeUrl('https://user:password@example.invalid'), null);
  assert.equal(J.safeUrl('https://example.invalid\\@other.invalid'), null);
});

test('weighted keyword matching handles aliases and literal boundaries', () => {
  assert.equal(J.match(requirements, 'Built a Python project.').score, 67);
  assert.equal(J.match([], 'Python').score, null);
  assert.equal(J.contains('JavaScript NoSQL node.jsx', 'Java'), false);
  assert.equal(J.contains('JavaScript NoSQL node.jsx', 'node.js'), false);
  assert.equal(J.contains('C++.', 'C++'), true);
  assert.equal(J.match([{ label: 'Object-Oriented Programming' }], 'OOP coursework').score, 100);
  assert.equal(analyse('Resume evidence', [], false).ats.skor, null);
});

test('model output cannot add applicant facts or unsupported qualifications', async () => {
  const provider = { complete: async () => ({ highlights: [-1, 'Injected qualification', 0, 0], cover_letter: 'Invented certification', educationFirst: true }) };
  const target = { syarikat: 'Fixture Company', jawatan: 'Software Developer Intern', bahasa: 'BI', nada: 'formal' };
  const result = await generate(provider, target, { nama: 'Fixture Student', kursus: 'IT', resume: 'Built a Python project.\nEducation\nDiploma studies' }, { requirements }, '');
  assert.match(result.cover_letter, /Built a Python project/);
  assert.doesNotMatch(result.cover_letter + result.resume_ats, /Invented certification|Injected qualification/);
  assert.deepEqual(result.ats.kata_kunci.tiada, ['SQL']);
});

test('Malay and English cover letters approach one page with or without resume evidence', async () => {
  const provider = { complete: async () => ({ highlights: [0, 1] }) };
  const position = { syarikat: 'Fixture Company', jawatan: 'Software Developer Intern', lokasi: 'Malaysia', nada: 'formal' };
  const profile = { nama: 'Fixture Student', kursus: 'Information Technology', resume: 'a partial line to ignore\nBuilt a Python project for coursework.' };
  for (const bahasa of ['BM', 'BI']) {
    for (const hasEvidence of [false, true]) {
      const target = { ...position, bahasa };
      const student = { ...profile, resume: hasEvidence ? profile.resume : 'Education' };
      const { cover_letter: letter } = await generate(provider, target, student, hasEvidence ? { requirements } : null, '');
      const words = letter.trim().split(/\s+/u).length;
      assert.ok(words >= 200 && words <= 340, `${bahasa}: ${words} words`);
      assert.match(letter, /Fixture Company \(Malaysia\)/);
      assert.doesNotMatch(letter, /partial line|SQL|^•/m);
      assert.equal(letter.includes('Built a Python project for coursework'), hasEvidence);
    }
  }
});

test('company provenance requires a verified host and role evidence; cache coalesces calls', async () => {
  let calls = 0;
  const providers = { mode: 'live', search: async () => {
    calls++;
    return [{ ...sources[0], title: 'Software Intern · Penang', url: 'https://jobs.example.invalid/fixture' },
      { ...sources[0], title: 'Sales · Penang', url: 'https://jobs.example.invalid/other' },
      { ...sources[0], title: 'Software Intern · Penang', url: 'https://jobs.example.invalid.other.invalid/fixture' }];
  }, complete: async () => ({ requirements }) };
  const db = openDatabase(':memory:');
  try {
    const search = createResearch(db, providers, { 'fixture co': ['jobs.example.invalid'] });
    const target = { syarikat: 'Fixture Co', jawatan: 'Software Intern', lokasi: 'Penang' };
    const [a, b] = await Promise.all([search(target), search(target)]);
    assert.equal(a.research_id, b.research_id);
    assert.equal((await search(target)).research_id, a.research_id);
    assert.equal(calls, 1);
    assert.deepEqual(a.sources.map(s => s.type), ['company', 'industry', 'industry']);
  } finally { db.close(); }
});

test('official provider requests use distinct payloads and no application details in Tavily', async () => {
  const calls = [];
  const providers = createProviders({ SEARCH_PROVIDER: 'tavily', TAVILY_API_KEY: 'test-only', DEEPSEEK_API_KEY: 'test-only' }, async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body) });
    return Response.json(url.includes('tavily') ? { results: [] } : { choices: [{ finish_reason: 'stop', message: { content: '{}' } }] });
  });
  await providers.search({ syarikat: 'a'.repeat(120), jawatan: 'b'.repeat(120), lokasi: 'c'.repeat(120), resume: 'private information' });
  await providers.complete('followup', 'Trusted task', { tone: 'formal' });
  assert.equal(calls[0].url, 'https://api.tavily.com/search');
  assert.ok(calls[0].body.query.length <= 400);
  assert.doesNotMatch(JSON.stringify(calls[0]), /private information/);
  assert.equal(calls[1].url, 'https://api.deepseek.com/chat/completions');
  assert.equal(calls[1].body.model, 'deepseek-flash');
  assert.deepEqual(calls[1].body.messages.map(x => x.role), ['system', 'user']);
});
