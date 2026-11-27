# DecisionForge decisions

## Phase 1 · Data provenance

- Live reads use BigQuery. Reconciliation routes return HTTP 503 with `DATA_SOURCE_UNAVAILABLE` when the source is unavailable. A reachable table with no rows keeps its normal success response.
- Set `DEMO_MODE=true` explicitly for a read-only demo. The JSON response includes `source: "demo"`. Array endpoints return `{ source, data }` in demo mode. The React API adapter unwraps these arrays, and the app shows a demo banner and disables reports. No CSV export exists in this phase. The benchmark endpoint continues to use its CSV in demo mode.
- The existing three-column benchmark CSV has unverified provenance. A new run writes the compatible summary header with an optional `Provenance` column and marks the executed scale `pipeline-run`. Timings for other scales are preserved along with their own provenance. The scale is the actual Purchase Register row count. The frontend uses the largest available paired measurement. Benchmarks with fallback markers or without complete CPU/GPU pairs are unavailable.
- The preparer profile uses a new storage key. Re-enter a previously saved profile in Settings to avoid carrying the old placeholder identity into future reports. A name is required to save a profile. A PDF can be generated with attribution omitted when the profile is blank.
- Hide the score date until data provides a persisted timestamp. The dashboard counts all five mismatch classes and computes clean-match rate over those classes plus clean rows. Quality counts follow the selected client. Client exposure ranking shows actual amounts without applying invoice-level labels to aggregates.
- Accounting decisions concerning amount variance, document matching, quality status and exposure are reserved for the phases that change those behaviors.
