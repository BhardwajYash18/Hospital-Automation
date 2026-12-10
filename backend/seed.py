"""CLI helper to reset and seed baseline triage departments."""

from __future__ import annotations

import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from database import reset_schema  # noqa: E402


def main() -> None:
    db_path = reset_schema()
    print(f"Reset triage schema and seeded baseline departments at: {db_path}")


if __name__ == "__main__":
    main()
