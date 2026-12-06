# FinAgent

FinAgent (formerly DecisionForge) reconciles Purchase Register invoices with GSTR-2B, flags data-quality issues, and groups input tax credit exposure by risk. The public landing page (`/`), Documentation Centre (`/docs`), and React + Tailwind staff workspace (`/#/dashboard`, `/sign-in`) build with Vite. Local Express and the Vercel function share `server/app.js`. The Python pipeline handles ingestion and standalone reconciliation.

*Backwards-compatibility naming note:* `DECISIONFORGE_*` environment variables, BigQuery project/dataset names (`decisionforge-501312.gst_notices`), internal SQLite filenames (`imports.sqlite`, `cases.sqlite`), and the Git repository URL (`https://github.com/abhinavtiwary15/Decisionforge.git`) retain their original identifiers so existing deployments do not break.

## Current capabilities & verification status

- **Gemini (`gemini-3.5-flash-lite` live verified):** The default model is `gemini-3.5-flash-lite` over Gemini REST `v1beta` with `x-goog-api-key` auth (supports valid `AIza...` and `AQ.` Gemini API keys; `gemini-2.5-flash` returns HTTP `404` for new callers, and `Authorization: Bearer` returns `401`). `node scripts/check-providers.cjs` returned `{"gemini_tool_call":"verified","gmail_sender_identity":"unconfigured"}`, and live `x-goog-api-key` calls are verified across model listing (`GET /v1beta/models`), plain `generateContent`, Chrome UI 5-step `MISSING_IN_2B` case investigation (all 5 steps `source: "gemini"` in Invoice Detail), Chrome UI English/Hindi grounded drafts (`provenance.source: "gemini"` for `vendor` and `client`), and the Python CLI (`source: "gemini"`). When `GEMINI_API_KEY` is unset or unreachable, investigations fall back to deterministic rules and drafts fall back to grounded templates.
- **BigQuery (`decisionforge-501312.gst_notices`, read-only verified):** Verified read-only via Application Default Credentials (`purchase_register_raw`: 485 rows, `gstr2b_raw`: 453 rows, `reconciliation_risk_ranked`: 505 rows, `reconciliation_summary_by_client`: 20, `vendor_compliance_summary`: 80) and across all BigQuery-backed UI routes in Chrome (`Dashboard`, `Risk Analysis`, `Ledger`, `Mismatch Review`, `Vendor Management`, `Reports`). Without BigQuery configured, every screen serves seeded local data in open mode.
- **Open mode (`AUTH_MODE=open`, synthetic data only):** Explicit opt-in for judge/evaluation workspaces (`AUTH_MODE=token` stays the production default, with Firebase/SSO planned to replace `server/access.js`). In open mode the server requires `ACCESS_USERS_JSON` to be unset/empty (refusing startup otherwise), auto-seeds `data/purchase_register_500.csv`, `data/gstr2b_500.csv`, and the three scripted Close Board cases into local SQLite, forces the simulated mailbox even if `CASE_GMAIL_*` vars are set, denies admin routes (`/api/cache-stats`), caps uploads at 1 MiB, and adds `POST /api/demo/reset`.
- **Writable server requirement for agent workflow (not Vercel):** Vercel serves the landing page (`/`, `/docs`) and read-only BigQuery reconciliation screens (`GET /api/clients`, `/api/reconciliation`, `/api/analytics/*`, `/api/vendor-summary`, `/api/data-quality`, `/api/exports`, `/api/communication/draft`). The case, outreach, close-pack, and local-import workflows depend on writable SQLite and Python workers and require a persistent Node+Python server.
- **Demo planner & mailbox (scripted/simulated):** The interactive demo (`npm run demo:agent`) and Chrome demo test (`npm run test:demo`) use a scripted 5-step planner (`Scripted`) and simulated mailbox (otherwise live open-mode runs use `GEMINI_API_KEY` when reachable and fall back to deterministic rules and templates if unavailable). No MCP servers are used by the agent workflow.
- **Gmail (unverified live):** Real Gmail delivery, threading, and reply polling have not been verified against a live inbox (`gmail_sender_identity: "unconfigured"` in provider checks; tested only with fixture/simulated transports).
- **Imports (local-only):** Purchase Register and GSTR-2B file uploads run strictly in the local Express/SQLite/Python workspace (`DECISIONFORGE_TENANT`, disabled on Vercel and demo mode) and do not write into BigQuery.
- **Benchmark timings (unverified):** `GET /api/benchmark` serves checked-in static figures from `data/benchmark_results.csv` (pandas vs. cuDF timings) that are not live-measured or independently verified.

## Judge Quick Start (Open Demo, No Token Required)

Use Node.js 24 and Python 3.12 with SQLite 3.39 or later. From a fresh clone:

```sh
git clone https://github.com/abhinavtiwary15/Decisionforge.git
cd Decisionforge
npm ci
python -m pip install -r pipeline/requirements.txt
npm run build
npm run demo:agent
```

Open the printed `http://127.0.0.1:<port>/#/close` URL directly in your browser. `npm run demo:agent` starts in `AUTH_MODE=open` (anonymous `judge` session with a simulated mailbox, scripted planner, and **Reset demo** button). Token auth remains the default outside the demo (`AUTH_MODE=token`).

## Local setup

Use Node.js 24 and Python 3.12 with SQLite 3.39 or later. From the repository root:

```sh
npm ci
python -m pip install -r pipeline/requirements.txt xlwt
```

Copy `.env.example` to `.env`. Generate one random bearer token and a separate digest for the server:

```sh
node -e "const c=require('node:crypto'), token=c.randomBytes(32).toString('base64url'); console.log({ token, token_sha256: c.createHash('sha256').update(token).digest('hex') })"
```

Set `ACCESS_USERS_JSON` to a one-line JSON array. Each entry has `token_sha256`, a case-sensitive `tenant` identifier, an array of uppercase client GSTINs in `clients`, and an optional Boolean `admin`. Give each firm its raw token over a secure channel. Store only the digest in the environment. Assign a GSTIN to one firm. Administrators can read cache diagnostics. A new client must already be on the firm's allowlist before local onboarding.

For case access, add a stable `user_id` to each member’s token entry and issue each member their own token. User IDs are scoped to the firm. Existing firm tokens can continue to use the other routes. The case API is available in the writable local deployment and stores data in `data/local-cases` by default. Set `DECISIONFORGE_CASE_DIR` to use a different persistent directory.

- `POST /api/cases` accepts `{ "reconciliation_id": "…" }`. It opens a case owned by the caller, or returns the existing case. Cases with a known filing period have a close period ID scoped to the firm and client.
- `GET /api/cases/:id` returns the case and its evidence timeline to named members who are authorized for the client.
- `POST /api/cases/:id/evidence` accepts an integer `expected_version`. It reads the same reconciliation record again and appends a snapshot if the evidence changed. A stale version returns HTTP 409. Review the latest snapshot before retrying.
- `POST /api/cases/:id/sign-off` accepts the reviewed `expected_version` and requires a named user with `"case_role": "ca"`. It rechecks the source before signing. A verified match needs both source row IDs. Changed evidence invalidates the pending sign-off, and a later refresh preserves the history of previously signed versions.
- `POST /api/cases/:id/investigate` runs a bounded multi-step agent loop (max 5 steps, 8-second per-step cap, shared 30-second deadline) in Invoice Detail using strictly allow-listed read-only tools (`inspect_statement`, `compare_invoice`, `inspect_outreach`, `get_case_summary`, `get_vendor_history`, `get_prior_period_status`) plus `propose_next_action`. The loop can never send mail, sign off, close, or mutate a case — it only reads and proposes actions that a human approves. Every step (step number, tool, validated args, summary, and provenance `gemini`/`scripted`/`rules`) is persisted with the run, `case_events`, and signed close packs. If Gemini is unavailable, errors mid-loop, or returns an invalid/out-of-scope/mutating tool or non-empty/`__proto__` arguments, the loop falls back to deterministic rules. The local worker wakes on a correlated reply and rechecks waiting cases at five-minute intervals when the observed evidence and outreach state change.
- After outreach starts, the investigation trace includes an outreach status check. The planner receives delivery and approval states and whether a reply was recorded. The message body, addresses, and provider IDs stay out of the model request. Provider calls enforce an 8-second per-step timeout and share a 30-second planning deadline.
- A CA can approve one exact email and one reminder in Invoice Detail. Configure a dedicated Gmail sender with send and read access using `CASE_GMAIL_TENANT`, `CASE_GMAIL_SENDER`, and a comma-separated `CASE_GMAIL_RECIPIENTS` test allowlist. Provide `CASE_GMAIL_REFRESH_TOKEN`, `CASE_GMAIL_OAUTH_CLIENT_ID`, and `CASE_GMAIL_OAUTH_CLIENT_SECRET` for renewal, or `CASE_GMAIL_ACCESS_TOKEN` for a short test session. The worker verifies the mailbox identity, checks statement coverage and evidence versions, and pauses ambiguous deliveries for review. Live Gmail integration is unverified; use synthetic cases and controlled inboxes for evaluation. [Google OAuth setup](https://developers.google.com/identity/protocols/oauth2/web-server)
- A CA can withdraw queued outreach while Gmail is being verified. Once the send request starts, check any uncertain delivery in the mailbox before taking further action. The worker holds these deliveries for manual review after a restart.
- When a local import finishes reconciliation, the worker rechecks existing cases for that client and filing period. Fresh evidence cancels queued outreach while the CA reviews the new version. If the first email reaches the reminder deadline without a delivery attempt, both messages expire.
- Open **Case event history** to see recorded approvals, message transitions, replies, evidence versions, handoffs and sign-off. New signed close packs include the full event history. The event log starts when this version of the app opens the database. Older evidence, decisions and message records remain available in their original sections.
- Open **Firm Close Board** to assign a GSTIN and filing period to an authorized owner and CA reviewer, track the latest local inputs, and hand cases to other associates with a note. Numbers appear once the latest local register and statement have completed reconciliation together. A separate firm's data and warehouse-only totals are outside this local coverage view.
- **Review import exceptions** lists quarantined and failed local imports. Open the receipt to inspect the issue and upload a corrected file. A failed or quarantined latest file blocks financial ledger and export reads for the selected client scope until a replacement reconciles. The exception receipt remains available for review.
- Open **Review close pack** to inspect both local source imports and their reconciled rows. The assigned CA reviewer can sign the exact snapshot, with a written carry-forward decision if it contains outstanding work. Download any signed version as a readable PDF or as the original JSON working paper. The PDF records the in-app approval and source payload digest. A pack limited by size returns an error.
- Use **Group open work by supplier** to review the visible cases for one supplier within a single client and filing period. The board shows the ranked first 20 cases per period. Each email and reminder still requires approval from its invoice case.
- An internal duplicate case keeps the original extra claim. After the preparer uploads a corrected register, the worker can verify removal when one remaining claim matches the anchored GSTR-2B row. A CA signs the new evidence. A new receipt for that same row requires a new sign-off. Older duplicate cases need their original matched reference captured while the original files are still available.
- In **Data Quality Flags**, open an invoice with an unknown amount and investigate it. A CA can review the suggested document selection and create a scoped upload link. If the corrected source produces one clean match against the same unaffected source row and receipt, the worker links that result to the existing case for CA sign-off. The original evidence stays accessible, and ambiguous or entirely replaced evidence stays open for review.
- Set `DECISIONFORGE_INTAKE_ORIGIN` to the app’s public HTTPS origin, or `http://localhost:3000` for local testing. Use the writable deployment for the firm configured in `DECISIONFORGE_TENANT`. A CA can create and revoke a seven-day link for selected documents from **Document requests**. The client can upload only to the selected GSTIN and period. Staff open the received file from the board, review its mapping or statement checks, then commit the import. If a reverse proxy serves the HTTPS app, keep the Express listener private behind it. The ordinary review and commit routes still require a loopback connection to Express and a named firm session for the board.
- In a firm with named users, only a CA can approve a reusable column mapping. Each version is scoped to a client and the exact file headers. Associates can still map and commit individual imports. Import receipts record the approved version if the submitted mapping matches it.
- In **Firm memory for this client**, a CA can record or retire a supplier address and approve a structured playbook for an exception type. Record the source used to verify the address or approve the workflow. A queued email is held if its approved contact changes. A playbook preference can route an investigation internally or escalate it. Statement checks and CA closure rules still apply.

| Variable | Use |
|---|---|
| `AUTH_MODE` | Off (`token`) by default for production security. Set to `open` strictly for synthetic public demo evaluations (requires `ACCESS_USERS_JSON` empty; Firebase/SSO is planned to replace `server/access.js`). |
| `DEMO_MODE` | Set to `true` for labeled fixtures. To see a demo client, include `07FTCJJ3204D7Z5` in the demo token's allowlist. Imports, exports and review writes are disabled in demo mode. |
| `BIGQUERY_PROJECT_ID`, `BIGQUERY_DATASET` | Live BigQuery project and dataset. Leave `BIGQUERY_PROJECT_ID` unset or empty to disable BigQuery so `/api/clients` and local-source routes serve local SQLite data cleanly. |
| `BIGQUERY_CREDENTIALS` | One-line service account JSON for the Node SDK. Required on Vercel. Application Default Credentials work locally, including `GOOGLE_APPLICATION_CREDENTIALS` when set in the shell. |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Gemini API key and optional model override. The key goes in the provider header. Drafts identify whether Gemini or a rule-based template produced them. |
| `PORT`, `CORS_ORIGIN` | Local Node port, default 3001. Same-origin API access is the default. Set an exact origin when a trusted frontend runs separately. |
| `DECISIONFORGE_TENANT` | Tenant allowed to use local imports on this instance, default `local`. |
| `DECISIONFORGE_DATA_DIR`, `DECISIONFORGE_IMPORT_DIR`, `DECISIONFORGE_REVIEW_DIR`, `DECISIONFORGE_CASE_DIR` | Optional local data and SQLite paths. Import, review and case directories default to subdirectories of `data/`. |
| `DECISIONFORGE_PENDING_INTAKE_DAYS` | Retain an uncommitted client upload for 30 days by default. Set 1–365 days. Expiry clears the staged document and preserves the receipt. |
| `DECISIONFORGE_PYTHON` | Optional Python interpreter override for import workers. |
| `REVIEW_REDIS_REST_URL`, `REVIEW_REDIS_REST_TOKEN` | Optional Vercel review store. Use a dedicated, private HTTPS Redis REST service that supports JSON command arrays via POST. Select a region and retention policy suitable for client notes. |

Run these commands in separate terminals and open `http://localhost:3000`:

```sh
npm run server
npm run dev
```

Vite proxies `/api` to port 3001. Update the proxy in `vite.config.mjs` if changing the backend port. Sign in with the raw firm token. The browser retains it in the current tab's session storage until sign-out or the session ends.

### Run the built pilot app

Set `DECISIONFORGE_SERVE_WEB=true` in the backend environment. Set `DECISIONFORGE_BIND_HOST=127.0.0.1` and use a local HTTPS reverse proxy when enabling remote client links. Configure a persistent data directory and the same public origin in `DECISIONFORGE_INTAKE_ORIGIN`. The built frontend and API share one origin. Use the Vite development server only while editing the frontend.

```sh
npm run build
npm run start
npm run test:pilot
node --env-file-if-exists=.env scripts/check-providers.cjs
```

`GET /api/local-ready` checks writable local storage and runs the Python reconciliation worker with empty synthetic fixtures. It requires a named user in the local firm. `GET /api/ready` checks the warehouse separately. The provider command performs one synthetic Gemini tool call and reads the configured Gmail profile. It prints only status, with a failure exit code when either provider is unavailable. A matching Gmail profile verifies sender identity. Verify delivery and replies separately with controlled inboxes.

The pilot smoke command also runs a loopback HTTPS gateway with a temporary OpenSSL certificate. It tests the built UI, scoped upload link, staff import through TLS, and reconciliation after restarting the backend. Set `OPENSSL_PATH` if OpenSSL is installed outside your system path or, on Windows, outside the default Git for Windows installation.

Use the [paired pilot protocol and scorecard](docs/AGENT_EVALUATION.md#run-a-paired-pilot) to record independent CA review and compare the manual and agent workflows on the same sanitized cases.

### Back up and restore a local firm workspace

Stop the backend before taking a production backup so the case, import, and review databases represent the same point in the workflow. Use the same environment and directory overrides as the backend. Keep backup and restored directories on encrypted storage with restricted access.

```sh
node --env-file-if-exists=.env scripts/local-state.cjs backup path/to/new-backup
node scripts/local-state.cjs restore path/to/new-backup path/to/new-restored-data
```

Restore creates a new data directory and checks the file hashes and database integrity. It holds queued and uncertain sends for manual review and revokes old upload links. Point `DECISIONFORGE_DATA_DIR` at the restored directory and clear the case, import, and review directory overrides before starting a recovery instance. Confirm `restored-from.json` exists, then check an authorized client’s signed pack and import receipt. Keep mailbox credentials disabled during the drill. A failed restore can leave an incomplete destination without that receipt.

The archive contains local databases and the client registry. Back up configuration and secrets separately. Cloud data, external mailbox history, and client copies need their own controls. Pending intake expiry applies to live staged data. Committed records, signed packs, downloaded files, and older archives need their own retention schedule.

### Offboard a client from local records

When the firm's retention policy authorizes deletion, take a current offline backup and run this command on a private volume. The command removes the selected firm and client's imports, reviews, cases, correspondence, intake requests, memory, and signed packs in a new directory, then records the counts in `client-offboarding.json`.

```sh
node scripts/client-offboarding.cjs <verified-backup> <new-data-directory> <firm-id> <client-gstin>
```

Verify the receipt, remove the client from the firm’s token allowlists, and switch the local deployment to the new directory after checking that retained clients still open. The source and earlier backups remain intact. Apply the firm's deletion schedule to those copies and separately review warehouse rows, mailbox copies, and exported working papers. Other clients' restored pending emails require review and their existing upload links must be reissued, as with an ordinary restore.

## Verification

Run `npm run test:agent` for the two synthetic end-to-end agent scenarios. The [agent evaluation](docs/AGENT_EVALUATION.md) includes the observed output and the review checklist.

For the interactive demo, run `npm run build` and `npm run demo:agent`. Open the printed loopback URL in Chrome — no token or login is required (`AUTH_MODE=open`). Each run starts a fresh synthetic workspace. The Firm Close Board shows a missing statement, an internal duplicate, and an invoice that needs supplier outreach, while **Public demo. Synthetic data only. Do not upload real client records.** and **Reset demo** appear at the top. After processing the first email, select **Restart demo worker** to start a new backend process from the same local database. Run `npm run test:demo` to exercise the same walkthrough in Chrome.

```sh
npm run lint
npm run typecheck
npm run build
npm test
npm audit --audit-level=moderate
```

`npm test` runs Node and pytest suites, including mock BigQuery API calls and isolated SQLite imports. The scoped TypeScript check covers the pure route, benchmark and export modules. For browser checks, set `CHROME_PATH` to a Chromium executable and run `npm run test:browser` after the build.

To capture authenticated UI screenshots, set `DECISIONFORGE_SCREENSHOT_TOKEN` in the shell and run `npm run screenshots -- <output-dir>` while the app is running. The script defaults to localhost port 3000. Treat screenshots from a live session as confidential.

## Deployment and data operations

Set runtime environment variables before deploying to Vercel. `GET /api/health` is public liveness. Authenticated `GET /api/ready` runs a bounded, scoped BigQuery read and reports whether a Gemini key is configured. Live BigQuery read failures return an unavailable response. Vercel imports, local-import writes, and the SQLite agent/close-board workflow are disabled on serverless Vercel (a writable Node+Python server is required for the agent workflow). Vercel reviews require the Redis variables above; local reviews use SQLite.

Token auth (`AUTH_MODE=token`) is the production default (Firebase/SSO planned to replace `server/access.js`). Bearer tokens grant client-level access; `AUTH_MODE=open` is strictly for synthetic public demo data and should never be enabled on customer tenants. Revoke or rotate tokens by changing the environment and restarting or redeploying the app. The in-memory rate limit runs per instance; use an edge rate limit for deployment-wide enforcement.

The staging loader accepts the checked-in Purchase Register and GSTR-2B CSVs at all three scales. Run
`python pipeline/load_bq_data.py --project audit-fixture --dataset audit_staging --pr data/purchase_register_500.csv --gstr2b data/gstr2b_500.csv`
to verify them without cloud access. Legacy files gain stable source ordinals during migration. Legacy statements have no recipient metadata, so their recipient stays blank until you can backfill from authoritative statement metadata. They are unsuitable for financial matching before that backfill. The CI pytest suite checks all three scale pairs.

The canonical BigQuery view SQL and recipient migration are documented in [docs/DECISIONS.md](docs/DECISIONS.md). `python scripts/recreate_all_views.py` prints the view migration for review. Run migrations separately with an authorized operator and verify access before enabling customer data.

CSV and PDF exports use the active data scope. The included Noto Sans Devanagari font is distributed under its bundled SIL Open Font License. [Font source](https://github.com/google/fonts/tree/main/ofl/notosansdevanagari)

## License

FinAgent is licensed under the [MIT License](LICENSE).

### Third-party assets

Runtime frontend, font, icon, and backend packages declare the following licenses in their installed `package.json` metadata (or bundled font license files):

- **Fonts (NPM & bundled):** `@fontsource-variable/fraunces` (`OFL-1.1`), `@fontsource/ibm-plex-mono` (`OFL-1.1`), `@fontsource/ibm-plex-sans` (`OFL-1.1`), plus self-hosted `Cormorant Garamond`, `Manrope`, and `Noto Sans Devanagari` under `public/fonts/OFL-*.txt` (SIL Open Font License 1.1).
- **Icons & UI / 3D / Charts:** `material-symbols` (`Apache-2.0`), `lucide-react` (`ISC`), `react` / `react-dom` (`MIT`), `three` (`MIT`), `@react-three/fiber` (`MIT`), `@react-three/drei` (`MIT`), `recharts` (`MIT`), `lenis` (`MIT`).
- **Backend & Data Packages:** `@google-cloud/bigquery` (`Apache-2.0`), `express` (`MIT`), `cors` (`MIT`), `csv-parse` (`MIT`), `multer` (`MIT`), `pdfkit` (`MIT`).
- **Animation (`gsap`):** `gsap` (`3.15.1`) is governed by its own non-MIT custom license declared as `"Standard 'no charge' license: https://gsap.com/standard-license."` rather than an OSI open-source license; review those terms before commercial redistribution.
