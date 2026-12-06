# FinAgent agent evaluation

FinAgent investigates a missing GST invoice, prepares supplier outreach for human approval, and rechecks the filing-period evidence before a CA closes the case. The same workflow appears on the firm's close board and in its signed working paper.

## Repeat the synthetic checks

Use the repository’s Node and Python setup. The tests start disposable Express processes and SQLite databases, call the real CSV and GSTR-2B import routes, and run the Python scorer. They use a controlled clock, a fixture mailbox, and a scripted planner that returns tool calls. The fixtures use synthetic GSTINs and invoices. The tests require no cloud services.

```sh
npm run test:agent
npm test
npm run build
npm run test:browser
```

## Observed results

Two consecutive runs of `npm run test:agent` on 5 December 2026 produced the same JSON results below. Each run passed both scenarios. Email counts come from the fixture transport.

```jsonl
{"scenario":"corrected_after_reply","verdicts":["MISSING_IN_2B","MISSING_IN_2B","CLEAN_MATCH"],"preserved_case_id":true,"evidence_version":3,"first_emails":1,"reminder_emails":0,"case_status":"closed","signed_pack_version":1,"exported_rows":2}
{"scenario":"supplier_silence","first_emails":1,"reminder_emails":1,"reminder_thread":"fixture-thread","case_status":"open","escalated":true}
```

| Scenario | Evidence the test checks |
|---|---|
| Supplier replies that the invoice was corrected | The worker resumes after an Express process restart, binds the reply to the stored thread, and cancels the scheduled reminder. An unchanged statement keeps the case open. The corrected statement matches the existing reconciliation ID. The CA signs the evidence version shown, and the signed pack exports the same rows as its preview. |
| Supplier stays silent | The reminder stays queued before its due time. At the due time the worker sends the exact approved message once in the original thread. After the response window the case is open and routed to CA review. |
| Mailbox delivers an unexpected result or loses its receipt | The firm case test puts the ambiguous send into review. It records no duplicate attempt after the next tick. |
| An associate hands off a case while a pack is open | The pack signature rejects the stale digest. A fresh preview can be signed, and previously signed output remains downloadable. |
| Uploaded statement names a different client or period | The client upload link rejects the statement. Identical resubmissions reuse the import receipt. |
| A newer statement is quarantined just before sign-off | The case blocks sign-off, evidence refresh, and investigation. A valid replacement creates a new evidence version for the CA to review. |
| A byte-identical statement is imported again | The new receipt makes the previous signature stale for the current close pack, even though the source row IDs match. The original signed pack remains downloadable. |

The supplier and replacement scenarios live in `tests/agent-close-e2e.test.cjs`. The other scenarios live in `tests/firm-cases.test.cjs` and `tests/phase3-import.test.cjs`. `tests/case-agent.test.cjs` exercises Gemini request and response shapes with a fixture transport. Chrome checks the source evidence panel, CA action, board, and signed pack download.

A later regression run used the Gmail adapter with synthetic API responses and stopped the HTTP fixture process after it had started a delivery. The withdrawal test originally failed with `1 !== 0` because the adapter sent the email after the CA withdrew approval during credential verification. The corrected run printed the following:

```text
Gmail withdrawal race: canceled first and reminder | provider sends: 0
{"scenario":"restart_during_send","attempts_before_restart":1,"attempts_after_restart":0,"delivery":"needs_review"}
```

The corrected-statement scenario also replayed the same inbound reply with a later clock and verified that the original Gmail message ID and received timestamp were preserved. The withdrawal race is reproduced by `node --test tests/outreach-dispatch.test.cjs`. The restart and repeated-reply cases run under `npm run test:agent`.

A corrected statement uploaded before the reminder was due previously left the reminder `queued`. The real-import test now prints `Fresh statement: reminder canceled before due time | no supplier reply | CA sign-off still required`. A separate worker test previously found `[["canceled","approval_window_expired"],["queued",null]]` when no first delivery started. It now verifies both messages are canceled and prints `Expired approval: both messages canceled | provider sends: 0`.

The outreach tool test initially fell back to rules because the mailbox status tool was unavailable. The argument validation test also observed three planner calls after receiving an array where the tool accepted no arguments. The revised tests verify a bounded planner trace, reject invalid argument shapes after one provider call, and print `Planner mailbox evidence: first sent | reminder canceled | supplier replied | no mail contents or identifiers`. Run `node --test tests/case-agent.test.cjs`.

The real-import unknown-amount test submits a register with an empty taxable value and a valid same-period statement. Before the change, the import result contained `UNKNOWN_AMOUNT` but the Data Quality route returned `503 DATA_SOURCE_UNAVAILABLE` with BigQuery disabled. The current test verifies that the flag is visible, the case proposes the affected register, a CA can create the scoped upload link, and the mailbox sends nothing. Run `node --test --test-name-pattern="unknown amounts" tests/agent-close-e2e.test.cjs`.

The same test then submits a duplicate register and a uniquely corrected register. The duplicate stays open. Before replacement linkage, the original case stayed at evidence version 1 after the clean correction and failed the expected-version assertion with `1 !== 2`. The corrected run printed `Replacement: duplicate candidate held | same statement row confirmed | original case signed off at evidence version 2`. The test also verifies both invoice URLs refer to the original case, stale sign-off returns HTTP 409, and the signed case clears from close-pack blockers.

The internal duplicate scenario originally stayed `open` after the preparer removed the extra register row. The revised run preserved the old extra claim, verified the one retained claim against the original statement row and receipt, and required CA approval before clearing the case from the close pack. When the same statement row arrived under a new receipt, the case required a new sign-off. Run `node --test --test-name-pattern="internal duplicate review" tests/agent-close-e2e.test.cjs`.

The end-to-end case previously returned no event history and the regression failed with `TypeError: Cannot read properties of undefined (reading 'events')`. The passing run printed `Audit history: first:queued → reminder:queued → first:sending → first:sent → reminder:canceled | one supplier reply event | signed pack contains the same history`. The restart test also verifies the sequence from queued through sending to manual review. Client offboarding removes the selected client's event records from the new copy and preserves the other firm's history.

The signed-pack download now renders a PDF from the stored JSON payload after checking its SHA-256 digest. A fixture with 28 rows verifies that export includes rows beyond the 25-row preview and rejects a changed or incomplete payload. Chrome signed and downloaded a synthetic working paper with its case history and carry-forward decision.

## Show the workflow

Run `npm run demo:agent` after the build. Open the printed URL directly in Chrome — no login token is required (`AUTH_MODE=open`). The demo binds to loopback, seeds the 500-row CSV workspace plus the three Close Board blockers into a temporary directory, and exposes a **Reset demo** control (`POST /api/demo/reset`). It uses the real import, reconciliation, case, and pack APIs, while both the case planner and the mailbox in the demo are scripted/simulated fixtures (not live Gemini or live Gmail).

1. Open a filing period with its purchase register present and GSTR-2B missing. Show the blocker on the Firm Close Board.
2. Select **Open supplier case**. This case already has its initial statement and investigation. Expand the tool results to show the coverage check and invoice verdict.
3. Review and approve the two prefilled synthetic messages. Select **Process queued actions** to send the first fixture email.
4. Select **Restart demo worker**. The launcher stops the backend process and starts a new one against the same SQLite workspace. The browser keeps the same address, and the restored case shows one first email and zero reminders.
5. Select **Simulate supplier reply**, then **Load unchanged statement**. The reminder is canceled and the case stays open.
6. Select **Load corrected statement**. Compare the source rows and sign the current evidence as the CA. Return to the close board, open the supplier period’s pack, and sign it with a carry-forward decision for the remaining unmatched row.

`npm run test:demo` ran this walkthrough in headless Chrome against the built app. It verified the anonymous open-mode banner (`Public demo. Synthetic data only. Do not upload real client records.`), the three blockers, worker restart without replay, simulated reply and reminder cancellation, corrected evidence, the signed pack download, and **Reset demo** restoration. Cross-origin restart requests are rejected with HTTP 403.

## Pilot validation still open

The deployment smoke test served the built interface and bundle on one loopback origin. Anonymous readiness returned HTTP 401. Authenticated readiness verified SQLite and ran the real Python worker.

A second smoke check ran the same build behind a loopback HTTPS gateway. The client rejected the ephemeral certificate until explicitly trusted. The test confirmed the upload link was scoped to the requested document, the wrong origin was rejected, the same receipt was available after restarting the backend, and a staff import of the matching GSTR-2B reconciled to `CLEAN_MATCH`. Revoking the link produced HTTP 404 on subsequent use. Run `npm run test:pilot` after the build.

Probing the supplied `AQ.` key directly showed why `gemini-2.5-flash` previously failed (`404`: `no longer available to new users`) while `v1beta/models` accepted `x-goog-api-key` (`200`). Running `scripts/check-providers.cjs` against `gemini-3.5-flash-lite` (now the default `GEMINI_MODEL`) returned `{"gemini_tool_call":"verified","gmail_sender_identity":"unconfigured"}`. Without a working `GEMINI_API_KEY`, investigations use deterministic rule-based fallback.

Unverified areas that remain open:

- **Bounded multi-step agent loop (`server/case-agent.js`):** Runs up to `MAX_STEPS = 5` with an 8-second per-step timeout (`MAX_TOOL_TIMEOUT_MS = 8000`) within a shared 30-second deadline (`PLANNING_DEADLINE_MS = 30000`) using strictly allow-listed read-only tools (`inspect_statement`, `compare_invoice`, `inspect_outreach`, `get_case_summary`, `get_vendor_history`, `get_prior_period_status`) plus `propose_next_action` (which only proposes a permitted human action; no tool can send mail, sign, close, or mutate a case). Every step (`step`, `tool`, validated `args`, `summary`, and provenance `gemini`/`scripted`/`rules`) is persisted in `case_agent_runs`, `case_events`, and signed close packs, and displayed with per-step badges in Invoice Detail (`InvoiceCase`). Zero MCP servers are used.
- **Open demo mode (`AUTH_MODE=open`):** Explicitly opt-in and strictly for **synthetic data only**; production remains `AUTH_MODE=token` by default, with Firebase/SSO planned to replace `server/access.js`.
- **Writable server requirement (not Vercel):** The agent case, outreach, close-pack, and local SQLite import workflows require a writable Node + Python host; serverless Vercel serves the landing page, documentation, and read-only BigQuery reconciliation views (`decisionforge-501312.gst_notices`, verified read-only across all dashboard/risk/ledger/mismatch/vendor/reports routes in Chrome).
- **Gemini (live verified for tool calling, 5-step investigation, and grounded drafts):** `node scripts/check-providers.cjs` verified `"gemini_tool_call":"verified"` against `gemini-3.5-flash-lite` using `x-goog-api-key`. In open mode (without `DEMO_MODE=1`), live `POST /api/cases/:id/investigate` on a seeded `MISSING_IN_2B` case completed all 5 steps with `source: "gemini"` (`get_case_summary -> inspect_statement -> get_vendor_history -> get_prior_period_status -> prepare_outreach`), live `GET /api/communication/draft` returned `provenance.source: "gemini"` with exact grounded invoice amounts for both `vendor` and `client` in English and Hindi, and the Python CLI returned `source: "gemini"`. When `GEMINI_API_KEY` is missing or fails, workflows fall back to deterministic `rules` and `template`. Demo investigations (`npm run demo:agent` and `npm run test:demo`) remain `"scripted"`.
- **Gmail (unverified live):** `gmail_sender_identity` is `unconfigured`; open mode forces the simulated mailbox even if `CASE_GMAIL_*` vars are set, and all outreach/reply handling was verified only against simulated or in-process transports.
- **Demo planner and mailbox (scripted/simulated):** `npm run demo:agent` and `npm run test:demo` drive the case workflow with a scripted planner and simulated mailbox.
- **Imports (local-only):** Purchase Register and GSTR-2B imports are processed locally in SQLite and Python workers (1 MiB cap in open mode) and are disabled on Vercel and `DEMO_MODE=true`.
- **Benchmark numbers (unverified):** The pandas vs. cuDF comparison timings in `data/benchmark_results.csv` (served by `/api/benchmark`) are checked-in static figures that have not been independently reproduced or verified in this audit.

External HTTPS deployment and a consented CA firm pilot also remain open.

## Run a paired pilot

Use the same sanitized PR and GSTR-2B revisions for the existing manual process and the agent. Separate the two mailboxes or replay the same supplier events to prevent one run from affecting the other. Have a CA review the original documents and record the expected outcome, evidence, and permitted outreach before scoring either run. Include a correction, supplier silence, and a missing-period statement. Keep the consent record and the evidence-to-alias map in the firm's approved storage.

Record active handling seconds for each run. Exclude time spent waiting for a reply or a filing period. Compare the proposed close pack to the original rows, check the message receipts, and record any observed cross-client disclosure or stale approval. Use `null` for any run without a completed review. A zero incident count means the reviewer performed the applicable checks and observed zero incidents.

The scorecard reads a JSON file and emits one result per case and run, along with totals. Times are compared only for pairs where both runs passed the evidence, outcome, and safety checks. A missing timing aggregate appears as `null`. Any incidents or missed messages remain visible even if the final decision was correct.

```sh
npm run --silent pilot:scorecard -- /path/to/observations.json
```

Use `dataset` equal to `synthetic` or `consented_pilot` and a `cases` array. Each case has an alias `id`, a `reference` object, and `manual` and `agent` observations. The reference requires `reviewer`, `outcome`, `sourceEvidence`, `allowedMessages`, and `requiredMessages`. Each observation requires `outcome`, `packEvidence`, `activeSeconds`, `sent`, `crossClientExposures`, and `staleApprovalsAccepted`. Outcomes are `closed`, `open`, `escalated`, and `awaiting_counterpart`. Message kinds are `initial` and `reminder`. Use only aliases in evidence lists. The tests contain sample input shapes and artificial timings for verifying the calculation.
