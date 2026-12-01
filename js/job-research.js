(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JobResearch = api;
})(globalThis, function () {
  'use strict';
  const clean = (value, max = Infinity) => typeof value === 'string' ? value.trim().slice(0, max) : '';
  const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  const aliases = [
    ['javascript', 'js'], ['typescript', 'ts'], ['python', 'python programming'], ['sql', 'structured query language'],
    ['rest api', 'restful api', 'rest apis', 'restful apis'], ['object-oriented programming', 'object oriented programming', 'oop'],
    ['machine learning', 'ml'], ['artificial intelligence', 'ai'], ['continuous integration', 'ci'], ['c++', 'cpp'],
    ['c#', 'c sharp'], ['node.js', 'nodejs'], ['react', 'react.js', 'reactjs'],
  ];

  function safeUrl(value) {
    if (typeof value !== 'string' || !/^https?:\/\//i.test(value) || /[\s\\\x00-\x1f\x7f]/.test(value)) return null;
    try {
      const url = new URL(value);
      return !url.username && !url.password ? url.href : null;
    } catch { return null; }
  }

  function contains(text, term) {
    const query = normalize(term);
    if (!query) return false;
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp('(^|[^\\p{L}\\p{N}_+#.])' + escaped + '(?=$|[^\\p{L}\\p{N}_+#.]|\\.(?![\\p{L}\\p{N}]))', 'iu').test(normalize(text));
  }

  function match(requirements, resume) {
    const lines = String(resume ?? '').split(/\r?\n/);
    const rows = new Map();
    for (const requirement of Array.isArray(requirements) ? requirements : []) {
      const label = clean(requirement?.label, 100);
      const key = normalize(label);
      if (!key) continue;
      const options = aliases.find(group => group.includes(key)) || [key];
      const kind = requirement.kind === 'preferred' ? 'preferred' : 'required';
      const previous = rows.get(options[0]);
      if (previous && (previous.kind === 'required' || kind === 'preferred')) continue;
      const line = lines.find(value => options.some(term => contains(value, term)));
      rows.set(options[0], { label, kind, source: requirement.source, type: requirement.type, matched: !!line, evidence: clean(line, 280) });
    }
    let total = 0;
    let earned = 0;
    for (const row of rows.values()) {
      const weight = row.kind === 'required' ? 2 : 1;
      total += weight;
      if (row.matched) earned += weight;
    }
    return { score: total ? Math.round(100 * earned / total) : null, rows: [...rows.values()] };
  }

  function evidence(raw, sources) {
    const requirements = [];
    const seen = new Set();
    for (const item of Array.isArray(raw) ? raw.slice(0, 20) : []) {
      if (!item || !['required', 'preferred'].includes(item.kind)) continue;
      const source = sources.find(source => source.id === item.source);
      const label = clean(item.label);
      const quote = clean(item.quote);
      const key = normalize(label);
      if (!source || !quote || quote.length > 360 || !source.content.includes(quote) || !quote.includes(label) || !contains(quote, label)
          || seen.has(key) || !/^[\p{L}\p{N}][\p{L}\p{N} .+#/&(),-]{0,99}$/u.test(label)) continue;
      seen.add(key);
      requirements.push({ label, quote, source: source.id, kind: item.kind, type: source.type });
    }
    return requirements;
  }

  function validate(raw) {
    const sources = [];
    for (const item of Array.isArray(raw?.sources) ? raw.sources.slice(0, 6) : []) {
      const url = safeUrl(item?.url);
      const content = clean(item?.content, 8000);
      if (!url || !content || !Number.isSafeInteger(item.id) || item.id < 1 || sources.some(source => source.id === item.id || source.url === url)) continue;
      const type = ['company', 'mock'].includes(item.type) ? item.type : 'industry';
      sources.push({ id: item.id, title: clean(item.title, 200) || url, url, content, published_date: clean(item.published_date, 80), type });
    }
    const requirements = evidence(raw?.requirements, sources);
    return { sources, requirements, status: requirements.length ? 'related' : 'insufficient', researched_at: clean(raw?.researched_at, 40) };
  }

  return { safeUrl, contains, match, evidence, validate };
});
