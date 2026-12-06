# FinAgent for Homingo

**Agents track.** FinAgent (formerly DecisionForge) helps a CA firm take a missing GST invoice from investigation to signed resolution. The workflow checks the statement, prepares supplier outreach for approval, remembers the reply, and verifies the correction against fresh source rows. A CA approves the exact messages and signs the evidence that closes the case. When Gemini or Gmail are unavailable or unconfigured (including in the bundled demo), the workflow runs with the rule-based/scripted planner and simulated mailbox over local-only imports.

## Submission materials

- [FinAgent for Homingo pitch deck](https://chatgpt.com/space/page_4ea7431465748191adfa4e296ec299be)
- Screen recording in `artifacts/DecisionForge-Homingo-Walkthrough.mp4` in the local workspace. The captioned recording shows synthetic records, the scripted planner, simulated supplier outreach, a backend process restart, the case history, and the signed close pack.
- [Reproduction commands and test evidence](AGENT_EVALUATION.md)

## Verification status and limitations

- **Interactive demo & open mode (`AUTH_MODE=open`):** `AUTH_MODE=open` is strictly for **synthetic data only** (enforces a fixed `judge` session on `public-demo`, forces the simulated mailbox, denies `/api/cache-stats`, caps uploads at 1 MiB, and keeps `POST /api/demo/reset` rate-limited). Production deployments keep `AUTH_MODE=token` as default, with Firebase/SSO planned to replace `server/access.js`.
- **Planner & mailbox:** The case investigation agent runs a bounded max-5-step loop (8-second per-step timeout, 30-second shared deadline) using allow-listed read-only tools (`inspect_statement`, `compare_invoice`, `inspect_outreach`, `get_case_summary`, `get_vendor_history`, `get_prior_period_status`) and `propose_next_action`. It can only read and propose; humans approve every consequential action, and no MCP servers are used. In the bundled interactive demo (`npm run demo:agent` / `npm run test:demo`), the planner and mailbox are **scripted/simulated** (multi-step trace labeled `Scripted` in Invoice Detail, persisted in `case_events` and close packs). Outside the sandbox fixture, live open-mode `MISSING_IN_2B` investigation completed all 5 steps from live `gemini`.
- **Gmail live status:** Unverified (`gmail_sender_identity: "unconfigured"`). Email dispatch, threading, and reply polling have been tested only with simulated/fixture transports.
- **Writable server requirement:** The agent case workflow, local SQLite imports, close board, and close packs require a writable Node + Python server and are disabled on serverless Vercel (where Vercel serves the landing page and read-only BigQuery reconciliation screens).
- **Gemini live status:** Live Gemini verified against `gemini-3.5-flash-lite` via `x-goog-api-key` for `node scripts/check-providers.cjs` (`{"gemini_tool_call":"verified","gmail_sender_identity":"unconfigured"}`), direct `v1beta` calls, 5-step open-mode `MISSING_IN_2B` investigation in Chrome (`source: "gemini"` across all 5 steps), English/Hindi `vendor` and `client` grounded drafts (`provenance.source: "gemini"`), and Python CLI; falls back cleanly to deterministic rules and grounded templates without a key or on error.
- **BigQuery demo dataset & local seeding:** `npm run seed:demo` (and boot in open mode) ingests and scores `data/purchase_register_500.csv` and `data/gstr2b_500.csv` locally into SQLite; the hackathon demo dataset `decisionforge-501312.gst_notices` (`purchase_register_raw`: 485, `gstr2b_raw`: 453, `reconciliation_risk_ranked`: 505) is populated and verified read-only via Application Default Credentials when `BIGQUERY_PROJECT_ID` is configured.
- **Benchmark numbers:** The pandas vs. cuDF timings in `data/benchmark_results.csv` are static checked-in numbers and are unverified.

## Disclose the baseline

The pre-existing FinAgent checkout used for this work was commit `099ace7`. It already supported GSTR-2B reconciliation, risk scoring, and grounded drafts. The changes in this worktree add the agent tools and persistent cases, approval and follow-up, evidence-based CA sign-off, the firm close board, scoped client intake, and signed close packs.

Homingo asks for a public repository with README, demo video link, and short pitch deck. Confirm eligibility for the pre-existing baseline with the organizer and identify the actual submitted revision. [Homingo submission FAQ](https://hackathon.homingo.co.in/faq)
