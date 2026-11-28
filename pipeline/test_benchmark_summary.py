import csv

import pytest

from pipeline.benchmark_summary import read_summary, write_summary


def test_benchmark_keeps_measured_values_and_marks_legacy_provenance(tmp_path):
    file = tmp_path / "benchmark_results.csv"
    file.write_text("Scale,Backend,Time (s)\n500,pandas,8\n500,cudf,2\n", encoding="utf-8")
    write_summary(file, 1000, 3.25, 4.125)
    assert read_summary(file) == {
        (500, "pandas"): (8, "unverified"),
        (500, "cudf"): (2, "unverified"),
        (1000, "pandas"): (3.25, "pipeline-run"),
        (1000, "cudf"): (4.125, "pipeline-run"),
    }
    with file.open(encoding="utf-8") as handle:
        assert next(csv.reader(handle)) == ["Scale", "Backend", "Time (s)", "Provenance"]


def test_benchmark_rejects_missing_or_incomplete_source(tmp_path):
    file = tmp_path / "benchmark_results.csv"
    with pytest.raises(FileNotFoundError):
        read_summary(file)
    file.write_text("Scale,Backend,Time (s)\n500,pandas,8\n", encoding="utf-8")
    with pytest.raises(ValueError, match="CPU and GPU"):
        read_summary(file)


def test_benchmark_cli_sources_compile_and_share_summary_format():
    from pathlib import Path

    pipeline = Path(__file__).parent
    runner = (pipeline / "benchmark_cpu_vs_gpu.py").read_text(encoding="utf-8")
    charts = (pipeline / "generate_benchmark_charts.py").read_text(encoding="utf-8")
    compile(runner, "benchmark_cpu_vs_gpu.py", "exec")
    compile(charts, "generate_benchmark_charts.py", "exec")
    assert "write_summary(output_path" in runner
    assert "read_summary(csv_path)" in charts
    assert "CANONICAL" not in charts

def test_phase6_current_benchmark_matches_canonical_500_scale(tmp_path, monkeypatch):
    try:
        import pandas
    except ImportError as error:
        import sys
        if sys.platform == "win32" and "Application Control policy" in str(error):
            pytest.skip(str(error))
        raise
    from pipeline import benchmark_cpu_vs_gpu as benchmark
    from pipeline.generate_synthetic_data import main
    import sys
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(sys, "argv", ["generate_synthetic_data.py", "--count", "500", "--seed", "42"])
    main()
    pr = tmp_path / "data/purchase_register_500.csv"
    b = tmp_path / "data/gstr2b_500.csv"
    actual = benchmark.run_reconciliation(pandas, pandas.read_csv(pr, dtype=str), pandas.read_csv(b, dtype=str))
    count = benchmark.assert_current_parity(actual, actual.copy(), pr, b)
    print("Current scorer and dataframe paths agree on", count, "rows.")
    assert count >= 485


def test_phase6_gpu_measurement_places_barriers_on_both_sides():
    from pipeline.benchmark_cpu_vs_gpu import measure
    events = []
    times = iter([10, 12])

    def clock():
        events.append("clock")
        return next(times)

    assert measure(lambda: events.append("run"), lambda: events.append("sync"), clock=clock) == 2
    print("Measurement:", events)
    assert events == ["sync", "clock", "run", "sync", "clock"]

def test_chart_runtime_dependency_is_declared():
    from pathlib import Path
    requirements = (Path(__file__).parent / "requirements.txt").read_text(encoding="utf-8")
    assert any(line.startswith("matplotlib") for line in requirements.splitlines())
