from pathlib import Path
import subprocess
import sys

import pytest

ROOT = Path(__file__).resolve().parents[1]


@pytest.mark.parametrize("scale", (500, 5000, 50000))
def test_phase6_checked_in_fixture_load_plan(scale):
    process = subprocess.run([
        sys.executable, 'pipeline/load_bq_data.py', '--project', 'audit-fixture', '--dataset', 'audit_staging',
        '--pr', f'data/purchase_register_{scale}.csv', '--gstr2b', f'data/gstr2b_{scale}.csv',
    ], cwd=ROOT, text=True, capture_output=True)
    print(f'{scale}: exit {process.returncode} {process.stdout.strip()} {process.stderr.strip()}')
    assert process.returncode == 0
    assert 'No load jobs submitted' in process.stdout


def test_legacy_statement_migration_leaves_unknown_recipient_blank():
    from pipeline.load_bq_data import B_FIELDS, normalized_rows
    migrated = list(normalized_rows(ROOT / 'data/gstr2b_500.csv', B_FIELDS))
    names = [name for name, _ in B_FIELDS]
    assert all(row[names.index('recipient_gstin')] == '' for row in migrated)
    assert [row[names.index('source_row_number')] for row in migrated][:2] == ['1', '2']
