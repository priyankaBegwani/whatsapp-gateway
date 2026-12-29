ALTER TABLE gateway.tenants ADD COLUMN onboarding_config jsonb NOT NULL DEFAULT '{}'
  CHECK (jsonb_typeof(onboarding_config)='object');

ALTER TABLE gateway.contacts RENAME COLUMN display_name TO whatsapp_profile_name;
ALTER TABLE gateway.contacts
  ADD COLUMN phone_number text,
  ADD COLUMN customer_name text,
  ADD COLUMN company_name text,
  ADD COLUMN registration_status text NOT NULL DEFAULT 'NEW'
    CHECK (registration_status IN ('NEW','AWAITING_NAME','AWAITING_COMPANY_NAME','COMPLETED')),
  ADD COLUMN offered_name text,
  ADD COLUMN prompt_id uuid,
  ADD COLUMN welcome_sent_at timestamptz,
  ADD COLUMN onboarding_completed_at timestamptz,
  ADD COLUMN first_seen_at timestamptz,
  ADD COLUMN last_seen_at timestamptz,
  ADD CONSTRAINT completed_profile CHECK (
    (registration_status='COMPLETED')=(onboarding_completed_at IS NOT NULL)
    AND (registration_status IN ('NEW','AWAITING_NAME') OR customer_name IS NOT NULL)
  );

WITH history AS (
 SELECT contact_id,min(provider_timestamp) AS first_seen,max(provider_timestamp) AS last_seen
 FROM gateway.messages WHERE direction='inbound' GROUP BY contact_id
)
UPDATE gateway.contacts c SET first_seen_at=h.first_seen,last_seen_at=h.last_seen
 FROM history h WHERE c.id=h.contact_id;
UPDATE gateway.contacts SET first_seen_at=created_at,last_seen_at=updated_at WHERE first_seen_at IS NULL;
ALTER TABLE gateway.contacts
  ALTER COLUMN first_seen_at SET NOT NULL,
  ALTER COLUMN last_seen_at SET NOT NULL,
  ADD CONSTRAINT seen_order CHECK (last_seen_at>=first_seen_at);

CREATE TABLE gateway.outbound_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL,
 whatsapp_account_id uuid NOT NULL,
 contact_id uuid NOT NULL,
 logical_key text NOT NULL,
 target jsonb NOT NULL CHECK (jsonb_typeof(target)='object' AND
    (target ? 'to') <> (target ? 'recipient') AND target - 'to' - 'recipient' = '{}'::jsonb),
 body text NOT NULL CHECK (length(body) BETWEEN 1 AND 4096),
 status text NOT NULL DEFAULT 'pending'
   CHECK (status IN ('pending','sending','sent','failed','uncertain','expired')),
 attempts integer NOT NULL DEFAULT 0 CHECK (attempts>=0),
 available_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 claim_id uuid,
 provider_message_id text,
 last_error text,
 sent_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY (tenant_id,whatsapp_account_id,contact_id)
   REFERENCES gateway.contacts (tenant_id,whatsapp_account_id,id),
 UNIQUE (contact_id,logical_key),
 UNIQUE (whatsapp_account_id,provider_message_id),
 CHECK ((status='sending')=(claim_id IS NOT NULL)),
 CHECK ((status='sent')=(sent_at IS NOT NULL AND provider_message_id IS NOT NULL))
);
CREATE INDEX outbound_due ON gateway.outbound_jobs(available_at,created_at)
 WHERE status IN ('pending','sending');
CREATE INDEX outbound_age ON gateway.outbound_jobs(created_at);
REVOKE ALL ON gateway.outbound_jobs FROM PUBLIC;
DO $$
DECLARE role_name text;
BEGIN
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
    EXECUTE format('REVOKE ALL ON gateway.outbound_jobs FROM %I',role_name);
  END IF;
 END LOOP;
END $$;
