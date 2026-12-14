from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    service: str
    version: str
    data_mode: str
    model_loaded: bool
    timestamp: datetime


class ReadinessResponse(BaseModel):
    ready: bool
    active_mode: Literal["REAL", "SIMULATED"]
    real_model_loaded: bool
    simulated_model_loaded: bool
    active_model_version: str | None = None
    active_algorithm: str | None = None
    feature_schema_version: str
    unavailable_reason: str | None = None


class ForecastRequest(BaseModel):
    station_id: str = Field(..., min_length=2)
    horizon_minutes: Literal[5, 15, 30] = 15


class ForecastPlaceholderResponse(BaseModel):
    station_id: str
    horizon_minutes: int
    model_loaded: bool
    status: Literal["not_implemented"]
    message: str


class StationFeatureInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    station_code: str = Field(..., min_length=2, max_length=24)
    station_order: int = Field(..., ge=1, le=50)
    pickup_zone_count: int = Field(0, ge=0, le=50)
    service_day_type: Literal["monday", "weekday", "sunday", "holiday"]
    local_hour_ist: int = Field(..., ge=0, le=23)
    local_minute_ist: int = Field(..., ge=0, le=59)
    day_of_week_ist: int = Field(..., ge=0, le=6)
    headway_seconds: int | None = Field(default=None, ge=60, le=7200)
    scheduled_arrivals_count: float | None = Field(default=None, ge=0, le=60)
    disruption_flag: bool = False
    lag_req_5m: float | None = Field(default=None, ge=0, le=5000)
    lag_req_15m: float | None = Field(default=None, ge=0, le=5000)
    lag_req_30m: float | None = Field(default=None, ge=0, le=5000)
    lag_req_60m: float | None = Field(default=None, ge=0, le=5000)
    lag_req_7d: float | None = Field(default=None, ge=0, le=5000)
    rolling_mean_60m: float | None = Field(default=None, ge=0, le=5000)
    rolling_max_60m: float | None = Field(default=None, ge=0, le=5000)
    lag_missing_count: int = Field(default=0, ge=0, le=12)


class BatchForecastRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    requested_mode: Literal["REAL", "SIMULATED"] = "SIMULATED"
    origin_utc: datetime
    horizons_minutes: list[Literal[5, 15, 30]] = Field(default=[5, 15, 30], min_length=1, max_length=3)
    stations: list[StationFeatureInput] = Field(..., min_length=1, max_length=32)

    @field_validator("origin_utc")
    @classmethod
    def ensure_tz(cls, v: datetime) -> datetime:
        if v.tzinfo is None:
            raise ValueError("origin_utc must include timezone offset.")
        return v


class HorizonForecastOutput(BaseModel):
    station_code: str
    horizon_minutes: Literal[5, 15, 30]
    target_window_end_utc: datetime
    expected_requests: float
    lower_bound: float
    upper_bound: float
    unit: Literal["expected_new_ride_requests"]
    demand_category: Literal["low", "moderate", "high", "surge", "unknown"]
    explanation_drivers: list[str]
    interval_available: bool


class BatchForecastResponse(BaseModel):
    origin_utc: datetime
    valid_until_utc: datetime
    data_mode: Literal["REAL", "SIMULATED"]
    model_version: str
    algorithm: str
    feature_schema_version: str
    data_quality_status: Literal["complete", "partial_lags", "cold_start"]
    forecasts: list[HorizonForecastOutput]
