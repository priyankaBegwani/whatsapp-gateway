# Architecture and database contracts

## Request boundary

Express handles GET and POST on /webhooks/whatsapp. GET checks subscribe mode, token and a nonempty challenge. It returns the original decoded challenge as plain text. POST accepts uncompressed JSON. The raw parser enforces the body cap without inflating or reserializing bytes. A strict sha256 header and constant-time comparison authenticate the exact Buffer before UTF-8 decoding and Zod validation. HTTP ingestion performs no outbound requests.

One database insert stores the original parsed JSONB and SHA-256 of the original bytes. PostgreSQL's autocommit completes before HTTP 200. Identical retransmissions also get 200. On a database error the sender receives 503. This assumes durable PostgreSQL settings. JSONB preserves data, not original whitespace, key order or the signature. A new serialization can create another inbox record. Account-scoped unique keys make the projection idempotent.

## Schema gateway

| Table                 | Responsibility and keys                                                                                                                                                                                          |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| tenants               | UUID organization, activation state and validated onboarding_config overrides.                                                                                                                                   |
| whatsapp_accounts     | One tenant per globally unique receiving phone number ID. Check WABA and both active flags on every change. The display number never routes data.                                                                |
| contacts              | One sender per receiving account. Store first and last seen times, optional phone, WhatsApp profile name, confirmed name, company, registration state and prompt reference.                                      |
| outbound_jobs         | One logical reply per contact and logical key. Composite tenant/account/contact FK, target, body, deadline, attempts, claim, provider ID, sent time and error reason.                                            |
| webhook_events        | Private multi-account envelopes. Unique provider and payload hash. A partial index covers due pending and leased work.                                                                                           |
| messages              | Inbound only. Unique receiving account and provider message ID. Composite FK to the matching contact and tenant. Original message and normalized JSONB plus timestamp and text columns.                          |
| message_status_events | Append-only timeline per account, message, participant, status and provider timestamp. Errors and raw status preserved. No required message FK so statuses can arrive first or refer to messages sent elsewhere. |

The inbox can contain multiple tenants. It is restricted to trusted gateway operators and services. Never expose inbox bodies to consumers. Account resolution ignores any asserted tenant in JSON. A mismatch, inactive account, missing receiver or sender records a review reason. Valid sibling changes still commit. Other subscription fields stay in the raw inbox. Unknown message types retain their provider type and payload.

The adapter maps text, image, video, audio, voice notes, documents, stickers, location, contacts, button replies, list replies, context and unknown messages. Media identifiers and metadata are references only. Business-scoped IDs are preferred where present. A phone-only sender and a later business-scoped sender may create separate contacts. No heuristic identity merge is attempted. Status rows retain provider times, including out-of-order sent, delivered, read, failed and future types. Never derive delivery progress from arrival order.

## Worker consistency

1. A single PostgreSQL UPDATE with a due-row CTE and FOR UPDATE SKIP LOCKED claims one event. It increments attempts, assigns a UUID fence and schedules lease expiry using database time.
2. In a separate transaction the worker locks the same row by ID and fence. A stale worker cannot write once another claim replaces the fence. An active transaction holds the row lock, even if time passes beyond the lease.
3. Resolve accounts, set transaction-local tenant scope, upsert contacts and append messages and statuses. Only a successful new message insert invokes the workflow. Commit state changes and outgoing jobs with the inbound message. Mark processed or review and clear the fence in that transaction. No external work occurs under the lock.
4. Failures roll back all projections. A guarded update schedules retry after 2 to 900 seconds with exponential backoff or marks failed. If this update also fails the lease expires. A crash on the final attempt leads to failed when reclaimed. Worker shutdown stops new claims and waits for current work.

Execution is at least once. There is no promise of exactly-once external effects. A worker polls every second when idle. Run additional worker processes for throughput, keeping the eight-connection pool per process within the database limit. Large batches occupy a worker for a whole transaction.

## Module boundaries

The pooled pg client owns connection timeouts and transactions. Repositories own parameterized application queries. The provider parses Meta payloads, verifies signatures and sends text and interactive messages. The conversation router passes new messages to the [registration workflow](onboarding.md) or opt-in catalogue planning. A separate outbound poller uses the messaging service contract and Meta adapter. Both pollers run in the web process or the standalone worker. Future applications can extend registered-customer routing with their own durable handoff, keeping external calls outside the inbox transaction. The media worker retrieves scoped Meta originals and stores them privately. No generation engine is connected.

## Phase 2.1

One draft is one upload session. Draft selections and versioned snapshots are JSONB. Stable identities, ownership, item grouping, queue leases and request status are relational. Shared option definitions use typed views with invoker permissions. Private role mappings use tenant RLS. The trusted cross-tenant media queue holds opaque IDs. The worker sets transaction-local scope before reading customer data. Network operations occur outside contact transactions. Only verified stored photos are accepted at review. The request event is a durable internal outbox entry. Removed files and cancelled drafts are retained pending an approved retention policy. Existing pruning excludes brand profiles.
