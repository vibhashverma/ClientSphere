import json
import pathlib
import sys
from datetime import date

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402

c = TestClient(app, raise_server_exceptions=False)
H = {"x-service-token": "dev-only-service-token"}
STAGES = [
    {"id": "s1", "name": "Prospecting", "position": 1, "probability": 10},
    {"id": "s2", "name": "Qualified", "position": 2, "probability": 25},
    {"id": "s3", "name": "Proposal", "position": 3, "probability": 50},
    {"id": "s4", "name": "Negotiation", "position": 4, "probability": 75},
    {"id": "s5", "name": "Won", "position": 5, "probability": 100, "is_won": True},
    {"id": "s6", "name": "Lost", "position": 6, "probability": 0, "is_lost": True},
]
OPPS = [
    {"id": "a", "stage_id": "s5", "amount": "1000.10", "status": "won", "max_position": 5, "created_at": "2026-01-01T00:00:00", "closed_at": "2026-01-31T00:00:00"},
    {"id": "b", "stage_id": "s5", "amount": "3000.00", "status": "won", "max_position": 5, "created_at": "2026-01-01T00:00:00", "closed_at": "2026-03-02T00:00:00"},
    {"id": "c", "stage_id": "s6", "amount": "500.00", "status": "lost", "max_position": 2},
    {"id": "d", "stage_id": "s3", "amount": "10000.00", "status": "open", "max_position": 3, "expected_close_date": "2026-12-15"},
    {"id": "e", "stage_id": "s4", "amount": "0.10", "status": "open", "max_position": 4, "expected_close_date": "2026-12-20"},
    {"id": "f", "stage_id": "s1", "amount": "200.00", "status": "open", "max_position": 1},
]
BODY = {"stages": STAGES, "opportunities": OPPS}


def test_health_open_but_analytics_require_token():
    assert c.get("/health").json() == {"status": "ok"} and c.get("/ready").status_code == 200
    r = c.post("/v1/analytics/forecast", json=BODY)
    assert r.status_code == 401 and "request_id" in r.json()["error"]
    assert c.post("/v1/analytics/forecast", json=BODY, headers={"x-service-token": "nope"}).status_code == 401


def test_forecast_exact_decimals_and_reproducible():
    r = c.post("/v1/analytics/forecast", json=BODY, headers=H)
    assert r.status_code == 200
    d = r.json()
    assert d["categories"] == {"closed_won": "4000.10", "commit": "0.08", "best_case": "5000.00", "pipeline": "20.00"}  # 0.10*75% = 0.075 -> 0.08 (half up)
    assert d["weighted_open_total"] == "5020.08"
    assert d["by_month"][0] == {"month": "2026-12", "weighted": "5000.08", "unweighted": "10000.10", "count": 2}
    assert r.text == c.post("/v1/analytics/forecast", json=BODY, headers=H).text


def test_conversion():
    d = c.post("/v1/analytics/conversion", json=BODY, headers=H).json()
    assert d["won"] == 2 and d["lost"] == 1 and d["win_rate_pct"] == "66.67"
    st = {s["stage"]: s for s in d["stages"]}
    assert st["Prospecting"]["reached"] == 6 and st["Prospecting"]["advanced"] == 5 and st["Prospecting"]["conversion_pct"] == "83.33"
    assert st["Negotiation"]["advanced"] == 2  # next stage is terminal: counts won deals


def test_velocity():
    d = c.post("/v1/analytics/velocity", json=BODY, headers=H).json()
    # open=3, avg won=2000.05, win_rate=2/3, avg cycle=(30+60)/2=45  -> 3*2000.05*0.6667/45
    assert d["open_count"] == 3 and d["avg_won_amount"] == "2000.05" and d["avg_cycle_days"] == "45.00"
    assert d["velocity_per_day"] == "88.89"


def test_velocity_without_won_deals_is_explicit_not_error():
    d = c.post("/v1/analytics/velocity", json={"stages": STAGES, "opportunities": OPPS[3:]}, headers=H).json()
    assert d["velocity_per_day"] is None and "undefined" in d["note"]


def test_lead_priority_ranks_and_explains():
    body = {"today": "2026-11-28", "leads": [
        {"id": "x", "score": 50, "last_activity": "2026-11-27", "has_open_opportunity": True},
        {"id": "y", "score": 70, "last_activity": None},
        {"id": "z", "score": 70, "last_activity": "2026-11-01"}]}
    d = c.post("/v1/analytics/lead-priority", json=body, headers=H).json()["leads"]
    assert [(l["id"], l["priority"]) for l in d] == [("z", 69), ("x", 65), ("y", 60)]
    assert any(f["name"] == "idle_penalty" for f in d[0]["factors"])


def test_validation_failures_are_safe():
    bad = {**BODY, "opportunities": [{**OPPS[0], "amount": "-5"}]}
    r = c.post("/v1/analytics/forecast", json=bad, headers=H)
    assert r.status_code == 422 and "Traceback" not in r.text
    assert c.post("/v1/analytics/forecast", json={**BODY, "extra": 1}, headers=H).status_code == 422
    unk = {**BODY, "opportunities": [{**OPPS[3], "stage_id": "nope"}]}
    assert c.post("/v1/analytics/forecast", json=unk, headers=H).json()["error"]["code"] == "unknown_stage"
    assert c.post("/v1/analytics/forecast", content=b"{", headers={**H, "content-type": "application/json"}).status_code == 422


def test_import_preview_and_scoring_over_http():
    csvt = pathlib.Path(__file__).resolve().parents[2].joinpath("lead-processing/samples/leads_sample.csv").read_text()
    r = c.post("/v1/import/preview", json={"csv_text": csvt}, headers=H)
    d = r.json()
    assert r.status_code == 200 and d["summary"]["valid_rows"] == 3 and d["valid"][0]["score_factors"]
    assert c.post("/v1/import/preview", json={"csv_text": "email\nx@y.co"}, headers=H).json()["error"]["code"] == "import_rejected"
    s = c.post("/v1/leads/score", json={"lead": {"email": "a@big.test", "source": "web"}}, headers=H).json()
    assert s["score"] == 35
    assert c.post("/v1/leads/score", json={"lead": {}, "config": {"work_email": 999}}, headers=H).status_code == 422


def test_dedupe_endpoint():
    inc = [{"line": 2, "first_name": "A", "last_name": "B", "email": "a@b.co"}]
    ex = [{"id": "c1", "first_name": "A", "last_name": "B", "email": "a@b.co"}]
    assert c.post("/v1/dedupe/candidates", json={"incoming": inc, "existing": ex}, headers=H).json()["candidates"][0]["reason"] == "exact_email"
