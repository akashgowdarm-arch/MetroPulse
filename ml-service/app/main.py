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


def initialize_simulation():
    import os
    from pathlib import Path

    if (os.getenv("INIT_SIMULATED_FORECAST") != "true" or
            not settings.allow_simulated_models or settings.data_mode != "simulation" or
            not settings.model_registry_dir):
        return
    root = Path(settings.model_registry_dir).resolve()
    from app.ml.registry import load_active_model_bundle
    if not (root / "index.json").exists():
        from app.ml.synthetic_generator import generate_synthetic_observations
        from app.ml.train import run_training_pipeline
        observations, manifest = generate_synthetic_observations(seed=4205, days=12)
        run_training_pipeline(
            observations_df=observations, dataset_manifest=manifest, data_mode="SIMULATED",
            registry_root=root, seed=4205, activate=True,
        )
    load_active_model_bundle(mode="SIMULATED", registry_root=root)


initialize_simulation()
