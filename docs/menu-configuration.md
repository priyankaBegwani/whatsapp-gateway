# Tenant configuration

First rehearse migrations on a disposable database, reapply scripts/grants.sql as owner and check readiness. Existing tenants retain the legacy registration flow until explicitly enabled. Merge this example under gateway.tenants.onboarding_config using the intended tenant ID. Preserve existing business settings.

```sql
UPDATE gateway.tenants
SET onboarding_config=jsonb_set(onboarding_config,'{catalogue}',
 '{"enabled":true,"version":1,"quick":true,"preset":true,"custom":true,
 "history":true,"hindi":true,"demo":true,"gallery":true,"carousel":false,
 "generation":false,"payments":false}'::jsonb)
WHERE id=$1;
```

Use a parameterized owner operation. Keep demo and gallery off until approval. Native carousel, demo, gallery and the catalogue module default off. Omit flowId, support and pricing to hide them. Use a published static Flow numeric ID string, an approved international phone number and approved pricing text respectively. The optional labels map accepts pairs such as `{"create":["Create Catalogue","कैटलॉग बनाएं"]}`. Use unique concise titles up to 20 characters. Increment version on menu changes. Generation and payments reject true. Change library title, description, position, active, config and version through reviewed SQL. Shared definitions have a null tenant ID. Use globally unique IDs for tenant-specific additions. Only approved tenant assets can be rendered.

- With demo enabled and an approved pair preview, both first and returning menus offer Create Catalogue, Show Demo and More Options. My Catalogues moves to More Options when history is enabled. Show Demo uses the gallery pair asset even when the general gallery is off.
- Without the demo pair, the first menu offers Create Catalogue, available samples and More Options. Returning customers see My Catalogues when history is enabled. A greeting during upload refreshes the photo prompt. A greeting with a draft outside upload offers Resume Request, Start New and Main Menu.
- Creation offers Use Last Style or Choose New Style when configured, then Quick Catalogue, Preset Photoshoot or Custom Photoshoot. Custom requires a complete character.
- More Options contains available samples, My Profile, My Saved Style, approved Pricing Information, Help and Support, Main Menu.
- My Profile edits name, company and language. Change saved preferences by editing a request before confirmation and choosing Save style. Clear style removes the explicit default. Last confirmed settings remain available from history.

Workers need EVENT_PROCESSOR_ENABLED where applicable, REGISTRATION_ENABLED, OUTBOUND_ENABLED, WHATSAPP_ACCESS_TOKEN, the approved Graph version and R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY in addition to existing secrets. Use a dedicated private bucket and limited object read/write credentials. Configure R2 before enabling catalogue intake. No new public endpoint or payment setting is required.

## Optional Flow

Use a published, static, terminal DETAILS screen with optional category, design, colour and description strings (40, 40, 40 and 120 characters). Return these keys through complete with the issued flow_token. Test nfm_reply on the intended account. Replying in chat accepts one line instead. No dynamic endpoint, encrypted data exchange, picker or external form is implemented. Profile changes and custom requirements use chat. Remove flowId if unsupported.

## Asset gates

Only active options with current tenant approval for all required roles enter the picker. Characters need all six views. Backgrounds and poses require preview and reference. Styles, gallery and output cards require a preview. Packages require their configured poses. Styles also require their configured character, background and poses. Samples require preview and result plus their style, package and output.

Quick requires Classic, wholesale and an available package. Preset requires an eligible style, wholesale and a package. Custom requires eligible styling, poses and an output. If no enabled mode is ready, Create is hidden. Saved selections and confirmation are rechecked against the eligible library. Changed library contents invalidate old replies and suppress stale queued catalogue messages. Send Menu to refresh. Registration, historical snapshots, generation and payment settings are unchanged.
