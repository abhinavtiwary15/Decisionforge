import io
import subprocess
import sys

import pytest

from pipeline.ingest_gstr2b import _B2B_PATHS, ingest_excel, ingest_json
from pipeline.ingest_purchase_register import ingest_purchase_register
from pipeline.sqlite_views_test_support import ROOT

RECIPIENT = "29BBBBB1111B2Z6"
VENDOR = "27AAAAA0000A1Z5"


@pytest.mark.parametrize("path", _B2B_PATHS, ids=lambda path: ".".join(path))
def test_json_roots_preserve_recipient_and_unknown_amounts(path):
    node = {"gstin": " " + RECIPIENT.lower(), "fp": "032026",
            "b2b": [{"ctin": VENDOR.lower(), "inv": [
                {"inum": " inv-1 ", "idt": "2026-03-10", "taxable_value": 0, "itc_available": 0},
                {"inum": " inv-2 ", "idt": "2026-03-10", "taxable_value": "", "itc_available": ""},
            ]}]}
    for key in reversed(path[:-1]):
        node = {key: node}
    rows, flags = ingest_json(node)
    assert not flags
    assert [(r["recipient_gstin"], r["vendor_gstin"], r["invoice_number"], r["filing_period"],
             r["taxable_value"], r["itc_available"]) for r in rows] == [
        (RECIPIENT, VENDOR, "INV-1", "2026-03", 0, 0),
        (RECIPIENT, VENDOR, "INV-2", "2026-03", None, None),
    ]


@pytest.mark.parametrize("header_metadata", [False, True])
def test_excel_recipient_column_or_header_metadata(header_metadata):
    openpyxl = pytest.importorskip("openpyxl")
    book = openpyxl.Workbook()
    sheet = book.active
    sheet.title = "B2B"
    if header_metadata:
        sheet.append(["GSTIN of Recipient", " " + RECIPIENT.lower()])
        sheet.append(["Supplier GSTIN", "Invoice Number", "Taxable Value", "ITC Available"])
        sheet.append([VENDOR, " inv-1 ", None, None])
    else:
        sheet.append(["Supplier GSTIN", "Invoice Number", "Taxable Value", "ITC Available", "Recipient GSTIN"])
        sheet.append([VENDOR, " inv-1 ", None, None, " " + RECIPIENT.lower()])
    buffer = io.BytesIO()
    book.save(buffer)
    buffer.seek(0)
    rows, flags = ingest_excel(buffer)
    assert not flags
    assert rows[0]["recipient_gstin"] == RECIPIENT
    assert rows[0]["invoice_number"] == "INV-1"
    assert rows[0]["taxable_value"] is None
    assert rows[0]["itc_available"] is None


def test_purchase_register_preserves_blanks(tmp_path):
    file = tmp_path / "purchase.csv"
    file.write_text("Invoice,Vendor,Taxable,ITC\n inv-1 ," + VENDOR + ",,\n inv-2 ,,,\n", encoding="utf-8")
    result = ingest_purchase_register(str(file), {
        "invoice_number": "Invoice", "vendor_gstin": "Vendor", "taxable_value": "Taxable", "total_itc_claimed": "ITC",
    })
    [known] = result["records"]
    assert known["invoice_number"] == "INV-1"
    assert known["total_itc_claimed"] is None and known["taxable_value"] is None
    assert result["data_quality_flags"][0]["flag_type"] == "INVALID_GSTIN"


def test_migration_printer_and_staging_preflight_are_read_only(tmp_path):
    result = subprocess.run([sys.executable, "-X", "utf8", str(ROOT / "scripts/recreate_all_views.py")],
                            cwd=tmp_path, check=True, capture_output=True, encoding="utf-8")
    assert result.stdout == (ROOT / "pipeline/bigquery_views.sql").read_text(encoding="utf-8")
    staging = subprocess.run([sys.executable, str(ROOT / "scripts/recreate_all_views.py"), "--schema",
                              "--project", "example", "--dataset", "staging"], check=True, capture_output=True, text=True)
    assert "example.staging.gstr2b_raw" in staging.stdout and "gst_notices" not in staging.stdout
    assert "WRITE_TRUNCATE" not in (ROOT / "pipeline/load_bq_data.py").read_text(encoding="utf-8")
    from pipeline.load_bq_data import B_FIELDS, PR_FIELDS, validate_inputs
    inputs = []
    for table, fields in (("purchase_register_raw", PR_FIELDS), ("gstr2b_raw", B_FIELDS)):
        file = tmp_path / f"{table}.csv"
        file.write_text(",".join(name for name, _ in fields) + "\n", encoding="utf-8")
        inputs.append((file, table, fields))
    validate_inputs("gst_notices_staging", inputs)
    with pytest.raises(ValueError, match="gst_notices dataset is excluded"):
        validate_inputs("gst_notices", inputs)
    inputs[1][0].unlink()
    with pytest.raises(FileNotFoundError):
        validate_inputs("gst_notices_staging", inputs)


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
    with (tmp_path / "data/purchase_register_37.csv").open(newline="", encoding="utf-8") as file:
        purchase_count = sum(1 for _ in csv.DictReader(file))
    assert result.stdout.splitlines() == [
        f"purchase_register_raw: {purchase_count} CSV rows validated.",
        f"gstr2b_raw: {len(rows)} CSV rows validated.",
        "Validated both CSV files. No load jobs submitted.",
    ]
    print(generator.stdout.strip())
    print(result.stdout.strip())
