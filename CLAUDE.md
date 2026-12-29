# WhatsApp Gateway

Read AGENTS.md and docs/architecture.md. Use Node 26, npm ci and scripts/check-local.sh with disposable PostgreSQL. Run npm run format when needed. Preserve raw signature verification and durable ingestion. Use parameterized pg repositories, scoped contact upserts, transactional onboarding and idempotent outbound jobs. Keep provider calls outside transactions and ambiguous results on hold. Extend SQL through numbered migrations only. Use synthetic fixtures and fake senders in tests. Do not deploy or touch live data without approval.
