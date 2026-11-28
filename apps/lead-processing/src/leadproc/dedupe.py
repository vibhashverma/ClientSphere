"""Duplicate *candidate* detection. Candidates are suggestions for human review; merging is done by the Express API."""
from __future__ import annotations

from collections import defaultdict
from difflib import SequenceMatcher

NAME_THRESHOLD = 85  # integer percent: avoids float-comparison surprises


def _pct(a: str, b: str) -> int:
    m = SequenceMatcher(None, a, b)
    # cheap upper bounds first: skips the expensive ratio() for clearly different names
    if m.real_quick_ratio() * 100 < NAME_THRESHOLD or m.quick_ratio() * 100 < NAME_THRESHOLD:
        return 0
    return round(m.ratio() * 100)


def find_candidates(incoming: list[dict], existing: list[dict] | None = None) -> list[dict]:
    """Compare `incoming` against `existing` (and against itself). Records need an 'id' or 'line' as reference.

    Reasons (strongest first): exact_email, exact_phone, similar_name_same_company.
    Deterministic: output sorted by (confidence desc, left, right). Blocking on (company key, last-name prefix) keeps it ~O(n) for
    realistic data instead of O(n^2).
    """
    existing = existing or []
    pool = [("in", r) for r in incoming] + [("ex", r) for r in existing]
    ref = lambda t, r: f"{t}:{r.get('id', r.get('line'))}"  # noqa: E731
    out: dict[tuple[str, str], dict] = {}

    def add(l, r, reason, conf):
        if l[0] == "ex" and r[0] == "ex":
            return  # existing-vs-existing is not part of this import
        a, b = sorted((ref(*l), ref(*r)))
        if a == b:
            return
        cur = out.get((a, b))
        if cur is None or conf > cur["confidence"]:
            out[(a, b)] = {"left": a, "right": b, "reason": reason, "confidence": conf}

    for key in ("email", "phone"):
        idx: dict[str, list] = defaultdict(list)
        for t, r in pool:
            if r.get(key):
                idx[r[key]].append((t, r))
        for group in idx.values():
            for i in range(len(group)):
                for j in range(i + 1, len(group)):
                    add(group[i], group[j], f"exact_{key}", 100 if key == "email" else 95)

    blocks: dict[tuple, list] = defaultdict(list)
    for t, r in pool:
        if r.get("last_name") and r.get("company_key"):
            blocks[(r["company_key"], r["last_name"].lower()[:3])].append((t, r))
    for group in blocks.values():
        for i in range(len(group)):
            for j in range(i + 1, len(group)):
                (_, a), (_, b) = group[i], group[j]
                if a["company_key"] != b["company_key"]:
                    continue
                s = _pct(f"{a['first_name']} {a['last_name']}".lower(), f"{b['first_name']} {b['last_name']}".lower())
                if s >= NAME_THRESHOLD:
                    add(group[i], group[j], "similar_name_same_company", s)
    return sorted(out.values(), key=lambda c: (-c["confidence"], c["left"], c["right"]))
