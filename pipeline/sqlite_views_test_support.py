from datetime import datetime
import hashlib
import re
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATASET = "decisionforge-501312.gst_notices."
PR_FIELDS = ("invoice_id", "client_gstin", "vendor_gstin", "vendor_name", "invoice_number", "invoice_date",
             "taxable_value", "cgst", "sgst", "igst", "total_itc_claimed", "source_row_number", "scored_at")
B_FIELDS = ("gstr2b_id", "recipient_gstin", "vendor_gstin", "invoice_number", "invoice_date",
            "taxable_value", "cgst", "sgst", "igst", "itc_available", "filing_period", "source_row_number", "scored_at")
MONEY = {"taxable_value", "cgst", "sgst", "igst", "total_itc_claimed", "itc_available"}


class CountIf:
    def __init__(self):
        self.total = 0

    def step(self, value):
        self.total += bool(value)

    def finalize(self):
        return self.total


def open_views(purchase, statement):
    """Execute canonical view queries in SQLite, adapting only dialect primitives."""
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.create_function("REGEXP_CONTAINS", 2, lambda value, pattern: bool(re.search(pattern, value)) if value else None)
    def format_date(_pattern, value):
        if value is None:
            return None
        text = str(value).strip()
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
            return None
        try:
            parsed = datetime.strptime(text, "%Y-%m-%d")
            return f"{parsed.year:04d}-{parsed.month:02d}"
        except (ValueError, TypeError):
            return None
    db.create_function("FORMAT_DATE", 2, format_date)
    db.create_function("SHA256", 1, lambda value: hashlib.sha256(value.encode("utf-8")).digest())
    db.create_function("TO_HEX", 1, lambda value: value.hex())
    db.create_aggregate("COUNTIF", 1, CountIf)
    for table, fields, rows in (("purchase_register_raw", PR_FIELDS, purchase), ("gstr2b_raw", B_FIELDS, statement)):
        columns = ", ".join(f"{key} {'INTEGER' if key == 'source_row_number' else 'REAL' if key in MONEY else 'TEXT'}" for key in fields)
        db.execute(f"CREATE TABLE {table} ({columns})")
        placeholders = ", ".join("?" for _ in fields)
        db.executemany(f"INSERT INTO {table} VALUES ({placeholders})",
                       [[None if row.get(field) == "" else row.get(field) for field in fields] for row in rows])

    sql = (ROOT / "pipeline" / "bigquery_views.sql").read_text(encoding="utf-8")
    sql = sql.replace(DATASET, "").replace("CREATE OR REPLACE VIEW", "CREATE VIEW").replace("r'^", "'^")
    sql = sql.replace("TO_JSON_STRING([", "JSON_ARRAY(").replace("])))) AS reconciliation_id", ")))) AS reconciliation_id")
    sql = sql.replace(" AS STRING)", " AS TEXT)")
    db.executescript(sql)
    return db
