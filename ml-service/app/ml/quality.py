from __future__ import annotations

import pandas as pd

MIN_REAL_DAYS_FOR_TRAINING = 14
MIN_COMPLETE_ROWS_PER_STATION = 2000


def assess_observation_quality(df: pd.DataFrame) -> dict:
    """
    Generate an explicit data-quality report distinguishing missing/unavailable windows
    from valid zero-count observations, and separating SIMULATED vs REAL data.
    """
    if df.empty:
        return {
            "totalRows": 0,
            "realRowCount": 0,
            "simulatedRowCount": 0,
            "completeRowCount": 0,
            "missingRowCount": 0,
            "negativeCountErrors": 0,
            "invalidTimestampErrors": 0,
            "zeroCountWindows": 0,
            "dateRangeUtc": None,
            "stationCoverage": {},
            "sufficientForRealTraining": False,
            "sufficiencyReasons": ["Dataset is empty (0 observations)."],
            "sufficientForSimulatedDemo": False,
        }

    data_modes = df["dataMode"].astype(str)
    real_mask = data_modes.isin(["LIVE", "HISTORICAL"])
    sim_mask = data_modes == "SIMULATED"

    counts = pd.to_numeric(df["actualRideRequestsCount"], errors="coerce")
    negative_errors = int((counts < 0).sum())

    start_ts = pd.to_datetime(df["windowStartUtc"], utc=True, errors="coerce")
    end_ts = pd.to_datetime(df["windowEndUtc"], utc=True, errors="coerce")
    invalid_ts = int((start_ts.isna() | end_ts.isna() | (end_ts <= start_ts)).sum())

    complete_mask = df["coverageState"] == "complete"
    missing_mask = df["coverageState"] == "missing"
    zero_windows = int(((counts == 0) & complete_mask).sum())

    station_cov: dict[str, dict] = {}
    for code, grp in df.groupby("stationCode", sort=True):
        c_cnt = int((grp["coverageState"] == "complete").sum())
        m_cnt = int((grp["coverageState"] == "missing").sum())
        tot = int(len(grp))
        station_cov[str(code)] = {
            "total": tot,
            "complete": c_cnt,
            "missing": m_cnt,
            "completenessRate": round(c_cnt / tot, 4) if tot else 0.0,
        }

    # Evaluate sufficiency strictly on REAL observations (never simulated!)
    real_df = df.loc[real_mask]
    real_reasons: list[str] = []
    sufficient_real = False
    if real_df.empty:
        real_reasons.append(
            "Zero real Bengaluru ride-request observations exist; real forecasting remains inactive."
        )
    else:
        real_dates = pd.to_datetime(real_df["windowStartUtc"], utc=True).dt.date.nunique()
        if real_dates < MIN_REAL_DAYS_FOR_TRAINING:
            real_reasons.append(
                f"Only {real_dates} days of real observations (minimum {MIN_REAL_DAYS_FOR_TRAINING} required)."
            )
        min_station_complete = min(
            int((g["coverageState"] == "complete").sum())
            for _, g in real_df.groupby("stationCode")
        )
        if min_station_complete < MIN_COMPLETE_ROWS_PER_STATION:
            real_reasons.append(
                f"Minimum station complete rows is {min_station_complete} (< {MIN_COMPLETE_ROWS_PER_STATION})."
            )
        sufficient_real = len(real_reasons) == 0

    sim_dates = pd.to_datetime(df.loc[sim_mask, "windowStartUtc"], utc=True).dt.date.nunique()
    sufficient_sim = bool((sim_mask & complete_mask).sum() >= 500 and sim_dates >= 7)

    return {
        "totalRows": int(len(df)),
        "realRowCount": int(real_mask.sum()),
        "simulatedRowCount": int(sim_mask.sum()),
        "completeRowCount": int(complete_mask.sum()),
        "missingRowCount": int(missing_mask.sum()),
        "negativeCountErrors": negative_errors,
        "invalidTimestampErrors": invalid_ts,
        "zeroCountWindows": zero_windows,
        "dateRangeUtc": {
            "startUtc": str(start_ts.min().isoformat()),
            "endUtc": str(end_ts.max().isoformat()),
        },
        "stationCoverage": station_cov,
        "sufficientForRealTraining": sufficient_real,
        "sufficiencyReasons": real_reasons,
        "sufficientForSimulatedDemo": sufficient_sim,
    }
