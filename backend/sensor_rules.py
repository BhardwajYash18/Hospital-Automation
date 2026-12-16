"""Detection rules for the Sensor modality. Edit this file to change limits.

IMPORTANT: every number below is an EXAMPLE. Replace them with the limits from
your hospital's policy (vaccine fridge 2-8 C is the common standard, the rest
depend on the equipment and site).

Structure:  RULES[asset_type][metric] = {
    "low" / "high":  hard limits (threshold rule)
    "rapid":  {"window_min", "max_change", "direction": up|down|both}   fast spike or drop
    "drift":  {"window_min", "min_slope_per_hour", "direction"}         slow trend, early warning
    "door_max_minutes": door open for longer than this raises an alert
}
Silence (no data) is checked for every series. Linked failures are listed under "_linked".
"""

SETTINGS = {
    "min_consecutive": 2,     # readings in a row needed before a threshold/rapid alert (blip filter)
    "merge_gap_min": 10,      # alerts closer together than this are merged into one episode
    "silence_gap_min": 10,    # no reading for this long = silence alert (or 5x the normal interval)
}

RULES = {
    "vaccine_fridge": {
        "temperature_c": {
            "low": 2.0, "high": 8.0,
            "rapid": {"window_min": 5, "max_change": 2.0, "direction": "up"},
            "drift": {"window_min": 180, "min_slope_per_hour": 0.4, "direction": "up"},
        },
        "door_open": {"door_max_minutes": 5},
    },
    "freezer": {
        "temperature_c": {
            "low": -30.0, "high": -15.0,
            "rapid": {"window_min": 5, "max_change": 2.0, "direction": "up"},
            "drift": {"window_min": 180, "min_slope_per_hour": 0.4, "direction": "up"},
        },
        "door_open": {"door_max_minutes": 5},
    },
    "hvac_ahu": {
        "temperature_c": {
            "low": 18.0, "high": 24.0,
            "drift": {"window_min": 180, "min_slope_per_hour": 0.4, "direction": "up"},
        },
        "humidity_pct": {"low": 30.0, "high": 60.0},
        "power_kw": {"low": 1.0},
        "_linked": [
            {"trigger_metric": "power_kw", "effect_metric": "temperature_c", "min_rise": 1.0},
        ],
    },
    "cleanroom": {
        "pressure_pa": {
            "low": 10.0, "high": 25.0,
            "rapid": {"window_min": 5, "max_change": 4.0, "direction": "down"},
        },
        "humidity_pct": {"low": 30.0, "high": 60.0},
        "temperature_c": {"low": 18.0, "high": 23.0},
    },
}

# Severity per rule. Map these to the team's triage levels when the alerts reach the HITL queue.
SEVERITY = {
    "threshold": "CRITICAL",
    "linked_failure": "CRITICAL",
    "rapid_change": "WARNING",
    "drift": "WARNING",
    "door_open": "WARNING",
    "silence": "WARNING",
}

TRIAGE_LEVEL = {
    "CRITICAL": "RED",
    "WARNING": "YELLOW",
    "INFO": "GREEN",
}
