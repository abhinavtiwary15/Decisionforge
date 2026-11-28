from pipeline.test_phase2_cases import pr, b2b
from pipeline.test_sql_parity import assert_sql_parity
from pipeline.risk_scorer import score_dataset


def test_a_review_keeps_its_source_row_when_an_earlier_occurrence_arrives():
    original = pr(invoice_id='PR-MARCH', source_row_number=2)
    earlier = pr(invoice_id='PR-EARLIER', source_row_number=1)
    statement = b2b()
    old = score_dataset([original], [statement])[0]
    saved_reviews = {old.reconciliation_id: {'invoice_id': old.invoice_id, 'note': 'March note'}}
    rows = score_dataset([original, earlier], [statement])
    print('saved review now resolves to:', next(row.invoice_id for row in rows if row.reconciliation_id in saved_reviews))
    assert next(row.invoice_id for row in rows if row.reconciliation_id in saved_reviews) == original['invoice_id']
    assert_sql_parity([original, earlier], [statement])
