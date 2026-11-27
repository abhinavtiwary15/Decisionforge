import pytest

from pipeline.risk_scorer import score_dataset
from pipeline.test_sql_parity import assert_sql_parity

CLIENT = "29BBBBB1111B2Z6"
OTHER = "27AAAAA0000A1Z5"
VENDOR = "07AAAAA0000A1Z5"


def pr(**changes):
    return dict(invoice_id="p1", client_gstin=CLIENT, vendor_gstin=VENDOR, invoice_number="INV-1",
                invoice_date="2026-03-10", taxable_value=1000, total_itc_claimed=180) | changes


def b2b(**changes):
    return dict(gstr2b_id="b1", recipient_gstin=CLIENT, vendor_gstin=VENDOR, invoice_number="INV-1",
                invoice_date="2026-03-10", filing_period="2026-03", taxable_value=1000, itc_available=180) | changes


@pytest.mark.parametrize("purchase,statement,expected", [
    ([pr(taxable_value=None, total_itc_claimed=None)], [b2b(taxable_value=None, itc_available=None)],
     [(None, "UNKNOWN_AMOUNT", None, 0)]),
    ([pr()], [b2b(vendor_gstin=OTHER)],
     [("MISSING_IN_2B", None, "HIGH", 180), ("MISSING_IN_REGISTER", None, "LOW", 0)]),
    ([pr(), pr(invoice_id="p2"), pr(invoice_id="p3")], [b2b()],
     [("CLEAN_MATCH", None, "NONE", 0), ("DUPLICATE_CLAIM", None, "MEDIUM", 180), ("DUPLICATE_CLAIM", None, "MEDIUM", 180)]),
    ([pr()], [b2b(filing_period="2026-09")], [("TIMING_DIFFERENCE", None, "LOW", 0)]),
    ([pr()], [b2b(taxable_value=1100)], [("CLEAN_MATCH", None, "NONE", 0)]),
    ([pr()], [b2b(taxable_value=1100.01)], [("AMOUNT_MISMATCH", None, "MEDIUM", 180)]),
    ([pr(total_itc_claimed=50000)], [], [("MISSING_IN_2B", None, "HIGH", 50000)]),
    ([pr(total_itc_claimed=50000.01)], [], [("MISSING_IN_2B", None, "CRITICAL", 50000.01)]),
    ([pr(total_itc_claimed=25000)], [b2b()], [("AMOUNT_MISMATCH", None, "MEDIUM", 25000)]),
    ([pr(total_itc_claimed=25000.01)], [b2b()], [("AMOUNT_MISMATCH", None, "HIGH", 25000.01)]),
    ([pr(taxable_value=-1000, total_itc_claimed=-180)], [], [(None, None, None, 0)]),
    ([pr(vendor_gstin=None)], [], [(None, "INVALID_GSTIN", None, 0)]),
    ([pr()], [b2b(vendor_gstin=f" {VENDOR.lower()} ", invoice_number=" inv-1 ")], [("CLEAN_MATCH", None, "NONE", 0)]),
    ([pr(), pr(invoice_id="p2", client_gstin=OTHER)], [b2b()],
     [("CLEAN_MATCH", None, "NONE", 0), ("MISSING_IN_2B", None, "HIGH", 180)]),
    ([pr()], [b2b(), b2b(gstr2b_id="b2")], [("CLEAN_MATCH", None, "NONE", 0), ("MISSING_IN_REGISTER", None, "LOW", 0)]),
    ([pr()], [b2b(filing_period=None)], [(None, "UNKNOWN_PERIOD", None, 0)]),
    ([pr(total_itc_claimed=30101)], [b2b(itc_available=30000)], [("AMOUNT_MISMATCH", None, "HIGH", 30101)]),
], ids=[f"audit-{index:02d}" for index in range(1, 18)])
def test_audit_case(purchase, statement, expected):
    results = score_dataset(purchase, statement)
    assert_sql_parity(purchase, statement)
    observed = [(r.mismatch_type, getattr(r, "flag_type", None), r.risk_label, r.itc_at_risk) for r in results]
    assert sorted(observed, key=str) == sorted(expected, key=str)
    assert len({r.reconciliation_id for r in results}) == len(results)
    if purchase and purchase[0]["total_itc_claimed"] == -180:
        assert results[0].is_credit_adjustment and results[0].pr_adjustment_itc == -180
    if purchase and purchase[0]["total_itc_claimed"] == 30101:
        assert results[0].itc_variance == 101


def test_explicit_source_order_picks_first_claim_even_when_ids_sort_differently():
    purchase = [pr(invoice_id="zzz", source_row_number=1), pr(invoice_id="aaa", source_row_number=2)]
    statement = [b2b(gstr2b_id="zzz", source_row_number=1), b2b(gstr2b_id="aaa", source_row_number=2)]
    assert_sql_parity(purchase, statement)
    canonical, extra_claim, extra_statement = score_dataset(purchase, statement)
    assert (canonical.invoice_id, canonical.gstr2b_id, canonical.mismatch_type) == ("zzz", "zzz", "CLEAN_MATCH")
    assert (extra_claim.invoice_id, extra_claim.mismatch_type, extra_claim.itc_at_risk) == ("aaa", "DUPLICATE_CLAIM", 180)
    assert (extra_statement.gstr2b_id, extra_statement.mismatch_type) == ("aaa", "MISSING_IN_REGISTER")
