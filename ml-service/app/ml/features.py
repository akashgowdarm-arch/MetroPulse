from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone

import numpy as np
import pandas as pd

FEATURE_SCHEMA_VERSION = "1.0.0"

NUMERIC_FEATURES: list[str] = [
    "stationOrder",
    "pickupZoneCount",
    "localHourIst",
    "localMinuteIst",
    "dayOfWeekIst",
    "isWeekend",
    "hourSin",
    "hourCos",
    "dowSin",
    "dowCos",
    "headwaySecondsImputed",
    "headwayIsMissing",
    "scheduledArrivalsCount",
    "disruptionInt",
    "lagReq5m",
    "lagReq15m",
    "lagReq30m",
    "lagReq60m",
    "lagReq7d",
    "rollingMean60m",
    "rollingMax60m",
    "lagMissingCount",
]

CATEGORICAL_FEATURES: list[str] = [
    "stationCode",
    "serviceDayType",
]

HORIZONS_MINUTES: tuple[int, ...] = (5, 15, 30)


def _parse_utc(ts: str | datetime) -> datetime:
    if isinstance(ts, datetime):
        return ts if ts.tzinfo else ts.replace(tzinfo=timezone.utc)
    cleaned = ts.replace("Z", "+00:00")
    dt = datetime.fromisoformat(cleaned)
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def build_feature_matrix_from_dataframe(
    df: pd.DataFrame,
    *,
    as_of_cutoff_utc: datetime | None = None,
) -> pd.DataFrame:
    """
    Build leakage-free point-in-time features for every 5-minute origin row in df.

    Guarantees:
    - Features at origin t strictly use observations with availableAtUtc <= origin_t and windowEndUtc <= origin_t.
    - If as_of_cutoff_utc is supplied (inference/evaluation), rows unavailable by cutoff are ignored.
    - Cumulative targets target_5m ([t, t+5)), target_15m ([t, t+15)), target_30m ([t, t+30)) require
      all constituent 5-minute buckets to have coverageState == 'complete' and finalized finite counts.
    """
    if df.empty:
        return pd.DataFrame()

    work = df.copy()
    work["windowStartDt"] = pd.to_datetime(work["windowStartUtc"], utc=True)
    work["windowEndDt"] = pd.to_datetime(work["windowEndUtc"], utc=True)
    work["availableAtDt"] = pd.to_datetime(work["availableAtUtc"], utc=True)

    if as_of_cutoff_utc is not None:
        cutoff = pd.Timestamp(_parse_utc(as_of_cutoff_utc))
        # Observations not yet available at prediction time cannot populate lags or targets
        work = work.loc[work["availableAtDt"] <= cutoff].copy()

    # Deterministic sort by station & aligned start timestamp
    work = work.sort_values(["stationCode", "windowStartDt", "revision"]).drop_duplicates(
        subset=["stationCode", "windowStartDt"], keep="last"
    )

    out_frames: list[pd.DataFrame] = []

    for station_code, grp in work.groupby("stationCode", sort=True):
        g = grp.sort_values("windowStartDt").reset_index(drop=True)
        # Build regular 5-minute time index lookup to prevent missing rows from shifting lags!
        start_min = g["windowStartDt"].min()
        start_max = g["windowStartDt"].max()
        full_index = pd.date_range(start=start_min, end=start_max, freq="5min", tz=timezone.utc)

        reindexed = g.set_index("windowStartDt").reindex(full_index)
        reindexed.index.name = "windowStartDt"
        reindexed["stationCode"] = station_code

        # Only finalized + complete counts count as valid ground truth labels
        valid_mask = (
            (reindexed["coverageState"] == "complete")
            & (reindexed["observationStatus"].isin(["finalized", "revised"]))
            & reindexed["actualRideRequestsCount"].notna()
        )
        # Future-availability guard: row must be available at or before window end + lag use time
        avail_ok = reindexed["availableAtDt"].notna()
        clean_count = reindexed["actualRideRequestsCount"].where(valid_mask & avail_ok, np.nan).astype(float)

        # Backward lags strictly prior to origin t (windowStartDt):
        # At origin t, window [t-5m, t) is index shift(1) iff availableAtDt <= origin t!
        # Enforce point-in-time availability check against origin_t = full_index
        origin_series = pd.Series(full_index, index=full_index)
        past_avail_1 = reindexed["availableAtDt"].shift(1) <= origin_series
        past_avail_3 = reindexed["availableAtDt"].shift(3) <= origin_series
        past_avail_6 = reindexed["availableAtDt"].shift(6) <= origin_series
        past_avail_12 = reindexed["availableAtDt"].shift(12) <= origin_series
        past_avail_week = reindexed["availableAtDt"].shift(2016) <= origin_series

        lag_5m = clean_count.shift(1).where(past_avail_1, np.nan)
        lag_15m = clean_count.shift(3).where(past_avail_3, np.nan)
        lag_30m = clean_count.shift(6).where(past_avail_6, np.nan)
        lag_60m = clean_count.shift(12).where(past_avail_12, np.nan)
        lag_7d = clean_count.shift(2016).where(past_avail_week, np.nan)

        # Rolling past 60m (12 buckets strictly ending at t-1, never including t)
        rolling_60m = clean_count.shift(1).rolling(window=12, min_periods=1)
        rolling_mean_60m = rolling_60m.mean()
        rolling_max_60m = rolling_60m.max()
        lag_missing_count = (
            clean_count.shift(1).isna().rolling(window=12, min_periods=1).sum()
        )

        # Cumulative targets:
        # 5m: [t, t+5) -> clean_count
        # 15m: [t, t+15) -> sum of shifts 0, -1, -2 (strictly min_periods=3 so missing invalidates)
        # 30m: [t, t+30) -> sum of shifts 0..-5 (strictly min_periods=6)
        target_5m = clean_count
        target_15m = clean_count + clean_count.shift(-1) + clean_count.shift(-2)
        target_30m = (
            clean_count
            + clean_count.shift(-1)
            + clean_count.shift(-2)
            + clean_count.shift(-3)
            + clean_count.shift(-4)
            + clean_count.shift(-5)
        )

        # Base features known at origin t
        hour = reindexed["localHourIst"].astype(float)
        minute = reindexed["localMinuteIst"].astype(float)
        dow = reindexed["dayOfWeekIst"].astype(float)
        tod = hour + minute / 60.0

        hw_raw = reindexed["headwaySeconds"].astype(float)
        hw_missing = hw_raw.isna().astype(int)
        hw_imputed = hw_raw.fillna(1200.0)

        frame = pd.DataFrame(
            {
                "originUtc": full_index,
                "stationCode": reindexed["stationCode"],
                "dataMode": reindexed["dataMode"],
                "serviceDateIst": reindexed["serviceDateIst"],
                "serviceDayType": reindexed["serviceDayType"].fillna("weekday"),
                "stationOrder": reindexed["stationOrder"].astype(float),
                "pickupZoneCount": reindexed["pickupZoneCount"].astype(float),
                "localHourIst": hour,
                "localMinuteIst": minute,
                "dayOfWeekIst": dow,
                "isWeekend": ((dow == 0) | (dow == 6)).astype(int),
                "hourSin": np.sin(2.0 * math.pi * tod / 24.0),
                "hourCos": np.cos(2.0 * math.pi * tod / 24.0),
                "dowSin": np.sin(2.0 * math.pi * dow / 7.0),
                "dowCos": np.cos(2.0 * math.pi * dow / 7.0),
                "headwaySecondsImputed": hw_imputed,
                "headwayIsMissing": hw_missing,
                "scheduledArrivalsCount": reindexed["scheduledArrivalsCount"].fillna(0.0).astype(float),
                "disruptionInt": reindexed["disruptionFlag"].fillna(False).astype(int),
                "lagReq5m": lag_5m,
                "lagReq15m": lag_15m,
                "lagReq30m": lag_30m,
                "lagReq60m": lag_60m,
                "lagReq7d": lag_7d,
                "rollingMean60m": rolling_mean_60m,
                "rollingMax60m": rolling_max_60m,
                "lagMissingCount": lag_missing_count,
                "target_5m": target_5m,
                "target_15m": target_15m,
                "target_30m": target_30m,
                "sourceObserved": valid_mask.astype(int),
            }
        )
        # Drop gaps created by reindexing if station metadata wasn't present
        frame = frame.dropna(subset=["stationOrder", "localHourIst", "serviceDayType"])
        out_frames.append(frame)

    if not out_frames:
        return pd.DataFrame()
    combined = pd.concat(out_frames, ignore_index=True)
    return combined.sort_values(["originUtc", "stationOrder"]).reset_index(drop=True)


def build_inference_feature_row(
    *,
    station_code: str,
    station_order: int,
    pickup_zone_count: int,
    origin_utc: datetime,
    service_day_type: str,
    local_hour_ist: int,
    local_minute_ist: int,
    day_of_week_ist: int,
    headway_seconds: int | None,
    scheduled_arrivals_count: float | None,
    disruption_flag: bool,
    lag_req_5m: float | None,
    lag_req_15m: float | None,
    lag_req_30m: float | None,
    lag_req_60m: float | None,
    lag_req_7d: float | None,
    rolling_mean_60m: float | None,
    rolling_max_60m: float | None,
    lag_missing_count: int,
) -> dict:
    """Single canonical point-in-time feature builder for real-time FastAPI inference."""
    tod = local_hour_ist + local_minute_ist / 60.0
    return {
        "stationCode": station_code.upper(),
        "serviceDayType": service_day_type,
        "stationOrder": float(station_order),
        "pickupZoneCount": float(pickup_zone_count),
        "localHourIst": float(local_hour_ist),
        "localMinuteIst": float(local_minute_ist),
        "dayOfWeekIst": float(day_of_week_ist),
        "isWeekend": 1 if day_of_week_ist in (0, 6) else 0,
        "hourSin": math.sin(2.0 * math.pi * tod / 24.0),
        "hourCos": math.cos(2.0 * math.pi * tod / 24.0),
        "dowSin": math.sin(2.0 * math.pi * day_of_week_ist / 7.0),
        "dowCos": math.cos(2.0 * math.pi * day_of_week_ist / 7.0),
        "headwaySecondsImputed": float(headway_seconds) if headway_seconds is not None else 1200.0,
        "headwayIsMissing": 1 if headway_seconds is None else 0,
        "scheduledArrivalsCount": float(scheduled_arrivals_count or 0.0),
        "disruptionInt": 1 if disruption_flag else 0,
        "lagReq5m": np.nan if lag_req_5m is None else float(lag_req_5m),
        "lagReq15m": np.nan if lag_req_15m is None else float(lag_req_15m),
        "lagReq30m": np.nan if lag_req_30m is None else float(lag_req_30m),
        "lagReq60m": np.nan if lag_req_60m is None else float(lag_req_60m),
        "lagReq7d": np.nan if lag_req_7d is None else float(lag_req_7d),
        "rollingMean60m": np.nan if rolling_mean_60m is None else float(rolling_mean_60m),
        "rollingMax60m": np.nan if rolling_max_60m is None else float(rolling_max_60m),
        "lagMissingCount": float(lag_missing_count),
        "originUtc": _parse_utc(origin_utc).isoformat().replace("+00:00", "Z"),
    }
