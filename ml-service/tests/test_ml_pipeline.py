from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.main import app
from app.ml.corridor import get_ist_context, load_corridor_registry
from app.ml.evaluation import (
    compute_regression_metrics,
    enforce_horizon_coherence,
    split_chronologically_with_purge,
)
from app.ml.features import build_feature_matrix_from_dataframe
from app.ml.quality import assess_observation_quality
from app.ml.registry import (
    RegistrySecurityError,
    load_active_model_bundle,
    register_model_artifact,
)
from app.ml.synthetic_generator import generate_synthetic_observations
from app.ml.train import run_training_pipeline


def test_corridor_registry_parity_and_ist_service_rollover() -> None:
    meta, stations, _ = load_corridor_registry()
    assert meta["feedVersion"] == "20261205"
    assert len(stations) == 16
    assert stations[0].station_code == "IDN"
    assert stations[-1].station_code == "WHTM"

    # 2026-12-07 22:00:00Z = 2026-12-08 03:30:00 IST -> rolls back to 2026-12-07 service date (Monday)
    ctx = get_ist_context(datetime(2026, 12, 7, 22, 0, 0, tzinfo=timezone.utc))
    assert ctx["local_hour_ist"] == 3
    assert ctx["service_date_ist"] == "2026-12-07"
    assert ctx["service_day_type"] == "monday"


def test_quality_assessment_distinguishes_missing_vs_zero_and_blocks_real_without_data() -> None:
    df, _ = generate_synthetic_observations(seed=101, days=2, missing_rate=0.1)
    q = assess_observation_quality(df)
    assert q["simulatedRowCount"] == len(df)
    assert q["realRowCount"] == 0
    assert q["missingRowCount"] > 0
    assert q["zeroCountWindows"] >= 0
    assert q["sufficientForRealTraining"] is False

    # Flag negative count and invalid timestamp without silent coercion
    corrupted = df.iloc[:3].copy()
    corrupted.loc[corrupted.index[0], "actualRideRequestsCount"] = -5
    corrupted.loc[corrupted.index[1], "windowEndUtc"] = corrupted.loc[
        corrupted.index[1], "windowStartUtc"
    ]
    q_bad = assess_observation_quality(corrupted)
    assert q_bad["negativeCountErrors"] == 1
    assert q_bad["invalidTimestampErrors"] == 1


def test_point_in_time_feature_leakage_prevention_and_purged_splits() -> None:
    df, _ = generate_synthetic_observations(seed=202, days=10, missing_rate=0.05)
    feat_orig = build_feature_matrix_from_dataframe(df)

    # Mutate future target values at a chosen timestamp t0 + 15m and verify origin t0 features unchanged
    t_mid = feat_orig["originUtc"].sort_values().unique()[len(feat_orig["originUtc"].unique()) // 2]
    future_ts_iso = (pd.Timestamp(t_mid) + pd.Timedelta(minutes=15)).isoformat().replace("+00:00", "Z")
    df_mut = df.copy()
    df_mut.loc[df_mut["windowStartUtc"] == future_ts_iso, "actualRideRequestsCount"] = 9999.0
    feat_mut = build_feature_matrix_from_dataframe(df_mut)

    row_orig = feat_orig.loc[feat_orig["originUtc"] == t_mid].sort_values("stationCode")
    row_mut = feat_mut.loc[feat_mut["originUtc"] == t_mid].sort_values("stationCode")
    pd.testing.assert_frame_equal(
        row_orig.drop(columns=["target_5m", "target_15m", "target_30m"]).reset_index(drop=True),
        row_mut.drop(columns=["target_5m", "target_15m", "target_30m"]).reset_index(drop=True),
    )

    # Unfinalized future availableAtUtc cannot enter cutoff features
    df_delayed = df.copy()
    latest_ts = df_delayed["windowStartUtc"].max()
    df_delayed.loc[df_delayed["windowStartUtc"] == latest_ts, "availableAtUtc"] = (
        pd.Timestamp(latest_ts) + pd.Timedelta(hours=2)
    ).isoformat().replace("+00:00", "Z")
    feat_cutoff = build_feature_matrix_from_dataframe(
        df_delayed, as_of_cutoff_utc=pd.Timestamp(latest_ts).to_pydatetime()
    )
    assert (feat_cutoff["originUtc"] == pd.Timestamp(latest_ts)).sum() == 0

    # Purged chronological splits preserve strict monotonic separation
    splits = split_chronologically_with_purge(feat_orig)
    assert splits.train["originUtc"].max() < splits.val["originUtc"].min()
    assert splits.val["originUtc"].max() < splits.test["originUtc"].min()


def test_wape_zero_denominator_and_horizon_coherence() -> None:
    m = compute_regression_metrics(np.array([0.0, 0.0, 0.0]), np.array([0.5, 0.1, 0.0]))
    assert m["wape"] is None
    assert m["mae"] == pytest.approx(0.2)

    p5, p15, p30 = enforce_horizon_coherence(
        np.array([-2.0, 6.0]), np.array([4.0, 5.0]), np.array([3.0, 12.0])
    )
    assert np.all(p5 >= 0.0)
    assert np.all(p5 <= p15)
    assert np.all(p15 <= p30)


def test_end_to_end_training_calibration_tamper_detection_and_fastapi_auth(tmp_path: Path) -> None:
    reg_root = tmp_path / "registry"
    df, ds_manifest = generate_synthetic_observations(seed=4205, days=10, missing_rate=0.04)

    # Training REAL with SIMULATED dataset must raise
    with pytest.raises(ValueError, match="cannot contain SIMULATED rows"):
        run_training_pipeline(
            observations_df=df,
            dataset_manifest=ds_manifest,
            data_mode="REAL",
            registry_root=reg_root,
        )

    manifest = run_training_pipeline(
        observations_df=df,
        dataset_manifest=ds_manifest,
        data_mode="SIMULATED",
        seed=4205,
        registry_root=reg_root,
        activate=True,
    )
    assert manifest["dataMode"] == "SIMULATED"
    assert manifest["realOperationalEligible"] is False
    assert manifest["metricsSummary"]["selectedTestByHorizon"]["15"]["mae"] is not None
    assert manifest["metricsSummary"]["intervalCoverageByHorizon"]["15"]["empiricalCoverage"] >= 0.5

    # Sim model promotion to REAL mode must fail
    with pytest.raises(RegistrySecurityError):
        register_model_artifact(
            bundle={"baseline": None},
            manifest={**manifest, "modelVersion": "bad-promo"},
            registry_root=reg_root,
            activate_for_mode="REAL",
        )

    # Check artifact load succeeds, then test SHA-256 tamper rejection
    _, loaded_manifest = load_active_model_bundle(mode="SIMULATED", registry_root=reg_root)
    version = loaded_manifest["modelVersion"]
    artifact_file = reg_root / "versions" / version / "model_bundle.joblib"
    artifact_file.write_bytes(b"corrupted-bytes")
    with pytest.raises(RegistrySecurityError, match="SHA-256 mismatch"):
        load_active_model_bundle(mode="SIMULATED", registry_root=reg_root)

    # Restore valid artifact by re-registering into isolated registry for API tests
    manifest2 = run_training_pipeline(
        observations_df=df,
        dataset_manifest=ds_manifest,
        data_mode="SIMULATED",
        seed=4205,
        registry_root=reg_root,
        activate=True,
        model_version="mp-sim-api-test-v1",
    )
    assert manifest2["modelVersion"] == "mp-sim-api-test-v1"

    override_settings = Settings(
        ml_service_auth_token="test-internal-ml-secret-12345",
        model_registry_dir=str(reg_root),
        data_mode="simulation",
        allow_simulated_models=True,
    )
    app.dependency_overrides[get_settings] = lambda: override_settings
    try:
        client = TestClient(app)

        ready_res = client.get("/ready")
        assert ready_res.status_code == 200
        assert ready_res.json()["ready"] is True
        assert ready_res.json()["real_model_loaded"] is False
        assert ready_res.json()["simulated_model_loaded"] is True

        # Unauthorized without X-Service-Token -> 401
        unauth = client.post(
            "/api/v1/forecast",
            json={
                "requested_mode": "SIMULATED",
                "origin_utc": "2026-12-08T03:30:00Z",
                "horizons_minutes": [5, 15, 30],
                "stations": [
                    {
                        "station_code": "IDN",
                        "station_order": 1,
                        "pickup_zone_count": 1,
                        "service_day_type": "weekday",
                        "local_hour_ist": 9,
                        "local_minute_ist": 0,
                        "day_of_week_ist": 2,
                        "headway_seconds": 240,
                        "scheduled_arrivals_count": 3.75,
                    }
                ],
            },
        )
        assert unauth.status_code == 401

        # Valid SIMULATED inference batch
        ok_res = client.post(
            "/api/v1/forecast",
            headers={"X-Service-Token": "test-internal-ml-secret-12345"},
            json={
                "requested_mode": "SIMULATED",
                "origin_utc": "2026-12-08T03:30:00Z",
                "horizons_minutes": [5, 15, 30],
                "stations": [
                    {
                        "station_code": "IDN",
                        "station_order": 1,
                        "pickup_zone_count": 1,
                        "service_day_type": "weekday",
                        "local_hour_ist": 9,
                        "local_minute_ist": 0,
                        "day_of_week_ist": 2,
                        "headway_seconds": 240,
                        "scheduled_arrivals_count": 3.75,
                        "lag_req_5m": 4.0,
                        "rolling_mean_60m": 3.8,
                    }
                ],
            },
        )
        assert ok_res.status_code == 200
        body = ok_res.json()
        assert body["data_mode"] == "SIMULATED"
        assert len(body["forecasts"]) == 3
        f5, f15, f30 = body["forecasts"]
        assert 0.0 <= f5["expected_requests"] <= f15["expected_requests"] <= f30["expected_requests"]
        for f in body["forecasts"]:
            assert f["lower_bound"] >= 0.0
            assert f["lower_bound"] <= f["expected_requests"] <= f["upper_bound"]
            assert len(f["explanation_drivers"]) >= 2

        # REAL mode requested with no REAL artifact -> 503 (never fallback silently to SIMULATED!)
        real_req = client.post(
            "/api/v1/forecast",
            headers={"X-Service-Token": "test-internal-ml-secret-12345"},
            json={
                "requested_mode": "REAL",
                "origin_utc": "2026-12-08T03:30:00Z",
                "horizons_minutes": [15],
                "stations": [
                    {
                        "station_code": "IDN",
                        "station_order": 1,
                        "pickup_zone_count": 1,
                        "service_day_type": "weekday",
                        "local_hour_ist": 9,
                        "local_minute_ist": 0,
                        "day_of_week_ist": 2,
                    }
                ],
            },
        )
        assert real_req.status_code == 503

        # Invalid extra field -> 422
        extra_req = client.post(
            "/api/v1/forecast",
            headers={"X-Service-Token": "test-internal-ml-secret-12345"},
            json={
                "requested_mode": "SIMULATED",
                "origin_utc": "2026-12-08T03:30:00Z",
                "unexpectedAdminFlag": True,
                "stations": [],
            },
        )
        assert extra_req.status_code == 422
    finally:
        app.dependency_overrides.clear()
