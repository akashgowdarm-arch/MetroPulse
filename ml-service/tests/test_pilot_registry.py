from app.main import initialize_simulation, settings
from app.ml.registry import load_active_model_bundle


def test_demo_registry(tmp_path, monkeypatch):
    monkeypatch.setenv("INIT_SIMULATED_FORECAST", "true")
    monkeypatch.setattr(settings, "model_registry_dir", str(tmp_path))
    monkeypatch.setattr(settings, "allow_simulated_models", True)
    monkeypatch.setattr(settings, "data_mode", "live")
    initialize_simulation()
    assert not (tmp_path / "index.json").exists()
    monkeypatch.setattr(settings, "data_mode", "simulation")
    initialize_simulation()
    _, meta = load_active_model_bundle(mode="SIMULATED", registry_root=tmp_path)
    assert meta["realOperationalEligible"] is False
    before = (tmp_path / "index.json").read_bytes()
    initialize_simulation()
    assert (tmp_path / "index.json").read_bytes() == before
