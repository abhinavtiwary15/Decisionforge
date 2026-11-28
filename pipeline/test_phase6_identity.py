from pipeline.test_phase2_cases import pr, b2b
from pipeline.test_sql_parity import assert_sql_parity
from pipeline.risk_scorer import score_dataset


def test_a_review_keeps_its_source_row_when_an_earlier_occurrence_arrives(tmp_path):
    import sqlite3

    original = pr(invoice_id='PR-MARCH', source_row_number=2)
    later = pr(invoice_id='PR-LATER', source_row_number=3)
    earlier = pr(invoice_id='PR-EARLIER', source_row_number=1)
    statement = [b2b(), b2b(gstr2b_id='B-ORPHAN')]
    old = score_dataset([original, later], statement)
    def source_key(row):
        return row.invoice_id or row.gstr2b_id
    database = tmp_path / 'review-fixture.sqlite'
    with sqlite3.connect(database) as db:
        db.execute('CREATE TABLE reviews (id TEXT PRIMARY KEY, source_id TEXT, note TEXT)')
        db.executemany('INSERT INTO reviews VALUES (?, ?, ?)', [
            (row.reconciliation_id, source_key(row), 'saved for ' + source_key(row)) for row in old
        ])
    rows = score_dataset([original, later, earlier], statement)
    by_id = {row.reconciliation_id: source_key(row) for row in rows}
    with sqlite3.connect(database) as db:
        saved_reviews = db.execute('SELECT id, source_id, note FROM reviews').fetchall()
    print('saved reviews resolve to:', [by_id.get(review_id) for review_id, _, _ in saved_reviews])
    assert all(by_id.get(review_id) == source_id for review_id, source_id, _ in saved_reviews)
    assert_sql_parity([original, later, earlier], statement)


def test_persisted_score_timestamp_survives_the_ranked_view():
    from pipeline.sqlite_views_test_support import open_views
    stamp = '2026-11-28T08:09:10.000Z'
    with open_views([pr(scored_at=stamp)], [b2b()]) as database:
        assert database.execute('SELECT scored_at FROM reconciliation_risk_ranked').fetchone()[0] == stamp
    with open_views([pr()], [b2b()]) as database:
        assert database.execute('SELECT scored_at FROM reconciliation_risk_ranked').fetchone()[0] is None
