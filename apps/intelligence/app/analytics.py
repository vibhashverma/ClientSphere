"""Pure analytics functions. Money is Decimal end-to-end; same input -> same output.

Assumptions (also in README):
* An opportunity's `max_position` is the furthest stage position it ever reached (Express supplies it from stage history).
* Win rate = won / (won + lost); open deals are excluded.
* Sales velocity (value per day) = open_count * avg_won_amount * win_rate / avg_cycle_days.
* Forecast weights each open deal by its *current* stage probability; categories: commit >= 75, best_case 50-74, pipeline < 50.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

CENT = Decimal("0.01")


def q(v: Decimal) -> Decimal:
    return v.quantize(CENT, rounding=ROUND_HALF_UP)


def pct(num: int, den: int) -> Decimal:
    return Decimal(0) if den == 0 else (Decimal(num) * 100 / Decimal(den)).quantize(CENT, rounding=ROUND_HALF_UP)


def conversion(stages: list[dict], opps: list[dict]) -> dict:
    ordered = sorted((s for s in stages if not s["is_won"] and not s["is_lost"]), key=lambda s: s["position"])
    rows = []
    for i, s in enumerate(ordered):
        reached = sum(1 for o in opps if o["max_position"] >= s["position"])
        nxt = ordered[i + 1]["position"] if i + 1 < len(ordered) else None
        advanced = sum(1 for o in opps if o["max_position"] > s["position"]) if nxt is not None else sum(1 for o in opps if o["status"] == "won")
        rows.append({"stage_id": s["id"], "stage": s["name"], "reached": reached, "advanced": advanced, "conversion_pct": pct(advanced, reached)})
    won = sum(1 for o in opps if o["status"] == "won")
    lost = sum(1 for o in opps if o["status"] == "lost")
    return {"stages": rows, "won": won, "lost": lost, "win_rate_pct": pct(won, won + lost)}


def velocity(opps: list[dict]) -> dict:
    open_ = [o for o in opps if o["status"] == "open"]
    won = [o for o in opps if o["status"] == "won"]
    lost = [o for o in opps if o["status"] == "lost"]
    if not won:
        return {"open_count": len(open_), "avg_won_amount": Decimal("0.00"), "win_rate": Decimal("0"), "avg_cycle_days": None, "velocity_per_day": None, "note": "No won deals in range; velocity undefined"}
    avg_amt = sum((Decimal(o["amount"]) for o in won), Decimal(0)) / len(won)
    win_rate = Decimal(len(won)) / Decimal(len(won) + len(lost))
    cycles = [(o["closed_at"] - o["created_at"]).days for o in won if o.get("closed_at") and o.get("created_at")]
    avg_cycle = Decimal(sum(cycles)) / len(cycles) if cycles else None
    if not avg_cycle:
        return {"open_count": len(open_), "avg_won_amount": q(avg_amt), "win_rate": win_rate.quantize(Decimal("0.0001")), "avg_cycle_days": None, "velocity_per_day": None, "note": "Cycle length unavailable or zero"}
    v = Decimal(len(open_)) * avg_amt * win_rate / avg_cycle
    return {"open_count": len(open_), "avg_won_amount": q(avg_amt), "win_rate": win_rate.quantize(Decimal("0.0001")), "avg_cycle_days": avg_cycle.quantize(CENT), "velocity_per_day": q(v), "note": None}


def forecast(opps: list[dict], stage_prob: dict[str, int]) -> dict:
    months: dict[str, dict] = defaultdict(lambda: {"weighted": Decimal(0), "unweighted": Decimal(0), "count": 0})
    cats = {"closed_won": Decimal(0), "commit": Decimal(0), "best_case": Decimal(0), "pipeline": Decimal(0)}
    for o in opps:
        amt = Decimal(o["amount"])
        if o["status"] == "won":
            cats["closed_won"] += amt
            continue
        if o["status"] == "lost":
            continue
        p = stage_prob[o["stage_id"]]
        cats["commit" if p >= 75 else "best_case" if p >= 50 else "pipeline"] += amt * p / 100
        key = o["expected_close_date"].strftime("%Y-%m") if isinstance(o.get("expected_close_date"), date) else "unscheduled"
        m = months[key]
        m["weighted"] += amt * p / 100
        m["unweighted"] += amt
        m["count"] += 1
    total = sum((v for k, v in cats.items() if k != "closed_won"), Decimal(0))
    return {
        "by_month": [{"month": k, "weighted": q(v["weighted"]), "unweighted": q(v["unweighted"]), "count": v["count"]} for k, v in sorted(months.items())],
        "categories": {k: q(v) for k, v in cats.items()},
        "weighted_open_total": q(total),
    }


def lead_priority(leads: list[dict], today: date) -> list[dict]:
    """priority = score + 10 (activity in last 7 days) + 5 (has open opportunity) - 1 per 14 days idle (max 10)."""
    out = []
    for l in leads:
        factors = [{"name": "score", "points": l["score"]}]
        if l.get("last_activity") and (today - l["last_activity"]).days <= 7:
            factors.append({"name": "recent_activity", "points": 10})
        if l.get("has_open_opportunity"):
            factors.append({"name": "open_opportunity", "points": 5})
        idle = (today - l["last_activity"]).days if l.get("last_activity") else 140
        if idle > 14:
            factors.append({"name": "idle_penalty", "points": -min(10, idle // 14)})
        out.append({"id": l["id"], "priority": sum(f["points"] for f in factors), "factors": factors})
    return sorted(out, key=lambda r: (-r["priority"], r["id"]))
