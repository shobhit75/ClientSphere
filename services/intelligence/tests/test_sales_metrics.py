from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)
TOKEN = "test-internal-token"

def test_health_is_available():
    response = client.get("/health/live")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}

def test_sales_summary_requires_internal_service_token(monkeypatch):
    monkeypatch.setenv("INTELLIGENCE_SERVICE_TOKEN", TOKEN)
    response = client.post("/v1/sales/summary", json={
        "open_opportunities": [], "leads_created": 0, "leads_qualified": 0,
        "won_opportunities": 0, "average_sales_cycle_days": 0
    })
    assert response.status_code == 401

def test_sales_summary_is_deterministic_and_explains_assumptions(monkeypatch):
    monkeypatch.setenv("INTELLIGENCE_SERVICE_TOKEN", TOKEN)
    response = client.post(
        "/v1/sales/summary",
        headers={"X-Internal-Service-Token": TOKEN},
        json={
            "open_opportunities": [
                {"amount": 10000, "probability": 50},
                {"amount": 5000, "probability": 80}
            ],
            "leads_created": 20,
            "leads_qualified": 5,
            "won_opportunities": 2,
            "average_sales_cycle_days": 30
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["pipeline_value"] == 15000
    assert body["weighted_forecast"] == 9000
    assert body["lead_qualification_rate"] == 25
    assert body["sales_velocity_days"] == 30
    assert len(body["assumptions"]) == 3
