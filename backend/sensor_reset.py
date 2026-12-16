"""Demo reset for the Sensor modality.

Clears readings and alerts in sensor.db only. Assets and metrics are kept so the
status cards still exist. It never touches hospiq.db, Supabase or the audit log.

reseed_demo_data() then loads a fresh simulated 24-hour dataset ending now, using the
same steps as POST /readings. It does NOT run detection: the cards show the data with no
alerts, and the "Run detection" button is what creates the alerts during a demo.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Callable

import sensor_store

RESEED_BATCH_SIZE = 500  # same batch size the simulator adapter uses against POST /readings


class ReseedError(Exception):
    """Raised when fresh demo data could not be loaded."""


def reset_sensor_data(on_cleared: Callable[[int, int], None] | None = None) -> dict:
    """Delete all readings and alerts in one transaction.

    on_cleared(readings_deleted, alerts_deleted) runs before the commit. If it
    raises, the whole delete is rolled back and nothing is cleared.
    """
    with sensor_store._conn() as c:
        readings = c.execute("SELECT COUNT(*) FROM sensor_readings").fetchone()[0]
        alerts = c.execute("SELECT COUNT(*) FROM sensor_alerts").fetchone()[0]
        assets = c.execute("SELECT COUNT(*) FROM sensor_assets").fetchone()[0]
        c.execute("DELETE FROM sensor_readings")
        c.execute("DELETE FROM sensor_alerts")
        if on_cleared is not None:
            on_cleared(readings, alerts)
    return {
        "status": "reset",
        "readings_deleted": readings,
        "alerts_deleted": alerts,
        "assets_kept": assets,
    }


def reseed_demo_data(minutes: int = 1440) -> dict:
    """Load `minutes` of simulated readings ending now. Detection is NOT run.

    Imports are lazy so this module never creates an import cycle with the router.
    Raises ReseedError with a readable message on any problem.
    """
    try:
        from adapters.simulator import ASSETS, generate
        from sensor_schemas import ReadingBatchIn

        # Register the simulator's assets if they are missing (None means "already exists").
        for a in ASSETS:
            sensor_store.create_asset(a["asset_id"], a["asset_type"], a["name"], a["location"])

        start = datetime.now(timezone.utc).replace(second=0, microsecond=0) - timedelta(minutes=minutes)
        readings, _truth = generate(start, minutes)

        bad_assets = sensor_store.unknown_assets({r["asset_id"] for r in readings})
        if bad_assets:
            raise ReseedError(f"Unknown assets in generated data: {bad_assets}")
        bad_metrics = sensor_store.unknown_metrics({r["metric"] for r in readings})
        if bad_metrics:
            raise ReseedError(f"Unregistered metrics in generated data: {bad_metrics}")

        inserted = duplicates = 0
        for i in range(0, len(readings), RESEED_BATCH_SIZE):
            batch = ReadingBatchIn(readings=readings[i : i + RESEED_BATCH_SIZE])
            ins, dup = sensor_store.insert_readings([r.model_dump() for r in batch.readings])
            inserted += ins
            duplicates += dup
    except ReseedError:
        raise
    except Exception as exc:  # any failure becomes one readable error for the API
        raise ReseedError(f"{type(exc).__name__}: {exc}") from exc

    return {
        "readings_inserted": inserted,
        "duplicates": duplicates,
    }
