# Gateway Phase 2.1

Opt-in catalogue planning now uses the Phase 1 inbox, registration and outbound jobs. See [customer flows](customer-conversation-flows.md), [architecture](architecture.md) and the [client rehearsal](client-demo-guide.md). One open draft per contact doubles as its upload session. Demo requests have a separate flag and never enter the internal event outbox. Generation and payments remain disabled.

Local verification on 2026-12-29 used Node 26 and disposable PostgreSQL databases. scripts/check-local.sh passed type checking, lint, formatting, 43 Vitest tests across seven files, and a production build. Meta and storage were simulated. Three candidate source files passed local decoding. No remote service or handset acceptance was performed.

Next, obtain approval for a test tenant, private storage and curated assets. Verify current Meta account capabilities and rehearse the [device checklist](whatsapp-carousel-testing.md). Review retention, missing assets, translations and commercial terms before customer use. No live migration or deployment has been performed.

## Phase 2.1 asset review

The gateway separates publication, approval and revocation. See the [asset runbook](visual-asset-library.md) and [menu gates](menu-configuration.md). Node 26 checks passed type checking, changed-file lint, 47 tests across seven files with disposable PostgreSQL, and the build. The batch test stages 80 synthetic JPEGs, checks that no mappings appear, registers pending mappings twice without duplicate uploads, and rejects conflicting mappings.

The owner applied 0005 in SQL Editor. After comparing the live columns and constraint with a temporary reference and verifying 0001 through 0004, the operator recorded the missing 0005 history row. All five checksums match repository LF bytes. The runner hashes raw files. Use an LF checkout for migration commands because local Windows CRLF files differ. Do not rerun 0005.

The approved batch reused all 80 private R2 keys and registered 80 distinct pending Supabase mappings across 39 options. All 39 signed previews matched their JPEG digests after registration.

## Phase 2.1 visual approval

The owner authorized Urban and the three corrections. The Urban preview now uses Vivek in the modern interior. The sharing card spells AVAILABLE correctly, the gallery pair carries an AI-generated demo disclosure, and the synthetic sherwani result shows the six buttons and staggered embroidery. Each approved JPEG was verified through a signed link. Prior versions remain private for rollback.

The owner retained classic, shop, royal, luxury and festival as illustrative style examples. The five existing signed JPEGs matched their reviewed hashes. All 80 mappings are approved for Phase 2.1 and the runtime reports 42 of 42 options eligible. Catalogue conversations and carousel mode are now enabled for the active tenant (version 1). Presets still use Vivek. Custom lighting preserves the selected model. The local English and Hindi prompts explain this distinction. No deployment, handset verification or Phase 3 work occurred.

Demo limitations include Vivek's head-only front and profile references, small background crops and synthetic garment illustrations. Keep synthetic examples clearly labeled. Do not claim exact embroidery replication or customer results.

## Carousel trial

Supabase readback confirmed catalogue and carousel enabled, with Quick, Preset, Custom, history and Hindi defaults. Demo, gallery, generation and payments remain off. Local rendering matched six style and four character cards to signed R2 previews and reply IDs. Local outbound sending is off. Verify Render worker revision and configuration, then test customer-initiated conversations on Android and iPhone. No Meta delivery or handset acceptance was tested.

## Quick Catalogue upload recovery

Active uploads keep their buttons across photo acknowledgments for the same draft and library. Customers can type Done, check saving progress or choose a package directly. An expired tap refreshes the upload controls without executing the old choice. A first photo outside a draft offers shoot modes. Registration and final confirmation remain separate.

Node 26 checks passed lint, type checking, all 48 tests on disposable PostgreSQL and the build. No deployment or live messaging. Next, verify single photos, albums, rapid taps and delayed storage on a test phone after an authorized rollout.

## Single-image fallback investigation

The active tenant has carousel enabled and all 42 options eligible. A fallback-only Next reply was recorded against the six-style menu. The previous sender did not distinguish signing failure from explicit rejection in the successful fallback receipt. The local sender now separates those logs, changes the experimental card type and avoids repeating fallback after an image-signing failure. See the [device checklist](whatsapp-carousel-testing.md). No deployment or live test send occurred.

All 49 tests passed serially after two parallel database timeouts. Lint and type checking passed. A simulated POST with six private signed style previews verified card order, IDs and links. Native acceptance is still unverified.

## Show Demo

With demo enabled and the approved pair available, the English and Hindi main menus show a direct before-and-after demo beside Create Catalogue. History remains accessible under More Options. Viewing the signed image starts no requests or generation. The approved R2 JPEG passed a signed retrieval and digest check. All 50 tests, lint, type checking and build passed locally. Live demo was off at verification. Deployment and device testing remain pending.
