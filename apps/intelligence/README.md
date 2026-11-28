# intelligence (Assessment 06 + HTTP face of 05)
FastAPI, stateless; owns no data. Express applies visibility rules, then posts only visible rows here.
Auth: `X-Service-Token` (env SERVICE_TOKEN; dev default only). Money = Decimal, serialised as strings.
Endpoints: `/health /ready /v1/import/preview /v1/dedupe/candidates /v1/leads/score /v1/analytics/{conversion,velocity,forecast,lead-priority}` (OpenAPI at /docs).
Formulas/assumptions: top of `app/analytics.py`.
Run: `python -m uvicorn app.main:app --port 8200` (from apps/intelligence). Tests: `python -m pytest -q tests` (9). Benchmark: `python tests/benchmark.py` (20k opps, ~0.7 s/endpoint, sum cross-checked).
No ML is implemented; all figures are arithmetic over supplied data.
