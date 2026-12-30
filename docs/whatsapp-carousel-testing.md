# WhatsApp acceptance checklist

Local mocks cover payload construction and simulated errors only. Check the target app's [Graph version](https://developers.facebook.com/docs/graph-api/changelog/versions), current Cloud API reference, WABA permissions, media retention and eligibility before turning on native cards. The repository defaults to v26.0. Meta's [image send example](https://www.postman.com/meta/whatsapp-business-platform/http-request/13382743-2e99d361-eef7-47be-948f-19d80a086f2e) and [Flows collection](https://www.postman.com/meta/whatsapp-business-platform/documentation/y5swede/moved-whatsapp-flows-api) are useful starting points. The official native carousel schema and account rollout remain unverified. Treat its payload as experimental.

Run on Android and iPhone separately. Record date, OS, WhatsApp version, Graph version, enabled features, redacted message IDs and delivery status. Do not record secrets or signed URLs.

- [ ] Open a customer-initiated service window. Verify personalized registration, phone and profile handling, English and Hindi labels.
- [ ] With carousel off, verify image header, selection and Next. Check missing objects fall back without broken links.
- [ ] After official validation, turn carousel on. Test two, six and ten cards. Check uniform image headers, card descriptions, one quick reply each, swipe, order and correct inbound IDs. Test one card and paging beyond ten.
- [ ] Change a configuration and tap an old selection. Repeat with another tenant's option. Confirm no mutation.
- [ ] Test explicit rejection, ambiguous network failure and asynchronous delivery failure. Inspect outbound queue. Never retry unknown delivery automatically. Disable native mode if incompatible.
- [ ] Test supported static Flow, chat alternative and expired token. Check Help pause and Resume.
- [ ] Send a document and multiple images, including corrupt, duplicate and small images. Check stored counts, removal, cancellation and restart.
- [ ] Review the prerecorded label, link expiry, request changes and approval history. Verify no sample event goes to real requests.
- [ ] Check expiry outside 24 hours without unsolicited sends. Reopen by messaging the business.

## Diagnosing a single card

Native cards use private, on-demand JPEG copies under the tenant's `carousel/v1/` prefix. The gateway fits the entire source into the middle 552 pixels of a 1200 × 676 canvas and keys the copy by source path and ETag. Single-card fallback and generation retain the original assets. Check a new carousel on both phones with Classic Studio, Luxury and Vivek. Verify hair and feet remain visible where present in the source, then check that Select opens the correct option. Already delivered messages retain their previous headers.

Use Preset Photoshoot after upload for six styles or Custom Photoshoot for four characters. Quick Catalogue offers packages without images. A Next tap on a six-style prompt indicates single-card fallback, even when the original job has carousel enabled and its receipt is marked read.

Check worker logs for these outcomes.

- `carousel fallback` with `preview_unavailable` means one or more images could not be signed. Check private object metadata, worker credentials and signing latency.
- `carousel request rejected` records HTTP status and available numeric Meta codes without logging phone numbers, tokens, URLs or message bodies. Inspect the code before changing settings.
- `carousel accepted by Meta` confirms a native request received a provider message ID. Check the phone for the actual layout.

The experimental card-level `cta_url` with nested `quick_reply` buttons follows the interactive quick reply examples in [Vonage](https://developer.vonage.com/en/messages/guides/whatsapp-carousel-interactive-messages) and [YCloud](https://nndocs.ycloud.com/reference/whatsapp-messaging-examples). Validate on the deployed direct Cloud API connection before declaring support.
