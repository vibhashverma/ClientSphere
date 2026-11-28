## What and why

## Checklist
- [ ] Tests added/updated (success, invalid input, authorization, failure path) and passing locally
- [ ] Authorization enforced server-side; no new read path bypasses `policies/visibility.ts`
- [ ] Migration is new (never edits an applied file), backward compatible, and reviewed by database owner
- [ ] No secrets or real personal data; `.env.example` updated if config changed
- [ ] Docs / OpenAPI route table (`apps/api/src/docs/routes.ts`) updated
- [ ] Mocks/sandboxes clearly labelled
