# lead-processing (Assessment 05)
Pure-Python library: CSV import + validation report, normalization, duplicate *candidates*, configurable explainable scoring.
Not ML: scoring is named rules with integer points. Merging/persisting is done only by the Express API (single writer).

## Run
```powershell
cd apps/lead-processing
python -m pytest -q tests        # 15 tests
python tests/benchmark.py        # 10k-row benchmark (JSON)
```
## Modules
- `normalize.py` email/phone/name/domain/company-key rules (same as `apps/api/src/modules/records.ts`).
- `csvimport.py` header mapping suggestion, per-row errors with physical line numbers, limits (5 MB, 10 000 rows), UTF-8 only, in-file duplicates. Formula-looking cells are kept as text; the API must escape on CSV export.
- `dedupe.py` exact email/phone + fuzzy name within same company; blocked by (company key, last-name prefix); output deterministic.
- `scoring.py` `ScoringConfig` (pydantic, bounded) -> `{score, factors[]}` each factor has name/points/reason.
## Benchmark (this machine, 2026-11-28; see evidence/assessment-05)
10 000 rows: parse 0.68 s, dedupe 3.1 s, score 0.23 s; found 199/199 planted duplicate rows.
Caveat: synthetic names ("Alice0"/"Alice1") fuzzy-match each other, so the 25 k candidate count is an artifact of the generated data, not a precision measurement.
## Status
Library verified by tests. **Not yet wired** into Express (import endpoints) or exposed via FastAPI; that integration is TODO.
