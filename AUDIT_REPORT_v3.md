# DecisionForge Phase 6 closure audit

**Baseline** `b9048a8`, the revision covered by `AUDIT_REPORT_v2.md`. **Verification date** 28 November 2026. This report covers the Phase 6 findings and records what the local fixtures establish. No production BigQuery DML or DDL was run. The benchmark CSV was kept byte-for-byte unchanged.

## Finding status

| ID | Status | Raw before → after evidence | Changed files and remaining risk |
|---|---|---|---|
| N01 | FIXED locally | `March chooses March: false \| May before statement: queued` → `March chooses March: true \| May before statement: awaiting_counterpart`. Statement probe `return period: None \| row filing period: 2026-02` → `return period: 2026-03 \| row filing period: 2026-02`. | `server/import-store.js`, `server/import-routes.js`, `pipeline/ingest_gstr2b.py`, upload UI and regression tests. Period-less historical imports remain accessible by ID and need re-import to appear as period-verified runs. |
| N02 | FIXED locally | `saved review now resolves to: PR-EARLIER` with one failing assertion → `saved review now resolves to: PR-MARCH` and `22 passed` in identity, SQL parity and original cases. | `pipeline/risk_scorer.py`, `pipeline/bigquery_views.sql`, `server/read-contract.js`, document identity in import staging and `pipeline/test_phase6_identity.py`. A follow-up persisted three synthetic reviews in SQLite and printed `saved reviews resolve to: ['PR-MARCH', 'PR-LATER', 'b1']`. Production view execution and mapping legacy review keys are UNVERIFIED. |
| N03 | FIXED for attributable uploads | `Unknown recipient stage: 422` → `201`, then `Quality scope: local_only UNKNOWN_RECIPIENT`. Separate tenant returned 503 with no access to the fixture flag. | `server/import-routes.js`, `server/import-store.js`, `server/app.js`, `src/api.js`, dashboard and reports. Legacy BigQuery records without trustworthy ownership remain unassigned. |
| N04 / C02 | FIXED for the tested cases | `clean available ITC: [180.0, 180.0, 90.0] quarantine: []` → `clean available ITC: []` with three `INVALID_ITC` records and reasons for explicit ITC conflict, wrapper conflict, and malformed SGST. | `pipeline/ingest_gstr2b.py`, `pipeline/import_worker.py`, `server/import-routes.js`, ingestion tests. Unsupported statement sections remain explicitly quarantined or reported as skipped. |
| N05 | FIXED locally | The v2 two-page probe returned `same as either full snapshot: false`. The new route originally returned `404 \| queries: 0`, then `200 \| queries: 1 \| time: 2026-11-28T07:03:04.000Z \| total: 2`. CSV fixture serialized 107 rows with the snapshot time. | `server/export-snapshot.js`, `server/app.js`, filters, CSV/PDF helpers and pages. BigQuery execution and provider response limits remain UNVERIFIED. Requests above 5,000 returned records or 3.5 MB require narrowing. |
| N06 | FIXED locally | `N06 on reconciliation 503, false critical empty: true` → `false`; Chrome also checked invoice-exposure error copy. | Dashboard, Risk, Ledger, Vendor, Invoice Detail and API status plumbing. Empty and unavailable screens were audited separately and forced Dashboard/Risk outages were exercised in Chrome. |
| N07 | FIXED locally | Scale 500, 5,000 and 50,000 dry plans exited `2` on a header error. After the change all exited `0` and printed `No load jobs submitted`. | `pipeline/load_bq_data.py`, `pipeline/test_phase6_loader.py`, README. Tests run in CI through pytest. Legacy 2B recipient stays blank. No apply-mode cloud job was run. |
| N08 | FIXED locally | `Demo POST: 403 DEMO_READ_ONLY / 403 DEMO_READ_ONLY` → `401 AUTH_REQUIRED / 403 DEMO_READ_ONLY`. | `server/data-source.js`, `server/app.js`, localhost endpoint regression. |
| C01 | FIXED for verified local runs | After successfully completing and restarting an import, ledger/report/export originally returned `503 503 503` → `200 200 200`. The fixture asserted matching IDs and absence from another authorized client’s selected scope. Chrome printed `Local reports source appeared with one classified invoice.` | SQLite reader, worker projections, local-source API and ledger/reports UI. BigQuery and local sources are selected separately. Legacy data without a verified period requires re-import. Hosted imports remain disabled. |
| H07 | PARTIAL | The baseline pandas probe returned zero exposure for both clients sharing a vendor/invoice. The replacement returned `P2 MISSING_IN_2B HIGH 180.0` and `P1 CLEAN_MATCH NONE 0.0`. Updated compatible-wheel probe printed `Current scorer and dataframe paths agree on 505 rows.` The barrier test printed `['sync', 'clock', 'run', 'sync', 'clock']`. The full CLI printed `Benchmark unavailable: No module named 'cudf'.` | `pipeline/benchmark_cpu_vs_gpu.py`, `pipeline/validators.py`, tests. pandas and canonical classification ran. cuDF, CUDA performance, device parity and timings are UNVERIFIED. No timings published. |
| G04 / G05 | FIXED for the tested controls | Baseline browser printed `Dashboard Client accessible label: ""` and failed. Afterward Chrome printed `Dashboard Client accessible label: "Client:"` and `Risk drilldown handled keyboard Enter.`. It asserted the label scoped exposure to 50 loaded records. | `src/pages/DashboardOverview.jsx`, `src/pages/RiskAnalysis.jsx`, Chrome fixture. |
| F03 | FIXED for tested Python warnings | `Warnings contain invoice reference: True` → `False`; warning category remains. | `pipeline/ingest_gstr2b.py`, `pipeline/test_phase3_ingestion.py`. Platform request logs are outside this probe. |
| J01 | FIXED for chart setup | The v2 chart invocation printed `[ERROR] matplotlib is not installed.` The requirement test passed and the chart command printed `Done. Both charts saved successfully.` in a temporary directory. | `pipeline/requirements.txt`, `pipeline/test_benchmark_summary.py`. GitHub-hosted CI execution remains UNVERIFIED. |
| H06 | FIXED locally | Baseline local response printed `Local detail scored_at: undefined`. The restarted local test returned `Local detail scored_at: 2026-11-28T18:12:19.708Z` and verified the value stayed constant across reads. SQLite verified the nullable cloud view projection. | SQLite result metadata, SQL migration and view contract, Invoice Detail, parity tests. BigQuery migration and authoritative timestamp population are UNVERIFIED. |

## Manual steps for Abhinav

1. Back up local import/review SQLite files and any hosted review store. Re-stage legacy local imports with verified periods as needed. Old review keys are preserved. Migrate a review only if its immutable historical source can be verified.
2. In an authorized staging project, validate the recipient and timestamp schema in `pipeline/bigquery_recipient_schema.sql` and canonical views in `pipeline/bigquery_views.sql` before scheduling the production migration. Populate recipient ownership from authoritative statement metadata. Populate score timestamps only from actual scoring jobs associated with the source snapshot. Keep unknown ownership outside firm access.
3. Verify tenant-scoped export SQL and response size with staging BigQuery, then run the readiness and two-firm checks in the deployed revision. Production provider behavior is UNVERIFIED.
4. On CUDA-enabled hardware, generate recipient-aware synthetic CSVs separately and run the benchmark with a temporary `--output` path. Review stdout for canonical parity and both runtime measurements before publishing a benchmark.

## Final verification

- `npm test` passed 38 Node tests and 73 pytest cases. The separate Chrome suite passed.
- Lint, typecheck, production build and the 20-case standalone edge runner passed. The build retains its large-chunk warning.
- npm and Python requirement audits both reported zero known vulnerabilities.
- The first full run found a single outdated expectation on exact legacy loader wording. The updated test verifies both row counts and the no-load status, and the full rerun passed.
- Windows Application Control blocked native imports in the initial pandas wheel. The isolated compatible wheel ran the pandas parity test successfully. cuDF was unavailable and Docker Desktop's Linux daemon was absent. The checked-in benchmark CSV comparison against the baseline passed.

## Raw verification

The selected before/after excerpts above come from the executed regressions. The command appendix below preserves the captured outputs. Production verification was deliberately excluded. Automatic approval review rejected a batch containing a SQL migration-printer invocation because of potential DDL. Local tests were submitted separately without that invocation.

Trailing line-end whitespace was removed when embedding the logs. The Node TAP, pytest verbose and browser blocks enumerate all tests in the final automated suites.

### N01-after

`node --test tests/phase6-period.test.cjs tests/phase3-import.test.cjs`

```text
Stage: 201 staged wrong client: 404
Mapping after restart: true renamed header: false invalid upsert: 400
Committed PR: 202 awaiting_counterpart | 2B: queued → completed | restarted results: 200 CLEAN_MATCH
✔ C01 C04 staged import, scoped atomic mapping, committed rows and results survive process restart (2867.1211ms)
Upload limits: [ 413, 415, 415, 415, 400 ]
Hosted import gate: [
  [ 403, 'IMPORTS_DISABLED' ],
  [ 403, 'IMPORTS_DISABLED' ],
  [ 403, 'IMPORTS_DISABLED' ],
  [ 403, 'IMPORTS_DISABLED' ],
  [ 403, 'IMPORTS_DISABLED' ]
]
✔ E02 upload rejects oversized, invalid extension, MIME, magic and row count and disables hosted imports (643.7926ms)
TTL: 1 staged upload deleted, committed row retained
(node:12768) ExperimentalWarning: SQLite is an experimental feature and might change at any time
(Use `node --trace-warnings ...` to show where the warning was created)
✔ E02 staged row TTL removes the payload and preserves committed data (56.9496ms)
Expired job lease: claimed again, stale worker update ignored
✔ C01 expired job leases resume committed work without stale worker overwrites (36.0639ms)
Worker TTL: abandoned workbook removed, active workbook retained
✔ E02 abandoned workbook worker files are removed after TTL (12.3832ms)
✔ C01 frontend sends multipart staging and JSON commit bodies (12.0524ms)
March chooses March: true | May before statement: awaiting_counterpart
(node:22256) ExperimentalWarning: SQLite is an experimental feature and might change at any time
(Use `node --trace-warnings ...` to show where the warning was created)
✔ N01 selects matching period over newest and waits for a missing period (46.6972ms)
ℹ tests 7
ℹ suites 0
ℹ pass 7
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 3786.4841
```

### N02-after

`python -m pytest -q -p no:cacheprovider -s pipeline/test_phase6_identity.py pipeline/test_sql_parity.py pipeline/test_phase2_cases.py`

```text
saved review now resolves to: PR-MARCH
.SQLite parity: PR=485 2B=453 output=938 recipient_fixture=False
.SQLite parity: PR=485 2B=453 output=505 recipient_fixture=True
.reconciliation_risk_ranked: 25 API columns present
reconciliation_summary_by_client: 13 API columns present
data_quality_flags: 10 API columns present
vendor_compliance_summary: 10 API columns present
...................
22 passed in 0.62s
```

### N03-before

`node --test --test-name-pattern=N03 tests/phase3-import.test.cjs (before)`

```text
Unknown recipient stage: 422
✖ N03 missing recipient is quarantined and visible only to the uploading firm (571.1283ms)
ℹ tests 1
ℹ suites 0
ℹ pass 0
ℹ fail 1
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 721.1043

✖ failing tests:

test at tests\phase3-import.test.cjs:253:1
✖ N03 missing recipient is quarantined and visible only to the uploading firm (571.1283ms)
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:

  422 !== 201

      at TestContext.<anonymous> (C:\Users\abhin\Desktop\my_projects\DecisionForge\tests\phase3-import.test.cjs:262:12)
      at process.processTicksAndRejections (node:internal/process/task_queues:104:5)
      at async Test.run (node:internal/test_runner/test:1125:7)
      at async startSubtestAfterBootstrap (node:internal/test_runner/harness:358:3) {
    generatedMessage: true,
    code: 'ERR_ASSERTION',
    actual: 422,
    expected: 201,
    operator: 'strictEqual',
    diff: 'simple'
  }
```

### N03-after

`node --test --test-name-pattern=N03 tests/phase3-import.test.cjs (after)`

```text
Unknown recipient stage: 201
Quality scope: local_only UNKNOWN_RECIPIENT
✔ N03 missing recipient is quarantined and visible only to the uploading firm (1345.7179ms)
ℹ tests 1
ℹ suites 0
ℹ pass 1
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 1490.6405
```

### N04-after

`python -m pytest -q -s -p no:cacheprovider pipeline/test_phase3_ingestion.py`

```text

============================================================
GSTR-2B Ingestion Summary (JSON)
============================================================
  JSON B2B path matched : b2b
  Total invoices parsed : 2
  Invalid GSTIN (flagged): 0
  Missing required fields: 2
  Clean records          : 2
============================================================

Mixed, flat ITC: [18.0, 18.0]
.Unsupported section B2BA: 1 rows skipped
Unsupported section CDNR: 2 rows skipped

============================================================
GSTR-2B Ingestion Summary (JSON)
============================================================
  Total invoices parsed : 0
  Invalid GSTIN (flagged): 0
  Missing required fields: 0
  Clean records          : 0
============================================================

.Unsupported section B2BA: 1 rows skipped
Unsupported section CDNR: 2 rows skipped

============================================================
GSTR-2B Ingestion Summary (JSON)
============================================================
  JSON B2B path matched : b2b
  Total invoices parsed : 1
  Invalid GSTIN (flagged): 0
  Missing required fields: 1
  Clean records          : 1
============================================================

.Declared B2B totals do not reconcile with parsed rows.

============================================================
GSTR-2B Ingestion Summary (JSON)
============================================================
  JSON B2B path matched : b2b
  Total invoices parsed : 1
  Invalid GSTIN (flagged): 0
  Missing required fields: 1
  Clean records          : 1
============================================================

Declared checks: {'taxable_value': {'declared': 100.0, 'parsed': 100.0, 'difference': 0.0, 'matches': True}, 'itc_available': {'declared': 18.0, 'parsed': 17.0, 'difference': -1.0, 'matches': False}, 'row_count': {'declared': 1.0, 'parsed': 1, 'difference': 0.0, 'matches': True}}

============================================================
GSTR-2B Ingestion Summary (JSON)
============================================================
  JSON B2B path matched : b2b
  Total invoices parsed : 1
  Invalid GSTIN (flagged): 0
  Missing required fields: 1
  Clean records          : 1
============================================================

.Unsupported section CDNR: 2 rows skipped

============================================================
GSTR-2B Ingestion Summary (Excel)
============================================================
  Total invoices parsed : 5
  Invalid GSTIN (flagged): 0
  Missing required fields: 0
  Clean records          : 5
============================================================

Excel True False Yes No 150: [18.0, 0.0, 18.0, 0.0, 150.0] | totals: matched | ['Unsupported section CDNR: 2 rows skipped']
.Blank Excel header: [('AUD', '27AAAAA0000A1Z5', 180.0)]
...
============================================================
GSTR-2B Ingestion Summary (JSON)
============================================================
  JSON B2B path matched : b2b
  Total invoices parsed : 3
  Invalid GSTIN (flagged): 3
  Missing required fields: 0
  Clean records          : 0
============================================================

clean available ITC: [] quarantine: [('INVALID_ITC', 'Explicit ITC amount contradicts reported eligibility and tax components.'), ('INVALID_ITC', 'Contradictory eligibility flags in the item wrapper.'), ('INVALID_ITC', 'Malformed SGST component.')]
.
9 passed in 0.76s
```

### N05-before

`node --test tests/phase6-export.test.cjs (before)`

```text
Snapshot: 404 | queries: 0 | time: undefined | total: undefined
✖ N05 export uses one query snapshot with time and a verified total (311.5341ms)
ℹ tests 1
ℹ suites 0
ℹ pass 0
ℹ fail 1
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 653.8443

✖ failing tests:

test at tests\phase6-export.test.cjs:7:1
✖ N05 export uses one query snapshot with time and a verified total (311.5341ms)
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:

  404 !== 200

      at TestContext.<anonymous> (C:\Users\abhin\Desktop\my_projects\DecisionForge\tests\phase6-export.test.cjs:24:10)
      at process.processTicksAndRejections (node:internal/process/task_queues:104:5)
      at async Test.run (node:internal/test_runner/test:1125:7)
      at async startSubtestAfterBootstrap (node:internal/test_runner/harness:358:3) {
    generatedMessage: true,
    code: 'ERR_ASSERTION',
    actual: 404,
    expected: 200,
    operator: 'strictEqual',
    diff: 'simple'
  }
```

### N05-after

`node --test tests/phase6-export.test.cjs tests/phase5-exports.test.cjs`

```text
Hash routes: #/ledger #/invoice/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
CSV: 107 rows | snapshot time: 2026-11-28T08:00:00.000Z | escaped: "'+A\nहिन्दी \"कंपनी\""
PDF: Client ITC exposure | Mismatch records | Vendor filing compliance | Data quality flags | FontFile2 + ToUnicode + ActualText | 11 clients and 13 filing periods
✔ G03 hash routes round-trip screen and reconciliation identity (3.3046ms)
✔ H08 exports the captured snapshot with BOM, formula escaping and no mislabeled snapshots (11.7313ms)
✔ H08 PDF embeds the font and report types preserve distinct data (216.0447ms)
Snapshot: 200 | queries: 1 | time: 2026-11-28T07:03:04.000Z | total: 2
✔ N05 export uses one query snapshot with time and a verified total (152.7647ms)
ℹ tests 4
ℹ suites 0
ℹ pass 4
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 314.2492
```

### N06-before

`npm run test:browser (before)`

```text

> decisionforge@1.0.0 test:browser
> node --test tests/browser/phase5.test.cjs

Browser ledger pages [[25,0],[25,25]] stale fetch canceled true
Browser review empty scope retains the client picker and resets to case 1
Browser invoice hash survived reload and Back. Clipboard reported rejection, then success after resolution.
Browser dialog closed on Escape, restored focus, and used contrast 4.55 hover 5.31
N06 on reconciliation 503, false critical empty: true
✖ G01–G04 H08 browser scoping, pagination, hash history, dialog, clipboard and real exports (3442.5376ms)
ℹ tests 1
ℹ suites 0
ℹ pass 0
ℹ fail 1
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 3905.3899

✖ failing tests:

test at tests\browser\phase5.test.cjs:25:1
✖ G01–G04 H08 browser scoping, pagination, hash history, dialog, clipboard and real exports (3442.5376ms)
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:

  true !== false

      at TestContext.<anonymous> (C:\Users\abhin\Desktop\my_projects\DecisionForge\tests\browser\phase5.test.cjs:211:10)
      at async Test.run (node:internal/test_runner/test:1125:7)
      at async startSubtestAfterBootstrap (node:internal/test_runner/harness:358:3) {
    generatedMessage: true,
    code: 'ERR_ASSERTION',
    actual: true,
    expected: false,
    operator: 'strictEqual',
    diff: 'simple'
  }
```

### N06-after

`npm run test:browser (after)`

```text

> decisionforge@1.0.0 test:browser
> node --test tests/browser/phase5.test.cjs

Browser ledger pages [[25,0],[25,25]] stale fetch canceled true
Browser review empty scope retains the client picker and resets to case 1
Browser invoice hash survived reload and Back. Clipboard reported rejection, then success after resolution.
Browser dialog closed on Escape, restored focus, and used contrast 4.55 hover 5.31
N06 on reconciliation 503, false critical empty: false
Browser Chrome downloads: 12719 CSV bytes, 7667 PDF bytes and embedded font
✔ G01–G04 H08 browser scoping, pagination, hash history, dialog, clipboard and real exports (3045.8414ms)
ℹ tests 1
ℹ suites 0
ℹ pass 1
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 3317.7843
```

### N07-after

`python -m pytest -q -s -p no:cacheprovider pipeline/test_phase6_loader.py`

```text
500: exit 0 purchase_register_raw: 485 CSV rows validated.
gstr2b_raw: 453 CSV rows validated.
Validated both CSV files. No load jobs submitted.
.5000: exit 0 purchase_register_raw: 4956 CSV rows validated.
gstr2b_raw: 4516 CSV rows validated.
Validated both CSV files. No load jobs submitted.
.50000: exit 0 purchase_register_raw: 49519 CSV rows validated.
gstr2b_raw: 44914 CSV rows validated.
Validated both CSV files. No load jobs submitted.
..
4 passed in 0.52s
```

### N08-before

`node --test --test-name-pattern=N08 tests/phase6-export.test.cjs (before)`

```text
Demo POST: 403 DEMO_READ_ONLY / 403 DEMO_READ_ONLY
✖ N08 authenticates anonymous demo posts before read-only rejection (297.5181ms)
ℹ tests 1
ℹ suites 0
ℹ pass 0
ℹ fail 1
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 620.8308

✖ failing tests:

test at tests\phase6-export.test.cjs:30:1
✖ N08 authenticates anonymous demo posts before read-only rejection (297.5181ms)
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:

  403 !== 401

      at TestContext.<anonymous> (C:\Users\abhin\Desktop\my_projects\DecisionForge\tests\phase6-export.test.cjs:42:10)
      at process.processTicksAndRejections (node:internal/process/task_queues:104:5)
      at async Test.run (node:internal/test_runner/test:1125:7)
      at async startSubtestAfterBootstrap (node:internal/test_runner/harness:358:3) {
    generatedMessage: true,
    code: 'ERR_ASSERTION',
    actual: 403,
    expected: 401,
    operator: 'strictEqual',
    diff: 'simple'
  }
```

### N08-after

`node --test --test-name-pattern=N08 tests/phase6-export.test.cjs (after)`

```text
Demo POST: 401 AUTH_REQUIRED / 403 DEMO_READ_ONLY
✔ N08 authenticates anonymous demo posts before read-only rejection (212.8204ms)
ℹ tests 1
ℹ suites 0
ℹ pass 1
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 591.5382
```

### C01-before

`node --test --test-name-pattern="staged import" tests/phase3-import.test.cjs (before)`

```text
Stage: 201 staged wrong client: 404
Mapping after restart: true renamed header: false invalid upsert: 400
Committed PR: 202 awaiting_counterpart | 2B: queued → completed | restarted results: 200 CLEAN_MATCH
Imported locally ledger/report/export: 503 503 503
✖ C01 C04 staged import, scoped atomic mapping, committed rows and results survive process restart (2229.1461ms)
ℹ tests 1
ℹ suites 0
ℹ pass 0
ℹ fail 1
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 2339.8487

✖ failing tests:

test at tests\phase3-import.test.cjs:78:1
✖ C01 C04 staged import, scoped atomic mapping, committed rows and results survive process restart (2229.1461ms)
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:

  503 !== 200

      at TestContext.<anonymous> (C:\Users\abhin\Desktop\my_projects\DecisionForge\tests\phase3-import.test.cjs:144:12)
      at process.processTicksAndRejections (node:internal/process/task_queues:104:5)
      at async Test.run (node:internal/test_runner/test:1125:7)
      at async startSubtestAfterBootstrap (node:internal/test_runner/harness:358:3) {
    generatedMessage: true,
    code: 'ERR_ASSERTION',
    actual: 503,
    expected: 200,
    operator: 'strictEqual',
    diff: 'simple'
  }
```

### C01-after

`node --test --test-name-pattern="staged import" tests/phase3-import.test.cjs (after)`

```text
Stage: 201 staged wrong client: 404
Mapping after restart: true renamed header: false invalid upsert: 400
Committed PR: 202 awaiting_counterpart | 2B: queued → completed | restarted results: 200 CLEAN_MATCH
Imported locally ledger/report/export: 200 200 200
✔ C01 C04 staged import, scoped atomic mapping, committed rows and results survive process restart (2802.414ms)
ℹ tests 1
ℹ suites 0
ℹ pass 1
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 2900.5683
```

### H07-differential

`python - with baseline git show source and the current pandas implementation on two recipient fixtures`

```text
Before benchmark exposures: [{'client_gstin': '19CCCCC2222C1Z7', 'itc_at_risk': 0}, {'client_gstin': '29BBBBB1111B2Z6', 'itc_at_risk': 0}]
After benchmark details: [{'invoice_id': 'P2', 'gstr2b_id': '', 'mismatch_type': 'MISSING_IN_2B', 'flag_type': '', 'risk_label': 'HIGH', 'itc_at_risk': 180.0}, {'invoice_id': 'P1', 'gstr2b_id': 'B1', 'mismatch_type': 'CLEAN_MATCH', 'flag_type': '', 'risk_label': 'NONE', 'itc_at_risk': 0.0}]
```

### H07-after

`python -m pytest -q -s -rs -p no:cacheprovider pipeline/test_benchmark_summary.py (original wheel)`

```text
...sMeasurement: ['sync', 'clock', 'run', 'sync', 'clock']
.
=========================== short test summary info ===========================
SKIPPED [1] pipeline\test_benchmark_summary.py:49: DLL load failed while importing _common: An Application Control policy has blocked this file.
4 passed, 1 skipped in 50.83s
```

### H07-compatible-wheel

`python -m pytest -q -s -p no:cacheprovider pipeline/test_benchmark_summary.py (pandas 2.2.3)`

```text
...Generating synthetic datasets with base count = 500 (Seed: 42)...
Generation complete!
  - Purchase Register: 485 rows written to data/purchase_register_500.csv
  - GSTR-2B: 453 rows written to data/gstr2b_500.csv
Current scorer and dataframe paths agree on 505 rows.
.Measurement: ['sync', 'clock', 'run', 'sync', 'clock']
.
5 passed in 0.47s
```

### small-browser-before

`npm run test:browser (before smaller fixes)`

```text

> decisionforge@1.0.0 test:browser
> node --test tests/browser/phase5.test.cjs

Browser ledger pages [[25,0],[25,25]] stale fetch canceled true
Browser review empty scope retains the client picker and resets to case 1
Browser invoice hash survived reload and Back. Clipboard reported rejection, then success after resolution.
Browser dialog closed on Escape, restored focus, and used contrast 4.55 hover 5.31
Dashboard Client accessible label: ""
✖ G01–G04 H08 browser scoping, pagination, hash history, dialog, clipboard and real exports (3725.5538ms)
ℹ tests 1
ℹ suites 0
ℹ pass 0
ℹ fail 1
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 4102.7503

✖ failing tests:

test at tests\browser\phase5.test.cjs:25:1
✖ G01–G04 H08 browser scoping, pagination, hash history, dialog, clipboard and real exports (3725.5538ms)
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:

  '' !== 'Client'

      at TestContext.<anonymous> (C:\Users\abhin\Desktop\my_projects\DecisionForge\tests\browser\phase5.test.cjs:210:10)
      at async Test.run (node:internal/test_runner/test:1125:7)
      at async startSubtestAfterBootstrap (node:internal/test_runner/harness:358:3) {
    generatedMessage: true,
    code: 'ERR_ASSERTION',
    actual: '',
    expected: 'Client',
    operator: 'strictEqual',
    diff: 'simple'
  }
```

### score-before

`node --test --test-name-pattern="staged import" tests/phase3-import.test.cjs (missing scored_at)`

```text
Stage: 201 staged wrong client: 404
Mapping after restart: true renamed header: false invalid upsert: 400
Committed PR: 202 awaiting_counterpart | 2B: queued → completed | restarted results: 200 CLEAN_MATCH
Imported locally ledger/report/export: 200 200 200
Local detail scored_at: undefined
✖ C01 C04 staged import, scoped atomic mapping, committed rows and results survive process restart (2667.4025ms)
ℹ tests 1
ℹ suites 0
ℹ pass 0
ℹ fail 1
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 2802.967

✖ failing tests:

test at tests\phase3-import.test.cjs:78:1
✖ C01 C04 staged import, scoped atomic mapping, committed rows and results survive process restart (2667.4025ms)
  AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value:

    assert.ok(Number.isFinite(Date.parse(detail.body.scored_at)))

      at TestContext.<anonymous> (C:\Users\abhin\Desktop\my_projects\DecisionForge\tests\phase3-import.test.cjs:157:12)
      at process.processTicksAndRejections (node:internal/process/task_queues:104:5)
      at async Test.run (node:internal/test_runner/test:1125:7)
      at async startSubtestAfterBootstrap (node:internal/test_runner/harness:358:3) {
    generatedMessage: true,
    code: 'ERR_ASSERTION',
    actual: false,
    expected: true,
    operator: '==',
    diff: 'simple'
  }
```

### full-suite-first-run

`npm test (first full run, outdated exact loader expectation)`

```text

> decisionforge@1.0.0 test
> node --test tests/*.test.cjs && python -m pytest -q

[/api/clients] BQ failed:
[reconciliation] BigQuery read failed:
[/api/data-quality] BQ failed:
[/api/analytics/risk-by-client] BQ failed:
[/api/analytics/trend] BQ failed:
[/api/vendor-summary] BQ failed:
[reconciliation/detail] Record lookup failed.
[communication/draft] Record lookup failed.
[["/clients",503,"DATA_SOURCE_UNAVAILABLE"],["/reconciliation",503,"DATA_SOURCE_UNAVAILABLE"],["/data-quality",503,"DATA_SOURCE_UNAVAILABLE"],["/analytics/risk-by-client",503,"DATA_SOURCE_UNAVAILABLE"],["/analytics/trend",503,"DATA_SOURCE_UNAVAILABLE"],["/vendor-summary",503,"DATA_SOURCE_UNAVAILABLE"],["/reconciliation/detail?reconciliation_id=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",503,"DATA_SOURCE_UNAVAILABLE"],["/communication/draft?reconciliation_id=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&draft_type=vendor",503,"DATA_SOURCE_UNAVAILABLE"]]
✔ ../server.js returns typed 503s when BigQuery fails (252.7323ms)
/clients 200 demo
/reconciliation 200 demo
/data-quality 200 demo
/benchmark 200 demo
/health 200 demo
✔ ../server.js tags demo results without querying BigQuery (38.7558ms)
[/api/clients] BQ failed:
[reconciliation] BigQuery read failed:
[/api/data-quality] BQ failed:
[/api/analytics/risk-by-client] BQ failed:
[/api/analytics/trend] BQ failed:
[/api/vendor-summary] BQ failed:
[reconciliation/detail] Record lookup failed.
[communication/draft] Record lookup failed.
[["/clients",503,"DATA_SOURCE_UNAVAILABLE"],["/reconciliation",503,"DATA_SOURCE_UNAVAILABLE"],["/data-quality",503,"DATA_SOURCE_UNAVAILABLE"],["/analytics/risk-by-client",503,"DATA_SOURCE_UNAVAILABLE"],["/analytics/trend",503,"DATA_SOURCE_UNAVAILABLE"],["/vendor-summary",503,"DATA_SOURCE_UNAVAILABLE"],["/reconciliation/detail?reconciliation_id=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",503,"DATA_SOURCE_UNAVAILABLE"],["/communication/draft?reconciliation_id=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&draft_type=vendor",503,"DATA_SOURCE_UNAVAILABLE"]]
✔ ../api/index.js returns typed 503s when BigQuery fails (18.1642ms)
/clients 200 demo
/reconciliation 200 demo
/data-quality 200 demo
/benchmark 200 demo
/health 200 demo
✔ ../api/index.js tags demo results without querying BigQuery (16.5782ms)
/benchmark 200 [ 8, 2 ] unverified
[benchmark] fixture missing benchmark CSV
/benchmark missing CSV 503 BENCHMARK_UNAVAILABLE
✔ ../server.js serves only file-backed benchmarks and refuses missing CSV (20.8985ms)
/benchmark 200 [ 8, 2 ] unverified
[benchmark] fixture missing benchmark CSV
/benchmark missing CSV 503 BENCHMARK_UNAVAILABLE
✔ ../api/index.js serves only file-backed benchmarks and refuses missing CSV (16.9534ms)
✔ H01/H02 report has an empty state and gates export on available data (1.1204ms)
✔ H04/G05 dashboard omits invented periods and shows all mismatch classes in scope (0.4383ms)
✔ H05/H06 attribution needs a preparer and the browser clock is not a score date (1.7852ms)
✔ H03 benchmark only pairs measured rows and rejects legacy fallback markers (26.7435ms)
✔ E01 demo UI advertises provenance and gates exports (0.6407ms)
[gemini] template fallback reason=transport
[gemini] template fallback reason=transport
(node:3212) ExperimentalWarning: SQLite is an experimental feature and might change at any time
(Use `node --trace-warnings ...` to show where the warning was created)
[gemini] template fallback reason=transport
[gemini] template fallback reason=transport
Parity: /api/health=200 | /api/clients=200 | /api/benchmark=200 | /api/data-quality=200 | /api/analytics/risk-by-client=200 | /api/analytics/trend=200 | /api/vendor-summary=200 | /api/cache-stats=200 | /api/ready=200 | /api/reconciliation?limit=500=200 | /api/reconciliation?limit=nope=400 | /api/reconciliation?offset=-1=400 | /api/reconciliation?offset=100001=400 | /api/reconciliation?limit=1&limit=2=400 | /api/reconciliation?risk_label=wat=400 | /api/reconciliation/detail?reconciliation_id=1111111111111111111111111111111111111111111111111111111111111111=200 | /api/communication/draft?reconciliation_id=1111111111111111111111111111111111111111111111111111111111111111&lang=hi=200 | /api/reconciliation/detail?reconciliation_id=2222222222222222222222222222222222222222222222222222222222222222=200 | /api/communication/draft?reconciliation_id=2222222222222222222222222222222222222222222222222222222222222222&lang=hi=200 | /api/reconciliation/detail?reconciliation_id=0000000000000000000000000000000000000000000000000000000000000000=404 | /api/communication/draft?reconciliation_id=0000000000000000000000000000000000000000000000000000000000000000=404 | /api/reconciliation/detail?invoice_number=PHASE2-1&vendor_gstin=27AAAAA0000A1Z5=400 | /api/communication/draft?invoice_number=PHASE2-1&vendor_gstin=27AAAAA0000A1Z5=400 | POST /clients invalid=400 | POST /clients=200 | POST /save-mapping invalid=400 | POST /upload invalid=400 | POST /upload=201 | POST /save-mapping=200 | POST /ingest invalid=400 | POST /ingest missing=404 | POST /ingest=202 | GET /imports/:id=200 | GET /imports/:id/results=409 | POST /gstr2b/upload=201
Same invoice and vendor by reconciliation ID: 29BBBBB1111B2Z6 180 27AAAAA0000A1Z5 450
✔ L01 A02 shared entry route contract and distinct invoice details and drafts (836.4238ms)
Query cap: 100 | equivalent requests: 1 query | cache 256 max then expired to 0
✔ E03 validates and caps input, uses one ordered query, canonical keys, TTL and capacity (16.5377ms)
CSV fixture: {"records":[{"source_row_number":1,"invoice_number":"ONE","vendor_gstin":"27AAAAA0000A1Z5","vendor_name":"O'Brien\nand Co","invoice_date":"2024-02-29","taxable_value":100,"cgst":null,"sgst":null,"igst":null,"total_itc_claimed":null}],"issues":[["BAD-DATE","invoice_date"],["BAD-NUMBER","taxable_value"],["INFINITY","taxable_value"]]}
✔ C03 preserves valid quoted content and rejects malformed date and decimal values (11.2532ms)
Stage: 201 staged wrong client: 404
Mapping after restart: true renamed header: false invalid upsert: 400
Committed PR: 202 awaiting_counterpart | 2B: queued → completed | restarted results: 200 CLEAN_MATCH
Imported locally ledger/report/export: 200 200 200
Local detail scored_at: 2026-11-28T18:09:56.148Z
✔ C01 C04 staged import, scoped atomic mapping, committed rows and results survive process restart (2388.9916ms)
Upload limits: [ 413, 415, 415, 415, 400 ]
Hosted import gate: [
  [ 403, 'IMPORTS_DISABLED' ],
  [ 403, 'IMPORTS_DISABLED' ],
  [ 403, 'IMPORTS_DISABLED' ],
  [ 403, 'IMPORTS_DISABLED' ],
  [ 403, 'IMPORTS_DISABLED' ]
]
✔ E02 upload rejects oversized, invalid extension, MIME, magic and row count and disables hosted imports (610.0038ms)
TTL: 1 staged upload deleted, committed row retained
(node:23016) ExperimentalWarning: SQLite is an experimental feature and might change at any time
(Use `node --trace-warnings ...` to show where the warning was created)
✔ E02 staged row TTL removes the payload and preserves committed data (70.9567ms)
Expired job lease: claimed again, stale worker update ignored
✔ C01 expired job leases resume committed work without stale worker overwrites (32.1535ms)
Worker TTL: abandoned workbook removed, active workbook retained
✔ E02 abandoned workbook worker files are removed after TTL (9.0198ms)
✔ C01 frontend sends multipart staging and JSON commit bodies (4.7628ms)
Unknown recipient stage: 201
Quality scope: local_only UNKNOWN_RECIPIENT
✔ N03 missing recipient is quarantined and visible only to the uploading firm (909.067ms)
Draft after change: gemini ₹1,15,000.00 | after deletion: 404 | provider calls: 2 | fresh row lookups: 5
✔ D02 draft lookup verifies changed and deleted records before consulting cache (240.7369ms)
₹83 REJECTED
₹7 crore REJECTED
₹२३,००० REJECTED
₹2026.98 REJECTED
₹4,500.99 REJECTED
₹-4,500 REJECTED
seven crore REJECTED
दो लाख REJECTED
$5 REJECTED
−{{itc_at_risk}} REJECTED
{{itc_at_risk}}.99 REJECTED
Purchase Register ITC is {{gstr2b_amount}} REJECTED
The difference is {{invoice_number}} REJECTED
{{unknown}} REJECTED
Derived value: The difference is ₹1,10,000.00.
Cache: equivalent facts reused; changed facts, audience and language caused provider reads: 4
[gemini] template fallback reason=untrusted_output
DUPLICATE_CLAIM template Internal review extra Purchase Register entry
MISSING_IN_REGISTER template Internal review add it to the Purchase Register
✔ D01 rejects every audit fabrication, written amounts and wrong slot labels (9.292ms)
✔ D02 fact, type and language changes invalidate generated cache; template provenance survives fallback (27.2885ms)
✔ D03 isolates provider instructions and facts, strips hostile identifiers, and routes internal cases (2.9014ms)
Response: oversized rejected; stalled body timed out and aborted
[gemini] template fallback reason=provider_http status=401
✔ D03 bounds successful response bodies and the deadline covers a stalled body (47.0112ms)
✔ F03 fallback logs retain status without provider body, identifiers, amounts or key (1.4648ms)
✔ D02 web labels come from provenance and legacy disk caches are inactive (1.1914ms)
✔ F03 an empty Gemini key setting never consumes a neighboring environment variable (0.6933ms)
Anonymous health, clients, cache, ready, alias and import: 200, 401, 401, 401, 401, 401
Cross-tenant list, detail, draft, onboard, import, review write/read, cache: 403, 404, 404, 403, 403, 404, 404, 403
(node:18680) ExperimentalWarning: SQLite is an experimental feature and might change at any time
(Use `node --trace-warnings ...` to show where the warning was created)
Readiness: 200 {"status":"ready","bigquery":"ready","gemini":{"configured":true},"revision":null} | outage: 503 {"status":"unready","bigquery":"unavailable","gemini":{"configured":true},"code":"DATA_SOURCE_UNAVAILABLE"} | liveness: 200
Rate limit: 429 RATE_LIMITED Retry-After 60
After app restart: 200 escalated दस्तावेज़ जाँचें
✔ F01 F03 G03 L02 authenticate all routes, isolate tenants, persist authorized reviews and probe readiness (409.2846ms)
Hosted Redis fixture: 200 accepted | separate keys: 2
✔ G03 hosted review storage uses a scoped atomic key and fails closed when missing (24.7821ms)
Hash routes: #/ledger #/invoice/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
CSV: 107 rows | snapshot time: 2026-11-28T08:00:00.000Z | escaped: "'+A\nहिन्दी \"कंपनी\""
PDF: Client ITC exposure | Mismatch records | Vendor filing compliance | Data quality flags | FontFile2 + ToUnicode + ActualText | 11 clients and 13 filing periods
✔ G03 hash routes round-trip screen and reconciliation identity (5.3591ms)
✔ H08 exports the captured snapshot with BOM, formula escaping and no mislabeled snapshots (10.4551ms)
✔ H08 PDF embeds the font and report types preserve distinct data (358.8945ms)
HTML metadata, favicon and social image present. Design tokens match CSS.
✔ G06 metadata and design tokens match shipped assets (3.365ms)
Snapshot: 200 | queries: 1 | time: 2026-11-28T07:03:04.000Z | total: 2
✔ N05 export uses one query snapshot with time and a verified total (239.8339ms)
Demo POST: 401 AUTH_REQUIRED / 403 DEMO_READ_ONLY
✔ N08 authenticates anonymous demo posts before read-only rejection (12.4416ms)
March chooses March: true | May before statement: awaiting_counterpart
(node:15740) ExperimentalWarning: SQLite is an experimental feature and might change at any time
(Use `node --trace-warnings ...` to show where the warning was created)
✔ N01 selects matching period over newest and waits for a missing period (80.3363ms)
ℹ tests 38
ℹ suites 0
ℹ pass 38
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 4160.3566
.....................................................................F.. [ 98%]
.                                                                        [100%]
================================== FAILURES ===================================
_______________ test_synthetic_generation_and_staging_preflight _______________

tmp_path = WindowsPath('C:/Users/abhin/AppData/Local/Temp/pytest-of-abhi/pytest-20/test_synthetic_generation_and_0')

    def test_synthetic_generation_and_staging_preflight(tmp_path):
        import csv
        (tmp_path / "data").mkdir()
        generator = subprocess.run([sys.executable, "-X", "utf8", str(ROOT / "pipeline/generate_synthetic_data.py"),
                                    "--count", "37", "--seed", "7"], cwd=tmp_path, check=True, capture_output=True, text=True)
        assert "37 rows" in generator.stdout
        with (tmp_path / "data/gstr2b_37.csv").open(newline="", encoding="utf-8") as file:
            rows = list(csv.DictReader(file))
        assert rows and all(row["recipient_gstin"] and row["source_row_number"] for row in rows)
        result = subprocess.run([sys.executable, str(ROOT / "pipeline/load_bq_data.py"), "--project", "fixture",
                                 "--dataset", "fixture_staging", "--pr", "data/purchase_register_37.csv",
                                 "--gstr2b", "data/gstr2b_37.csv"],
                                cwd=tmp_path, check=True, capture_output=True, text=True)
>       assert result.stdout.strip() == "Validated both CSV headers. No load jobs submitted."
E       AssertionError: assert 'purchase_reg...bs submitted.' == 'Validated bo...bs submitted.'
E
E         + purchase_register_raw: 37 CSV rows validated.
E         + gstr2b_raw: 34 CSV rows validated.
E         - Validated both CSV headers. No load jobs submitted.
E         ?                    ^ ----
E         + Validated both CSV files. No load jobs submitted.
E         ?                    ^^^

pipeline\test_recipient_ingestion.py:104: AssertionError
=========================== short test summary info ===========================
FAILED pipeline/test_recipient_ingestion.py::test_synthetic_generation_and_staging_preflight
1 failed, 72 passed in 1.99s
exit=1
```

### final npm test

`npm test (rerun after loader test contract was updated)`

```text

> decisionforge@1.0.0 test
> node --test tests/*.test.cjs && python -m pytest -q

[/api/clients] BQ failed:
[reconciliation] BigQuery read failed:
[/api/data-quality] BQ failed:
[/api/analytics/risk-by-client] BQ failed:
[/api/analytics/trend] BQ failed:
[/api/vendor-summary] BQ failed:
[reconciliation/detail] Record lookup failed.
[communication/draft] Record lookup failed.
[["/clients",503,"DATA_SOURCE_UNAVAILABLE"],["/reconciliation",503,"DATA_SOURCE_UNAVAILABLE"],["/data-quality",503,"DATA_SOURCE_UNAVAILABLE"],["/analytics/risk-by-client",503,"DATA_SOURCE_UNAVAILABLE"],["/analytics/trend",503,"DATA_SOURCE_UNAVAILABLE"],["/vendor-summary",503,"DATA_SOURCE_UNAVAILABLE"],["/reconciliation/detail?reconciliation_id=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",503,"DATA_SOURCE_UNAVAILABLE"],["/communication/draft?reconciliation_id=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&draft_type=vendor",503,"DATA_SOURCE_UNAVAILABLE"]]
✔ ../server.js returns typed 503s when BigQuery fails (303.0507ms)
/clients 200 demo
/reconciliation 200 demo
/data-quality 200 demo
/benchmark 200 demo
/health 200 demo
✔ ../server.js tags demo results without querying BigQuery (31.4753ms)
[/api/clients] BQ failed:
[reconciliation] BigQuery read failed:
[/api/data-quality] BQ failed:
[/api/analytics/risk-by-client] BQ failed:
[/api/analytics/trend] BQ failed:
[/api/vendor-summary] BQ failed:
[reconciliation/detail] Record lookup failed.
[communication/draft] Record lookup failed.
[["/clients",503,"DATA_SOURCE_UNAVAILABLE"],["/reconciliation",503,"DATA_SOURCE_UNAVAILABLE"],["/data-quality",503,"DATA_SOURCE_UNAVAILABLE"],["/analytics/risk-by-client",503,"DATA_SOURCE_UNAVAILABLE"],["/analytics/trend",503,"DATA_SOURCE_UNAVAILABLE"],["/vendor-summary",503,"DATA_SOURCE_UNAVAILABLE"],["/reconciliation/detail?reconciliation_id=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",503,"DATA_SOURCE_UNAVAILABLE"],["/communication/draft?reconciliation_id=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&draft_type=vendor",503,"DATA_SOURCE_UNAVAILABLE"]]
✔ ../api/index.js returns typed 503s when BigQuery fails (13.7787ms)
/clients 200 demo
/reconciliation 200 demo
/data-quality 200 demo
/benchmark 200 demo
/health 200 demo
✔ ../api/index.js tags demo results without querying BigQuery (18.4702ms)
/benchmark 200 [ 8, 2 ] unverified
[benchmark] fixture missing benchmark CSV
/benchmark missing CSV 503 BENCHMARK_UNAVAILABLE
✔ ../server.js serves only file-backed benchmarks and refuses missing CSV (15.7724ms)
/benchmark 200 [ 8, 2 ] unverified
[benchmark] fixture missing benchmark CSV
/benchmark missing CSV 503 BENCHMARK_UNAVAILABLE
✔ ../api/index.js serves only file-backed benchmarks and refuses missing CSV (16.1406ms)
✔ H01/H02 report has an empty state and gates export on available data (1.8432ms)
✔ H04/G05 dashboard omits invented periods and shows all mismatch classes in scope (0.5399ms)
✔ H05/H06 attribution needs a preparer and the browser clock is not a score date (2.5416ms)
✔ H03 benchmark only pairs measured rows and rejects legacy fallback markers (20.4521ms)
✔ E01 demo UI advertises provenance and gates exports (0.7169ms)
[gemini] template fallback reason=transport
[gemini] template fallback reason=transport
(node:8808) ExperimentalWarning: SQLite is an experimental feature and might change at any time
(Use `node --trace-warnings ...` to show where the warning was created)
[gemini] template fallback reason=transport
[gemini] template fallback reason=transport
Parity: /api/health=200 | /api/clients=200 | /api/benchmark=200 | /api/data-quality=200 | /api/analytics/risk-by-client=200 | /api/analytics/trend=200 | /api/vendor-summary=200 | /api/cache-stats=200 | /api/ready=200 | /api/reconciliation?limit=500=200 | /api/reconciliation?limit=nope=400 | /api/reconciliation?offset=-1=400 | /api/reconciliation?offset=100001=400 | /api/reconciliation?limit=1&limit=2=400 | /api/reconciliation?risk_label=wat=400 | /api/reconciliation/detail?reconciliation_id=1111111111111111111111111111111111111111111111111111111111111111=200 | /api/communication/draft?reconciliation_id=1111111111111111111111111111111111111111111111111111111111111111&lang=hi=200 | /api/reconciliation/detail?reconciliation_id=2222222222222222222222222222222222222222222222222222222222222222=200 | /api/communication/draft?reconciliation_id=2222222222222222222222222222222222222222222222222222222222222222&lang=hi=200 | /api/reconciliation/detail?reconciliation_id=0000000000000000000000000000000000000000000000000000000000000000=404 | /api/communication/draft?reconciliation_id=0000000000000000000000000000000000000000000000000000000000000000=404 | /api/reconciliation/detail?invoice_number=PHASE2-1&vendor_gstin=27AAAAA0000A1Z5=400 | /api/communication/draft?invoice_number=PHASE2-1&vendor_gstin=27AAAAA0000A1Z5=400 | POST /clients invalid=400 | POST /clients=200 | POST /save-mapping invalid=400 | POST /upload invalid=400 | POST /upload=201 | POST /save-mapping=200 | POST /ingest invalid=400 | POST /ingest missing=404 | POST /ingest=202 | GET /imports/:id=200 | GET /imports/:id/results=409 | POST /gstr2b/upload=201
Same invoice and vendor by reconciliation ID: 29BBBBB1111B2Z6 180 27AAAAA0000A1Z5 450
✔ L01 A02 shared entry route contract and distinct invoice details and drafts (991.185ms)
Query cap: 100 | equivalent requests: 1 query | cache 256 max then expired to 0
✔ E03 validates and caps input, uses one ordered query, canonical keys, TTL and capacity (15.161ms)
CSV fixture: {"records":[{"source_row_number":1,"invoice_number":"ONE","vendor_gstin":"27AAAAA0000A1Z5","vendor_name":"O'Brien\nand Co","invoice_date":"2024-02-29","taxable_value":100,"cgst":null,"sgst":null,"igst":null,"total_itc_claimed":null}],"issues":[["BAD-DATE","invoice_date"],["BAD-NUMBER","taxable_value"],["INFINITY","taxable_value"]]}
✔ C03 preserves valid quoted content and rejects malformed date and decimal values (11.4417ms)
Stage: 201 staged wrong client: 404
Mapping after restart: true renamed header: false invalid upsert: 400
Committed PR: 202 awaiting_counterpart | 2B: queued → completed | restarted results: 200 CLEAN_MATCH
Imported locally ledger/report/export: 200 200 200
Local detail scored_at: 2026-11-28T18:12:19.708Z
✔ C01 C04 staged import, scoped atomic mapping, committed rows and results survive process restart (2649.5846ms)
Upload limits: [ 413, 415, 415, 415, 400 ]
Hosted import gate: [
  [ 403, 'IMPORTS_DISABLED' ],
  [ 403, 'IMPORTS_DISABLED' ],
  [ 403, 'IMPORTS_DISABLED' ],
  [ 403, 'IMPORTS_DISABLED' ],
  [ 403, 'IMPORTS_DISABLED' ]
]
✔ E02 upload rejects oversized, invalid extension, MIME, magic and row count and disables hosted imports (852.6612ms)
TTL: 1 staged upload deleted, committed row retained
(node:12524) ExperimentalWarning: SQLite is an experimental feature and might change at any time
(Use `node --trace-warnings ...` to show where the warning was created)
✔ E02 staged row TTL removes the payload and preserves committed data (71.7754ms)
Expired job lease: claimed again, stale worker update ignored
✔ C01 expired job leases resume committed work without stale worker overwrites (33.0396ms)
Worker TTL: abandoned workbook removed, active workbook retained
✔ E02 abandoned workbook worker files are removed after TTL (10.4912ms)
✔ C01 frontend sends multipart staging and JSON commit bodies (6.0782ms)
Unknown recipient stage: 201
Quality scope: local_only UNKNOWN_RECIPIENT
✔ N03 missing recipient is quarantined and visible only to the uploading firm (1107.4594ms)
Draft after change: gemini ₹1,15,000.00 | after deletion: 404 | provider calls: 2 | fresh row lookups: 5
✔ D02 draft lookup verifies changed and deleted records before consulting cache (255.0774ms)
₹83 REJECTED
₹7 crore REJECTED
₹२३,००० REJECTED
₹2026.98 REJECTED
₹4,500.99 REJECTED
₹-4,500 REJECTED
seven crore REJECTED
दो लाख REJECTED
$5 REJECTED
−{{itc_at_risk}} REJECTED
{{itc_at_risk}}.99 REJECTED
Purchase Register ITC is {{gstr2b_amount}} REJECTED
The difference is {{invoice_number}} REJECTED
{{unknown}} REJECTED
Derived value: The difference is ₹1,10,000.00.
Cache: equivalent facts reused; changed facts, audience and language caused provider reads: 4
[gemini] template fallback reason=untrusted_output
DUPLICATE_CLAIM template Internal review extra Purchase Register entry
MISSING_IN_REGISTER template Internal review add it to the Purchase Register
✔ D01 rejects every audit fabrication, written amounts and wrong slot labels (11.7468ms)
✔ D02 fact, type and language changes invalidate generated cache; template provenance survives fallback (51.8999ms)
✔ D03 isolates provider instructions and facts, strips hostile identifiers, and routes internal cases (4.1402ms)
Response: oversized rejected; stalled body timed out and aborted
[gemini] template fallback reason=provider_http status=401
✔ D03 bounds successful response bodies and the deadline covers a stalled body (44.6582ms)
✔ F03 fallback logs retain status without provider body, identifiers, amounts or key (2.7529ms)
✔ D02 web labels come from provenance and legacy disk caches are inactive (2.4566ms)
✔ F03 an empty Gemini key setting never consumes a neighboring environment variable (1.6016ms)
Anonymous health, clients, cache, ready, alias and import: 200, 401, 401, 401, 401, 401
Cross-tenant list, detail, draft, onboard, import, review write/read, cache: 403, 404, 404, 403, 403, 404, 404, 403
(node:18600) ExperimentalWarning: SQLite is an experimental feature and might change at any time
(Use `node --trace-warnings ...` to show where the warning was created)
Readiness: 200 {"status":"ready","bigquery":"ready","gemini":{"configured":true},"revision":null} | outage: 503 {"status":"unready","bigquery":"unavailable","gemini":{"configured":true},"code":"DATA_SOURCE_UNAVAILABLE"} | liveness: 200
Rate limit: 429 RATE_LIMITED Retry-After 60
After app restart: 200 escalated दस्तावेज़ जाँचें
✔ F01 F03 G03 L02 authenticate all routes, isolate tenants, persist authorized reviews and probe readiness (366.5924ms)
Hosted Redis fixture: 200 accepted | separate keys: 2
✔ G03 hosted review storage uses a scoped atomic key and fails closed when missing (23.555ms)
Hash routes: #/ledger #/invoice/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
CSV: 107 rows | snapshot time: 2026-11-28T08:00:00.000Z | escaped: "'+A\nहिन्दी \"कंपनी\""
PDF: Client ITC exposure | Mismatch records | Vendor filing compliance | Data quality flags | FontFile2 + ToUnicode + ActualText | 11 clients and 13 filing periods
✔ G03 hash routes round-trip screen and reconciliation identity (5.3445ms)
✔ H08 exports the captured snapshot with BOM, formula escaping and no mislabeled snapshots (13.3188ms)
✔ H08 PDF embeds the font and report types preserve distinct data (390.125ms)
HTML metadata, favicon and social image present. Design tokens match CSS.
✔ G06 metadata and design tokens match shipped assets (4.4791ms)
Snapshot: 200 | queries: 1 | time: 2026-11-28T07:03:04.000Z | total: 2
✔ N05 export uses one query snapshot with time and a verified total (209.6125ms)
Demo POST: 401 AUTH_REQUIRED / 403 DEMO_READ_ONLY
✔ N08 authenticates anonymous demo posts before read-only rejection (15.1864ms)
March chooses March: true | May before statement: awaiting_counterpart
(node:6940) ExperimentalWarning: SQLite is an experimental feature and might change at any time
(Use `node --trace-warnings ...` to show where the warning was created)
✔ N01 selects matching period over newest and waits for a missing period (93.8766ms)
ℹ tests 38
ℹ suites 0
ℹ pass 38
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 4895.4264
........................................................................ [ 98%]
.                                                                        [100%]
73 passed in 2.11s
```

### final Chrome

`npm run test:browser`

```text

> decisionforge@1.0.0 test:browser
> node --test tests/browser/phase5.test.cjs

Browser ledger pages [[25,0],[25,25]] stale fetch canceled true
Browser review empty scope retains the client picker and resets to case 1
Browser invoice hash survived reload and Back. Clipboard reported rejection, then success after resolution.
Browser dialog closed on Escape, restored focus, and used contrast 4.55 hover 5.31
Local reports source appeared with one classified invoice.
Dashboard Client accessible label: "Client:"
Risk drilldown handled keyboard Enter.
N06 on reconciliation 503, false critical empty: false
Browser Chrome downloads: 12719 CSV bytes, 7677 PDF bytes and embedded font
✔ G01–G04 H08 browser scoping, pagination, hash history, dialog, clipboard and real exports (3082.8901ms)
ℹ tests 1
ℹ suites 0
ℹ pass 1
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 3350.8089
```

### final Node TAP

`node --test --test-reporter=tap tests/*.test.cjs`

```text
TAP version 13
# [/api/clients] BQ failed:
# [reconciliation] BigQuery read failed:
# [/api/data-quality] BQ failed:
# [/api/analytics/risk-by-client] BQ failed:
# [/api/analytics/trend] BQ failed:
# [/api/vendor-summary] BQ failed:
# [reconciliation/detail] Record lookup failed.
# [communication/draft] Record lookup failed.
# [["/clients",503,"DATA_SOURCE_UNAVAILABLE"],["/reconciliation",503,"DATA_SOURCE_UNAVAILABLE"],["/data-quality",503,"DATA_SOURCE_UNAVAILABLE"],["/analytics/risk-by-client",503,"DATA_SOURCE_UNAVAILABLE"],["/analytics/trend",503,"DATA_SOURCE_UNAVAILABLE"],["/vendor-summary",503,"DATA_SOURCE_UNAVAILABLE"],["/reconciliation/detail?reconciliation_id=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",503,"DATA_SOURCE_UNAVAILABLE"],["/communication/draft?reconciliation_id=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&draft_type=vendor",503,"DATA_SOURCE_UNAVAILABLE"]]
# Subtest: ../server.js returns typed 503s when BigQuery fails
ok 1 - ../server.js returns typed 503s when BigQuery fails
  ---
  duration_ms: 234.26
  type: 'test'
  ...
# /clients 200 demo
# /reconciliation 200 demo
# /data-quality 200 demo
# /benchmark 200 demo
# /health 200 demo
# Subtest: ../server.js tags demo results without querying BigQuery
ok 2 - ../server.js tags demo results without querying BigQuery
  ---
  duration_ms: 34.5501
  type: 'test'
  ...
# [/api/clients] BQ failed:
# [reconciliation] BigQuery read failed:
# [/api/data-quality] BQ failed:
# [/api/analytics/risk-by-client] BQ failed:
# [/api/analytics/trend] BQ failed:
# [/api/vendor-summary] BQ failed:
# [reconciliation/detail] Record lookup failed.
# [communication/draft] Record lookup failed.
# [["/clients",503,"DATA_SOURCE_UNAVAILABLE"],["/reconciliation",503,"DATA_SOURCE_UNAVAILABLE"],["/data-quality",503,"DATA_SOURCE_UNAVAILABLE"],["/analytics/risk-by-client",503,"DATA_SOURCE_UNAVAILABLE"],["/analytics/trend",503,"DATA_SOURCE_UNAVAILABLE"],["/vendor-summary",503,"DATA_SOURCE_UNAVAILABLE"],["/reconciliation/detail?reconciliation_id=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",503,"DATA_SOURCE_UNAVAILABLE"],["/communication/draft?reconciliation_id=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&draft_type=vendor",503,"DATA_SOURCE_UNAVAILABLE"]]
# Subtest: ../api/index.js returns typed 503s when BigQuery fails
ok 3 - ../api/index.js returns typed 503s when BigQuery fails
  ---
  duration_ms: 20.329
  type: 'test'
  ...
# /clients 200 demo
# /reconciliation 200 demo
# /data-quality 200 demo
# /benchmark 200 demo
# /health 200 demo
# Subtest: ../api/index.js tags demo results without querying BigQuery
ok 4 - ../api/index.js tags demo results without querying BigQuery
  ---
  duration_ms: 15.5831
  type: 'test'
  ...
# /benchmark 200 [ 8, 2 ] unverified
# [benchmark] fixture missing benchmark CSV
# /benchmark missing CSV 503 BENCHMARK_UNAVAILABLE
# Subtest: ../server.js serves only file-backed benchmarks and refuses missing CSV
ok 5 - ../server.js serves only file-backed benchmarks and refuses missing CSV
  ---
  duration_ms: 11.4057
  type: 'test'
  ...
# /benchmark 200 [ 8, 2 ] unverified
# [benchmark] fixture missing benchmark CSV
# /benchmark missing CSV 503 BENCHMARK_UNAVAILABLE
# Subtest: ../api/index.js serves only file-backed benchmarks and refuses missing CSV
ok 6 - ../api/index.js serves only file-backed benchmarks and refuses missing CSV
  ---
  duration_ms: 14.3817
  type: 'test'
  ...
# Subtest: H01/H02 report has an empty state and gates export on available data
ok 7 - H01/H02 report has an empty state and gates export on available data
  ---
  duration_ms: 1.582
  type: 'test'
  ...
# Subtest: H04/G05 dashboard omits invented periods and shows all mismatch classes in scope
ok 8 - H04/G05 dashboard omits invented periods and shows all mismatch classes in scope
  ---
  duration_ms: 0.6161
  type: 'test'
  ...
# Subtest: H05/H06 attribution needs a preparer and the browser clock is not a score date
ok 9 - H05/H06 attribution needs a preparer and the browser clock is not a score date
  ---
  duration_ms: 2.5109
  type: 'test'
  ...
# Subtest: H03 benchmark only pairs measured rows and rejects legacy fallback markers
ok 10 - H03 benchmark only pairs measured rows and rejects legacy fallback markers
  ---
  duration_ms: 22.1637
  type: 'test'
  ...
# Subtest: E01 demo UI advertises provenance and gates exports
ok 11 - E01 demo UI advertises provenance and gates exports
  ---
  duration_ms: 0.7884
  type: 'test'
  ...
# [gemini] template fallback reason=transport
# [gemini] template fallback reason=transport
# (node:2644) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# [gemini] template fallback reason=transport
# [gemini] template fallback reason=transport
# Parity: /api/health=200 | /api/clients=200 | /api/benchmark=200 | /api/data-quality=200 | /api/analytics/risk-by-client=200 | /api/analytics/trend=200 | /api/vendor-summary=200 | /api/cache-stats=200 | /api/ready=200 | /api/reconciliation?limit=500=200 | /api/reconciliation?limit=nope=400 | /api/reconciliation?offset=-1=400 | /api/reconciliation?offset=100001=400 | /api/reconciliation?limit=1&limit=2=400 | /api/reconciliation?risk_label=wat=400 | /api/reconciliation/detail?reconciliation_id=1111111111111111111111111111111111111111111111111111111111111111=200 | /api/communication/draft?reconciliation_id=1111111111111111111111111111111111111111111111111111111111111111&lang=hi=200 | /api/reconciliation/detail?reconciliation_id=2222222222222222222222222222222222222222222222222222222222222222=200 | /api/communication/draft?reconciliation_id=2222222222222222222222222222222222222222222222222222222222222222&lang=hi=200 | /api/reconciliation/detail?reconciliation_id=0000000000000000000000000000000000000000000000000000000000000000=404 | /api/communication/draft?reconciliation_id=0000000000000000000000000000000000000000000000000000000000000000=404 | /api/reconciliation/detail?invoice_number=PHASE2-1&vendor_gstin=27AAAAA0000A1Z5=400 | /api/communication/draft?invoice_number=PHASE2-1&vendor_gstin=27AAAAA0000A1Z5=400 | POST /clients invalid=400 | POST /clients=200 | POST /save-mapping invalid=400 | POST /upload invalid=400 | POST /upload=201 | POST /save-mapping=200 | POST /ingest invalid=400 | POST /ingest missing=404 | POST /ingest=202 | GET /imports/:id=200 | GET /imports/:id/results=409 | POST /gstr2b/upload=201
# Same invoice and vendor by reconciliation ID: 29BBBBB1111B2Z6 180 27AAAAA0000A1Z5 450
# Subtest: L01 A02 shared entry route contract and distinct invoice details and drafts
ok 12 - L01 A02 shared entry route contract and distinct invoice details and drafts
  ---
  duration_ms: 745.0752
  type: 'test'
  ...
# Query cap: 100 | equivalent requests: 1 query | cache 256 max then expired to 0
# Subtest: E03 validates and caps input, uses one ordered query, canonical keys, TTL and capacity
ok 13 - E03 validates and caps input, uses one ordered query, canonical keys, TTL and capacity
  ---
  duration_ms: 12.0707
  type: 'test'
  ...
# CSV fixture: {"records":[{"source_row_number":1,"invoice_number":"ONE","vendor_gstin":"27AAAAA0000A1Z5","vendor_name":"O'Brien\\nand Co","invoice_date":"2024-02-29","taxable_value":100,"cgst":null,"sgst":null,"igst":null,"total_itc_claimed":null}],"issues":[["BAD-DATE","invoice_date"],["BAD-NUMBER","taxable_value"],["INFINITY","taxable_value"]]}
# Subtest: C03 preserves valid quoted content and rejects malformed date and decimal values
ok 14 - C03 preserves valid quoted content and rejects malformed date and decimal values
  ---
  duration_ms: 15.5848
  type: 'test'
  ...
# Stage: 201 staged wrong client: 404
# Mapping after restart: true renamed header: false invalid upsert: 400
# Committed PR: 202 awaiting_counterpart | 2B: queued → completed | restarted results: 200 CLEAN_MATCH
# Imported locally ledger/report/export: 200 200 200
# Local detail scored_at: 2026-11-28T18:12:32.371Z
# Subtest: C01 C04 staged import, scoped atomic mapping, committed rows and results survive process restart
ok 15 - C01 C04 staged import, scoped atomic mapping, committed rows and results survive process restart
  ---
  duration_ms: 1862.7773
  type: 'test'
  ...
# Upload limits: [ 413, 415, 415, 415, 400 ]
# Hosted import gate: [
#   [ 403, 'IMPORTS_DISABLED' ],
#   [ 403, 'IMPORTS_DISABLED' ],
#   [ 403, 'IMPORTS_DISABLED' ],
#   [ 403, 'IMPORTS_DISABLED' ],
#   [ 403, 'IMPORTS_DISABLED' ]
# ]
# Subtest: E02 upload rejects oversized, invalid extension, MIME, magic and row count and disables hosted imports
ok 16 - E02 upload rejects oversized, invalid extension, MIME, magic and row count and disables hosted imports
  ---
  duration_ms: 478.6301
  type: 'test'
  ...
# TTL: 1 staged upload deleted, committed row retained
# (node:22428) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# Subtest: E02 staged row TTL removes the payload and preserves committed data
ok 17 - E02 staged row TTL removes the payload and preserves committed data
  ---
  duration_ms: 35.1614
  type: 'test'
  ...
# Expired job lease: claimed again, stale worker update ignored
# Subtest: C01 expired job leases resume committed work without stale worker overwrites
ok 18 - C01 expired job leases resume committed work without stale worker overwrites
  ---
  duration_ms: 23.0128
  type: 'test'
  ...
# Worker TTL: abandoned workbook removed, active workbook retained
# Subtest: E02 abandoned workbook worker files are removed after TTL
ok 19 - E02 abandoned workbook worker files are removed after TTL
  ---
  duration_ms: 6.4589
  type: 'test'
  ...
# Subtest: C01 frontend sends multipart staging and JSON commit bodies
ok 20 - C01 frontend sends multipart staging and JSON commit bodies
  ---
  duration_ms: 5.3136
  type: 'test'
  ...
# Unknown recipient stage: 201
# Quality scope: local_only UNKNOWN_RECIPIENT
# Subtest: N03 missing recipient is quarantined and visible only to the uploading firm
ok 21 - N03 missing recipient is quarantined and visible only to the uploading firm
  ---
  duration_ms: 697.2041
  type: 'test'
  ...
# Draft after change: gemini ₹1,15,000.00 | after deletion: 404 | provider calls: 2 | fresh row lookups: 5
# Subtest: D02 draft lookup verifies changed and deleted records before consulting cache
ok 22 - D02 draft lookup verifies changed and deleted records before consulting cache
  ---
  duration_ms: 240.2708
  type: 'test'
  ...
# ₹83 REJECTED
# ₹7 crore REJECTED
# ₹२३,००० REJECTED
# ₹2026.98 REJECTED
# ₹4,500.99 REJECTED
# ₹-4,500 REJECTED
# seven crore REJECTED
# दो लाख REJECTED
# $5 REJECTED
# −{{itc_at_risk}} REJECTED
# {{itc_at_risk}}.99 REJECTED
# Purchase Register ITC is {{gstr2b_amount}} REJECTED
# The difference is {{invoice_number}} REJECTED
# {{unknown}} REJECTED
# Derived value: The difference is ₹1,10,000.00.
# Cache: equivalent facts reused; changed facts, audience and language caused provider reads: 4
# [gemini] template fallback reason=untrusted_output
# DUPLICATE_CLAIM template Internal review extra Purchase Register entry
# MISSING_IN_REGISTER template Internal review add it to the Purchase Register
# Subtest: D01 rejects every audit fabrication, written amounts and wrong slot labels
ok 23 - D01 rejects every audit fabrication, written amounts and wrong slot labels
  ---
  duration_ms: 8.5134
  type: 'test'
  ...
# Subtest: D02 fact, type and language changes invalidate generated cache; template provenance survives fallback
ok 24 - D02 fact, type and language changes invalidate generated cache; template provenance survives fallback
  ---
  duration_ms: 28.3115
  type: 'test'
  ...
# Subtest: D03 isolates provider instructions and facts, strips hostile identifiers, and routes internal cases
ok 25 - D03 isolates provider instructions and facts, strips hostile identifiers, and routes internal cases
  ---
  duration_ms: 1.6132
  type: 'test'
  ...
# Response: oversized rejected; stalled body timed out and aborted
# [gemini] template fallback reason=provider_http status=401
# Subtest: D03 bounds successful response bodies and the deadline covers a stalled body
ok 26 - D03 bounds successful response bodies and the deadline covers a stalled body
  ---
  duration_ms: 49.5691
  type: 'test'
  ...
# Subtest: F03 fallback logs retain status without provider body, identifiers, amounts or key
ok 27 - F03 fallback logs retain status without provider body, identifiers, amounts or key
  ---
  duration_ms: 1.5099
  type: 'test'
  ...
# Subtest: D02 web labels come from provenance and legacy disk caches are inactive
ok 28 - D02 web labels come from provenance and legacy disk caches are inactive
  ---
  duration_ms: 1.4916
  type: 'test'
  ...
# Subtest: F03 an empty Gemini key setting never consumes a neighboring environment variable
ok 29 - F03 an empty Gemini key setting never consumes a neighboring environment variable
  ---
  duration_ms: 1.1044
  type: 'test'
  ...
# Anonymous health, clients, cache, ready, alias and import: 200, 401, 401, 401, 401, 401
# Cross-tenant list, detail, draft, onboard, import, review write/read, cache: 403, 404, 404, 403, 403, 404, 404, 403
# (node:16432) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# Readiness: 200 {"status":"ready","bigquery":"ready","gemini":{"configured":true},"revision":null} | outage: 503 {"status":"unready","bigquery":"unavailable","gemini":{"configured":true},"code":"DATA_SOURCE_UNAVAILABLE"} | liveness: 200
# Rate limit: 429 RATE_LIMITED Retry-After 60
# After app restart: 200 escalated दस्तावेज़ जाँचें
# Subtest: F01 F03 G03 L02 authenticate all routes, isolate tenants, persist authorized reviews and probe readiness
ok 30 - F01 F03 G03 L02 authenticate all routes, isolate tenants, persist authorized reviews and probe readiness
  ---
  duration_ms: 354.1894
  type: 'test'
  ...
# Hosted Redis fixture: 200 accepted | separate keys: 2
# Subtest: G03 hosted review storage uses a scoped atomic key and fails closed when missing
ok 31 - G03 hosted review storage uses a scoped atomic key and fails closed when missing
  ---
  duration_ms: 22.3372
  type: 'test'
  ...
# Hash routes: \#/ledger \#/invoice/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
# CSV: 107 rows | snapshot time: 2026-11-28T08:00:00.000Z | escaped: "'+A\\nहिन्दी \\"कंपनी\\""
# PDF: Client ITC exposure | Mismatch records | Vendor filing compliance | Data quality flags | FontFile2 + ToUnicode + ActualText | 11 clients and 13 filing periods
# Subtest: G03 hash routes round-trip screen and reconciliation identity
ok 32 - G03 hash routes round-trip screen and reconciliation identity
  ---
  duration_ms: 6.3008
  type: 'test'
  ...
# Subtest: H08 exports the captured snapshot with BOM, formula escaping and no mislabeled snapshots
ok 33 - H08 exports the captured snapshot with BOM, formula escaping and no mislabeled snapshots
  ---
  duration_ms: 13.9449
  type: 'test'
  ...
# Subtest: H08 PDF embeds the font and report types preserve distinct data
ok 34 - H08 PDF embeds the font and report types preserve distinct data
  ---
  duration_ms: 295.5094
  type: 'test'
  ...
# HTML metadata, favicon and social image present. Design tokens match CSS.
# Subtest: G06 metadata and design tokens match shipped assets
ok 35 - G06 metadata and design tokens match shipped assets
  ---
  duration_ms: 2.8221
  type: 'test'
  ...
# Snapshot: 200 | queries: 1 | time: 2026-11-28T07:03:04.000Z | total: 2
# Subtest: N05 export uses one query snapshot with time and a verified total
ok 36 - N05 export uses one query snapshot with time and a verified total
  ---
  duration_ms: 213.6769
  type: 'test'
  ...
# Demo POST: 401 AUTH_REQUIRED / 403 DEMO_READ_ONLY
# Subtest: N08 authenticates anonymous demo posts before read-only rejection
ok 37 - N08 authenticates anonymous demo posts before read-only rejection
  ---
  duration_ms: 14.7087
  type: 'test'
  ...
# March chooses March: true | May before statement: awaiting_counterpart
# (node:16144) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# Subtest: N01 selects matching period over newest and waits for a missing period
ok 38 - N01 selects matching period over newest and waits for a missing period
  ---
  duration_ms: 49.7214
  type: 'test'
  ...
1..38
# tests 38
# suites 0
# pass 38
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 3222.7597
```

### final pytest cases

`python -m pytest -vv -p no:cacheprovider`

```text
============================= test session starts =============================
platform win32 -- Python 3.12.7, pytest-9.2.0, pluggy-1.7.0 -- C:\Program Files\Python312\python.exe
rootdir: C:\Users\abhin\Desktop\my_projects\DecisionForge
collecting ... collected 73 items

pipeline/test_benchmark_summary.py::test_benchmark_keeps_measured_values_and_marks_legacy_provenance PASSED [  1%]
pipeline/test_benchmark_summary.py::test_benchmark_rejects_missing_or_incomplete_source PASSED [  2%]
pipeline/test_benchmark_summary.py::test_benchmark_cli_sources_compile_and_share_summary_format PASSED [  4%]
pipeline/test_benchmark_summary.py::test_phase6_current_benchmark_matches_canonical_500_scale PASSED [  5%]
pipeline/test_benchmark_summary.py::test_phase6_gpu_measurement_places_barriers_on_both_sides PASSED [  6%]
pipeline/test_benchmark_summary.py::test_chart_runtime_dependency_is_declared PASSED [  8%]
pipeline/test_edge_cases.py::test_scoring_edge_case[TC-01] PASSED        [  9%]
pipeline/test_edge_cases.py::test_scoring_edge_case[TC-02] PASSED        [ 10%]
pipeline/test_edge_cases.py::test_scoring_edge_case[TC-03] PASSED        [ 12%]
pipeline/test_edge_cases.py::test_scoring_edge_case[TC-04] PASSED        [ 13%]
pipeline/test_edge_cases.py::test_scoring_edge_case[TC-05] PASSED        [ 15%]
pipeline/test_edge_cases.py::test_scoring_edge_case[TC-06] PASSED        [ 16%]
pipeline/test_edge_cases.py::test_scoring_edge_case[TC-07] PASSED        [ 17%]
pipeline/test_edge_cases.py::test_scoring_edge_case[TC-08] PASSED        [ 19%]
pipeline/test_edge_cases.py::test_scoring_edge_case[TC-09] PASSED        [ 20%]
pipeline/test_edge_cases.py::test_scoring_edge_case[TC-10] PASSED        [ 21%]
pipeline/test_edge_cases.py::test_scoring_edge_case[TC-11] PASSED        [ 23%]
pipeline/test_edge_cases.py::test_scoring_edge_case[TC-12] PASSED        [ 24%]
pipeline/test_edge_cases.py::test_scoring_edge_case[TC-13] PASSED        [ 26%]
pipeline/test_edge_cases.py::test_scoring_edge_case[TC-14] PASSED        [ 27%]
pipeline/test_edge_cases.py::test_scoring_edge_case[TC-15] PASSED        [ 28%]
pipeline/test_edge_cases.py::test_scoring_edge_case[TC-16] PASSED        [ 30%]
pipeline/test_edge_cases.py::test_scoring_edge_case[TC-17] PASSED        [ 31%]
pipeline/test_edge_cases.py::test_scoring_edge_case[TC-18] PASSED        [ 32%]
pipeline/test_edge_cases.py::test_scoring_edge_case[TC-19] PASSED        [ 34%]
pipeline/test_edge_cases.py::test_scoring_edge_case[TC-20] PASSED        [ 35%]
pipeline/test_phase2_cases.py::test_audit_case[audit-01] PASSED          [ 36%]
pipeline/test_phase2_cases.py::test_audit_case[audit-02] PASSED          [ 38%]
pipeline/test_phase2_cases.py::test_audit_case[audit-03] PASSED          [ 39%]
pipeline/test_phase2_cases.py::test_audit_case[audit-04] PASSED          [ 41%]
pipeline/test_phase2_cases.py::test_audit_case[audit-05] PASSED          [ 42%]
pipeline/test_phase2_cases.py::test_audit_case[audit-06] PASSED          [ 43%]
pipeline/test_phase2_cases.py::test_audit_case[audit-07] PASSED          [ 45%]
pipeline/test_phase2_cases.py::test_audit_case[audit-08] PASSED          [ 46%]
pipeline/test_phase2_cases.py::test_audit_case[audit-09] PASSED          [ 47%]
pipeline/test_phase2_cases.py::test_audit_case[audit-10] PASSED          [ 49%]
pipeline/test_phase2_cases.py::test_audit_case[audit-11] PASSED          [ 50%]
pipeline/test_phase2_cases.py::test_audit_case[audit-12] PASSED          [ 52%]
pipeline/test_phase2_cases.py::test_audit_case[audit-13] PASSED          [ 53%]
pipeline/test_phase2_cases.py::test_audit_case[audit-14] PASSED          [ 54%]
pipeline/test_phase2_cases.py::test_audit_case[audit-15] PASSED          [ 56%]
pipeline/test_phase2_cases.py::test_audit_case[audit-16] PASSED          [ 57%]
pipeline/test_phase2_cases.py::test_audit_case[audit-17] PASSED          [ 58%]
pipeline/test_phase2_cases.py::test_explicit_source_order_picks_first_claim_even_when_ids_sort_differently PASSED [ 60%]
pipeline/test_phase3_ingestion.py::test_mixed_eligibility_and_explicit_amount_keep_independent_totals PASSED [ 61%]
pipeline/test_phase3_ingestion.py::test_unsupported_sections_are_counted[False] PASSED [ 63%]
pipeline/test_phase3_ingestion.py::test_unsupported_sections_are_counted[True] PASSED [ 64%]
pipeline/test_phase3_ingestion.py::test_declared_section_totals_detect_differences PASSED [ 65%]
pipeline/test_phase3_ingestion.py::test_excel_eligibility_numbers_unsupported_and_total PASSED [ 67%]
pipeline/test_phase3_ingestion.py::test_blank_excel_header_does_not_shift_values PASSED [ 68%]
pipeline/test_phase3_ingestion.py::test_workbook_decompression_budget_is_checked_before_parsing PASSED [ 69%]
pipeline/test_phase3_ingestion.py::test_legacy_xls_header_positions PASSED [ 71%]
pipeline/test_phase3_ingestion.py::test_phase6_quarantines_original_180_180_90_cases PASSED [ 72%]
pipeline/test_phase3_ingestion.py::test_phase6_cli_warning_omits_invoice_reference PASSED [ 73%]
pipeline/test_phase3_ingestion.py::test_phase6_statement_summary_preserves_its_root_period PASSED [ 75%]
pipeline/test_phase6_identity.py::test_a_review_keeps_its_source_row_when_an_earlier_occurrence_arrives PASSED [ 76%]
pipeline/test_phase6_identity.py::test_persisted_score_timestamp_survives_the_ranked_view PASSED [ 78%]
pipeline/test_phase6_loader.py::test_phase6_checked_in_fixture_load_plan[500] PASSED [ 79%]
pipeline/test_phase6_loader.py::test_phase6_checked_in_fixture_load_plan[5000] PASSED [ 80%]
pipeline/test_phase6_loader.py::test_phase6_checked_in_fixture_load_plan[50000] PASSED [ 82%]
pipeline/test_phase6_loader.py::test_legacy_statement_migration_leaves_unknown_recipient_blank PASSED [ 83%]
pipeline/test_recipient_ingestion.py::test_json_roots_preserve_recipient_and_unknown_amounts[data.docdata.b2b] PASSED [ 84%]
pipeline/test_recipient_ingestion.py::test_json_roots_preserve_recipient_and_unknown_amounts[data.b2b] PASSED [ 86%]
pipeline/test_recipient_ingestion.py::test_json_roots_preserve_recipient_and_unknown_amounts[docdata.b2b] PASSED [ 87%]
pipeline/test_recipient_ingestion.py::test_json_roots_preserve_recipient_and_unknown_amounts[b2b] PASSED [ 89%]
pipeline/test_recipient_ingestion.py::test_excel_recipient_column_or_header_metadata[False] PASSED [ 90%]
pipeline/test_recipient_ingestion.py::test_excel_recipient_column_or_header_metadata[True] PASSED [ 91%]
pipeline/test_recipient_ingestion.py::test_purchase_register_preserves_blanks PASSED [ 93%]
pipeline/test_recipient_ingestion.py::test_migration_printer_and_staging_preflight_are_read_only PASSED [ 94%]
pipeline/test_recipient_ingestion.py::test_synthetic_generation_and_staging_preflight PASSED [ 95%]
pipeline/test_sql_parity.py::test_500_row_dataset_sql_parity[legacy] PASSED [ 97%]
pipeline/test_sql_parity.py::test_500_row_dataset_sql_parity[recipient-fixture] PASSED [ 98%]
pipeline/test_sql_parity.py::test_canonical_views_provide_api_columns PASSED [100%]

============================= 73 passed in 1.88s ==============================
```

### final lint

`npm run lint`

```text

> decisionforge@1.0.0 lint
> eslint .

exit=0
```

### final typecheck

`npm run typecheck`

```text

> decisionforge@1.0.0 typecheck
> tsc --noEmit -p tsconfig.json

exit=0
```

### final build

`npm run build`

```text

> decisionforge@1.0.0 build
> vite build

vite v8.4.0 building client environment for production...
transforming...
✓ 663 modules transformed.
rendering chunks...
computing gzip size...
dist/index.html                           2.18 kB │ gzip:   0.87 kB
dist/assets/index-DLrzsL0e.css           51.23 kB │ gzip:   9.63 kB
dist/assets/pdfkit.browser-CnWPHKcR.js  579.60 kB │ gzip: 232.69 kB
dist/assets/index-BTF9hDiU.js           752.12 kB │ gzip: 214.78 kB

[plugin builtin:vite-reporter]
(!) Some chunks are larger than 500 kB after minification. Consider:
- Using dynamic import() to code-split the application
- Use build.rolldownOptions.output.codeSplitting to improve chunking: https://rolldown.rs/reference/OutputOptions.codeSplitting
- Adjust chunk size limit for this warning via build.chunkSizeWarningLimit.
✓ built in 593ms
exit=0
```

### final npm audit

`npm audit --audit-level=moderate`

```text
found 0 vulnerabilities
exit=0
```

### final pip audit

`python -m pip_audit -r pipeline/requirements.txt --progress-spinner off`

```text
No known vulnerabilities found
```

### final edge CLI

`python pipeline/test_edge_cases.py`

```text

########################################################################
#  GST ITC Risk Scorer -- Edge Case Test Suite
#  Validates pipeline/risk_scorer.py against boundary conditions
########################################################################

========================================================================
  TC-01: Null taxable_value on PR side
========================================================================
  [PASS]  flag_type
          expected : 'UNKNOWN_AMOUNT'
          actual   : 'UNKNOWN_AMOUNT'
  [PASS]  mismatch_type
          expected : None
          actual   : None
  [PASS]  taxable_diff
          expected : None
          actual   : None
  [PASS]  itc_at_risk
          expected : 0
          actual   : 0.0

========================================================================
  TC-02: Null taxable_value on GSTR-2B side
========================================================================
  [PASS]  flag_type
          expected : 'UNKNOWN_AMOUNT'
          actual   : 'UNKNOWN_AMOUNT'
  [PASS]  mismatch_type
          expected : None
          actual   : None
  [PASS]  taxable_diff
          expected : None
          actual   : None
  [PASS]  itc_at_risk
          expected : 0
          actual   : 0.0

========================================================================
  TC-03: Both sides have null amounts
========================================================================
  [PASS]  flag_type
          expected : 'UNKNOWN_AMOUNT'
          actual   : 'UNKNOWN_AMOUNT'
  [PASS]  mismatch_type
          expected : None
          actual   : None
  [PASS]  taxable_diff
          expected : None
          actual   : None
  [PASS]  itc_at_risk
          expected : 0
          actual   : 0.0

========================================================================
  TC-04: Invoice match but different vendor_gstin
========================================================================
  PR row  mismatch_type : MISSING_IN_2B (expected MISSING_IN_2B)
  2B row  mismatch_type : MISSING_IN_REGISTER  (expected MISSING_IN_REGISTER)
  Note: score_invoice trusts caller's join; different vendor_gstin
        means NO structural match -- the two rows are independent.
  [PASS]  PR row -> MISSING_IN_2B
          expected : 'MISSING_IN_2B'
          actual   : 'MISSING_IN_2B'
  [PASS]  2B row -> MISSING_IN_REGISTER
          expected : 'MISSING_IN_REGISTER'
          actual   : 'MISSING_IN_REGISTER'

========================================================================
  TC-05: Filing period 2 months ahead, amounts OK
========================================================================
  month_gap     : 2 (2026-01 invoice -> 2026-03 filing)
  amounts_match : True (taxable_diff=0, tax_diff=0)
  mismatch_type : TIMING_DIFFERENCE
  risk_label    : LOW
  explanation   : Invoice INV-001 matches within tolerance, but the GSTR-2B filing period is 2026-03 and the PR invoice month is 2026-01.
  [PASS]  mismatch_type (amounts match + any gap -> TIMING_DIFFERENCE)
          expected : 'TIMING_DIFFERENCE'
          actual   : 'TIMING_DIFFERENCE'
  [PASS]  risk_label
          expected : 'LOW'
          actual   : 'LOW'
  [PASS]  itc_at_risk
          expected : 0.0
          actual   : 0.0

========================================================================
  TC-06: Filing period 6 months ahead, amounts differ
========================================================================
  month_gap     : 6 (2026-01 invoice -> 2026-07 filing)
  taxable_diff  : 5000.0  (5000 > 100)
  mismatch_type : AMOUNT_MISMATCH
  risk_label    : MEDIUM
  itc_at_risk   : 9000.0
  [PASS]  mismatch_type
          expected : 'AMOUNT_MISMATCH'
          actual   : 'AMOUNT_MISMATCH'
  [PASS]  itc_at_risk (= pr total_itc_claimed = 9000)
          expected : 9000.0
          actual   : 9000.0

========================================================================
  TC-07: Duplicate claim with dup_count = 3
========================================================================
  dup_count     : 3
  mismatch_type : DUPLICATE_CLAIM
  risk_label    : MEDIUM
  explanation   : Invoice INV-001 is occurrence 2 of 3 Purchase Register claims.
  [PASS]  mismatch_type
          expected : 'DUPLICATE_CLAIM'
          actual   : 'DUPLICATE_CLAIM'
  [PASS]  risk_label
          expected : 'MEDIUM'
          actual   : 'MEDIUM'
  [PASS]  itc_at_risk
          expected : 5000.0
          actual   : 5000.0
  [PASS]  explanation mentions count (3)
          expected : True
          actual   : True

========================================================================
  TC-08: Duplicate claim with dup_count = 10
========================================================================
  dup_count     : 10
  mismatch_type : DUPLICATE_CLAIM
  explanation   : Invoice INV-001 is occurrence 2 of 10 Purchase Register claims.
  [PASS]  mismatch_type
          expected : 'DUPLICATE_CLAIM'
          actual   : 'DUPLICATE_CLAIM'
  [PASS]  dup_count on result
          expected : 10
          actual   : 10
  [PASS]  explanation mentions count (10)
          expected : True
          actual   : True

========================================================================
  TC-09: CLEAN_MATCH at Rs.100 tolerance boundary
========================================================================
  taxable_diff  : 100.0  (exactly 100 -- boundary)
  mismatch_type : CLEAN_MATCH
  [PASS]  mismatch_type (<=100 -> CLEAN_MATCH)
          expected : 'CLEAN_MATCH'
          actual   : 'CLEAN_MATCH'
  [PASS]  itc_at_risk
          expected : 0.0
          actual   : 0.0

========================================================================
  TC-10: AMOUNT_MISMATCH at Rs.100.01 (just over boundary)
========================================================================
  taxable_diff  : 100.01  (100.01 -- just over boundary)
  mismatch_type : AMOUNT_MISMATCH
  [PASS]  mismatch_type (>100 -> AMOUNT_MISMATCH)
          expected : 'AMOUNT_MISMATCH'
          actual   : 'AMOUNT_MISMATCH'
  [PASS]  itc_at_risk
          expected : 1800.0
          actual   : 1800.0

========================================================================
  TC-11: MISSING_IN_2B itc=50000 -> HIGH (not CRITICAL)
========================================================================
  itc_at_risk   : 50000.0  (exactly 50000 -- boundary)
  risk_label    : HIGH
  [PASS]  mismatch_type
          expected : 'MISSING_IN_2B'
          actual   : 'MISSING_IN_2B'
  [PASS]  risk_label (50000 -> HIGH, not CRITICAL)
          expected : 'HIGH'
          actual   : 'HIGH'

========================================================================
  TC-12: MISSING_IN_2B itc=50001 -> CRITICAL
========================================================================
  itc_at_risk   : 50001.0  (50001 -- just above threshold)
  risk_label    : CRITICAL
  [PASS]  mismatch_type
          expected : 'MISSING_IN_2B'
          actual   : 'MISSING_IN_2B'
  [PASS]  risk_label (50001 -> CRITICAL)
          expected : 'CRITICAL'
          actual   : 'CRITICAL'

========================================================================
  TC-13: AMOUNT_MISMATCH itc=25000 -> MEDIUM (not HIGH)
========================================================================
  itc_at_risk   : 25000.0  (exactly 25000 -- boundary)
  risk_label    : MEDIUM
  [PASS]  mismatch_type
          expected : 'AMOUNT_MISMATCH'
          actual   : 'AMOUNT_MISMATCH'
  [PASS]  risk_label (25000 -> MEDIUM)
          expected : 'MEDIUM'
          actual   : 'MEDIUM'

========================================================================
  TC-14: AMOUNT_MISMATCH itc=25001 -> HIGH
========================================================================
  itc_at_risk   : 25001.0  (25001 -- just above threshold)
  risk_label    : HIGH
  [PASS]  mismatch_type
          expected : 'AMOUNT_MISMATCH'
          actual   : 'AMOUNT_MISMATCH'
  [PASS]  risk_label (25001 -> HIGH)
          expected : 'HIGH'
          actual   : 'HIGH'

========================================================================
  TC-15: Both rows None raises ValueError
========================================================================
  ValueError raised: At least one of pr_row or gstr2b_row must be non-None.
  [PASS]  ValueError raised for (None, None)
          expected : True
          actual   : True

========================================================================
  TC-16: Valid GSTIN structural format check
========================================================================
  GSTIN       : 27AAAAA0000A1Z5
  valid       : True
  error       : None
  [PASS]  valid is True
          expected : True
          actual   : True
  [PASS]  error is None
          expected : None
          actual   : None

========================================================================
  TC-17: Too-short GSTIN structural format check
========================================================================
  GSTIN       : 27AAAAA0000A
  valid       : False
  error       : GSTIN must be exactly 15 characters; got 12 ('27AAAAA0000A').
  [PASS]  valid is False
          expected : False
          actual   : False
  [PASS]  error mentions length
          expected : True
          actual   : True

========================================================================
  TC-18: GSTIN with lowercase letter normalized check
========================================================================
  GSTIN       : 27aaaaa0000a1z5
  valid       : True
  error       : None
  [PASS]  valid is True after normalization
          expected : True
          actual   : True
  [PASS]  error is None
          expected : None
          actual   : None

========================================================================
  TC-19: Integration check for malformed GSTIN handling
========================================================================
  Total results in output: 3
    Result 0: Inv=INV-GOOD, GSTIN=27AAAAA0000A1Z5, mismatch_type=AMOUNT_MISMATCH, risk_label=MEDIUM
    Result 1: Inv=INV-BAD, GSTIN=INVALID-GSTIN-SHORT, mismatch_type=None, risk_label=None
    Result 2: Inv=INV-BAD, GSTIN=INVALID-GSTIN-SHORT, mismatch_type=None, risk_label=None
  Data quality flags count: 2
  [PASS]  No crash and correct count of results
          expected : 3
          actual   : 3
  [PASS]  INV-BAD present in data_quality_flags
          expected : True
          actual   : True
    Validation error: 'Vendor GSTIN is missing or structurally invalid.'
  [PASS]  Validation error describes invalid GSTIN
          expected : True
          actual   : True
  Risk ranked results count: 1
  [PASS]  INV-BAD NOT in risk_ranked output
          expected : False
          actual   : False
  [PASS]  INV-BAD exists in total results list
          expected : True
          actual   : True

========================================================================
  TC-20: Amounts match exactly, 3-month gap -> TIMING_DIFFERENCE (not AMOUNT_MISMATCH)
========================================================================
  invoice_date  : 2025-12-10  (YYYY-MM: 2025-12)
  filing_period : 2026-03     (3 months after invoice month)
  taxable_diff  : 0.0  (exactly 0 -- identical values)
  tax_diff      : 0.0     (exactly 0 -- identical values)
  mismatch_type : TIMING_DIFFERENCE
  risk_label    : LOW
  itc_at_risk   : 0.0
  explanation   : Invoice INV-001 matches within tolerance, but the GSTR-2B filing period is 2026-03 and the PR invoice month is 2025-12.
  [PASS]  mismatch_type (amounts match + 3-month gap -> TIMING_DIFFERENCE)
          expected : 'TIMING_DIFFERENCE'
          actual   : 'TIMING_DIFFERENCE'
  [PASS]  NOT AMOUNT_MISMATCH (amounts are identical)
          expected : True
          actual   : True
  [PASS]  risk_label is LOW
          expected : 'LOW'
          actual   : 'LOW'
  [PASS]  itc_at_risk is 0 (no financial risk when amounts match)
          expected : 0.0
          actual   : 0.0
  [PASS]  taxable_diff is 0
          expected : 0.0
          actual   : 0.0
  [PASS]  explanation mentions timing/period (not amount)
          expected : True
          actual   : True

========================================================================
  RESULTS:  20 passed  |  0 failed  |  0 errors  |  20 total
========================================================================

exit=0
```

### chart-runtime

`python pipeline/generate_benchmark_charts.py --csv data/benchmark_results.csv --output <temp>/charts`

```text

Reading benchmark data from: data/benchmark_results.csv
  Scales found: [500, 5000, 50000]

Generating charts -> C:\Users\abhin\AppData\Local\Temp\df-phase6\charts/
  [saved] C:\Users\abhin\AppData\Local\Temp\df-phase6\charts\pandas_vs_cudf_time.png
  [saved] C:\Users\abhin\AppData\Local\Temp\df-phase6\charts\speedup_factor.png

Done. Both charts saved successfully.
```
