# Operations and privacy

## Security boundary

Run only behind HTTPS. Apply edge rate limits and request size controls that accommodate legitimate bursts. Keep platform, proxy and database logs free of query strings, bind values, request/response bodies and secrets. The verification GET carries the verify token in its query. Application logging uses an allowlist of generated request or event IDs, timings, HTTP status and fixed diagnostic labels. Monitor /ready, backlog age, expired leases, review and failure counts. There is no public administrative API.

Use one Meta app per deployment, a separate random verify token and an independently rotated gateway_app password. Store only runtime secrets on the web service. Coordinate App Secret changes with Meta, change the Render secret and redeploy promptly. Reverify the callback when changing the verify token. The [signature protocol](https://developers.facebook.com/docs/graph-api/webhooks/getting-started) does not enforce freshness. Dedupe is bounded by retention. Do not use the synthetic signer with production credentials.

The dedicated SQL schema and grants keep tables outside public API access. Composite foreign keys protect account alignment. Row security is enabled on contacts, messages and status history. The runtime can read only the id column of messages for insertion results. Both queues are cross-tenant infrastructure, restricted to trusted workers and operators. Its tenant setting is transaction-local. The service is a trusted multi-tenant processor with access to raw inbox data and the ability to set this scope. These policies are defense in depth against application mistakes. Never hand its credentials to tenants. The owner bypasses these policies for maintenance. Limit project membership, protect backups and restrict network access to known services where feasible.

## Inspection and recovery

Use an authorized operator SQL session. No message bodies are needed for these queries.

```sql
SELECT processing_status, count(*), min(received_at) AS oldest
FROM gateway.webhook_events GROUP BY processing_status;
SELECT id, received_at, processing_attempts, available_at, last_error
FROM gateway.webhook_events
WHERE processing_status IN ('review','failed')
   OR (processing_status='processing' AND available_at<now())
ORDER BY received_at LIMIT 50;
SELECT count(*) FROM gateway.messages;
SELECT status,count(*) FROM gateway.message_status_events GROUP BY status;
```

- GET 400/403: check mode, challenge, duplicated parameters and the exact verify token in the correct app.
- POST 401: check App Secret, signature header and whether a proxy changed the body. Never disable authentication for a test. 400 after authentication indicates invalid JSON or an invalid envelope. 413 indicates a body cap. 415 indicates an unsupported encoding or media type.
- 503: check TLS trust, connection pool, database access, migrations and grants. An uncertain commit can safely be retried. For a failing startup check these settings before inspecting provider configuration.
- Missing deliveries: verify the app mode, messages field, WABA subscription, reachable HTTPS endpoint and Render cold starts. A 200 only confirms inbox persistence. An idle inbox with pending work needs a running processor.
- Review: check active mapping, WABA, receiver ID, and missing sender identifiers. Do not assign an unknown number by proximity or display name. Never reassign an old account ID to a different tenant.
- Failed: investigate the synthetic reproduction, schema and permissions. After a fix, requeue one reviewed ID using psql with the operator variable event_id set to its UUID. This replays the whole envelope including previously successful siblings. Stop if account ownership changed. Unique constraints cover duplicates while records are retained.

```sql
UPDATE gateway.webhook_events
SET processing_status='pending', processing_attempts=0, available_at=now(),
    processed_at=NULL, claim_id=NULL, last_error=NULL
WHERE id=:'event_id'::uuid AND processing_status IN ('failed','review')
RETURNING id;
```

## Outbound review

Use aggregate queries before inspecting individual jobs. Targets, prompt text and company names are private. Do not put them in logs or support tickets.

```sql
SELECT status,count(*),min(created_at) FROM gateway.outbound_jobs GROUP BY status;
SELECT registration_status,count(*) FROM gateway.contacts GROUP BY registration_status;
SELECT id,status,attempts,last_error,available_at,expires_at
FROM gateway.outbound_jobs WHERE status IN ('failed','uncertain','expired')
ORDER BY created_at LIMIT 50;
```

- Pending jobs require an active worker, OUTBOUND_ENABLED=true and a token. Check permissions, token expiry, account activation and Graph version. A closed window requires a fresh customer message or an approved template outside this service.
- Uncertain jobs block progress for that prompt. Review provider evidence and delivery events. Never bulk requeue or assume failure. If confirmed accepted, reconcile the verified provider ID, sent time and welcome timestamp where appropriate in a supervised transaction. If confirmed unsent, mark failed after review so a new inbound message can resume the question. Keep inconclusive cases on hold.
- A failed confirmation does not undo registration. Monitor permanent failures and escalate to an authorized operator. Suspend dispatch before credential rotation or changes to an account mapping.

## Retention and deletion

The raw envelope, original provider records and normalized JSON can all contain identifying content. Set organization-approved retention periods before ingesting live messages. Use the migration owner from a secure maintenance environment with dev dependencies installed. Review pending cases and legal holds first. Run `npm run prune` for counts in a read-only transaction. Review counts and destination before `npm run prune -- --apply`. Schedule that command separately according to the approved policy. No automatic purge is active by default.

This deletes processed, review and failed envelopes by receipt age, messages, statuses and sent, failed or expired outbound jobs by insertion age, then old unreferenced contacts. It never deletes pending, processing, sending or uncertain work. Review old unprocessed records separately. The operation is one transaction intended for Phase 1 volumes. Reevaluate batching before large purges. For individual erasure, verify identity and scope, pause affected processing, locate references across all relevant accounts including business-scoped IDs, and review mixed-tenant envelopes before supervised redaction or deletion. Remove dependent records before contacts. Coordinate backup expiry, legal holds, access logs and any restores with the database operator. Deleting a dedupe record allows a sufficiently late redelivery to be ingested again.

Phase 2.1 introduces a third infrastructure queue, media_jobs. Inspect overdue available_at, attempts and failed items. Check bucket configuration and Meta permissions before requesting a new upload. No automatic purge of R2 objects, media rows, preferences, drafts or request snapshots is configured. Review retention and erasure before live intake.
