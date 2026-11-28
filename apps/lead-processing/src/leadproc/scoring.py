"""Configurable, explainable rule-based lead scoring. This is NOT machine learning: every point comes from a named rule."""
from __future__ import annotations

from pydantic import BaseModel, Field, field_validator

from .normalize import FREE_MAIL


class ScoringConfig(BaseModel):
    work_email: int = Field(20, ge=0, le=50)
    free_email: int = Field(5, ge=0, le=50)
    has_phone: int = Field(15, ge=0, le=50)
    has_company: int = Field(10, ge=0, le=50)
    senior_title: int = Field(25, ge=0, le=50)
    source_points: dict[str, int] = Field(default_factory=lambda: {"referral": 30, "web": 15, "event": 20, "import": 5})
    seniority_keywords: list[str] = Field(default_factory=lambda: ["chief", "cto", "ceo", "cfo", "vp", "vice president", "director", "head of"])

    @field_validator("source_points")
    @classmethod
    def _bounded(cls, v: dict[str, int]):
        if any(not 0 <= p <= 50 for p in v.values()):
            raise ValueError("source points must be between 0 and 50")
        return v


def score_lead(lead: dict, cfg: ScoringConfig | None = None) -> dict:
    """Return {'score': 0-100, 'factors': [{'name','points','reason'}]}. Integer math, deterministic."""
    cfg = cfg or ScoringConfig()
    factors: list[dict] = []

    def add(name: str, pts: int, reason: str):
        if pts:
            factors.append({"name": name, "points": pts, "reason": reason})

    email = lead.get("email")
    if email:
        domain = email.rsplit("@", 1)[-1]
        if domain in FREE_MAIL:
            add("free_email", cfg.free_email, f"Personal mail domain ({domain})")
        else:
            add("work_email", cfg.work_email, f"Business email domain ({domain})")
    if lead.get("phone"):
        add("has_phone", cfg.has_phone, "Phone number provided")
    if lead.get("company"):
        add("has_company", cfg.has_company, "Company provided")
    title = (lead.get("title") or "").lower()
    hit = next((k for k in cfg.seniority_keywords if k in title.split() or k in title), None) if title else None
    if hit:
        add("senior_title", cfg.senior_title, f"Title matches seniority keyword '{hit}'")
    add("source", cfg.source_points.get((lead.get("source") or "").lower(), 0), f"Source '{lead.get('source')}'")
    total = max(0, min(100, sum(f["points"] for f in factors)))
    return {"score": total, "factors": factors}
