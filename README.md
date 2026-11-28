# DecisionForge

DecisionForge reconciles Purchase Register invoices with GSTR-2B, flags data-quality issues, and groups input tax credit exposure by risk. The React and Tailwind UI uses Vite. Local Express and the Vercel function share `server/app.js`. The live API uses `@google-cloud/bigquery` and the Gemini REST API. The Python pipeline handles ingestion and standalone reconciliation.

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

| Variable | Use |
|---|---|
| `DEMO_MODE` | Set to `true` for labeled fixtures. To see a demo client, include `07FTCJJ3204D7Z5` in the demo token's allowlist. Imports, exports and review writes are disabled in demo mode. |
| `BIGQUERY_PROJECT_ID`, `BIGQUERY_DATASET` | Live source project and dataset. Set both explicitly. |
| `BIGQUERY_CREDENTIALS` | One-line service account JSON for the Node SDK. Required on Vercel. Application Default Credentials work locally, including `GOOGLE_APPLICATION_CREDENTIALS` when set in the shell. |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Gemini API key and optional model override. The key goes in the provider header. Drafts identify whether Gemini or a rule-based template produced them. |
| `PORT`, `CORS_ORIGIN` | Local Node port, default 3001. Same-origin API access is the default. Set an exact origin when a trusted frontend runs separately. |
| `DECISIONFORGE_TENANT` | Tenant allowed to use local imports on this instance, default `local`. |
| `DECISIONFORGE_DATA_DIR`, `DECISIONFORGE_IMPORT_DIR`, `DECISIONFORGE_REVIEW_DIR` | Optional local data and SQLite paths. Import and review directories default to subdirectories of `data/`. Restrict access to them and include them in local backups. |
| `DECISIONFORGE_PYTHON` | Optional Python interpreter override for import workers. |
| `REVIEW_REDIS_REST_URL`, `REVIEW_REDIS_REST_TOKEN` | Optional Vercel review store. Use a dedicated, private HTTPS Redis REST service that supports JSON command arrays via POST. Select a region and retention policy suitable for client notes. |

Run these commands in separate terminals and open `http://localhost:3000`:

```sh
npm run server
npm run dev
```

Vite proxies `/api` to port 3001. Update the proxy in `vite.config.mjs` if changing the backend port. Sign in with the raw firm token. The browser retains it in the current tab's session storage until sign-out or the session ends.

## Verification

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

Set runtime environment variables before deploying to Vercel. `GET /api/health` is public liveness. Authenticated `GET /api/ready` runs a bounded, scoped BigQuery read and reports whether a Gemini key is configured. Live BigQuery read failures return an unavailable response. Vercel imports and onboarding are disabled. Vercel reviews require the Redis variables above. Local reviews use SQLite.

Firm tokens are bearer credentials with client-level access. A token holder can see the clients on its allowlist and update their review state. Shared firm tokens provide no per-person attribution, SSO, MFA, or automatic expiry. Revoke or rotate tokens by changing the environment and restarting or redeploying the app. The in-memory limit runs per instance. Use an edge rate limit for deployment-wide enforcement.

The staging loader accepts the checked-in Purchase Register and GSTR-2B CSVs at all three scales. Run
`python pipeline/load_bq_data.py --project audit-fixture --dataset audit_staging --pr data/purchase_register_500.csv --gstr2b data/gstr2b_500.csv`
to verify them without cloud access. Legacy files gain stable source ordinals during migration. Legacy statements have no recipient metadata, so their recipient stays blank until you can backfill from authoritative statement metadata. They are unsuitable for financial matching before that backfill. The CI pytest suite checks all three scale pairs.

The canonical BigQuery view SQL and recipient migration are documented in [docs/DECISIONS.md](docs/DECISIONS.md). `python scripts/recreate_all_views.py` prints the view migration for review. Run migrations separately with an authorized operator and verify access before enabling customer data.

CSV and PDF exports use the active data scope. The included Noto Sans Devanagari font is distributed under its bundled SIL Open Font License. [Font source](https://github.com/google/fonts/tree/main/ofl/notosansdevanagari)
