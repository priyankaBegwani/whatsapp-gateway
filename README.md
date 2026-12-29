# WhatsApp Gateway API

Phase 1 receives signed Meta WhatsApp Cloud API notifications, identifies customers and runs resumable registration. The durable inbox and outbound queue use a native pg pool on PostgreSQL. Sending is off by default. Enable it only after reviewing the queue and configuring the Meta token.

- [Customer registration, configuration and delivery](docs/onboarding.md)
- [Architecture, tables and guarantees](docs/architecture.md)
- [Supabase, Render and Meta setup](docs/deployment.md)
- [Operations, privacy and recovery](docs/operations.md)

## Local installation

Use the active Node 26 LTS line (see .node-version), npm and PostgreSQL 17 or later. Use a dedicated local cluster. The examples use Bash and psql. The repository contains no machine-specific launch paths.

1. Run `npm ci` and `cp .env.example .env`. Keep .env private. Set DATABASE_URL to the gateway_app URI and use the synthetic configuration below for a local test.
2. As your local PostgreSQL administrator, create the database and runtime role once. Assign the role a unique password with the psql prompt. The administrator acts as migration owner for this local example.

   ```sql
   CREATE DATABASE whatsapp_local;
   CREATE ROLE gateway_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
   \password gateway_app
   ```

3. Set MIGRATION_DATABASE_URL **in an operator shell** to the owner's URI for whatsapp_local. Use the same database for both roles. URL-encode credentials. For example the runtime URI has the form `postgresql://gateway_app:PASSWORD@127.0.0.1:5432/whatsapp_local`. No SSL parameters are needed on loopback.
4. Review the SQL in src/database/migrations, then run the commands below from the repository root.

   ```bash
   npm run db:migrate -- --check
   npm run db:migrate
   psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/grants.sql
   npm run db:seed
   unset MIGRATION_DATABASE_URL
   npm run dev
   ```

5. In a second terminal, check both endpoints and send a local signed delivery. The simulator always targets loopback, refuses production mode and never calls Meta.

   ```bash
   curl -i http://127.0.0.1:3000/health
   curl -i http://127.0.0.1:3000/ready
   curl -i 'http://127.0.0.1:3000/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=local-check-only&hub.challenge=000038'
   npm run simulate
   npm run simulate
   ```

The GET returns the exact text `000038`. Both POSTs return 200. In an empty seeded database, the worker creates one processed event, two contacts, 13 messages and four statuses. Use the inspection queries in the operations guide. The historical fixture is outside the service window. It creates no reply jobs and leaves registration at NEW. Leave OUTBOUND_ENABLED=false locally. No WhatsApp access token is required.

To exercise a live sequence of synthetic replies without contacting Meta, export TEST_ADMIN_URL and TEST_RUNTIME_URL as described below and run `npm test -- tests/integration/registration.test.ts`. This uses real PostgreSQL, fake provider acknowledgments and separate Node worker processes. The fixture tests duplicates, typing a different name, profile confirmation, company collection, restart, retries and expiry.

### Local synthetic .env values

Use these values only for isolated tests. Keep the runtime database URL from step 1.

```dotenv
META_APP_SECRET=synthetic-secret-only
WHATSAPP_VERIFY_TOKEN=local-check-only
SEED_TENANT_NAME=Example
SEED_WABA_ID=1001
SEED_PHONE_NUMBER_ID=2001
SEED_DISPLAY_PHONE_NUMBER=15550109999
```

### Configuration

| Setting                                                                         | Purpose                                                                                                                                                                                             |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NODE_ENV, PORT, LOG_LEVEL                                                       | development, 3000, info by default. Render supplies PORT.                                                                                                                                           |
| DATABASE_URL                                                                    | Required runtime PostgreSQL URI. Use the restricted role and omit SSL query options. TLS with certificate verification is enforced off loopback.                                                    |
| META_APP_SECRET                                                                 | Required by HTTP. App's own secret for HMAC.                                                                                                                                                        |
| WHATSAPP_VERIFY_TOKEN                                                           | Required by HTTP. An independent high-entropy string you choose and enter in the Meta dashboard.                                                                                                    |
| WEBHOOK_MAX_BODY_SIZE                                                           | 1mb locally. Accepts b, kb or mb up to 10 MiB. The blueprint sets 3mb to cover [Meta's payload limit](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview). |
| EVENT_PROCESSOR_ENABLED                                                         | true starts the in-process poller. false selects ingestion only.                                                                                                                                    |
| EVENT_MAX_ATTEMPTS, EVENT_LEASE_SECONDS                                         | 5 attempts, 120-second lease, including the first claim.                                                                                                                                            |
| WHATSAPP_ACCESS_TOKEN                                                           | Required only when OUTBOUND_ENABLED=true. Supply through the worker secret store.                                                                                                                   |
| WHATSAPP_GRAPH_API_VERSION                                                      | Defaults to v26.0. Use a supported Graph version.                                                                                                                                                   |
| OUTBOUND_ENABLED, OUTBOUND_MAX_ATTEMPTS                                         | false and 5. A paused sender leaves pending work in PostgreSQL.                                                                                                                                     |
| BUSINESS_DISPLAY_NAME, WELCOME_MESSAGE                                          | English defaults are Our team and Welcome to {business}!                                                                                                                                            |
| REGISTRATION_ENABLED, DEFAULT_LANGUAGE                                          | true and en. Set false for ingestion and customer identification without new registration jobs. Tenant overrides are documented in the registration guide.                                          |
| MIGRATION_DATABASE_URL                                                          | Operator only. Required for migration, seed and retention commands.                                                                                                                                 |
| SEED_TENANT_NAME, SEED_WABA_ID, SEED_PHONE_NUMBER_ID, SEED_DISPLAY_PHONE_NUMBER | Required only by db:seed. The seed creates a first tenant and one mapping, refuses conflicting ownership and never silently reassigns an account.                                                   |
| PAYLOAD_RETENTION_DAYS, MESSAGE_RETENTION_DAYS                                  | Operator retention horizons, 30 and 90 days by default. No implicit schedule.                                                                                                                       |
| TEST_APP_SECRET                                                                 | Optional simulator override. Defaults to the synthetic secret above.                                                                                                                                |

### Verification and build

```bash
npm run typecheck
npm run lint
npm run format:check
npm test
npm run build
```

The PostgreSQL suite requires **both** TEST_ADMIN_URL and TEST_RUNTIME_URL, set outside .env, pointing to the same disposable 127.0.0.1 PostgreSQL server. The administrator needs CREATEDB and the ability to grant privileges to gateway_app. The runtime role must be named gateway_app. The suite creates a random database, applies the committed migrations and grants, then drops only that test database. Without TEST_ADMIN_URL the database suite skips. Use `scripts/check-local.sh` to require it. CI provisions these roles on a temporary PostgreSQL service.

Production starts with `npm start` after a build using injected environment variables. For a dedicated poller use `npm run worker` and set EVENT_PROCESSOR_ENABLED=false on the web service. Supply workflow settings and sending credentials on the worker. The HTTP-only process can leave OUTBOUND_ENABLED=false. Do not start ingestion alone without arranging a worker. Compiled processes do not implicitly read .env.

## Phase 2.1 catalogue planning

An opt-in tenant module adds rich replies, private uploads, saved styles and separate prerecorded examples. Apply 0003 and 0004 plus the updated grants in a disposable environment first. Native carousels, Flows, gallery, demos and the entire new journey ship disabled. Real generation and payments are unavailable.

Read [configuration](docs/menu-configuration.md), [conversations](docs/customer-conversation-flows.md), [assets](docs/visual-asset-library.md), [demo steps](docs/client-demo-guide.md), [phone tests](docs/whatsapp-carousel-testing.md) and [the future contract](docs/phase-3-integration-contract.md).
