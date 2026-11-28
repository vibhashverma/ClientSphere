# Role, visibility and field matrix

| Role | Leads | Contacts | Companies | Opportunities | Writes | Special |
|---|---|---|---|---|---|---|
| admin | org | org | org | org | all | audit logs, rules, integrations, restrictions, shares, pipelines |
| sales_manager | team subtree | team subtree | team subtree | team subtree (+ team collaborators) | all but pipelines/rules | assign leads, merge, manage opp team, share records in scope, import |
| sales_rep | own | own | own | own + collaborating | own records | convert leads |
| marketing | org | org | org | none | leads, contacts, companies | import |
| support | none | org | org | none | none (can log activities on visible contacts/companies) | |

Visible also when: a `record_share` targets the user or one of their teams (read, or write with `access='write'`); a contact/company is referenced by a visible opportunity; a company has a visible contact. Removing the share / collaborator / ownership removes access immediately (no caching).
Default field restrictions (seed, editable by admin): `opportunity.amount` hidden for support, marketing; `contact.personal_phone` hidden for support, marketing; `contact.phone` hidden for support. Restricted fields are stripped from every response and also rejected on write (403).
Sensitive-data access (contact phone fields, opportunity amount) is logged to `sensitive_access_logs` whenever a role that may see them receives them (detail, list, company contacts).

Read paths covered by visibility predicates: detail, list, search (`q`), filters, counts (`meta.total`), activity timeline, contact<->company relationship lists, analytics inputs, import duplicate checks (boolean only). Not yet existing (so not covered): exports, webhooks that return CRM records.

Known gap: tenant isolation is enforced in SQL predicates and composite FKs, not by PostgreSQL RLS; a future query that forgets the predicate would not be stopped by the database.
