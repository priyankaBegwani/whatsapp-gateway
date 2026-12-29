-- Run as the migration owner after creating a dedicated non-owner login gateway_app.
GRANT USAGE ON SCHEMA gateway TO gateway_app;
GRANT SELECT (id,status) ON gateway.tenants TO gateway_app;
GRANT SELECT (id,tenant_id,status,waba_id,phone_number_id) ON gateway.whatsapp_accounts TO gateway_app;
GRANT SELECT, INSERT, UPDATE ON gateway.webhook_events TO gateway_app;
GRANT SELECT, INSERT, UPDATE (display_name,name_observed_at,updated_at) ON gateway.contacts TO gateway_app;
GRANT INSERT ON gateway.messages,gateway.message_status_events TO gateway_app;
