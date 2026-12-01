const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../server/database.cjs');
const { createProviders, createResearch } = require('../server/providers.cjs');

const target = { syarikat: 'Intel', jawatan: 'Software Developer Intern', lokasi: 'Malaysia' };
const fixture = 'https://careers.example.invalid/mock-internship';
const deepseek = request => createProviders({ AI_MODE: 'live', DEEPSEEK_API_KEY: 'fixture-key' }, request);

test('DeepSeek Search and Fetch use one key and prioritize vetted pages; summaries cannot source requirements', async t => {
  const calls = [];
  const provider = deepseek(async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push({ url, body });
    assert.equal(opts.headers.Authorization, 'Bearer fixture-key');
    if (url.endsWith('/search')) return Response.json({ results: [
      { url: 'https://jobs.example.invalid/unreadable', snippet: 'Unsupported SQL claim.' },
      { url: 'http://127.0.0.1/private', snippet: 'Internal link' },
      { url: fixture, title: 'Software Developer Intern · Malaysia (fixture)' },
      { url: `${fixture}#duplicate` },
    ] });
    if (url.endsWith('/fetch')) return body.url === fixture
      ? Response.json({ title: 'Software Developer Intern · Malaysia (fixture)', content: '# Qualifications\nPython is required.' })
      : new Response(null, { status: 403 });
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ requirements: [
      { source: 1, label: 'Python', kind: 'required', quote: 'Python is required.' },
      { source: 2, label: 'SQL', kind: 'required', quote: 'Unsupported SQL claim.' },
    ] }) } }] });
  });
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  const research = createResearch(db, provider, { intel: ['careers.example.invalid'] });
  const result = await research({ ...target, resume: 'private fixture data' });
  assert.deepEqual(calls[0], { url: 'https://api.deepseek.com/v1/tools/search', body: { query: 'Intel Software Developer Intern Malaysia jobs internship qualifications', count: 10, need_content: false } });
  assert.deepEqual(calls.filter(call => call.url.endsWith('/fetch')).map(call => call.body.url), [fixture, 'https://jobs.example.invalid/unreadable']);
  assert.doesNotMatch(JSON.stringify(calls.filter(call => call.url.includes('/tools/'))), /private fixture data/);
  assert.deepEqual(result.sources.map(source => source.type), ['company', 'industry']);
  assert.deepEqual(result.requirements.map(row => row.label), ['Python']);
  assert.equal((await research(target)).research_id, result.research_id);
});

test('DeepSeek query limit uses Unicode characters and keeps all target fields', async () => {
  let query;
  const provider = deepseek(async (url, options) => {
    ({ query } = JSON.parse(options.body));
    return Response.json({ results: [] });
  });
  assert.deepEqual(await provider.search({ syarikat: '東'.repeat(120), jawatan: '𝄞'.repeat(60), lokasi: 'Malaysia' }), []);
  assert.ok([...query].length <= 128);
  assert.match(query, /東+ 𝄞+ Malaysia/u);
});

test('DeepSeek distinguishes credentials, insufficient balance, throttling and provider failures', async () => {
  for (const [upstream, status, message] of [[401, 503, /Kunci API/], [402, 503, /Baki/], [429, 429, /Had permintaan/], [500, 502, /penyedia gagal/]]) {
    const provider = deepseek(async () => new Response('response body should stay private', { status: upstream }));
    await assert.rejects(provider.search(target), { status, message });
    await assert.rejects(provider.complete('application', 'Test only', {}), { status, message });
  }
  const provider = deepseek(async () => { throw new Error('synthetic transport failure'); });
  await assert.rejects(provider.search(target), { status: 502, message: /tidak tersedia/ });
  await assert.rejects(createProviders({ AI_MODE: 'live' }).search(target), { status: 503, message: /belum dikonfigurasi/ });
});

test('missing ads return no evidence and a systemic Fetch failure does not become a cached empty result', async t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  const empty = createResearch(db, deepseek(async () => Response.json({ results: [] })), {});
  assert.deepEqual((await empty(target)).requirements, []);
  const broken = createResearch(db, deepseek(async url => url.endsWith('/search')
    ? Response.json({ results: [{ url: fixture }] })
    : new Response(null, { status: 503 })), {});
  await assert.rejects(broken({ ...target, lokasi: 'Penang' }), { status: 502 });
});
