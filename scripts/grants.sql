-- Reapply as owner after migrations. gateway_app must be a dedicated non-owner.
GRANT USAGE ON SCHEMA gateway TO gateway_app;
GRANT SELECT (id,status,onboarding_config) ON gateway.tenants TO gateway_app;
GRANT SELECT (id,tenant_id,status,waba_id,phone_number_id) ON gateway.whatsapp_accounts TO gateway_app;
GRANT SELECT, INSERT, UPDATE ON gateway.webhook_events TO gateway_app;
GRANT SELECT, INSERT, UPDATE (whatsapp_profile_name,name_observed_at,updated_at,phone_number,
  first_seen_at,last_seen_at,registration_status,offered_name,prompt_id,customer_name,company_name,
  onboarding_completed_at,welcome_sent_at) ON gateway.contacts TO gateway_app;
GRANT INSERT ON gateway.messages,gateway.message_status_events TO gateway_app;
GRANT SELECT (id) ON gateway.messages TO gateway_app;
GRANT SELECT, INSERT, UPDATE (status,attempts,available_at,claim_id,provider_message_id,last_error,sent_at)
  ON gateway.outbound_jobs TO gateway_app;
GRANT SELECT ON gateway.catalogue_options,gateway.visual_assets,gateway.photoshoot_styles,gateway.virtual_models,gateway.catalogue_backgrounds,gateway.catalogue_poses,gateway.photography_packages TO gateway_app;
GRANT SELECT,INSERT,UPDATE ON gateway.customer_brand_preferences,gateway.catalogue_drafts,gateway.catalogue_request_items,gateway.media_jobs TO gateway_app;
GRANT INSERT ON gateway.catalogue_events TO gateway_app;
GRANT INSERT,SELECT ON gateway.catalogue_requests TO gateway_app;
GRANT SELECT,INSERT,UPDATE ON gateway.credit_grants,gateway.catalogue_photos,gateway.photo_attempts,gateway.payment_orders TO gateway_app;
GRANT SELECT,INSERT ON gateway.credit_ledger,gateway.payment_events,gateway.photo_versions TO gateway_app;
