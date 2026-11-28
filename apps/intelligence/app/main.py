from __future__ import annotations

import hmac
import json
import os
import sys
import uuid
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Literal

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, ValidationError

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "lead-processing" / "src"))
from leadproc.csvimport import ImportRejected, parse_csv, suggest_mapping  # noqa: E402
from leadproc.dedupe import find_candidates  # noqa: E402
from leadproc.scoring import ScoringConfig, score_lead  # noqa: E402

from . import analytics  # noqa: E402

app = FastAPI(title="ClientSphere Intelligence", version="1.0.0", docs_url="/docs")


def service_token() -> str:
    return os.environ.get("SERVICE_TOKEN", "dev-only-service-token")


def require_service(x_service_token: str | None = Header(default=None)):
    if not x_service_token or not hmac.compare_digest(x_service_token, service_token()):
        raise HTTPException(401, "Invalid service credentials")


@app.middleware("http")
async def request_id(request: Request, call_next):
    rid = request.headers.get("x-request-id") or str(uuid.uuid4())
    request.state.rid = rid
    resp = await call_next(request)
    resp.headers["x-request-id"] = rid
    return resp


def err(request: Request, status: int, code: str, message: str, details=None):
    body = {"error": {"code": code, "message": message, "request_id": request.state.rid}}
    if details:
        body["error"]["details"] = details
    return JSONResponse(status_code=status, content=jsonable_encoder(body))


@app.exception_handler(RequestValidationError)
async def _validation(request: Request, exc: RequestValidationError):
    return err(request, 422, "validation_failed", "Invalid input", [{"path": ".".join(map(str, e["loc"][1:])), "message": e["msg"]} for e in exc.errors()])


@app.exception_handler(HTTPException)
async def _http(request: Request, exc: HTTPException):
    return err(request, exc.status_code, "http_error", str(exc.detail))


@app.exception_handler(Exception)
async def _unhandled(request: Request, exc: Exception):
    print({"level": "error", "msg": "unhandled", "request_id": request.state.rid, "type": type(exc).__name__})
    return err(request, 500, "internal_error", "Unexpected error")


class ExactJSON(JSONResponse):
    """Decimals are serialised as strings (exact), never floats."""

    def render(self, content) -> bytes:
        return json.dumps(content, default=lambda o: o.isoformat() if hasattr(o, "isoformat") else str(o), separators=(",", ":")).encode()


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/ready")
def ready():
    return {"status": "ready"}  # stateless service: no external dependencies to probe


# ---------------- lead processing ----------------
class ImportIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    csv_text: str = Field(max_length=6_000_000)
    mapping: dict[str, str | None] | None = None


@app.post("/v1/import/preview", dependencies=[Depends(require_service)])
def import_preview(body: ImportIn, request: Request):
    try:
        rep = parse_csv(body.csv_text, body.mapping)
    except ImportRejected as e:
        return err(request, 422, "import_rejected", str(e))
    headers = body.csv_text.lstrip("﻿").split("\n", 1)[0].strip().split(",")
    scored = []
    for r in rep.valid:
        s = score_lead(r)
        scored.append({**r, "score": s["score"], "score_factors": s["factors"]})
    return {"summary": rep.summary, "errors": [e.__dict__ for e in rep.errors], "duplicates_in_file": rep.duplicates_in_file,
            "valid": scored, "suggested_mapping": suggest_mapping(headers)}


class CandidatesIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    incoming: list[dict] = Field(max_length=10_000)
    existing: list[dict] = Field(default_factory=list, max_length=50_000)


@app.post("/v1/dedupe/candidates", dependencies=[Depends(require_service)])
def dedupe(body: CandidatesIn):
    return {"candidates": find_candidates(body.incoming, body.existing)}


class ScoreIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    lead: dict
    config: dict | None = None


@app.post("/v1/leads/score", dependencies=[Depends(require_service)])
def score(body: ScoreIn, request: Request):
    try:
        cfg = ScoringConfig(**body.config) if body.config else None
    except ValidationError as e:
        return err(request, 422, "invalid_scoring_config", "Invalid scoring configuration", [{"path": ".".join(map(str, x["loc"])), "message": x["msg"]} for x in e.errors()])
    return score_lead(body.lead, cfg)


# ---------------- sales intelligence ----------------
class Stage(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    name: str
    position: int = Field(ge=1)
    probability: int = Field(ge=0, le=100)
    is_won: bool = False
    is_lost: bool = False


class Opp(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    stage_id: str
    amount: Decimal = Field(ge=0, max_digits=14, decimal_places=2)
    status: Literal["open", "won", "lost"]
    max_position: int = Field(ge=1, default=1)
    created_at: datetime | None = None
    closed_at: datetime | None = None
    expected_close_date: date | None = None


class PipelineIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    stages: list[Stage] = Field(min_length=1, max_length=50)
    opportunities: list[Opp] = Field(max_length=50_000)


def _dump(o: list[Opp]) -> list[dict]:
    return [x.model_dump() for x in o]


@app.post("/v1/analytics/conversion", dependencies=[Depends(require_service)])
def conversion(b: PipelineIn):
    return ExactJSON(analytics.conversion([s.model_dump() for s in b.stages], _dump(b.opportunities)))


@app.post("/v1/analytics/velocity", dependencies=[Depends(require_service)])
def velocity(b: PipelineIn):
    return ExactJSON(analytics.velocity(_dump(b.opportunities)))


@app.post("/v1/analytics/forecast", dependencies=[Depends(require_service)])
def forecast(b: PipelineIn, request: Request):
    probs = {s.id: s.probability for s in b.stages}
    unknown = {o.stage_id for o in b.opportunities if o.status == "open"} - set(probs)
    if unknown:
        return err(request, 422, "unknown_stage", "Opportunities reference stages not in the request")
    return ExactJSON(analytics.forecast(_dump(b.opportunities), probs))


class LeadPrio(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    score: int = Field(ge=0, le=100)
    last_activity: date | None = None
    has_open_opportunity: bool = False


class PrioIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    leads: list[LeadPrio] = Field(max_length=50_000)
    today: date


@app.post("/v1/analytics/lead-priority", dependencies=[Depends(require_service)])
def lead_priority(b: PrioIn):
    return ExactJSON({"leads": analytics.lead_priority([l.model_dump() for l in b.leads], b.today)})
