# Gateway conventions

- Use Node 26, npm ci, strict TypeScript and ESM. PostgreSQL and pooled pg are the only persistence layer.
- Authenticate the exact bytes, then validate and await durable inbox persistence. Never send from the HTTP handler or log customer data, tokens or query strings.
- Keep Meta parsing and HTTP in providers, parameterized data access in database/repositories and registration in modules/onboarding. Keep catalogue planning in modules/catalogue. Never connect generation or payments during Phase 2.1.
- Resolve the active WABA and phone ID in PostgreSQL. Preserve transaction-local scope, contact serialization, the inbox fence and unique keys. One transaction must include inbound insertion, state and reply job.
- Require an open customer service window. Hold ambiguous sends for review. External delivery can be duplicated.
- Append numbered SQL under src/database/migrations. Preserve checksums and historical data. Review grants, RLS and the migration rehearsal. Never deploy, migrate production or contact real recipients without approval.
- Run npm ci and scripts/check-local.sh with both disposable PostgreSQL test URLs. Cover new behavior with synthetic tests. The script checks types, lint, formatting, tests and the production build.

Phase 2.1 is tenant opt-in. Read docs/menu-configuration.md and docs/phase-3-integration-contract.md. Preserve contact serialization, immutable snapshots, private assets and the separation of prerecorded samples from customer submissions. Require owner authorization before uploading, sending, migrating a live environment or deploying. Verify native capabilities on both phones before enabling them.
