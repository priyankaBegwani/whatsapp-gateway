# WhatsApp gateway

Read AGENTS.md and docs/architecture.md. This independent service only ingests and projects authenticated inbound events. Preserve provider isolation, transaction-local tenant scope, idempotency and safe logging. Use Node 26 and npm ci. Verify changes with npm run typecheck, npm run lint, npm run format:check, npm test (including PostgreSQL), and npm run build. Keep synthetic fixtures local and never use live credentials for tests.
