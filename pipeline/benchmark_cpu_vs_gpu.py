#!/usr/bin/env python3
"""Benchmark current financial classification and reconciliation on pandas and cuDF."""

import argparse
import csv
from pathlib import Path
import time

try:
    from .benchmark_summary import write_summary
    from .risk_scorer import score_dataset
    from .validators import GSTIN_PATTERN
except ImportError:
    from benchmark_summary import write_summary
    from risk_scorer import score_dataset
    from validators import GSTIN_PATTERN

KEYS = ["client_gstin", "vendor_gstin", "invoice_number"]
MONEY = ["taxable_value", "cgst", "sgst", "igst"]
OUTPUT = ["invoice_id", "gstr2b_id", "mismatch_type", "flag_type", "risk_label", "itc_at_risk"]
MONTH = r"^[0-9]{4}-(0[1-9]|1[0-2])$"


def _ordered(lib, frame, side):
    is_pr = side == "p"
    id_field = "invoice_id" if is_pr else "gstr2b_id"
    amount = "total_itc_claimed" if is_pr else "itc_available"
    frame = frame.copy()
    if not is_pr:
        frame = frame.rename(columns={"recipient_gstin": "client_gstin"})
    for key in KEYS:
        frame[key] = frame[key].fillna("").astype(str).str.strip().str.upper()
    for column in [*MONEY, amount]:
        if column not in frame:
            frame[column] = ""
        values = frame[column].fillna("").astype(str).str.strip()
        frame[column] = values.where(values.str.match(r"^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)$"), None).astype("float64")
    if "source_row_number" not in frame:
        frame["source_row_number"] = None
    frame["source_row_number"] = frame["source_row_number"].astype("float64")
    frame = frame.sort_values([*KEYS, "source_row_number", "invoice_date", id_field], na_position="last").reset_index(drop=True)
    frame[side + "_rank"] = frame.groupby(KEYS, sort=False).cumcount() + 1
    valid = frame["client_gstin"].str.match(GSTIN_PATTERN) & frame["vendor_gstin"].str.match(GSTIN_PATTERN) & (frame["invoice_number"] != "")
    frame["pair_slot"] = (side + frame.index.to_series().astype(str)).where(~(valid & (frame[side + "_rank"] == 1)), "canonical")
    extras = ["filing_period"] if not is_pr else []
    return frame[[*KEYS, "pair_slot", id_field, side + "_rank", "invoice_date", *MONEY, amount, *extras]]


def _invoice_month(values):
    text = values.fillna("").astype(str).str.strip()
    candidate = text.str.match(r"^[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}$")
    parts = text.where(candidate, "0-0-0").str.split("-", expand=True)
    if not len(text):
        return text
    year, month, day = (parts[index].astype("int32") for index in range(3))
    leap = (year % 4 == 0) & ((year % 100 != 0) | (year % 400 == 0))
    max_day = (month * 0 + 31).where(~month.isin([4, 6, 9, 11]), 30)
    max_day = max_day.where(month != 2, 28 + leap.astype("int32"))
    valid = candidate & (year > 0) & month.between(1, 12) & (day >= 1) & (day <= max_day)
    return (parts[0] + "-" + parts[1].str.zfill(2)).where(valid, "")


def run_reconciliation(lib, pr_df, gstr2b_df):
    p, b = _ordered(lib, pr_df, "p"), _ordered(lib, gstr2b_df, "b")
    rows = p.merge(b, on=[*KEYS, "pair_slot"], how="outer", suffixes=("_p", "_b"))
    left, right = rows["p_rank"].notna(), rows["b_rank"].notna()
    pi, bi = rows["total_itc_claimed"], rows["itc_available"]
    pt, bt = rows["taxable_value_p"], rows["taxable_value_b"]
    pr_period = _invoice_month(rows["invoice_date_p"])
    b_period = rows["filing_period"].fillna("").str.strip()
    flag = rows["pair_slot"].astype(str).where(rows["pair_slot"].isna(), "")
    flag = flag.mask(right & (~b_period.str.match(MONTH) | (b_period.str.slice(0, 4) == "0000") | (left & (pr_period == ""))), "UNKNOWN_PERIOD")
    flag = flag.mask((left & (pt.isna() | pi.isna())) | (right & (bt.isna() | bi.isna())), "UNKNOWN_AMOUNT")
    flag = flag.mask(rows["invoice_number"] == "", "UNKNOWN_INVOICE")
    flag = flag.mask(~rows["client_gstin"].str.match(GSTIN_PATTERN), "UNKNOWN_RECIPIENT")
    flag = flag.mask(~rows["vendor_gstin"].str.match(GSTIN_PATTERN), "INVALID_GSTIN")
    credit = (pi.fillna(0) < 0) | (bi.fillna(0) < 0)
    for column in [f"{name}_{side}" for name in MONEY for side in ("p", "b")]:
        credit |= rows[column].fillna(0) < 0
    mismatch = flag.where(flag.isna(), "TIMING_DIFFERENCE")
    mismatch = mismatch.mask(pr_period == b_period, "CLEAN_MATCH")
    mismatch = mismatch.mask(((pt - bt).abs().round(9) > 100) | ((pi - bi).abs().round(9) > 100), "AMOUNT_MISMATCH")
    mismatch = mismatch.mask(~left, "MISSING_IN_REGISTER").mask(~right, "MISSING_IN_2B")
    mismatch = mismatch.mask(rows["p_rank"].fillna(0) > 1, "DUPLICATE_CLAIM")
    mismatch = mismatch.mask((flag != "") | credit, "")
    risk = mismatch.where(mismatch == "", "LOW")
    risk = risk.mask(mismatch == "CLEAN_MATCH", "NONE")
    medium = mismatch.isin(["AMOUNT_MISMATCH", "DUPLICATE_CLAIM"])
    risk = risk.mask(medium, "MEDIUM")
    risk = risk.mask((mismatch == "MISSING_IN_2B") | ((mismatch == "AMOUNT_MISMATCH") & (pi > 25000)), "HIGH")
    risk = risk.mask((mismatch == "MISSING_IN_2B") & (pi > 50000), "CRITICAL")
    rows["mismatch_type"], rows["flag_type"], rows["risk_label"] = mismatch, flag, risk
    rows["itc_at_risk"] = pi.where(medium | (mismatch == "MISSING_IN_2B"), 0).fillna(0)
    return rows[OUTPUT]


def _signature(rows):
    return sorted(tuple(str(row.get(key) or "") for key in OUTPUT[:-1]) +
                  (round(float(row["itc_at_risk"]), 8),) for row in rows)


def assert_current_parity(cpu_frame, gpu_frame, purchase, statement):
    def load(path):
        with open(path, encoding="utf-8-sig", newline="") as handle:
            return list(csv.DictReader(handle))
    canonical = _signature([vars(row) for row in score_dataset(load(purchase), load(statement))])
    cpu = _signature(cpu_frame.fillna({column: "" for column in OUTPUT[:-1]}).to_dict("records"))
    gpu = _signature(gpu_frame.fillna({column: "" for column in OUTPUT[:-1]}).to_dict("records"))
    if cpu != canonical or gpu != canonical:
        raise ValueError("Dataframe results did not match the canonical scorer. No timings were published.")
    return len(canonical)


def measure(workload, sync, *, clock=time.perf_counter):
    sync()
    started = clock()
    workload()
    sync()
    return clock() - started


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("purchase_register", type=Path)
    parser.add_argument("gstr2b", type=Path)
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--output", default="data/benchmark_results.csv")
    args = parser.parse_args()
    if args.runs < 1:
        parser.error("--runs must be positive.")
    try:
        import cudf
        import cupy
        import pandas
    except ImportError as error:
        parser.exit(1, f"Benchmark unavailable: {error}. A CUDA-enabled cuDF and CuPy environment is required.\n")
    paths = (args.purchase_register, args.gstr2b)
    for path in paths:
        with path.open(encoding="utf-8-sig", newline="") as handle:
            names = next(csv.reader(handle))
            recipient = "client_gstin" if path == paths[0] else "recipient_gstin"
            if recipient not in names:
                parser.error("Use recipient-aware synthetic data from generate_synthetic_data.py.")
    output_path = args.output

    def run(lib):
        return run_reconciliation(lib, *(lib.read_csv(path, dtype=str, keep_default_na=False) for path in paths))

    sync = cupy.cuda.runtime.deviceSynchronize
    cpu = run(pandas)
    sync()
    gpu = run(cudf)
    sync()
    count = assert_current_parity(cpu, gpu.to_pandas(), *paths)
    print("Warm-up and canonical parity passed:", count, "rows")
    times = {"pandas": [], "cudf": []}
    engines = [(pandas, lambda: None), (cudf, sync)]
    for run_number in range(args.runs):
        for lib, barrier in engines if run_number % 2 == 0 else reversed(engines):
            elapsed = measure(lambda: run(lib), barrier)
            times[lib.__name__].append(elapsed)
            print(lib.__name__, run_number + 1, f"{elapsed:.6f}s")
    with paths[0].open(encoding="utf-8-sig", newline="") as handle:
        rows = sum(1 for _ in csv.DictReader(handle))
    write_summary(output_path, rows, *(sum(times[name]) / args.runs for name in ("pandas", "cudf")))
    print("Wrote measured timings to", output_path)


if __name__ == "__main__":
    main()
