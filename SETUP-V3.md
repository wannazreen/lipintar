# LIPintar v3 standalone setup

## Local development

Use Node.js 24 or newer and open the `lipintar-v3` directory in VS Code. Run `npm install`, copy `.env.example` to `.env`, and run `npm run dev`. Open `http://127.0.0.1:5500`. Express serves the UI and API together. Keep using the same origin to retain access to the profile and drafts stored in that browser.

`DATABASE_PATH` defaults to `data/lipintar.sqlite`. SQLite creates the schema on startup. Back up the database with the app stopped or a SQLite-compatible backup tool. Existing accounts and applications from the older n8n app have no local copy in this project. The numbered n8n workflows remain historical reference.

### Same Wi-Fi demo

On Windows, run `ipconfig` and copy the IPv4 address listed under the Wi-Fi adapter. Run `npm run demo:lan -- <IPv4>` from the project folder. On the other laptop, open the printed URL, which ends in `/index.html`. Leave the terminal running. If Windows asks for network access, allow Node.js on the trusted **Private** network. Some guest Wi-Fi networks block connections between devices.

The Wi-Fi demo uses HTTP, mock results and a separate in-memory database. Use example accounts and resumes. For real use from other networks, run the app on an HTTPS Node.js host with persistent storage. Keep the page and API on the same origin and link to that URL from any external website.

## Provider configuration

- Start with `AI_MODE=mock` and exercise the full application. Mock search provides labelled software-role examples, returns no results for unrelated roles, and simulates a provider error when the company is `Mock search error`.
- For live research and generation set `AI_MODE=live`, `SEARCH_PROVIDER=deepseek`, `DEEPSEEK_API_KEY` and `N8N_ENABLED=false` in `.env`, then restart. One DeepSeek key covers Search, Fetch and document analysis. `DEEPSEEK_MODEL` defaults to `deepseek-flash`. The [DeepSeek Search and Fetch guide](https://api-docs.deepseek.com/guides/search/) covers availability and billing.
- To use Tavily search, set `SEARCH_PROVIDER=tavily` and `TAVILY_API_KEY`. DeepSeek remains the language model. If Search or Fetch is unavailable while generation is available, choose the general application option. The API still supports manual descriptions for previously saved drafts and API clients.
- Set `COMPANY_CAREER_DOMAINS` to a JSON map of employer names to vetted career hosts. Intel's `jobs.intel.com` is already listed. DeepSeek Search results from mapped employers are fetched first. Official-source attribution also needs an identifiable target role and, when given, location. Review the original pages. No vacancy is labelled open based on this research.
- The app fetches up to three public pages per DeepSeek query and extracts requirements only from retrieved text. An inaccessible page may appear as a link or search excerpt. Closed, blocked, or JavaScript-heavy pages may offer no usable evidence. Requests use fixed timeouts and the live app reports upstream credential, balance, rate-limit, and service errors without substituting mock results.
- Set `SMTP_URL` and `SMTP_FROM` together to enable account reminders. Use your SMTP provider's TLS settings and a verified sender. Delivery runs while the server is running, after seven days for applications still marked sent. When SMTP is absent the dashboard and on-demand follow-up draft still work.
- Before exposing the app beyond loopback, configure HTTPS and `APP_ORIGIN` so the session cookie uses `Secure`. Local rate limits are per process. Confirm proxy, storage, backup and email configuration separately before any rollout.

## API and privacy

The same-origin `/api` serves `config`, `daftar`, `login`, `logout`, `sesi`, `senarai`, `cari-jawatan`, `jana`, `hantar`, `status`, and `followup`. Authenticated routes use a 30-day HttpOnly, SameSite cookie, hashed server-side session identifiers, and ownership checks. Passwords use salted scrypt. Mutations require JSON and reject cross-origin browser requests.

DeepSeek Search or Tavily receives company, role and optional location as a bounded public query. DeepSeek Fetch receives only validated URLs from its Search response. Chat Completions receives untrusted source excerpts or manual text and relevant resume lines for analysis, without access to web tools in that call. The application filters provider output for exact quoted evidence and renders draft documents from approved language patterns and original applicant facts. Public research cache entries expire after 12 hours with evidence or 15 minutes without it and are isolated by search provider. The backend validates the reviewed research ID against the same target before using it. If cached evidence expires, search and review again before generating.

## Optional n8n automation

1. Import `n8n-workflows/standalone-application-events.json` and/or `n8n-workflows/standalone-followup-reminders.json` into n8n. Leave both inactive during setup.
2. Generate a dedicated random token of at least 32 characters. Configure an HTTP Header Auth credential for the webhook with header name `Authorization` and value `Bearer <token>`. Store the same token as `N8N_WEBHOOK_TOKEN` in the backend `.env`. Keep credential and execution logs disabled for these requests.
3. Select a Gmail OAuth credential in each Gmail node and replace the placeholder recipient with a fixed operator address you control. The workflows acknowledge delivery after the Gmail step. Applicant emails and other personal information stay in LIPintar. Use the separate SMTP settings for direct student reminders.
4. When ready to connect n8n, activate only the chosen workflows and copy the production webhook URL for each into `N8N_EVENTS_URL` or `N8N_REMINDERS_URL`. Use HTTPS outside loopback. Set `N8N_ENABLED=true` and restart Express. Set it back to `false` to disable the integration.

Application events are best-effort after the SQLite write. Due reminder events retry in SQLite after failed delivery and reuse the same event ID. A lost acknowledgement can cause a duplicate email. The scheduler, application tracker and optional SMTP keep working independently.

## Tests

```powershell
npm test
npx playwright install chromium
npm run test:browser
```

To use installed Chrome instead of downloading Chromium, set `$env:CHROMIUM_PATH='C:/Program Files/Google/Chrome/Application/chrome.exe'` before the browser command. The Node suites use mock or injected network responses. The Playwright suite opens the real local Express and SQLite app, using mock providers and fixture documents. Live calls require your own API keys and are a separate verification step.

After adding your DeepSeek key to `.env`, run `npm run verify:deepseek`. It makes billable requests for Intel / Software Developer Intern / Malaysia with a fictional resume, tests a missing-ad search, and reports endpoint response codes without printing credentials, response bodies or the resume. Automated provider regressions simulate invalid credentials, insufficient balance, throttling and upstream failures without making live error requests.
