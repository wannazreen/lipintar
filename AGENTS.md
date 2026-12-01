# LIPintar v3 project instructions

- Keep the existing Malay interface, English document option, mobile layout and green and gold design. Use the Express app as the local entry point.
- Run `npm test` and `npm run test:browser` after changing the workflow. Tests use a disposable SQLite database and clearly labelled mock providers. Record what actually ran.
- Keep provider keys and SMTP credentials in the backend environment. Never log request bodies, passwords, session cookies or provider credentials. Preserve per-account SQLite ownership checks and browser storage scoping.
- Send only company, target position and optional location to web search. Resume files are processed in the browser. Send only the required text to the application analysis service.
- Require an exact snippet quote for each researched requirement and user review before generation. Attribute verified company sources conservatively. Never claim a vacancy is active or use model output to invent applicant facts.
- Preserve the general application option and backend compatibility with previously saved manual drafts. Keep keyword matching distinct from the ATS heuristic.
- Keep the app and automated tests independent of n8n. Only the `standalone-*.json` workflows support optional event delivery. Keep historical exports for reference. Do not deploy without approval.
