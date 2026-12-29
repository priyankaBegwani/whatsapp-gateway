# Gateway conventions

- Phase 1 receives signed Meta webhooks only. Do not add outbound traffic, downloads, business-specific automation or UI.
- Use Node 26, npm ci, strict TypeScript and ESM. Keep Meta parsing in src/providers and SQL in database, event and worker modules.
- Authenticate exact bytes before JSON parsing. Acknowledge only after inbox commit. Keep logs and errors free of customer data and credentials.
- Resolve the active account from the stored phone mapping and WABA. Scope every write. Preserve the lease fence, transaction and unique keys.
- Generate and review Drizzle migrations. Keep tables in gateway, update grants and RLS, and never change an applied migration.
- Run npm run typecheck, npm run lint, npm run format:check, npm test with disposable PostgreSQL, and npm run build. Add regression fixtures for new behavior.
- No deployment, real customer data or production migrations without explicit authorization.
