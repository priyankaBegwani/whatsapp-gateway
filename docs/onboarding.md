# Registration and outbound delivery

An inbox worker updates the customer, inbound message and reply job together. The HTTP response only confirms inbox persistence. The sender polls independently with a bounded request timeout. No external service participates in the PostgreSQL transaction.

## English workflow

| Current state         | Input                                        | Committed result                                                                                                                          |
| --------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| NEW                   | First eligible customer message              | Queue one welcome with the purpose and name question. Save the offered profile name and move to AWAITING_NAME.                            |
| AWAITING_NAME         | Yes with a saved suggestion, or a typed name | Confirm the saved suggestion or typed value. Ask for the company and move to AWAITING_COMPANY_NAME, or finish if the company is optional. |
| AWAITING_COMPANY_NAME | Company name                                 | Save it, set COMPLETED and the completion timestamp, then queue confirmation.                                                             |
| Either waiting state  | Empty, non-text or invalid response          | Repeat only the outstanding question. Each unique inbound ID can trigger one repeat.                                                      |
| COMPLETED             | Any later message                            | Invoke the registered customer placeholder with the saved profile. No automated response.                                                 |

Only a newly inserted message drives the workflow. A contact upsert obtains the row lock before deciding. A pending or sending question blocks subsequent messages from being mistaken for answers. Pre-prompt and older replies remain in history. When the last question failed, expired or was pruned, the next eligible message requests the question again without repeating the welcome. An uncertain question pauses progress for operator review. Unsupported types are retained without automatic replies. This is a deterministic text flow. It cannot infer intent from arbitrary sentences. Names are trimmed, single line, at most 100 characters, with letters and common punctuation. A company must contain a letter. The profile offered at the prompt is preserved even if the WhatsApp profile changes.

## Configuration

Environment defaults apply to all tenants. An owner can set a partial JSON object on one tenant. Use a reviewed tenant UUID in psql and check the affected row. The example merges overrides into existing settings.

```sql
UPDATE gateway.tenants
SET onboarding_config = onboarding_config || '{
  "businessName": "Example",
  "welcomeMessage": "Hello from {business}!",
  "language": "en",
  "enabled": true,
  "requireCompany": true,
  "purpose": "We use your details to identify your account.",
  "askName": "What name should we use?",
  "confirmName": "Use {name}? Reply yes or type your name.",
  "askCompany": "What is your company name?",
  "confirmation": "Your registration is complete."
}'::jsonb, updated_at=now()
WHERE id=:'tenant_id'::uuid RETURNING id;
```

The strict workflow schema in src/modules/onboarding/config.ts defines the permitted keys. English is the only language in this release. Add translated strings and confirmation rules together in future releases. Invalid settings roll back projection and trigger bounded inbox retries. Turning registration off stops new decisions. Already persisted jobs keep their text. Pause dispatch and review queued jobs before policy changes. Existing customers retain progress. A customer already waiting for a company stays at that step.

## Delivery contract

- Each contact has unique keys for welcome, company, confirmation and per-message follow-ups. PostgreSQL enforces these independently of the webhook hash. A sender claims one due job with a UUID and a 90-second lease. The network call occurs after the claim commits. Acceptance records the provider ID and sent time, including welcome_sent_at for the welcome.
- The adapter uses [Graph v26.0](https://developers.facebook.com/docs/graph-api/changelog/versions) and [Meta text messages](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/text-messages). It sends a business-scoped identifier in recipient when present, otherwise a validated phone number in to. No phone number is derived from an opaque user ID.
- [Meta's customer service window](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages) permits service text for 24 hours after the user's message. Each job conservatively expires relative to its own triggering provider timestamp capped at database time. Both enqueue and claim stop 30 seconds early. Historical imports cannot trigger expired prompts or change registration state. A new message may open another window. It does not revive old jobs. Outside a window only approved templates may be sent. This release sends no templates or proactive messages.
- Explicit rate limits and transient API errors retry after 5, 10, 20 and 40 seconds with five attempts by default, capped at 900 seconds per delay. Permanent rejections and exhausted retries become failed. A transport timeout, missing receipt on success, uncertain gateway failure or expired sending lease becomes uncertain. Review these manually. A crash after claiming and before sending can also produce this outcome. Retrying an uncertain POST can duplicate a customer message.
- Sent means accepted by Meta. Join the provider message ID and receiving account to message_status_events for the asynchronous delivery timeline. A later delivery failure remains in that timeline. No automatic resend occurs based on status webhooks.
