"""Deterministic normalization. Rules mirror apps/api/src/modules/records.ts (normEmail/normPhone/normDomain)."""
from __future__ import annotations

import re

_EMAIL = re.compile(r"^[A-Za-z0-9._%+\-']+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)+$")
FREE_MAIL = frozenset({"gmail.com", "yahoo.com", "outlook.com", "hotmail.com", "icloud.com", "proton.me", "aol.com"})
_SUFFIX = re.compile(r"\b(incorporated|inc|llc|ltd|limited|gmbh|corp|corporation|co|company|plc)\b\.?", re.I)


def normalize_email(value: str | None) -> str | None:
    """Lower-case + trim. Returns None when empty; raises ValueError when malformed."""
    if value is None or not value.strip():
        return None
    v = value.strip().lower()
    if len(v) > 254 or not _EMAIL.match(v):
        raise ValueError("invalid email address")
    return v


def normalize_phone(value: str | None) -> str | None:
    """Keep digits and a leading '+'. 7-15 digits required (E.164 max)."""
    if value is None or not value.strip():
        return None
    t = value.strip()
    if re.search(r"[A-Za-z]", re.sub(r"(?i)\b(ext|x)\.?\s*\d+$", "", t)):
        raise ValueError("invalid phone number")
    digits = re.sub(r"\D", "", re.sub(r"(?i)\b(ext|x)\.?\s*\d+$", "", t))
    if not 7 <= len(digits) <= 15:
        raise ValueError("phone must have 7-15 digits")
    return ("+" if t.startswith("+") else "") + digits


def normalize_name(value: str | None) -> str:
    """Collapse whitespace; capitalize only words that are all lower/upper (keeps 'McDonald')."""
    v = re.sub(r"\s+", " ", (value or "").strip())
    return " ".join(w.capitalize() if (w.islower() or w.isupper()) else w for w in v.split(" "))


def normalize_domain(value: str | None) -> str | None:
    if value is None or not value.strip():
        return None
    v = value.strip().lower()
    if "@" in v:
        v = v.split("@", 1)[1]
    v = re.sub(r"^https?://", "", v)
    v = re.sub(r"^www\.", "", v)
    v = re.sub(r"[/?#].*$", "", v)
    return v or None


def company_key(value: str | None) -> str:
    """Comparison key: lower-case, legal suffixes and punctuation removed."""
    v = _SUFFIX.sub(" ", (value or "").lower())
    return re.sub(r"[^a-z0-9]+", " ", v).strip()
