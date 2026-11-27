import csv
import json
from collections import defaultdict
from contextlib import closing

import pytest

from pipeline.risk_scorer import identity, score_dataset
from pipeline.sqlite_views_test_support import ROOT, open_views

COMPARE = (
    "reconciliation_id", "occurrence_index", "client_gstin", "vendor_gstin", "invoice_number",
    "invoice_id", "gstr2b_id", "flag_type", "mismatch_type", "risk_label", "dup_count", "itc_at_risk",
    "taxable_diff", "tax_diff", "itc_variance", "is_credit_adjustment", "pr_adjustment_itc", "b_adjustment_itc",
)


def assert_sql_parity(purchase, statement):
    expected = {r.reconciliation_id: r for r in score_dataset(purchase, statement)}
    with closing(open_views(purchase, statement)) as db:
        actual = db.execute("SELECT * FROM reconciliation_matches").fetchall()
        assert len(actual) == len(expected)
        assert len({r["reconciliation_id"] for r in actual}) == len(actual)
        for row in actual:
            result = expected[row["reconciliation_id"]]
            for field in COMPARE:
                value = getattr(result, field)
                if isinstance(value, float):
                    # SQLite stores REAL. BigQuery NUMERIC and Python Decimal
                    # perform the comparison before rounding for display.
                    assert row[field] == pytest.approx(value, abs=1e-7), (field, result)
                else:
                    assert row[field] == value, (field, result)
        assert {r["reconciliation_id"] for r in db.execute("SELECT reconciliation_id FROM reconciliation_risk_ranked")} == {
            r.reconciliation_id for r in expected.values() if r.risk_label is not None
        }
        quality = {r["reconciliation_id"]: (r["flag_type"], r["validation_error"], r["source"])
                   for r in db.execute("SELECT * FROM data_quality_flags")}
        assert quality == {r.reconciliation_id: (r.flag_type, r.validation_error, r.gstin_source)
                           for r in expected.values() if r.flag_type}
        risk_total = db.execute("SELECT SUM(total_itc_at_risk) FROM reconciliation_summary_by_client").fetchone()[0]
        assert (risk_total or 0) == pytest.approx(sum(r.itc_at_risk for r in expected.values()))
        adjustment_count = db.execute("SELECT SUM(credit_adjustment_count) FROM reconciliation_summary_by_client").fetchone()[0]
        assert (adjustment_count or 0) == sum(r.is_credit_adjustment for r in expected.values())
    return len(actual)


def read_csv(name):
    with (ROOT / "data" / name).open(newline="", encoding="utf-8-sig") as csv_file:
        return list(csv.DictReader(csv_file))


@pytest.mark.parametrize("with_recipient_fixture", [False, True], ids=["legacy", "recipient-fixture"])
def test_500_row_dataset_sql_parity(with_recipient_fixture):
    purchase = read_csv("purchase_register_500.csv")
    statement = read_csv("gstr2b_500.csv")
    if with_recipient_fixture:
        recipients = defaultdict(set)
        for row in purchase:
            client, vendor, invoice = identity(row, "client_gstin")
            recipients[vendor, invoice].add(client)
        for row in statement:
            _, vendor, invoice = identity(row, "recipient_gstin")
            # Synthetic test enrichment only. Historical live data needs
            # recipient identity from authoritative upload metadata.
            keys = recipients[vendor, invoice]
            assert len(keys) <= 1
            row["recipient_gstin"] = next(iter(keys), "07AAAAA0000A1Z5")
    count = assert_sql_parity(purchase, statement)
    print(f"SQLite parity: PR={len(purchase)} 2B={len(statement)} output={count} recipient_fixture={with_recipient_fixture}")


def test_canonical_views_provide_api_columns():
    contract_file = ROOT / "server" / "view-contract.json"
    contract = json.loads(contract_file.read_text(encoding="utf-8"))
    with closing(open_views([], [])) as db:
        for view, required in contract.items():
            actual = {row["name"] for row in db.execute("SELECT * FROM pragma_table_info(?)", (view,))}
            assert set(required) <= actual, (view, sorted(set(required) - actual))
            print(f"{view}: {len(required)} API columns present")
