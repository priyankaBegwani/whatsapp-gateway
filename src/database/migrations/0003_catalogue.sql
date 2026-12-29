ALTER TABLE gateway.contacts DROP CONSTRAINT completed_profile,
 ADD CONSTRAINT completed_profile CHECK ((registration_status='COMPLETED')=(onboarding_completed_at IS NOT NULL)
 AND (registration_status<>'COMPLETED' OR customer_name IS NOT NULL));
ALTER TABLE gateway.outbound_jobs ADD COLUMN rich jsonb;
CREATE TABLE gateway.catalogue_options(
 id text PRIMARY KEY CHECK(id ~ '^[a-z0-9_-]{1,32}$'),
 tenant_id uuid REFERENCES gateway.tenants,
 kind text NOT NULL, title text NOT NULL CHECK(length(title) BETWEEN 1 AND 24),
 description text NOT NULL, position int NOT NULL, active boolean DEFAULT true NOT NULL,
 categories text[] NOT NULL DEFAULT ARRAY['mens-ethnic'],
 version int NOT NULL DEFAULT 1, config jsonb NOT NULL DEFAULT '{}'
);
CREATE TABLE gateway.visual_assets(
 tenant_id uuid NOT NULL REFERENCES gateway.tenants,
 option_id text NOT NULL REFERENCES gateway.catalogue_options,
 role text NOT NULL, object_key text NOT NULL, verified_at timestamptz NOT NULL,
 PRIMARY KEY(tenant_id,option_id,role), UNIQUE(tenant_id,object_key),
 CHECK(object_key LIKE tenant_id::text||'/%' AND object_key !~ '\.\.')
);
CREATE TABLE gateway.customer_brand_preferences(
 tenant_id uuid NOT NULL, whatsapp_account_id uuid NOT NULL, contact_id uuid PRIMARY KEY,
 language text NOT NULL DEFAULT 'en', preferences jsonb NOT NULL DEFAULT '{}',
 conversation jsonb NOT NULL DEFAULT '{}',
 FOREIGN KEY(tenant_id,whatsapp_account_id,contact_id) REFERENCES gateway.contacts(tenant_id,whatsapp_account_id,id)
);
CREATE TABLE gateway.catalogue_drafts(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid NOT NULL,whatsapp_account_id uuid NOT NULL,contact_id uuid NOT NULL,
 mode text CHECK(mode IN ('quick','preset','custom','reuse','sample','pending')),
 demo boolean NOT NULL DEFAULT false,step text NOT NULL DEFAULT 'upload',
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','cancelled','confirmed','preview','completed')),
 selection jsonb NOT NULL DEFAULT '{}',version int NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,contact_id,id),
 FOREIGN KEY(tenant_id,whatsapp_account_id,contact_id) REFERENCES gateway.contacts(tenant_id,whatsapp_account_id,id)
);
CREATE UNIQUE INDEX one_open ON gateway.catalogue_drafts(contact_id) WHERE status='draft';
CREATE INDEX recent_drafts ON gateway.catalogue_drafts(contact_id,updated_at DESC);
-- Draft ID is the upload session. Only opaque routing data is needed for worker discovery.
CREATE TABLE gateway.catalogue_request_items(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,contact_id uuid NOT NULL,draft_id uuid NOT NULL,
 media_id text NOT NULL, filename text, group_no int NOT NULL DEFAULT 1, details jsonb NOT NULL DEFAULT '{}',
 state text NOT NULL DEFAULT 'received' CHECK(state IN ('received','stored','failed','removed','duplicate')),
 object_key text, digest text,reason text,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(tenant_id,contact_id,draft_id) REFERENCES gateway.catalogue_drafts(tenant_id,contact_id,id),
 UNIQUE(tenant_id,id), UNIQUE(draft_id,media_id)
);
CREATE UNIQUE INDEX unique_photo ON gateway.catalogue_request_items(draft_id,digest) WHERE state='stored';
CREATE TABLE gateway.media_jobs(
 id uuid PRIMARY KEY,tenant_id uuid NOT NULL,available_at timestamptz DEFAULT now(),attempts int NOT NULL DEFAULT 0,
 FOREIGN KEY(tenant_id,id) REFERENCES gateway.catalogue_request_items(tenant_id,id)
);
CREATE INDEX pending_transfer ON gateway.media_jobs(available_at) WHERE available_at IS NOT NULL;
CREATE TABLE gateway.catalogue_requests(
 draft_id uuid PRIMARY KEY,tenant_id uuid NOT NULL,contact_id uuid NOT NULL,demo boolean NOT NULL,
 snapshot jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,contact_id,draft_id) REFERENCES gateway.catalogue_drafts(tenant_id,contact_id,id)
);
CREATE TABLE gateway.catalogue_events(
 tenant_id uuid NOT NULL, contact_id uuid NOT NULL,draft_id uuid PRIMARY KEY REFERENCES gateway.catalogue_requests,
 event_type text NOT NULL DEFAULT 'catalogue.requested',created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,contact_id,draft_id) REFERENCES gateway.catalogue_drafts(tenant_id,contact_id,id)
);
ALTER TABLE gateway.catalogue_options ENABLE ROW LEVEL SECURITY;
CREATE POLICY visible ON gateway.catalogue_options FOR SELECT USING(tenant_id IS NULL OR tenant_id=nullif(current_setting('gateway.tenant_id',true),'')::uuid);
DO $$
DECLARE tab text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['visual_assets','customer_brand_preferences','catalogue_drafts','catalogue_request_items','catalogue_requests','catalogue_events'] LOOP
 EXECUTE format('ALTER TABLE gateway.%I ENABLE ROW LEVEL SECURITY',tab);
 EXECUTE format('CREATE POLICY scoped ON gateway.%I USING(tenant_id=nullif(current_setting(''gateway.tenant_id'',true),'''')::uuid)',tab);
 END LOOP;
END $$;
CREATE VIEW gateway.photoshoot_styles WITH(security_invoker=true) AS SELECT * FROM gateway.catalogue_options WHERE kind='style';
CREATE VIEW gateway.catalogue_backgrounds WITH(security_invoker=true) AS SELECT * FROM gateway.catalogue_options WHERE kind='background';
CREATE VIEW gateway.virtual_models WITH(security_invoker=true) AS SELECT * FROM gateway.catalogue_options WHERE kind='character';
CREATE VIEW gateway.catalogue_poses WITH(security_invoker=true) AS SELECT * FROM gateway.catalogue_options WHERE kind='pose';
CREATE VIEW gateway.photography_packages WITH(security_invoker=true) AS SELECT * FROM gateway.catalogue_options WHERE kind='package';
DO $$
DECLARE role_name text;
BEGIN
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=role_name) THEN
 EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA gateway FROM %I',role_name);
 END IF;
 END LOOP;
END $$;
