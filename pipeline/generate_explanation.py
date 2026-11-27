"""Generate a grounded reconciliation explanation with its provenance."""

try:
    from .ai_cli import main
except ImportError:
    from ai_cli import main


if __name__ == "__main__":
    raise SystemExit(main("explanation"))
