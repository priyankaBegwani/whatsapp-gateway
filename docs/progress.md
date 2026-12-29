# Gateway Phase 2.1

Opt-in catalogue planning now uses the Phase 1 inbox, registration and outbound jobs. See [customer flows](customer-conversation-flows.md), [architecture](architecture.md) and the [client rehearsal](client-demo-guide.md). One open draft per contact doubles as its upload session. Demo requests have a separate flag and never enter the internal event outbox. Generation and payments remain disabled.

Local verification on 2026-12-29 used Node 26 and disposable PostgreSQL databases. scripts/check-local.sh passed type checking, lint, formatting, 43 Vitest tests across seven files, and a production build. Meta and storage were simulated. Three candidate source files passed local decoding. No remote service or handset acceptance was performed.

Next, obtain approval for a test tenant, private storage and curated assets. Verify current Meta account capabilities and rehearse the [device checklist](whatsapp-carousel-testing.md). Review retention, missing assets, translations and commercial terms before customer use. No live migration or deployment has been performed.
