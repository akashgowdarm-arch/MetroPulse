from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    ml_port: int = 8000
    ml_service_auth_token: str = ""
    model_path: str = ""
    model_registry_dir: str = ""
    data_mode: Literal["live", "scheduled", "historical", "simulation"] = "simulation"
    allow_simulated_models: bool = True
    forecast_ttl_seconds: int = 300


@lru_cache
def get_settings() -> Settings:
    return Settings()
