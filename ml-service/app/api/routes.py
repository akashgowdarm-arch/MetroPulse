import hmac
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, status

from app.config import Settings, get_settings
from app.schemas.forecast import (
    BatchForecastRequest,
    BatchForecastResponse,
    ForecastPlaceholderResponse,
    ForecastRequest,
    HealthResponse,
    ReadinessResponse,
)
from app.services.forecasting import (
    ForecastingService,
    ForecastingServicePlaceholder,
    InvalidFeaturePayloadError,
    ModelUnavailableError,
)

router = APIRouter()


def _verify_service_token(
    x_service_token: str | None = Header(default=None, alias="X-Service-Token"),
    settings: Settings = Depends(get_settings),
) -> None:
    expected = settings.ml_service_auth_token.strip()
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="ML_SERVICE_AUTH_TOKEN is not configured on ML service.",
        )
    if not x_service_token or not hmac.compare_digest(x_service_token, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Unauthorized ML service request.",
        )


@router.get("/health", response_model=HealthResponse, tags=["Health"])
def health_check(settings: Settings = Depends(get_settings)) -> HealthResponse:
    service = ForecastingService(
        model_path=settings.model_path,
        registry_dir=settings.model_registry_dir,
        ttl_seconds=settings.forecast_ttl_seconds,
    )
    readiness = service.get_readiness(settings.data_mode, settings.allow_simulated_models)
    return HealthResponse(
        status="ok",
        service="metropulse-ml",
        version="0.5.0",
        data_mode=settings.data_mode,
        model_loaded=readiness.ready,
        timestamp=datetime.now(timezone.utc),
    )


@router.get("/ready", response_model=ReadinessResponse, tags=["Health"])
def readiness_check(settings: Settings = Depends(get_settings)) -> ReadinessResponse:
    service = ForecastingService(
        model_path=settings.model_path,
        registry_dir=settings.model_registry_dir,
        ttl_seconds=settings.forecast_ttl_seconds,
    )
    return service.get_readiness(settings.data_mode, settings.allow_simulated_models)


@router.post(
    "/api/v1/forecast",
    response_model=BatchForecastResponse,
    dependencies=[Depends(_verify_service_token)],
    tags=["Forecasting"],
)
def forecast_batch(
    payload: BatchForecastRequest,
    settings: Settings = Depends(get_settings),
) -> BatchForecastResponse:
    service = ForecastingService(
        model_path=settings.model_path,
        registry_dir=settings.model_registry_dir,
        ttl_seconds=settings.forecast_ttl_seconds,
    )
    try:
        return service.predict_batch(
            payload, allow_simulated=settings.allow_simulated_models
        )
    except InvalidFeaturePayloadError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    except ModelUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc


@router.post(
    "/api/v1/forecast/preview",
    response_model=ForecastPlaceholderResponse,
    status_code=status.HTTP_501_NOT_IMPLEMENTED,
    tags=["Forecasting"],
)
def forecast_preview_placeholder(
    payload: ForecastRequest,
    settings: Settings = Depends(get_settings),
) -> ForecastPlaceholderResponse:
    service = ForecastingServicePlaceholder(model_path=settings.model_path)
    result = service.predict_demand(payload)
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail=result.model_dump(),
    )
