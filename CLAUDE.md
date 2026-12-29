# WhatsApp Gateway

Read AGENTS.md and docs/architecture.md. Use Node 26, npm ci and scripts/check-local.sh with disposable PostgreSQL. Run npm run format when needed. Preserve raw signature verification and durable ingestion. Use parameterized pg repositories, scoped contact upserts, transactional onboarding and idempotent outbound jobs. Keep provider calls outside transactions and ambiguous results on hold. Extend SQL through numbered migrations only. Use synthetic fixtures and fake senders in tests. Do not deploy or touch live data without approval.

Phase 2.1 is tenant opt-in. Read docs/menu-configuration.md and docs/phase-3-integration-contract.md. Preserve contact serialization, immutable snapshots, private assets and the separation of prerecorded samples from customer submissions. Require owner authorization before uploading, sending, migrating a live environment or deploying. Verify native capabilities on both phones before enabling them.
