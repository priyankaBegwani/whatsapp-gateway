CREATE SCHEMA "gateway";--> statement-breakpoint
CREATE TABLE "gateway"."whatsapp_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"waba_id" text NOT NULL,
	"phone_number_id" text NOT NULL,
	"display_phone_number" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_accounts_phone_number_id_unique" UNIQUE("phone_number_id"),
	CONSTRAINT "whatsapp_accounts_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "account_status" CHECK ("gateway"."whatsapp_accounts"."status" in ('active','disabled'))
);
--> statement-breakpoint
CREATE TABLE "gateway"."contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"whatsapp_account_id" uuid NOT NULL,
	"whatsapp_user_id" text NOT NULL,
	"display_name" text,
	"name_observed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contacts_whatsapp_account_id_whatsapp_user_id_unique" UNIQUE("whatsapp_account_id","whatsapp_user_id"),
	CONSTRAINT "scoped_contact" UNIQUE("tenant_id","whatsapp_account_id","id")
);
--> statement-breakpoint
ALTER TABLE "gateway"."contacts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "gateway"."webhook_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text DEFAULT 'meta' NOT NULL,
	"payload_hash" text NOT NULL,
	"raw_payload" jsonb NOT NULL,
	"processing_status" text DEFAULT 'pending' NOT NULL,
	"processing_attempts" integer DEFAULT 0 NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	"last_error" text,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"claim_id" uuid,
	CONSTRAINT "webhook_events_provider_payload_hash_unique" UNIQUE("provider","payload_hash"),
	CONSTRAINT "valid_state" CHECK ("gateway"."webhook_events"."processing_status" in ('pending','processing','processed','review','failed') and ("gateway"."webhook_events"."processing_status"='processing')=("gateway"."webhook_events"."claim_id" is not null) and "gateway"."webhook_events"."processing_attempts">=0)
);
--> statement-breakpoint
CREATE TABLE "gateway"."messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"whatsapp_account_id" uuid NOT NULL,
	"provider_message_id" text NOT NULL,
	"provider_timestamp" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"contact_id" uuid NOT NULL,
	"direction" text DEFAULT 'inbound' NOT NULL,
	"message_type" text NOT NULL,
	"text_content" text,
	"normalized_payload" jsonb NOT NULL,
	"provider_payload" jsonb NOT NULL,
	CONSTRAINT "account_message" UNIQUE("whatsapp_account_id","provider_message_id")
);
--> statement-breakpoint
ALTER TABLE "gateway"."messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "gateway"."message_status_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"whatsapp_account_id" uuid NOT NULL,
	"provider_message_id" text NOT NULL,
	"provider_timestamp" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text NOT NULL,
	"participant_id" text DEFAULT '' NOT NULL,
	"error_details" jsonb,
	"provider_payload" jsonb NOT NULL,
	CONSTRAINT "status_identity" UNIQUE("whatsapp_account_id","provider_message_id","participant_id","status","provider_timestamp")
);
--> statement-breakpoint
ALTER TABLE "gateway"."message_status_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "gateway"."tenants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_status" CHECK ("gateway"."tenants"."status" in ('active','disabled'))
);
--> statement-breakpoint
ALTER TABLE "gateway"."whatsapp_accounts" ADD CONSTRAINT "whatsapp_accounts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "gateway"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway"."contacts" ADD CONSTRAINT "contact_account" FOREIGN KEY ("tenant_id","whatsapp_account_id") REFERENCES "gateway"."whatsapp_accounts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway"."messages" ADD CONSTRAINT "message_contact" FOREIGN KEY ("tenant_id","whatsapp_account_id","contact_id") REFERENCES "gateway"."contacts"("tenant_id","whatsapp_account_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway"."message_status_events" ADD CONSTRAINT "status_account" FOREIGN KEY ("tenant_id","whatsapp_account_id") REFERENCES "gateway"."whatsapp_accounts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inbox_due" ON "gateway"."webhook_events" USING btree ("available_at","received_at") WHERE "gateway"."webhook_events"."processing_status" in ('pending','processing');--> statement-breakpoint
CREATE INDEX "contact_timeline" ON "gateway"."messages" USING btree ("tenant_id","contact_id","provider_timestamp");--> statement-breakpoint
CREATE INDEX "message_age" ON "gateway"."messages" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "status_age" ON "gateway"."message_status_events" USING btree ("created_at");
--> statement-breakpoint
REVOKE ALL ON SCHEMA gateway FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON ALL TABLES IN SCHEMA gateway FROM PUBLIC;
--> statement-breakpoint
DO $$
DECLARE role_name text;
BEGIN
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
    EXECUTE format('REVOKE ALL ON SCHEMA gateway FROM %I',role_name);
    EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA gateway FROM %I',role_name);
  END IF;
 END LOOP;
END $$;
--> statement-breakpoint
CREATE POLICY contact_scope ON gateway.contacts
 USING (tenant_id = NULLIF(current_setting('gateway.tenant_id', true),'')::uuid);
--> statement-breakpoint
CREATE POLICY message_scope ON gateway.messages
 USING (tenant_id = NULLIF(current_setting('gateway.tenant_id', true),'')::uuid);
--> statement-breakpoint
CREATE POLICY status_scope ON gateway.message_status_events
 USING (tenant_id = NULLIF(current_setting('gateway.tenant_id', true),'')::uuid);
