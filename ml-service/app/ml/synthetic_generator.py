from __future__ import annotations

import hashlib
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Literal

import numpy as np
import pandas as pd

from app.ml.corridor import (
    compute_corridor_headway_and_arrivals,
    get_ist_context,
    load_corridor_registry,
)

# Relative hypothetical hub intensities for synthetic dev/demo data ONLY.
# Documented clearly as hypothetical simulation priors, NOT measured BMRCL ridership.
HYPOTHETICAL_STATION_PROFILES: dict[str, tuple[float, float]] = {
    "IDN": (1.55, 1.35),
    "SVRD": (1.10, 1.05),
    "BYPH": (1.45, 1.30),
    "JTPM": (1.15, 1.05),
    "KRAM": (1.65, 1.50),
    "MDVP": (0.95, 1.00),
    "GDCP": (0.85, 0.90),
    "DKIA": (1.25, 1.40),
    "VWIA": (1.05, 1.15),
    "KDNH": (1.10, 1.25),
    "VDHP": (0.75, 0.85),
    "SSHP": (0.90, 0.95),
    "ITPL": (1.50, 1.65),
    "KDGD": (0.70, 0.75),
    "UWVL": (0.85, 0.95),
    "WHTM": (1.40, 1.45),
}


def generate_synthetic_observations(
    *,
    seed: int = 4205,
    days: int = 70,
    start_utc: datetime | None = None,
    scenario: Literal["standard", "stress_disruption"] = "standard",
    missing_rate: float = 0.04,
) -> tuple[pd.DataFrame, dict]:
    """
    Fast vectorized generator for aligned 5-minute simulated ride-request observations
    across all 16 Indiranagar-Whitefield Purple Line stations.

    All rows carry dataMode='SIMULATED' and remain strictly isolated from real data.
    """
    rng = np.random.default_rng(seed)
    source_meta, stations, bands_by_key = load_corridor_registry()

    if start_utc is None:
        start_utc = datetime(2026, 9, 29, 18, 30, 0, tzinfo=timezone.utc)
    elif start_utc.tzinfo is None:
        start_utc = start_utc.replace(tzinfo=timezone.utc)

    n_slots = days * 288
    slot_starts = pd.date_range(start=start_utc, periods=n_slots, freq="5min", tz=timezone.utc)
    slot_ends = slot_starts + pd.Timedelta(minutes=5)
    start_iso = [ts.isoformat().replace("+00:00", "Z") for ts in slot_starts]
    end_iso = [ts.isoformat().replace("+00:00", "Z") for ts in slot_ends]

    ist_list = [get_ist_context(ts.to_pydatetime()) for ts in slot_starts]
    hours = np.array([c["local_hour_ist"] for c in ist_list], dtype=int)
    minutes = np.array([c["local_minute_ist"] for c in ist_list], dtype=int)
    dows = np.array([c["day_of_week_ist"] for c in ist_list], dtype=int)
    day_types = np.array([c["service_day_type"] for c in ist_list])
    service_dates = np.array([c["service_date_ist"] for c in ist_list])
    service_secs = np.array([c["service_seconds_ist"] for c in ist_list], dtype=int)

    tod_hours = hours + minutes / 60.0
    day_mult_vec = np.where(day_types == "sunday", 0.62, np.where(day_types == "monday", 1.08, 1.0))

    disruption_slot_mask = np.zeros(n_slots, dtype=bool)
    if days >= 7:
        step = 19 if scenario == "standard" else 9
        for d in range(5, days, step):
            base_idx = d * 288 + (108 if d % 2 == 0 else 216)
            disruption_slot_mask[base_idx : min(n_slots, base_idx + 12)] = True

    day_idx_vec = np.arange(n_slots) // 288
    day_shocks = rng.normal(loc=1.0, scale=0.14, size=days + 1)[day_idx_vec]

    source_id = f"metropulse-sim-generator-{scenario}"
    feed_version = source_meta["feedVersion"]
    frames: list[pd.DataFrame] = []

    for st in stations:
        morning_mult, evening_mult = HYPOTHETICAL_STATION_PROFILES.get(st.station_code, (1.0, 1.0))
        # Cache schedule lookup per (service_day_type, service_sec) -> at most 864 entries per station
        sched_cache: dict[tuple[str, int], tuple[int | None, float]] = {}
        hw_arr = np.empty(n_slots, dtype=float)
        arr15_arr = np.empty(n_slots, dtype=float)

        for i in range(n_slots):
            key = (str(day_types[i]), int(service_secs[i]))
            cached = sched_cache.get(key)
            if cached is None:
                cached = compute_corridor_headway_and_arrivals(
                    st, slot_starts[i].to_pydatetime(), bands_by_key
                )
                sched_cache[key] = cached
            hw_arr[i] = float(cached[0]) if cached[0] is not None else np.nan
            arr15_arr[i] = cached[1]

        in_service = ~np.isnan(hw_arr)
        morning_curve = morning_mult * np.exp(-0.5 * ((tod_hours - 9.0) / 1.4) ** 2)
        evening_curve = evening_mult * np.exp(-0.5 * ((tod_hours - 18.25) / 1.65) ** 2)
        midday_base = 0.35 * (morning_mult + evening_mult) / 2.0

        raw_rate = np.where(
            in_service,
            day_mult_vec * (0.45 + midday_base + 3.2 * morning_curve + 3.4 * evening_curve + 0.30 * arr15_arr),
            0.08,
        )
        raw_rate = np.where(
            disruption_slot_mask,
            raw_rate * (1.45 if scenario == "stress_disruption" else 1.28),
            raw_rate,
        )

        # Latent AR(1) autocorrelation shock
        eps = rng.normal(0.0, 0.22, size=n_slots)
        latent = np.zeros(n_slots, dtype=float)
        acc = 0.0
        for i in range(n_slots):
            acc = 0.65 * acc + eps[i]
            latent[i] = acc
        effective_mu = np.maximum(0.02, raw_rate * day_shocks * np.exp(np.clip(latent, -0.7, 0.7)))

        lam = rng.gamma(shape=4.5, scale=effective_mu / 4.5)
        sampled_counts = rng.poisson(lam).astype(float)
        is_missing = rng.random(size=n_slots) < missing_rate

        counts_with_nan = np.where(is_missing, np.nan, sampled_counts)
        cov_arr = np.where(is_missing, "missing", "complete")
        headway_out = np.where(np.isnan(hw_arr), None, hw_arr.astype(object))

        dedup_keys = [f"SIMULATED|{source_id}|{st.station_code}|all|{iso}" for iso in start_iso]
        q_flags = [
            ["simulated_synthetic_observation"]
            + (["missing_observation_window"] if m else [])
            + (["simulated_disruption_wave"] if d else [])
            for m, d in zip(is_missing, disruption_slot_mask)
        ]

        frames.append(
            pd.DataFrame(
                {
                    "stationCode": st.station_code,
                    "corridorId": "purple-indiranagar-whitefield",
                    "direction": "all",
                    "stationOrder": st.corridor_order,
                    "pickupZoneCount": st.pickup_zone_count,
                    "windowStartUtc": start_iso,
                    "windowEndUtc": end_iso,
                    "bucketMinutes": 5,
                    "serviceDateIst": service_dates,
                    "serviceDayType": day_types,
                    "localHourIst": hours,
                    "localMinuteIst": minutes,
                    "dayOfWeekIst": dows,
                    "dataMode": "SIMULATED",
                    "targetUnit": "distinct_new_ride_requests",
                    "coverageState": cov_arr,
                    "observationStatus": "finalized",
                    "actualRideRequestsCount": counts_with_nan,
                    "availableDriversCount": None,
                    "availableSeatsCount": None,
                    "headwaySeconds": headway_out,
                    "scheduledArrivalsCount": np.round(arr15_arr, 3),
                    "disruptionFlag": disruption_slot_mask,
                    "weatherCondition": None,
                    "qualityFlags": q_flags,
                    "sourceId": source_id,
                    "sourceDatasetVersion": feed_version,
                    "observedAtUtc": end_iso,
                    "availableAtUtc": end_iso,
                    "revision": 1,
                    "dedupKey": dedup_keys,
                }
            )
        )

    df = pd.concat(frames, ignore_index=True)
    manifest = {
        "schemaVersion": "1.0.0",
        "datasetKind": "synthetic_simulation",
        "scenario": scenario,
        "seed": seed,
        "days": days,
        "stationCount": len(stations),
        "totalRows": int(len(df)),
        "completeRows": int((df["coverageState"] == "complete").sum()),
        "missingRows": int((df["coverageState"] == "missing").sum()),
        "dateRangeUtc": {
            "startUtc": str(start_iso[0]),
            "endUtc": str(end_iso[-1]),
        },
        "sourceVersion": feed_version,
        "dataMode": "SIMULATED",
        "warning": "Synthetic development/demo simulation dataset. NOT measured Bengaluru passenger demand.",
        "command": (
            f"python -m app.ml.train --mode simulated --seed {seed} --days {days} --scenario {scenario}"
        ),
    }
    return df, manifest


def save_dataset_snapshot(df: pd.DataFrame, manifest: dict, output_dir: Path) -> dict:
    output_dir.mkdir(parents=True, exist_ok=True)
    csv_path = output_dir / "observations.csv"
    manifest_path = output_dir / "manifest.json"
    df.to_csv(csv_path, index=False)
    sha = hashlib.sha256(csv_path.read_bytes()).hexdigest()
    manifest_full = {**manifest, "contentSha256": sha, "observationsFile": csv_path.name}
    manifest_path.write_text(json.dumps(manifest_full, indent=2), encoding="utf-8")
    return manifest_full
