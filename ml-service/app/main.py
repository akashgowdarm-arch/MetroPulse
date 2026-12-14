from fastapi import FastAPI

from app.api.routes import router
from app.config import get_settings

settings = get_settings()

app = FastAPI(
    title="MetroPulse ML Service",
    version="0.1.0",
    description=(
        "Independent FastAPI service foundation for future MetroPulse demand "
        "forecasting, geographic clustering, and route compatibility scoring."
    ),
)

app.include_router(router)
