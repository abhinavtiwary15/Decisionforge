"""Read and write the benchmark summary used by the API and the chart generator."""

import csv
import math
from pathlib import Path

COLUMNS = ("Scale", "Backend", "Time (s)", "Provenance")
BACKENDS = ("pandas", "cudf")


def read_summary(path):
    with Path(path).open(newline="", encoding="utf-8") as file:
        reader = csv.DictReader(file)
        if reader.fieldnames not in [list(COLUMNS[:3]), list(COLUMNS)]:
            raise ValueError("Expected benchmark summary CSV columns")
        rows = {}
        for row in reader:
            scale = int(row["Scale"])
            backend = row["Backend"]
            seconds = float(row["Time (s)"])
            key = (scale, backend)
            if scale < 1 or backend not in BACKENDS or not math.isfinite(seconds) or seconds <= 0 or key in rows:
                raise ValueError(f"Invalid benchmark measurement: {key}")
            rows[key] = (seconds, row.get("Provenance") or "unverified")
        if not rows or any((scale, backend) not in rows for scale, _ in rows for backend in BACKENDS):
            raise ValueError("Expected CPU and GPU measurements for every scale")
        return rows


def write_summary(path, scale, pandas_seconds, cudf_seconds):
    path = Path(path)
    if scale < 1 or any(not math.isfinite(t) or t <= 0 for t in (pandas_seconds, cudf_seconds)):
        raise ValueError("Expected positive finite benchmark results")
    rows = read_summary(path) if path.exists() else {}
    rows[scale, "pandas"] = (pandas_seconds, "pipeline-run")
    rows[scale, "cudf"] = (cudf_seconds, "pipeline-run")
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as file:
        writer = csv.writer(file)
        writer.writerow(COLUMNS)
        for (count, backend), (seconds, provenance) in sorted(rows.items()):
            writer.writerow((count, backend, seconds, provenance))
