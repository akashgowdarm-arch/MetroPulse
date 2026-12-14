from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np
import pandas as pd


@dataclass(frozen=True)
class ChronologicalSplits:
    train: pd.DataFrame
    val: pd.DataFrame
    test: pd.DataFrame
    summary: dict


def split_chronologically_with_purge(
    feature_df: pd.DataFrame,
    *,
    train_frac: float = 0.65,
    val_frac: float = 0.15,
    purge_buckets: int = 6,
) -> ChronologicalSplits:
    """
    Split global unique aligned UTC timestamps into train -> val -> test chronologically,
    removing `purge_buckets` (default 6 x 5m = 30m) at boundaries so target windows
    [t, t+30) never overlap the next split's prediction origins.
    """
    unique_origins = np.sort(feature_df["originUtc"].unique())
    n = len(unique_origins)
    if n < 30:
        raise ValueError(f"Insufficient unique time origins ({n}) for purged chronological splits.")

    train_end_idx = int(math.floor(n * train_frac))
    val_start_idx = min(n - 10, train_end_idx + purge_buckets)
    val_end_idx = int(math.floor(n * (train_frac + val_frac)))
    test_start_idx = min(n - 5, val_end_idx + purge_buckets)

    if not (0 < train_end_idx < val_start_idx <= val_end_idx < test_start_idx < n):
        raise ValueError("Unable to construct valid non-overlapping purged chronological splits.")

    train_cut = unique_origins[train_end_idx - 1]
    val_start = unique_origins[val_start_idx]
    val_end = unique_origins[val_end_idx - 1]
    test_start = unique_origins[test_start_idx]

    train_df = feature_df.loc[feature_df["originUtc"] <= train_cut].copy()
    val_df = feature_df.loc[
        (feature_df["originUtc"] >= val_start) & (feature_df["originUtc"] <= val_end)
    ].copy()
    test_df = feature_df.loc[feature_df["originUtc"] >= test_start].copy()

    summary = {
        "purgeBuckets": purge_buckets,
        "purgeMinutes": purge_buckets * 5,
        "train": {
            "rows": int(len(train_df)),
            "startUtc": str(pd.Timestamp(train_df["originUtc"].min()).isoformat()),
            "endUtc": str(pd.Timestamp(train_df["originUtc"].max()).isoformat()),
            "stations": int(train_df["stationCode"].nunique()),
        },
        "validation": {
            "rows": int(len(val_df)),
            "startUtc": str(pd.Timestamp(val_df["originUtc"].min()).isoformat()),
            "endUtc": str(pd.Timestamp(val_df["originUtc"].max()).isoformat()),
            "stations": int(val_df["stationCode"].nunique()),
        },
        "test": {
            "rows": int(len(test_df)),
            "startUtc": str(pd.Timestamp(test_df["originUtc"].min()).isoformat()),
            "endUtc": str(pd.Timestamp(test_df["originUtc"].max()).isoformat()),
            "stations": int(test_df["stationCode"].nunique()),
        },
    }
    return ChronologicalSplits(train=train_df, val=val_df, test=test_df, summary=summary)


class TimeslotBaselineForecaster:
    """
    Explainable statistical baseline combining training-split historical station/dayType/hour
    medians with hierarchical fallback (station+hour -> global median).
    """

    def __init__(self) -> None:
        self.slot_table: dict[tuple[str, str, int], dict[int, float]] = {}
        self.station_hour_table: dict[tuple[str, int], dict[int, float]] = {}
        self.global_medians: dict[int, float] = {5: 0.0, 15: 0.0, 30: 0.0}

    def fit(self, train_df: pd.DataFrame) -> TimeslotBaselineForecaster:
        for horizon in (5, 15, 30):
            col = f"target_{horizon}m"
            valid = train_df.loc[train_df[col].notna()]
            self.global_medians[horizon] = (
                float(valid[col].median()) if not valid.empty else 0.0
            )

            grp1 = valid.groupby(["stationCode", "serviceDayType", "localHourIst"])[col].median()
            for (code, day_type, hr), val in grp1.items():
                key = (str(code), str(day_type), int(hr))
                self.slot_table.setdefault(key, {})[horizon] = float(val)

            grp2 = valid.groupby(["stationCode", "localHourIst"])[col].median()
            for (code, hr), val in grp2.items():
                key2 = (str(code), int(hr))
                self.station_hour_table.setdefault(key2, {})[horizon] = float(val)
        return self

    def predict_horizon(self, df: pd.DataFrame, horizon: int) -> np.ndarray:
        fallback = self.global_medians.get(horizon, 0.0)
        preds = np.empty(len(df), dtype=float)
        codes = df["stationCode"].astype(str).tolist()
        days = df["serviceDayType"].astype(str).tolist()
        hours = df["localHourIst"].astype(int).tolist()

        for i, (code, day_t, hr) in enumerate(zip(codes, days, hours)):
            val = self.slot_table.get((code, day_t, hr), {}).get(horizon)
            if val is None:
                val = self.station_hour_table.get((code, hr), {}).get(horizon, fallback)
            preds[i] = max(0.0, float(val))
        return preds


def enforce_horizon_coherence(
    p5: np.ndarray, p15: np.ndarray, p30: np.ndarray
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """
    Ensure cumulative horizons are finite, nonnegative, and monotonic: 0 <= y5 <= y15 <= y30.
    """
    c5 = np.maximum(0.0, np.nan_to_num(p5, nan=0.0, posinf=500.0, neginf=0.0))
    c15 = np.maximum(c5, np.nan_to_num(p15, nan=0.0, posinf=1500.0, neginf=0.0))
    c30 = np.maximum(c15, np.nan_to_num(p30, nan=0.0, posinf=3000.0, neginf=0.0))
    return c5, c15, c30


def compute_regression_metrics(
    y_true: np.ndarray,
    y_pred: np.ndarray,
    *,
    eligible_total: int | None = None,
) -> dict:
    """
    Compute MAE, RMSE, WAPE (None when sum(y_true) == 0), signed forecast bias, and coverage.
    """
    mask = np.isfinite(y_true) & np.isfinite(y_pred)
    n_eval = int(mask.sum())
    if n_eval == 0:
        return {
            "sampleCount": 0,
            "coverageRate": 0.0,
            "mae": None,
            "rmse": None,
            "wape": None,
            "signedBias": None,
        }

    yt = y_true[mask].astype(float)
    yp = y_pred[mask].astype(float)
    err = yp - yt
    mae = float(np.mean(np.abs(err)))
    rmse = float(np.sqrt(np.mean(err**2)))
    signed_bias = float(np.mean(err))
    denom = float(np.sum(np.abs(yt)))
    wape = float(np.sum(np.abs(err)) / denom) if denom > 0.0 else None

    return {
        "sampleCount": n_eval,
        "coverageRate": round(n_eval / eligible_total, 4) if eligible_total else 1.0,
        "mae": round(mae, 4),
        "rmse": round(rmse, 4),
        "wape": round(wape, 4) if wape is not None else None,
        "signedBias": round(signed_bias, 4),
    }


def evaluate_segmented_metrics(
    df: pd.DataFrame,
    y_true: np.ndarray,
    y_pred: np.ndarray,
) -> dict:
    """Break down MAE/RMSE/WAPE/Bias by station, busy vs quiet hours, weekday vs Sunday."""
    per_station: dict[str, dict] = {}
    worst_station: tuple[str, float] | None = None

    for code, idx in df.groupby("stationCode", sort=True).groups.items():
        pos = df.index.get_indexer(idx)
        m = compute_regression_metrics(y_true[pos], y_pred[pos], eligible_total=len(pos))
        per_station[str(code)] = m
        if m["mae"] is not None and (worst_station is None or m["mae"] > worst_station[1]):
            worst_station = (str(code), float(m["mae"]))

    hours = df["localHourIst"].astype(int).to_numpy()
    busy_mask = ((hours >= 7) & (hours <= 11)) | ((hours >= 17) & (hours <= 21))
    quiet_mask = ~busy_mask
    sunday_mask = (df["serviceDayType"] == "sunday").to_numpy()

    return {
        "overall": compute_regression_metrics(y_true, y_pred, eligible_total=len(df)),
        "busyPeakWindows": compute_regression_metrics(y_true[busy_mask], y_pred[busy_mask]),
        "quietOffPeakWindows": compute_regression_metrics(y_true[quiet_mask], y_pred[quiet_mask]),
        "sundayWindows": compute_regression_metrics(y_true[sunday_mask], y_pred[sunday_mask]),
        "worstStationSegment": {
            "stationCode": worst_station[0],
            "mae": worst_station[1],
        }
        if worst_station
        else None,
        "perStation": per_station,
    }


def calibrate_residual_quantiles(
    val_df: pd.DataFrame,
    y_true_val: np.ndarray,
    y_pred_val: np.ndarray,
    *,
    alpha_low: float = 0.10,
    alpha_high: float = 0.90,
) -> dict:
    """
    Time-aware split conformal residual quantiles [q_low, q_high] computed strictly on validation set.
    Interval around prediction p: [max(0, p + q_low), max(expected, p + q_high)].
    """
    mask = np.isfinite(y_true_val) & np.isfinite(y_pred_val)
    if int(mask.sum()) < 20:
        return {"calibrated": False, "globalQ": [-1.0, 2.0], "perStationQ": {}}

    residuals = (y_true_val[mask] - y_pred_val[mask]).astype(float)
    g_low = float(np.quantile(residuals, alpha_low))
    g_high = float(np.quantile(residuals, alpha_high))

    per_station: dict[str, list[float]] = {}
    for code, idx in val_df.groupby("stationCode", sort=True).groups.items():
        pos = val_df.index.get_indexer(idx)
        st_mask = np.isfinite(y_true_val[pos]) & np.isfinite(y_pred_val[pos])
        if int(st_mask.sum()) >= 40:
            st_res = (y_true_val[pos][st_mask] - y_pred_val[pos][st_mask]).astype(float)
            per_station[str(code)] = [
                round(float(np.quantile(st_res, alpha_low)), 4),
                round(float(np.quantile(st_res, alpha_high)), 4),
            ]

    return {
        "calibrated": True,
        "targetNominalCoverage": round(alpha_high - alpha_low, 2),
        "globalQ": [round(g_low, 4), round(g_high, 4)],
        "perStationQ": per_station,
    }


def apply_calibrated_interval(
    station_code: str,
    expected: float,
    calibration_cfg: dict,
) -> tuple[float, float]:
    q_low, q_high = calibration_cfg.get("perStationQ", {}).get(
        station_code, calibration_cfg.get("globalQ", [-1.0, 2.0])
    )
    lower = max(0.0, float(expected + q_low))
    upper = max(expected, float(expected + q_high))
    if lower > expected:
        lower = expected
    return round(lower, 2), round(upper, 2)


def evaluate_interval_coverage(
    df: pd.DataFrame,
    y_true: np.ndarray,
    y_pred: np.ndarray,
    calibration_cfg: dict,
) -> dict:
    mask = np.isfinite(y_true) & np.isfinite(y_pred)
    if int(mask.sum()) == 0:
        return {"empiricalCoverage": None, "meanIntervalWidth": None}

    codes = df["stationCode"].astype(str).to_numpy()[mask]
    yt = y_true[mask]
    yp = y_pred[mask]
    hits = 0
    widths: list[float] = []
    for code, true_v, pred_v in zip(codes, yt, yp):
        lo, hi = apply_calibrated_interval(str(code), float(pred_v), calibration_cfg)
        if lo - 1e-9 <= float(true_v) <= hi + 1e-9:
            hits += 1
        widths.append(hi - lo)

    return {
        "sampleCount": int(len(yt)),
        "empiricalCoverage": round(hits / len(yt), 4),
        "meanIntervalWidth": round(float(np.mean(widths)), 3),
        "targetNominalCoverage": calibration_cfg.get("targetNominalCoverage", 0.80),
    }
