from __future__ import annotations

from datetime import timedelta, timezone
from pathlib import Path
from typing import Literal

import numpy as np
import pandas as pd

from app.ml.corridor import load_corridor_registry
from app.ml.evaluation import apply_calibrated_interval, enforce_horizon_coherence
from app.ml.features import FEATURE_SCHEMA_VERSION, NUMERIC_FEATURES, CATEGORICAL_FEATURES, build_inference_feature_row
from app.ml.registry import RegistrySecurityError, load_active_model_bundle
from app.schemas.forecast import (
    BatchForecastRequest,
    BatchForecastResponse,
    ForecastPlaceholderResponse,
    ForecastRequest,
    HorizonForecastOutput,
    ReadinessResponse,
)

FEATURE_COLS = NUMERIC_FEATURES + CATEGORICAL_FEATURES


class ModelUnavailableError(Exception):
    pass


class InvalidFeaturePayloadError(Exception):
    pass


def _classify_demand(expected: float, horizon: int, thresholds: dict) -> Literal["low", "moderate", "high", "surge", "unknown"]:
    t = thresholds.get(str(horizon))
    if not t or not np.isfinite(expected):
        return "unknown"
    if expected < float(t["lowMax"]):
        return "low"
    if expected < float(t["moderateMax"]):
        return "moderate"
    if expected < float(t["highMax"]):
        return "high"
    return "surge"


def _build_explanation_drivers(
    station_req, expected: float, horizon: int, baseline_val: float
) -> list[str]:
    drivers: list[str] = []
    drivers.append(
        f"Time-slot historical median (~{baseline_val:.1f} req/{horizon}m for {station_req.service_day_type} {station_req.local_hour_ist:02d}:{station_req.local_minute_ist:02d} IST)"
    )
    if station_req.rolling_mean_60m is not None:
        drivers.append(
            f"Recent 60m rate (~{station_req.rolling_mean_60m:.1f} req/5m avg)"
        )
    else:
        drivers.append("Cold-start / sparse recent lags; anchored by station time-slot profile")

    if station_req.headway_seconds is not None:
        hw_min = round(station_req.headway_seconds / 60.0)
        drivers.append(f"Purple Line scheduled ~{hw_min}m train headway")
    else:
        drivers.append("Outside published Metro train headway band")

    if station_req.disruption_flag:
        drivers.append("Active service disruption indicator applied")
    return drivers


class ForecastingService:
    """Phase 5 forecasting runtime with SHA-256 verified artifacts and strict mode isolation."""

    def __init__(self, *, model_path: str = "", registry_dir: str = "", ttl_seconds: int = 300) -> None:
        self.model_path = model_path
        self.registry_root = Path(registry_dir).resolve() if registry_dir else None
        self.ttl_seconds = ttl_seconds
        self._known_station_codes: set[str] = {
            st.station_code for st in load_corridor_registry()[1]
        }

    def _try_load(self, mode: Literal["REAL", "SIMULATED"]) -> tuple[dict, dict] | None:
        if self.registry_root is None:
            return None
        try:
            return load_active_model_bundle(mode=mode, registry_root=self.registry_root)
        except (FileNotFoundError, RegistrySecurityError):
            return None

    def get_readiness(self, configured_data_mode: str, allow_simulated: bool) -> ReadinessResponse:
        target_mode: Literal["REAL", "SIMULATED"] = (
            "SIMULATED" if configured_data_mode == "simulation" else "REAL"
        )
        real_loaded = self._try_load("REAL")
        sim_loaded = self._try_load("SIMULATED") if allow_simulated else None

        active = real_loaded if target_mode == "REAL" else sim_loaded
        if active is not None:
            _, manifest = active
            return ReadinessResponse(
                ready=True,
                active_mode=target_mode,
                real_model_loaded=real_loaded is not None,
                simulated_model_loaded=sim_loaded is not None,
                active_model_version=str(manifest["modelVersion"]),
                active_algorithm=str(manifest["algorithm"]),
                feature_schema_version=FEATURE_SCHEMA_VERSION,
                unavailable_reason=None,
            )

        reason = (
            "No validated REAL demand model is registered; real observations insufficient."
            if target_mode == "REAL"
            else "No active SIMULATED demand model loaded (configure MODEL_REGISTRY_DIR)."
        )
        return ReadinessResponse(
            ready=False,
            active_mode=target_mode,
            real_model_loaded=real_loaded is not None,
            simulated_model_loaded=sim_loaded is not None,
            feature_schema_version=FEATURE_SCHEMA_VERSION,
            unavailable_reason=reason,
        )

    def predict_batch(self, req: BatchForecastRequest, allow_simulated: bool) -> BatchForecastResponse:
        if req.requested_mode == "SIMULATED" and not allow_simulated:
            raise ModelUnavailableError("Simulated forecasting is disabled in this environment.")

        if self.registry_root is None:
            raise ModelUnavailableError("Model registry directory is not configured.")

        try:
            bundle, manifest = load_active_model_bundle(
                mode=req.requested_mode, registry_root=self.registry_root
            )
        except FileNotFoundError as exc:
            raise ModelUnavailableError(str(exc)) from exc
        except RegistrySecurityError as exc:
            raise ModelUnavailableError(f"Artifact verification failed: {exc}") from exc

        for st in req.stations:
            if st.station_code.upper() not in self._known_station_codes:
                raise InvalidFeaturePayloadError(
                    f"Unsupported station_code '{st.station_code}' outside verified corridor registry."
                )

        feature_rows = [
            build_inference_feature_row(
                station_code=st.station_code,
                station_order=st.station_order,
                pickup_zone_count=st.pickup_zone_count,
                origin_utc=req.origin_utc,
                service_day_type=st.service_day_type,
                local_hour_ist=st.local_hour_ist,
                local_minute_ist=st.local_minute_ist,
                day_of_week_ist=st.day_of_week_ist,
                headway_seconds=st.headway_seconds,
                scheduled_arrivals_count=st.scheduled_arrivals_count,
                disruption_flag=st.disruption_flag,
                lag_req_5m=st.lag_req_5m,
                lag_req_15m=st.lag_req_15m,
                lag_req_30m=st.lag_req_30m,
                lag_req_60m=st.lag_req_60m,
                lag_req_7d=st.lag_req_7d,
                rolling_mean_60m=st.rolling_mean_60m,
                rolling_max_60m=st.rolling_max_60m,
                lag_missing_count=st.lag_missing_count,
            )
            for st in req.stations
        ]
        feat_df = pd.DataFrame(feature_rows)

        baseline = bundle["baseline"]
        models_by_horizon: dict[int, object] = bundle.get("modelsByHorizon", {})
        cal_by_horizon: dict[str, dict] = bundle.get("calibrationByHorizon", {})
        thresholds: dict = bundle.get("demandCategoryThresholds", {})

        raw_preds: dict[int, np.ndarray] = {}
        base_preds: dict[int, np.ndarray] = {}
        for h in (5, 15, 30):
            base_preds[h] = baseline.predict_horizon(feat_df, h)
            if h in models_by_horizon:
                raw_preds[h] = np.maximum(0.0, models_by_horizon[h].predict(feat_df[FEATURE_COLS]))
            else:
                raw_preds[h] = base_preds[h]

        c5, c15, c30 = enforce_horizon_coherence(raw_preds[5], raw_preds[15], raw_preds[30])
        coherent = {5: c5, 15: c15, 30: c30}

        # Assess input completeness across requested stations
        missing_lags_total = sum(st.lag_missing_count for st in req.stations)
        all_cold = all(st.rolling_mean_60m is None for st in req.stations)
        data_quality_status: Literal["complete", "partial_lags", "cold_start"] = (
            "cold_start" if all_cold else "partial_lags" if missing_lags_total > 0 else "complete"
        )

        origin_utc = req.origin_utc.astimezone(timezone.utc)
        outputs: list[HorizonForecastOutput] = []

        for idx, st in enumerate(req.stations):
            code = st.station_code.upper()
            for h in req.horizons_minutes:
                exp_val = round(float(coherent[h][idx]), 2)
                cal = cal_by_horizon.get(str(h), {})
                lo, hi = apply_calibrated_interval(code, exp_val, cal)
                drivers = _build_explanation_drivers(
                    st, exp_val, h, float(base_preds[h][idx])
                )
                outputs.append(
                    HorizonForecastOutput(
                        station_code=code,
                        horizon_minutes=h,
                        target_window_end_utc=origin_utc + timedelta(minutes=h),
                        expected_requests=exp_val,
                        lower_bound=lo,
                        upper_bound=hi,
                        unit="expected_new_ride_requests",
                        demand_category=_classify_demand(exp_val, h, thresholds),
                        explanation_drivers=drivers,
                        interval_available=bool(cal.get("calibrated", False)),
                    )
                )

        return BatchForecastResponse(
            origin_utc=origin_utc,
            valid_until_utc=origin_utc + timedelta(seconds=self.ttl_seconds),
            data_mode=req.requested_mode,
            model_version=str(manifest["modelVersion"]),
            algorithm=str(manifest["algorithm"]),
            feature_schema_version=FEATURE_SCHEMA_VERSION,
            data_quality_status=data_quality_status,
            forecasts=outputs,
        )


class ForecastingServicePlaceholder:
    """Preserved placeholder check for legacy /api/v1/forecast/preview when no model is configured."""

    def __init__(self, model_path: str = "") -> None:
        self.model_path = model_path
        self.model_loaded = bool(model_path and Path(model_path).exists())

    def predict_demand(self, request: ForecastRequest) -> ForecastPlaceholderResponse:
        return ForecastPlaceholderResponse(
            station_id=request.station_id,
            horizon_minutes=request.horizon_minutes,
            model_loaded=self.model_loaded,
            status="not_implemented",
            message=(
                "Use authenticated server-to-server POST /api/v1/forecast with verified feature payloads. "
                "Real Bengaluru forecasting remains inactive without validated real observations."
            ),
        )
