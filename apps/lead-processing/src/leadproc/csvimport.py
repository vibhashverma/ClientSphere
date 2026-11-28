"""CSV parsing + validation report with line numbers, size/row limits and in-file duplicate detection."""
from __future__ import annotations

import csv
import io
from dataclasses import dataclass, field

from .normalize import company_key, normalize_domain, normalize_email, normalize_name, normalize_phone

MAX_BYTES = 5 * 1024 * 1024
MAX_ROWS = 10_000
CANONICAL = ("first_name", "last_name", "email", "phone", "company", "title", "source")
ALIASES = {
    "first name": "first_name", "firstname": "first_name", "given name": "first_name",
    "last name": "last_name", "lastname": "last_name", "surname": "last_name", "family name": "last_name",
    "e-mail": "email", "email address": "email", "mobile": "phone", "phone number": "phone", "telephone": "phone",
    "company name": "company", "organization": "company", "organisation": "company", "job title": "title",
    "lead source": "source",
}


class ImportRejected(ValueError):
    """The whole file is unusable (too big, wrong encoding, no header...). Message is safe to show users."""


@dataclass
class RowError:
    line: int  # 1-based physical line in the file (header is line 1)
    field: str
    message: str


@dataclass
class ImportReport:
    valid: list[dict] = field(default_factory=list)
    errors: list[RowError] = field(default_factory=list)
    duplicates_in_file: list[dict] = field(default_factory=list)
    total_rows: int = 0

    @property
    def summary(self) -> dict:
        bad_lines = {e.line for e in self.errors}
        return {"total_rows": self.total_rows, "valid_rows": len(self.valid), "invalid_rows": len(bad_lines),
                "in_file_duplicates": len(self.duplicates_in_file), "error_count": len(self.errors)}


def suggest_mapping(headers: list[str]) -> dict[str, str | None]:
    out: dict[str, str | None] = {}
    for h in headers:
        k = h.strip().lower()
        out[h] = k if k in CANONICAL else ALIASES.get(k)
    return out


def parse_csv(data: bytes | str, mapping: dict[str, str | None] | None = None, *, max_bytes: int = MAX_BYTES, max_rows: int = MAX_ROWS) -> ImportReport:
    raw = data.encode("utf-8") if isinstance(data, str) else data
    if len(raw) > max_bytes:
        raise ImportRejected(f"File is larger than the {max_bytes // 1024} KB limit")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError as e:
        raise ImportRejected("File must be UTF-8 encoded") from e
    if "\x00" in text:
        raise ImportRejected("File does not look like a text CSV")
    reader = csv.reader(io.StringIO(text, newline=""))
    try:
        headers = next(reader)
    except StopIteration as e:
        raise ImportRejected("File is empty") from e
    mapping = mapping or suggest_mapping(headers)
    col = {h: mapping.get(h) for h in headers}
    mapped = {v for v in col.values() if v}
    if not {"first_name", "last_name"} <= mapped:
        raise ImportRejected("Required columns missing: first_name and last_name must be mapped")
    if not ({"email", "phone"} & mapped):
        raise ImportRejected("At least one of email or phone must be mapped")

    report = ImportReport()
    seen_email: dict[str, int] = {}
    seen_phone: dict[str, int] = {}
    for n, row in enumerate(reader, start=2):
        if not any(c.strip() for c in row):
            continue  # blank line
        report.total_rows += 1
        if report.total_rows > max_rows:
            raise ImportRejected(f"File has more than {max_rows} rows")
        if len(row) > len(headers):
            report.errors.append(RowError(n, "*", "Row has more columns than the header"))
            continue
        raw_rec = {col[h]: (row[i] if i < len(row) else "") for i, h in enumerate(headers) if col[h]}
        rec: dict = {}
        errs: list[RowError] = []
        rec["first_name"] = normalize_name(raw_rec.get("first_name"))
        rec["last_name"] = normalize_name(raw_rec.get("last_name"))
        for f in ("first_name", "last_name"):
            if not rec[f]:
                errs.append(RowError(n, f, "Required"))
            elif len(rec[f]) > 100:
                errs.append(RowError(n, f, "Longer than 100 characters"))
        for f, fn in (("email", normalize_email), ("phone", normalize_phone)):
            try:
                rec[f] = fn(raw_rec.get(f))
            except ValueError as e:
                rec[f] = None
                errs.append(RowError(n, f, str(e)))
        if not rec["email"] and not rec["phone"] and not any(e.field in ("email", "phone") for e in errs):
            errs.append(RowError(n, "email", "Provide an email or a phone number"))
        rec["company"] = normalize_name(raw_rec.get("company")) or None
        rec["company_key"] = company_key(rec["company"]) or None
        rec["domain"] = normalize_domain(rec["email"]) if rec["email"] else None
        rec["title"] = (raw_rec.get("title") or "").strip() or None
        rec["source"] = (raw_rec.get("source") or "").strip().lower() or "import"
        rec["line"] = n
        if errs:
            report.errors.extend(errs)
            continue
        dup_of = seen_email.get(rec["email"]) if rec["email"] else None
        if dup_of is None and rec["phone"]:
            dup_of = seen_phone.get(rec["phone"])
        if dup_of is not None:
            report.duplicates_in_file.append({"line": n, "duplicate_of_line": dup_of, "email": rec["email"], "phone": rec["phone"]})
            continue
        if rec["email"]:
            seen_email[rec["email"]] = n
        if rec["phone"]:
            seen_phone[rec["phone"]] = n
        report.valid.append(rec)
    return report
