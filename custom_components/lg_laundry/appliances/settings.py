"""The settings an appliance can report: the names used in the model files (models/*.json), in the entities and in the
translations, and what kind of value each one has."""

from __future__ import annotations

TEXT = "text"  # one of a list of values: a course, a temperature
NUMBER = "number"
FLAG = "flag"  # on or off
ERROR = "error"  # an error code, 0 = none

KINDS = {
    "course": TEXT,
    "downloaded_course": TEXT,  # what the Downloaded position holds
    "soil": TEXT,
    "spin": TEXT,
    "wash_temperature": TEXT,
    "temperature_setting": TEXT,  # a dryer's
    "dry_level": TEXT,
    "rinse": TEXT,  # European washers: normal, rinse+...
    "drying_mode": TEXT,  # a washer-dryer's
    "detergent": TEXT,
    "softener": TEXT,
    "extra_rinse": NUMBER,  # rinses added
    "rinses_left": NUMBER,
    "delay_wash": NUMBER,  # minutes
    "delay_dry": NUMBER,  # minutes
    "time_dry": NUMBER,  # minutes
    "more_less_time": NUMBER,  # minutes added to or taken off the course's own time
    "energy": NUMBER,  # Wh of this cycle
    "tub_clean_count": NUMBER,
    "error": ERROR,
    **dict.fromkeys(
        (
            "add_item", "ai", "ai_dd", "auto_soak", "child_lock", "cold_wash", "crease_care", "damp_dry_signal",
            "detergent_refill", "door", "door_locked", "drum_light", "drum_turning", "energy_saver", "fresh_care",
            "hand_iron", "intensive", "medic_rinse", "pre_wash", "reduce_static", "remote_start", "rinse_spin", "signal",
            "soak", "softener_refill", "stain_care", "steam", "steam_softener", "turbo_steam", "turbo_wash", "water_plus",
            "wrinkle_care",
        ),
        FLAG,
    ),
}

# The entities that every appliance has, whatever its model.
FIXED = {"sensor": ("status", "remaining", "cycle_time", "progress", "finishes_at"), "binary_sensor": ("running",)}

STATES = (
    "off", "idle", "delayed", "detecting", "filling", "detergent", "pre_wash", "washing", "rinsing", "rinse_hold", "spinning",
    "drying", "cooling", "paused", "door_open_pause", "confirm_start", "done", "refreshing", "wrinkle_care", "error",
    "diagnosis",
)
# The cycle is under way (paused included: it isn't over). Not: delayed (armed, not started), refreshing and
# wrinkle_care (after done), confirm_start, error.
RUNNING = {
    "detecting", "filling", "detergent", "pre_wash", "washing", "rinsing", "rinse_hold", "spinning", "drying", "paused",
    "door_open_pause", "cooling",
}
