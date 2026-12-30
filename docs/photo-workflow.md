# Whollio photo conversations

The Gateway owns identity, pricing, reservations and delivery. The Catalogue API owns the fal credential and the image editing request. Private R2 stores inputs and results. Existing planning tenants continue to use the original registration and catalogue flow.

## 1. Onboarding

```mermaid
flowchart TD
  In[Incoming message] --> Identity{Tenant and WhatsApp user}
  Identity -->|New greeting| Welcome[Personalised welcome]
  Identity -->|New upload| Save[Save garment and optional design]
  Save --> Welcome
  Welcome --> Trial[Try for Free]
  Welcome --> Samples[View Before and After]
  Samples --> Welcome
  Welcome --> Pricing[View Pricing]
  Pricing --> Welcome
  Trial --> Ready{Already uploaded?}
  Ready -->|Yes| More[Collect any additional views]
  Ready -->|No| Upload[Request garment photos]
  Upload --> More
  Identity -->|Returning| Home[Resume active work or show balances]
```

## 2. Garment and preferences

```mermaid
flowchart TD
  Collect[Collect views] --> Done[Done Uploading]
  Done --> Stored{Stored and valid?}
  Stored -->|No| Collect
  Stored -->|Yes| Analysis[Detect garment when analysis is enabled]
  Analysis --> Details[Confirm garment and optional design]
  Details --> Style[Approved style previews]
  Style --> Recommended[Use configured model, background and primary pose]
  Style --> Custom[Choose model, background, style, poses and format]
  Recommended --> Review[Review photo count and available credits]
  Custom --> Review
  Review --> Confirm[Confirm and reserve]
```

## 3. Preview, revisions and approval

```mermaid
flowchart TD
  Success[Store successful version] --> Preview[Preview and remaining revisions]
  Preview --> Earlier[Previous versions]
  Earlier --> Preview
  Preview --> Changes{Revision available?}
  Changes -->|Yes| Instructions[Collect changes and preserve other preferences]
  Instructions --> Revise[Regenerate same photo]
  Revise -->|Success| Success
  Revise -->|Technical failure| Preview
  Changes -->|No| Another[Another photo with available credit]
  Preview --> Approve[Approve selected version]
  Approve --> Logo{Company logo?}
  Logo -->|Yes| Reuse[Reuse saved logo or upload]
  Reuse --> Compose[Sharp composite]
  Compose --> Send[Send approved image]
  Logo -->|No| Send
```

## 4. Free photo progression

```mermaid
flowchart TD
  First[First free delivery] --> Second[Create Second Free Photo]
  First --> Pricing[View Pricing]
  First --> Finish[Finish for Now and keep free credit]
  Second --> Same[Same Garment]
  Same --> Reuse[Use Same Settings]
  Same --> Custom[Customise Photoshoot]
  Second --> New[Upload New Garment]
  New --> Collect[Collect garment and preferences]
  Reuse --> Generate[Independent photo and revision]
  Custom --> Generate
  Collect --> Generate
  Generate --> Shared[Preview, approve and deliver]
  Shared --> End[Trial complete]
  End --> Packages[View Packages]
  End --> Single[Buy Single Photo]
```

## 5. Package selection and payment

The local lab simulates payments. With checkout enabled, the worker creates a Razorpay Standard Payment Link. Only a signed full INR capture for the original tenant, reference, link and amount grants credits. A pending or failed attempt grants none. Expired and cancelled links allow retry. An interrupted purchase restores the prior prompt after verification.

```mermaid
flowchart TD
  Any[Save current prompt and session] --> Browse[Browse available credit packages]
  Browse --> Order[Snapshot offer and show total]
  Order --> Link[Payment link]
  Link --> Verify{Server verification}
  Verify -->|Pending| Wait[Await confirmation]
  Wait --> Verify
  Verify -->|Failed| Retry[Retry or change package]
  Retry --> Browse
  Verify -->|Verified| Grant[Grant credits once]
  Grant --> Resume[Resume previous step or create photo]
  Browse -->|Back| Resume
```

## 6. Paid photos

```mermaid
flowchart TD
  Start[Create photo] --> Available{Enough credits?}
  Available -->|No| Recharge[View packages]
  Available -->|Yes| Reserve[Reserve one per output]
  Reserve --> Generate[Generate]
  Generate -->|Success| Consume[Consume reserved credit]
  Consume --> Review[Shared approval flow with up to three revisions]
  Review --> Deliver[Deliver and show remaining balance]
  Deliver --> Start
  Deliver --> Same[Use Same Garment]
  Deliver --> New[Upload New Garment]
  Deliver --> Balance[View Credit Balance]
  Deliver --> Recharge
```

## 7. Errors and interruptions

```mermaid
flowchart TD
  Event[Incoming message] --> Duplicate{Already processed?}
  Duplicate -->|Yes| Ignore[Ignore duplicate]
  Duplicate -->|No| Resume[Resolve active step]
  Resume --> Prices[Pricing interruption]
  Prices --> Resume
  Resume --> Generation[Generation work]
  Generation -->|Known failure| Release[Restore initial credit or preserve revision]
  Generation -->|Unknown submission| Hold[Hold for reconciliation]
  Generation -->|Known provider ID| Poll[Retry status lookup only]
  Poll -->|Success| Preview[Stored preview]
  Preview --> Send[Approved delivery]
  Send -->|Ambiguous send| Hold
  Send -->|Retryable failure| Send
```

## Local verification and release gates

Run npm run lab with TEST_ADMIN_URL and TEST_RUNTIME_URL pointing to a disposable loopback PostgreSQL instance and gateway_app. The scenarios exercise the gateway with synthetic messages, mock settlement and no external calls. Run the full suite serially on resource-constrained hosts.

Before deployment rehearse migration 0006_photo_credits.sql and scripts/grants.sql. Do not activate the tenant until provider costs, identity matching, WhatsApp acceptance, signed reference access, unsettled jobs and final delivery are reviewed. Approval of code does not authorize production migration.

The Render service runs from the mvp workspace using node apps/catalogue-api/src/render.ts after a frozen workspace install. Configure a long shared CATALOGUE_API_KEY (32+ characters), R2_ACCOUNT_ID, R2_BUCKET, FAL_KEY, FAL_IMAGE_QUALITY and FAL_GENERATION_ENABLED=true only for an approved live environment. PORT comes from Render. Never expose the local Playground server. The gateway worker needs the same CATALOGUE_API_KEY and CATALOGUE_API_BASE_URL (HTTPS origin), existing private R2 and outbound settings. No fal credential belongs in WhatsApp configuration.

R2_BUCKET must be the same private bucket in both services. The API accepts path-style and virtual-hosted signed URLs for that bucket. Only the gateway requires R2 access credentials. The API accepts POST /api/v1/photos, GET /api/v1/photos/{requestId} and POST /api/v1/analysis using bearer authentication. Health checks use GET /health. The initial edit uses one 1024 × 1536 JPEG. Choose low, medium or high for FAL_IMAGE_QUALITY after reviewing expected costs.

Use Node 24 for the API and Node 26 for the gateway as declared in their respective packages. The gateway configuration must apply to every process running the inbound processor. Run one consistent configuration across the HTTP service and worker.

Tenant catalogue flags enabled, photoWorkflow and generation are required for generation. Enable demo for the approved pair. No new workflow runs by default. The private version key is tenant/customers/contact/photos/photo/attempt.jpg. Approved branded copies use -branded.jpg. References are signed only for the provider. A provider request ID resumes polling. Unknown submissions remain held for reconciliation and must never be blindly resubmitted.

The gateway uses CATALOGUE_ANALYSIS_ENABLED=true to opt into automatic category detection and revision parsing. Configure FAL_VISION_MODEL on the Render API with a reviewed vision-capable OpenRouter model available on fal. The defaults for FAL_VISION_ENDPOINT and FAL_IMAGE_ENDPOINT are openrouter/router/vision and openai/gpt-image-2/edit. Overrides must support the same schemas. Finish pending jobs before switching endpoints. Analysis may incur token charges and involves a downstream provider. Review consent, retention and limits before enabling. Failed detection allows manual confirmation. A parser failure preserves the previous preview and allowance.

Configure RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET privately on the gateway HTTP service and worker. Use test mode first. Set the webhook URL to the gateway origin plus /webhooks/razorpay and subscribe to payment_link.paid, payment_link.cancelled and payment_link.expired. Use the same webhook secret on both ends. Enable catalogue.payments only for the intended tenant after checking the authenticated webhook and payment link flow. Live payment attempts and migration require separate approval.

Pricing configuration is in src/modules/catalogue/plans.ts. Single Photo ₹49, Starter ₹399, Business ₹1,499, Wholesale ₹2,499. No expiry or promotional discount is currently set. The first two free credits are independent of later purchases. Photo reservations decrease spendable balance. Initial success settles each reservation, failure releases it. Earlier successful versions remain approvable. Approval binds delivery to the chosen version. WhatsApp API acceptance unlocks the follow-up menu. Handset receipt is a separate acceptance check.

See [Razorpay links](https://razorpay.com/docs/api/payments/payment-links/create-standard/), [webhook validation](https://razorpay.com/docs/webhooks/validate-test/) and [vision model schema](https://fal.ai/models/openrouter/router/vision/api).

The implementation uses the [fal image editor](https://fal.ai/models/openai/gpt-image-2/edit), [queue API](https://fal.ai/docs/api-reference/inference-api/queue/status) and [media retention headers](https://fal.ai/docs/documentation/model-apis/media-expiration). Provider generation may incur variable costs. Disable live flags during local development.
