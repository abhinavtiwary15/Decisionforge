"""Worker entry point for bounded workbook ingestion and local reconciliation."""

from contextlib import redirect_stdout
from dataclasses import asdict
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pipeline.ingest_gstr2b import ingest_excel, ingest_json
from pipeline.ingest_purchase_register import read_workbook_table
from pipeline.risk_scorer import score_dataset


def run(action, filename):
    if action == "workbook":
        return read_workbook_table(filename)
    if action == "gstr2b":
        summary = {}
        reader = ingest_json if filename.lower().endswith(".json") else ingest_excel
        records, flags = reader(filename, summary=summary)
        return {"records": records, "flagged_records": flags, "section_summary": summary, "issues": [
            {"row": row["source_row_number"], "invoice_number": row["invoice_number"],
             "field": "itc_available" if row["flag_type"] == "INVALID_ITC" else "vendor_gstin", "problem": row["flag_detail"]} for row in flags
        ]}
    if action == "reconcile":
        with open(filename, encoding="utf-8") as stream:
            data = json.load(stream)
        return [asdict(row) for row in score_dataset(data["pr"], data["gstr2b"])]
    raise ValueError("Unknown worker action.")


def main():
    try:
        with redirect_stdout(sys.stderr):
            result = run(*sys.argv[1:])
        print(json.dumps({"data": result}, ensure_ascii=True, allow_nan=False))
    except ImportError:
        print(json.dumps({"error": "Required Python workbook dependency is unavailable.", "unavailable": True}))
    except (OSError, ValueError, TypeError, KeyError, IndexError, AttributeError, OverflowError):
        error = sys.exc_info()[1]
        print(json.dumps({"error": str(error)}))


if __name__ == "__main__":
    main()
