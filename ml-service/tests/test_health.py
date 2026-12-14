from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health_endpoint_returns_ok_without_loaded_model() -> None:
    response = client.get("/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "ok"
    assert data["service"] == "metropulse-ml"
    assert data["model_loaded"] is False
    assert data["data_mode"] in {"live", "scheduled", "historical", "simulation"}


def test_forecast_placeholder_does_not_fabricate_predictions() -> None:
    response = client.post(
        "/api/v1/forecast/preview",
        json={"station_id": "indiranagar", "horizon_minutes": 15},
    )
    assert response.status_code == 501
    detail = response.json()["detail"]
    assert detail["status"] == "not_implemented"
    assert detail["model_loaded"] is False
