#!/usr/bin/env python3
"""Render the canonical schema or view migration for manual execution."""

import argparse
import re
from pathlib import Path

PIPELINE = Path(__file__).resolve().parents[1] / "pipeline"
CANONICAL_SQL = PIPELINE / "bigquery_views.sql"
SCHEMA_SQL = PIPELINE / "bigquery_recipient_schema.sql"
CANONICAL_PREFIX = "decisionforge-501312.gst_notices."


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", default="decisionforge-501312")
    parser.add_argument("--dataset", default="gst_notices")
    parser.add_argument("--schema", action="store_true", help="Print the table migration instead of the views.")
    args = parser.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9-]+", args.project) or not re.fullmatch(r"[A-Za-z0-9_]+", args.dataset):
        parser.error("Invalid BigQuery project or dataset identifier.")
    sql = (SCHEMA_SQL if args.schema else CANONICAL_SQL).read_text(encoding="utf-8")
    if not sql.strip():
        parser.error("The canonical BigQuery migration file is empty.")
    print(sql.replace(CANONICAL_PREFIX, f"{args.project}.{args.dataset}."), end="")


if __name__ == "__main__":
    main()
