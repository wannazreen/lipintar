const { openDatabase } = require('../server/database.cjs');
const { createProviders, createResearch, ServiceError } = require('../server/providers.cjs');
const { generate } = require('../server/documents.cjs');

async function main() {
  if (!process.env.DEEPSEEK_API_KEY?.trim()) {
    console.error('Verification skipped. Configure DEEPSEEK_API_KEY in the local .env file.');
    process.exitCode = 2;
    return;
  }
  const observed = [];
  const provider = createProviders({ ...process.env, AI_MODE: 'live', SEARCH_PROVIDER: 'deepseek' }, async (url, options) => {
    const response = await fetch(url, options);
    const path = new URL(url).pathname;
    observed.push({ path, status: response.status });
    console.log(`${path} returned HTTP ${response.status}`);
    return response;
  });
  const db = openDatabase(':memory:');
  try {
    const search = createResearch(db, provider, { intel: ['jobs.intel.com'] });
    const target = { syarikat: 'Intel', jawatan: 'Software Developer Intern', lokasi: 'Malaysia', bahasa: 'BI', nada: 'formal' };
    const result = await search(target);
    console.log(`Intel research yielded ${result.sources.length} sources and ${result.requirements.length} quoted requirements.`);
    if (!observed.some(call => call.path === '/v1/tools/fetch' && call.status === 200)) {
      const page = await provider.fetchPage('https://www.intel.com/content/www/us/en/jobs/locations.html');
      if (!page.content.trim()) throw new Error('Empty control page.');
      console.log('Fetch control succeeded on the Intel locations page.');
    }
    const draft = await generate(provider, target, {
      nama: 'Fictional Test Student', kursus: 'Diploma in Information Technology',
      resume: 'Education\nDiploma in Information Technology\nProjects\nBuilt a Python coursework project and recorded changes using Git.',
    }, result, '');
    if (!draft.cover_letter.includes(target.syarikat) || !draft.resume_ats || !draft.ats) throw new Error('Incomplete draft.');
    console.log('Fictional profile produced a cover letter, ATS analysis and ATS resume.');
    const missing = await search({ syarikat: 'Fictional LIPintar Verification Employer ZQX637', jawatan: 'Orbital Teapot Calibration Intern', lokasi: 'Malaysia' });
    console.log(`Missing-ad control yielded ${missing.requirements.length} quoted requirements.`);
    if (missing.requirements.length) throw new Error('Missing-ad control returned evidence that needs review.');
  } finally { db.close(); }
}

main().catch(error => {
  console.error(error instanceof ServiceError ? `Verification failed: ${error.message}` : 'Verification failed. Inspect the reported stages.');
  process.exitCode = 1;
});
