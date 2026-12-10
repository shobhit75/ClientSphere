from uuid import uuid4

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)
TOKEN = "test-internal-token"


def score_request(lead: dict) -> dict:
    return {"leads": [lead]}


def test_lead_scoring_requires_internal_service_token(monkeypatch):
    monkeypatch.setenv("INTELLIGENCE_SERVICE_TOKEN", TOKEN)
    response = client.post(
        "/v1/leads/score",
        json=score_request({
            "lead_id": str(uuid4()),
            "source": "referral",
            "status": "qualified",
            "has_valid_email": True,
            "has_company": True,
            "has_job_title": True,
            "activity_count_30d": 3,
            "age_days": 2,
        }),
    )
    assert response.status_code == 401


def test_lead_scoring_is_deterministic_and_each_point_is_explained(monkeypatch):
    monkeypatch.setenv("INTELLIGENCE_SERVICE_TOKEN", TOKEN)
    lead_id = str(uuid4())
    payload = score_request({
        "lead_id": lead_id,
        "source": " Referral ",
        "status": "qualified",
        "has_valid_email": True,
        "has_company": True,
        "has_job_title": True,
        "activity_count_30d": 8,
        "age_days": 2,
    })
    headers = {"X-Internal-Service-Token": TOKEN}

    first = client.post("/v1/leads/score", headers=headers, json=payload)
    second = client.post("/v1/leads/score", headers=headers, json=payload)

    assert first.status_code == 200
    assert second.status_code == 200
    assert first.json() == second.json()

    body = first.json()
    assert body["method"] == "deterministic_rules"
    assert body["scoring_version"] == "rules-v1"
    assert len(body["limitations"]) == 3
    result = body["results"][0]
    assert result["lead_id"] == lead_id
    assert result["score"] == 100
    assert result["band"] == "high"
    assert result["actionable"] is True
    assert sum(item["points"] for item in result["factors"]) == result["score"]
    assert sum(item["maximum_points"] for item in result["factors"]) == 100
    assert result["factors"][0]["key"] == "source"
    assert "referral" in result["factors"][0]["reason"]
    assert result["factors"][5]["points"] == 15


def test_unknown_source_uses_conservative_baseline_and_unqualified_lead_is_not_actionable(monkeypatch):
    monkeypatch.setenv("INTELLIGENCE_SERVICE_TOKEN", TOKEN)
    response = client.post(
        "/v1/leads/score",
        headers={"X-Internal-Service-Token": TOKEN},
        json=score_request({
            "lead_id": str(uuid4()),
            "source": "unmapped-channel",
            "status": "unqualified",
            "has_valid_email": False,
            "has_company": False,
            "has_job_title": False,
            "activity_count_30d": 0,
            "age_days": 120,
        }),
    )

    assert response.status_code == 200
    result = response.json()["results"][0]
    assert result["score"] == 6
    assert result["band"] == "not_actionable"
    assert result["actionable"] is False
    assert result["factors"][0]["points"] == 5
    assert "conservative 5-point baseline" in result["factors"][0]["reason"]


def test_converted_leads_are_not_actionable_even_when_their_historical_signals_are_strong(monkeypatch):
    monkeypatch.setenv("INTELLIGENCE_SERVICE_TOKEN", TOKEN)
    response = client.post(
        "/v1/leads/score",
        headers={"X-Internal-Service-Token": TOKEN},
        json=score_request({
            "lead_id": str(uuid4()),
            "source": "referral",
            "status": "converted",
            "has_valid_email": True,
            "has_company": True,
            "has_job_title": True,
            "activity_count_30d": 3,
            "age_days": 1,
        }),
    )
    assert response.status_code == 200
    result = response.json()["results"][0]
    assert result["score"] == 80
    assert result["band"] == "not_actionable"
    assert result["actionable"] is False


def test_scoring_rejects_tenant_identifiers_and_direct_personal_data(monkeypatch):
    monkeypatch.setenv("INTELLIGENCE_SERVICE_TOKEN", TOKEN)
    lead = {
        "lead_id": str(uuid4()),
        "source": "website",
        "status": "new",
        "has_valid_email": True,
        "has_company": True,
        "has_job_title": False,
        "activity_count_30d": 1,
        "age_days": 1,
        "organization_id": str(uuid4()),
        "email": "person@example.test",
    }
    response = client.post(
        "/v1/leads/score",
        headers={"X-Internal-Service-Token": TOKEN},
        json=score_request(lead),
    )
    assert response.status_code == 422


def test_scoring_rejects_invalid_ranges_and_duplicate_lead_ids(monkeypatch):
    monkeypatch.setenv("INTELLIGENCE_SERVICE_TOKEN", TOKEN)
    headers = {"X-Internal-Service-Token": TOKEN}
    lead = {
        "lead_id": str(uuid4()),
        "source": "website",
        "status": "new",
        "has_valid_email": True,
        "has_company": False,
        "has_job_title": False,
        "activity_count_30d": 0,
        "age_days": 1,
    }
    invalid = {**lead, "activity_count_30d": -1}
    assert client.post("/v1/leads/score", headers=headers, json=score_request(invalid)).status_code == 422
    assert client.post(
        "/v1/leads/score",
        headers=headers,
        json={"leads": [lead, lead]},
    ).status_code == 422
