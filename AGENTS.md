# Gateway conventions

- Use Node 26, npm ci, strict TypeScript and ESM. PostgreSQL and pooled pg are the only persistence layer.
- Authenticate the exact bytes, then validate and await durable inbox persistence. Never send from the HTTP handler or log customer data, tokens or query strings.
- Keep Meta parsing and HTTP in providers, parameterized data access in database/repositories and English workflow decisions in modules/onboarding. Keep catalogue, AI and downloads out of the gateway.
- Resolve the active WABA and phone ID in PostgreSQL. Preserve transaction-local scope, contact serialization, the inbox fence and unique keys. One transaction must include inbound insertion, state and reply job.
- Require an open customer service window. Hold ambiguous sends for review. External delivery can be duplicated.
- Append numbered SQL under src/database/migrations. Preserve checksums and historical data. Review grants, RLS and the migration rehearsal. Never deploy, migrate production or contact real recipients without approval.
- Run npm ci and scripts/check-local.sh with both disposable PostgreSQL test URLs. Cover new behavior with synthetic tests. The script checks types, lint, formatting, tests and the production build.
