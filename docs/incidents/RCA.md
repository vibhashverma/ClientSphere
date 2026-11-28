# Incident simulations and RCA (Assessment 15)

Honesty note: the five scenarios are **simulated** by me (no real production traffic). INC-5 contains a real measured defect I introduced and corrected during the work. INC-1..4 describe the failure mode, the guard that prevents it, and the regression test that proves it (`apps/api/tests/incidents.test.ts`, run: 78/78 passing, `evidence/assessment-15/regression-test-run.txt`).

## INC-1 Duplicate imports
- **Symptom:** the same CSV committed twice (double click, retry, re-upload) creates duplicate leads.
- **Reproduce:** commit one import concurrently x2 and its byte-identical re-upload x2.
- **Root cause class:** non-idempotent commit; no file identity.
- **Fix in place:** `imports` row locked `FOR UPDATE` during commit, `status='committed'` makes a second commit 409; partial unique index `(organization_id, file_sha256) WHERE status='committed'` blocks identical re-uploads; rows already in the CRM are flagged `duplicate_of_existing` and skipped.
- **Regression:** INC-1 tests (exactly one 200 among four commits, exactly two leads). **Prevent:** DB constraint, not just UI state.

## INC-2 Wrong lead assignment
- **Symptom:** a lead sits with the wrong rep; nobody knows who moved it.
- **Controls:** only manager/admin may assign; target must be an active sales user inside the manager's team scope; `version` check rejects stale reassignments (409); every assignment writes `audit_logs` (actor, from, to, request id) and notifies the new owner; the old owner loses access instantly (visibility is computed per request).
- **Regression:** INC-2 tests. **Recovery:** reassign (audited).

## INC-3 Failed automation
- **Symptom:** a rule's action keeps failing and records are not updated.
- **Behaviour:** attempts are counted with exponential backoff; after 5 attempts state `dead`, `last_error` kept; deterministic step failures (bad field, missing user) go to `failed` without pointless retries; admin UI/API lists failed executions and `POST /automation/executions/:id/requeue` re-runs only unfinished steps (completed steps are recorded and skipped, sandbox email keyed by `exec:step` so it cannot send twice).
- **Regression:** INC-3 test (dead after 5, fix rule, requeue, succeeds once, one notification).

## INC-4 Inaccurate forecast
- **Risks addressed:** float rounding (money is decimal strings end to end; half-up cents), using stale stage probability (forecast uses the *current* stage), counting closed-lost deals, and leaking restricted deals into a total (visibility applied before sending data to FastAPI).
- **Regression:** forecast compared with an independent SQL calculation (tolerance bound 0.05 because the service rounds per deal while the SQL rounds once; documented in the test) plus unit tests with the 0.10 x 75% half-up case.
- **Limitation:** forecast snapshots and quotas are not implemented, so historical forecast accuracy cannot be audited.

## INC-5 Slow reporting (measured)
- **Symptom:** the forecast/conversion endpoints slow down as opportunities grow.
- **Investigation:** `scripts/slow-report.mjs` loads synthetic opportunities (6 000, with 12 000 history rows) in a rolled-back transaction **without `ANALYZE`** (stale statistics, the realistic condition after bulk loads) and runs `EXPLAIN (ANALYZE, BUFFERS)`. Evidence: `evidence/assessment-15/slow-report-explain-before-after.txt`.
- **Results on this machine:** original query (two correlated subselects per opportunity) **105 ms**; my first fix (aggregate history once and join) **18 170 ms** - a regression: with stale statistics the planner estimated 1 row and ran the aggregate once per opportunity (`loops=6001`); shipped fix (migration 003: `max_stage_position`, `stage_changed_at` maintained by trigger, no history join) **25 ms**, identical result rows (0 differences by `EXCEPT`).
- **Earlier ad-hoc measurement (not saved as evidence):** with freshly analysed 60 000 rows the original query took about 2 s, i.e. it scaled linearly; the trigger removes that cost too. Treat that figure as indicative only.
- **Regression test:** INC-5 (3 001 deals via API in < 3 s; before the fix this took 3.2 s with the aggregate-join variant). **Prevention:** keep reporting inputs as single indexed reads; never rely on the planner for correctness of performance; run `ANALYZE` after bulk loads.
