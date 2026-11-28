import io
import zipfile

import pytest

from pipeline.ingest_gstr2b import ingest_excel, ingest_json
from pipeline.ingest_purchase_register import ingest_purchase_register
from pipeline.workbook_input import MAX_EXPANDED_BYTES, check_xlsx

CLIENT = "29BBBBB1111B2Z6"
VENDOR = "27AAAAA0000A1Z5"


def test_mixed_eligibility_and_explicit_amount_keep_independent_totals():
    statement = {"gstin": CLIENT, "fp": "032026", "b2b": [{"ctin": VENDOR, "inv": [
        {"inum": "mixed", "itms": [
            {"itm_det": {"txval": 100, "iamt": 18, "elg": "ip"}},
            {"itm_det": {"txval": 100, "iamt": 18, "elg": "inelg"}},
        ]},
        {"inum": "flat", "txval": 100, "iamt": 18, "itc_available": 18},
    ]}]}
    rows, _ = ingest_json(statement)
    print("Mixed, flat ITC:", [row["itc_available"] for row in rows])
    assert [row["itc_available"] for row in rows] == [18, 18]
    assert [row["igst"] for row in rows] == [36, 18]
    assert all(row["filing_period"] == "2026-03" for row in rows)


@pytest.mark.parametrize("with_b2b", [False, True])
def test_unsupported_sections_are_counted(with_b2b):
    statement = {"gstin": CLIENT, "cdnr": [{"ctin": VENDOR, "nt": [{"ntnum": "CN1"}, {"ntnum": "CN2"}]}],
                 "b2ba": [{"ctin": VENDOR, "inv": [{"inum": "AM1"}]}]}
    if with_b2b:
        statement["b2b"] = [{"ctin": VENDOR, "inv": [{"inum": "B1", "txval": 100, "itc_available": 18}]}]
    summary = {}
    rows, _ = ingest_json(statement, summary=summary)
    assert len(rows) == int(with_b2b)
    assert summary["unsupported_sections"] == {"B2BA": 1, "CDNR": 2}
    assert "Unsupported section CDNR: 2 rows skipped" in summary["warnings"]
def test_declared_section_totals_detect_differences():
    statement = {"gstin": CLIENT, "totals": {"b2b": {"taxable_value": 100, "itc_available": 18, "row_count": 1}},
                 "b2b": [{"ctin": VENDOR, "inv": [{"inum": "B1", "txval": 100, "itc_available": 17}]}]}
    summary = {}
    ingest_json(statement, summary=summary)
    b2b = summary["sections"]["B2B"]
    print("Declared checks:", b2b["checks"])
    assert b2b["status"] == "mismatch"
    assert b2b["checks"]["row_count"]["matches"] is True
    assert b2b["checks"]["itc_available"] == {"declared": 18, "parsed": 17, "difference": -1, "matches": False}
    statement["totals"]["b2b"]["itc_available"] = 17
    ingest_json(statement, summary=summary)
    assert summary["sections"]["B2B"]["status"] == "matched"


def test_excel_eligibility_numbers_unsupported_and_total():
    workbook = pytest.importorskip("openpyxl").Workbook()
    sheet = workbook.active
    sheet.title = "B2B"
    sheet.append(["Recipient GSTIN", CLIENT])
    sheet.append(["Filing Period", "032026"])
    sheet.append(["Supplier GSTIN", "Invoice Number", "Invoice Date", "Taxable Value", "IGST", "ITC Available"])
    for index, eligibility in enumerate([True, False, "Yes", "No", 150], 1):
        sheet.append([VENDOR, "INV-" + str(index), "2026-03-11", 100, 18, eligibility])
    sheet.append(["Total", None, None, 500, 90, 186])
    notes = workbook.create_sheet("CDNR")
    notes.append(["Note Number"])
    notes.append(["NOTE-1"])
    notes.append(["NOTE-2"])
    source = io.BytesIO()
    workbook.save(source)
    source.seek(0)
    summary = {}
    rows, _ = ingest_excel(source, summary=summary)
    actual = [row["itc_available"] for row in rows]
    print("Excel True False Yes No 150:", actual, "| totals:", summary["sections"]["B2B"]["status"], "|", summary["warnings"])
    assert actual == [18, 0, 18, 0, 150]
    assert all(row["filing_period"] == "2026-03" for row in rows)
    assert summary["sections"]["B2B"]["status"] == "matched"
    assert summary["unsupported_sections"] == {"CDNR": 2}


def test_blank_excel_header_does_not_shift_values(tmp_path):
    workbook = pytest.importorskip("openpyxl").Workbook()
    sheet = workbook.active
    sheet.append(["Invoice", None, "GSTIN", "Taxable", "IGST"])
    sheet.append(["AUD", "spare", VENDOR, 1000, 180])
    path = tmp_path / "register.xlsx"
    workbook.save(path)
    result = ingest_purchase_register(str(path), {
        "invoice_number": "Invoice", "vendor_gstin": "GSTIN", "taxable_value": "Taxable", "igst": "IGST",
    })
    print("Blank Excel header:", [(r["invoice_number"], r["vendor_gstin"], r["igst"]) for r in result["records"]])
    assert result["records"][0]["igst"] == 180
    assert result["records"][0]["total_itc_claimed"] == 180


def test_workbook_decompression_budget_is_checked_before_parsing():
    source = io.BytesIO()
    with zipfile.ZipFile(source, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", "")
        archive.writestr("xl/workbook.xml", "")
        with archive.open("xl/worksheets/sheet1.xml", "w") as worksheet:
            for _ in range(MAX_EXPANDED_BYTES // (1024 * 1024) + 1):
                worksheet.write(b"0" * 1024 * 1024)
    assert source.getbuffer().nbytes < 4 * 1024 * 1024
    with pytest.raises(ValueError, match="decompression budget"):
        check_xlsx(source)


def test_legacy_xls_header_positions(tmp_path):
    workbook = pytest.importorskip("xlwt").Workbook()
    pytest.importorskip("xlrd")
    sheet = workbook.add_sheet("Purchase Register")
    for index, value in enumerate(["Invoice", None, "GSTIN", "Taxable", "IGST"]):
        if value is not None:
            sheet.write(0, index, value)
    for index, value in enumerate(["AUD", "spare", VENDOR, 1000, 180]):
        sheet.write(1, index, value)
    path = tmp_path / "register.xls"
    workbook.save(str(path))
    result = ingest_purchase_register(str(path), {
        "invoice_number": "Invoice", "vendor_gstin": "GSTIN", "taxable_value": "Taxable", "igst": "IGST",
    })
    assert result["records"][0]["igst"] == 180

def test_phase6_quarantines_original_180_180_90_cases():
    invoices = [
        {"elg": "N", "txval": 1000, "itc_available": 180},
        {"elg": "Y", "itms": [{"elg": "N", "itm_det": {"txval": 1000, "camt": 90, "samt": 90}}]},
        {"elg": "Y", "itms": [{"itm_det": {"txval": 1000, "camt": 90, "samt": "unavailable"}}]},
    ]
    data = {"gstin": CLIENT, "fp": "032026", "b2b": [{"ctin": VENDOR, "inv": [
        {"inum": f"CASE-{index}", "idt": "2026-03-10", **row} for index, row in enumerate(invoices)
    ]}]}
    records, flags = ingest_json(data)
    print("clean available ITC:", [row["itc_available"] for row in records],
          "quarantine:", [(row["flag_type"], row["flag_detail"]) for row in flags])
    assert not records
    assert len(flags) == 3
    assert all(row["flag_type"] == "INVALID_ITC" and row["itc_available"] is None for row in flags)
    assert "eligibility" in flags[0]["flag_detail"].lower()
    assert "eligibility" in flags[1]["flag_detail"].lower()
    assert "sgst" in flags[2]["flag_detail"].lower()


def test_phase6_cli_warning_omits_invoice_reference(caplog):
    from pipeline.ingest_gstr2b import _safe_float, _check_required_fields
    _safe_float("bad", "cgst", "SENSITIVE-INVOICE-FIXTURE", None)
    _check_required_fields({"invoice_number": "SENSITIVE-INVOICE-FIXTURE"}, [0])
    print("Warnings contain invoice reference:", "SENSITIVE-INVOICE-FIXTURE" in caplog.text)
    assert "SENSITIVE-INVOICE-FIXTURE" not in caplog.text
    assert "Invalid cgst" in caplog.text

def test_phase6_statement_summary_preserves_its_root_period():
    summary = {}
    data = {"gstin": CLIENT, "fp": "032026", "b2b": [{"ctin": VENDOR, "inv": [
        {"inum": "PERIOD", "idt": "2026-02-10", "fp": "022026", "txval": 100, "itc_available": 18},
    ]}]}
    rows, _ = ingest_json(data, summary=summary)
    print("Statement return period:", summary.get("return_period"), "| row filing period:", rows[0]["filing_period"])
    assert summary.get("return_period") == "2026-03"
