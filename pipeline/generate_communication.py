"""Generate a grounded vendor or client draft with its provenance."""

try:
    from .ai_cli import main
except ImportError:
    from ai_cli import main


if __name__ == "__main__":
    raise SystemExit(main("communication"))
