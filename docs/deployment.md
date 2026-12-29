# Supabase, Render and Meta

Do this only for a project and deployment you have authorized. Use a staging project first. The repository does not provision Supabase, send messages or perform account setup automatically.

## Supabase

1. In a dedicated project's **Connect** panel get a direct or session pooler PostgreSQL URI. Prefer direct for migrations where IPv6 is available, or session pooling on port 5432 for IPv4. Avoid the transaction pooler for this setup. See [Supabase connections](https://supabase.com/docs/guides/database/connecting-to-postgres) and [TLS verification](https://supabase.com/docs/guides/database/psql).
2. Use a trusted operator workstation. Put the owner URI in MIGRATION_DATABASE_URL via a secret manager or a hidden shell prompt. Use a URI without SSL options for the Node scripts. For a private CA set NODE_EXTRA_CA_CERTS to the trusted CA file before starting Node and PGSSLMODE=verify-full and PGSSLROOTCERT to the CA path for psql. Drizzle Kit migration connections must verify TLS too. Never disable verification. Keep operator credentials off Render.
3. Create a dedicated role in psql as owner. Use a strong random password via the interactive command.

   ```sql
   CREATE ROLE gateway_app LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
   \password gateway_app
   ```

4. Confirm destination and backups, inspect the generated SQL, run the approved release from the repository root, and check the resulting schema before switching traffic.

   ```bash
   npm ci
   psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -c 'select current_database(), current_user'
   npm run db:migrate
   psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/grants.sql
   npm run db:seed
   unset MIGRATION_DATABASE_URL
   ```

   Supply the four SEED settings from the README for the first setup only. Use the actual WABA and phone number **IDs**, not the displayed number. Leave existing mappings intact for later releases. Do not run schema push or migrations on service startup. Generate new SQL with npm run db:generate, review it including RLS and grants, and commit the SQL and metadata. Prefer additive migrations before deploy, then a later cleanup release. Roll back application code only to a schema-compatible build.

5. For DATABASE_URL replace the owner login with gateway_app and its URL-encoded password. For the session pooler use the dashboard host and username `gateway_app.PROJECT_REF`. Keep the gateway and drizzle schemas outside the Supabase Data API exposed schemas. Disable that API entirely on a dedicated database if unused. Never distribute the SQL login or an elevated API key to clients. Review [Supabase API hardening](https://supabase.com/docs/guides/api/securing-your-api).

## Render web service

1. After the migration, put the approved repository on your private Git host. In Render choose **New → Blueprint**, connect the repository, and select render.yaml at its root. Review the plan and service before applying.
2. Enter DATABASE_URL for the restricted role, META_APP_SECRET from Meta App Settings and a random WHATSAPP_VERIFY_TOKEN, for example one generated with `openssl rand -hex 32`. Do not use the App Secret as the verify token. If needed, mount the CA as a Render secret file and set NODE_EXTRA_CA_CERTS to its absolute path.
3. The [blueprint](https://render.com/docs/blueprint-spec) uses the pinned Node version, builds with `npm ci --include=dev && npm run build && npm prune --omit=dev`, starts `node dist/server.js`, listens on 0.0.0.0 and Render's PORT, and checks /ready. Leave the poller enabled for a single web service. No filesystem state survives or is required. Automatic deploys are off. For each release run the approved migrations first, then manually deploy that commit.
4. Confirm HTTPS requests to /health and /ready return 200. Monitor the inbox and failed/review counts after connecting Meta. A free service can [sleep after 15 minutes of inactivity](https://render.com/docs/free). Polling stops while it sleeps and a cold start may delay or miss verification and trigger delivery retries. Use an approved always-on service for production availability.

## Meta Cloud API

1. In [Meta Apps](https://developers.facebook.com/apps) select the app connected to the correct business and WhatsApp account. Confirm the app has WhatsApp messaging access and the required business asset assignments. The app secret must match the app that signs deliveries.
2. Open **WhatsApp → Configuration** or **Use cases → Customize → Configuration**. Under Webhooks, edit the callback URL to `https://YOUR-SERVICE.onrender.com/webhooks/whatsapp`. Enter the exact WHATSAPP_VERIFY_TOKEN and choose **Verify and save**. Use the public HTTPS URL without a redirect. See [Meta endpoint setup](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint).
3. Manage fields on the WhatsApp Business Account object. Subscribe to **messages** for both incoming messages and status updates. Check [Meta permissions and modes](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview), including whatsapp_business_messaging and any required app review before going live.
4. Verify the app subscription to the WABA. In a trusted administration tool with an authorized management token from that app, issue GET `https://graph.facebook.com/<SUPPORTED_VERSION>/<WABA_ID>/subscribed_apps`. If absent, after approval issue POST to that path with a bearer token authorized for whatsapp_business_management and the WABA, then verify with GET. Use the supported Graph version in the dashboard. See [Meta's official Cloud API collection](https://www.postman.com/meta/whatsapp-business-platform/documentation/wlk6lh4/whatsapp-cloud-api?entity=folder-3880d23a-495c-4c5e-9146-2d9db8afb629). This setup credential does not belong in the gateway.
5. Trigger a dashboard test delivery. Verify inbox receipt and processing via the operator queries. Dashboard test IDs can differ from real IDs and enter review. For an authorized end-to-end check, send an inbound test from a permitted sender to the registered business number and verify the mapped tenant and message count. No automated reply should occur.
