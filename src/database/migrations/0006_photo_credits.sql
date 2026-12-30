-- Trial and paid grants share one ledger. The partial unique index is the trial fence.
CREATE TABLE gateway.payment_orders(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
 whatsapp_account_id uuid NOT NULL, contact_id uuid NOT NULL, offer jsonb NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','failed','verified')),
 payment_ref text, created_at timestamptz NOT NULL DEFAULT now(),
 live boolean NOT NULL DEFAULT false, claimed_at timestamptz,link_ref text UNIQUE,link_url text,
 UNIQUE(tenant_id,id), UNIQUE(tenant_id,payment_ref),
 FOREIGN KEY(tenant_id,whatsapp_account_id,contact_id) REFERENCES gateway.contacts(tenant_id,whatsapp_account_id,id)
);
CREATE TABLE gateway.payment_events(
 tenant_id uuid NOT NULL, event_id text NOT NULL, order_id uuid NOT NULL,
 status text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,event_id), FOREIGN KEY(tenant_id,order_id) REFERENCES gateway.payment_orders(tenant_id,id)
);
CREATE TABLE gateway.credit_grants(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES gateway.tenants,
 customer_key text NOT NULL, order_id uuid UNIQUE, quantity int NOT NULL CHECK(quantity>0),
 remaining int NOT NULL CHECK(remaining BETWEEN 0 AND quantity),
 revisions int NOT NULL CHECK(revisions BETWEEN 0 AND 3),
 expires_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,id), FOREIGN KEY(tenant_id,order_id) REFERENCES gateway.payment_orders(tenant_id,id)
);
CREATE UNIQUE INDEX trial_once ON gateway.credit_grants(tenant_id,customer_key) WHERE order_id IS NULL;
CREATE INDEX grant_lookup ON gateway.credit_grants(tenant_id,customer_key,created_at);
CREATE TABLE gateway.catalogue_photos(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,contact_id uuid NOT NULL,
 draft_id uuid NOT NULL, grant_id uuid NOT NULL, position int NOT NULL,
 preferences jsonb NOT NULL, revision_limit int NOT NULL CHECK(revision_limit BETWEEN 0 AND 3),
 used int NOT NULL DEFAULT 0 CHECK(used BETWEEN 0 AND revision_limit),
 status text NOT NULL CHECK(status IN ('generating','preview','approved','delivered','failed')),
 -- Outbound retention can expire the send record while the approved photo remains.
 approved_version uuid,final_key text,delivery_job uuid UNIQUE REFERENCES gateway.outbound_jobs(id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,id), UNIQUE(draft_id,position),
 FOREIGN KEY(tenant_id,grant_id) REFERENCES gateway.credit_grants(tenant_id,id),
 FOREIGN KEY(tenant_id,contact_id,draft_id) REFERENCES gateway.catalogue_drafts(tenant_id,contact_id,id)
);
CREATE INDEX customer_photos ON gateway.catalogue_photos(contact_id,created_at);
CREATE TABLE gateway.photo_attempts(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,photo_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('initial','revision')), instructions text, preferences jsonb,
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','unknown','success','failed')),
 retries int NOT NULL DEFAULT 0,provider_id text,available_at timestamptz DEFAULT now(),created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,photo_id,id),
 FOREIGN KEY(tenant_id,photo_id) REFERENCES gateway.catalogue_photos(tenant_id,id)
);
CREATE UNIQUE INDEX one_generation ON gateway.photo_attempts(photo_id) WHERE status IN ('queued','running','unknown');
CREATE TABLE gateway.photo_versions(
 tenant_id uuid NOT NULL, photo_id uuid NOT NULL,id uuid PRIMARY KEY,
 preferences jsonb NOT NULL,object_key text NOT NULL,version int NOT NULL,
 UNIQUE(tenant_id,photo_id,id), UNIQUE(photo_id,version),
 FOREIGN KEY(tenant_id,photo_id,id) REFERENCES gateway.photo_attempts(tenant_id,photo_id,id),
 CHECK(object_key LIKE tenant_id::text||'/customers/%/photos/'||photo_id::text||'/%' AND object_key !~ '\.\.')
);
ALTER TABLE gateway.catalogue_photos ADD FOREIGN KEY(tenant_id,id,approved_version)
 REFERENCES gateway.photo_versions(tenant_id,photo_id,id);
CREATE TABLE gateway.credit_ledger(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, grant_id uuid NOT NULL,
 operation_id uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('grant','reserve','release','consume','revision')),
 quantity int NOT NULL CHECK(quantity>0), created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,operation_id,kind),
 FOREIGN KEY(tenant_id,grant_id) REFERENCES gateway.credit_grants(tenant_id,id)
);
ALTER TABLE gateway.customer_brand_preferences ADD COLUMN logo_item uuid,
 ADD FOREIGN KEY(tenant_id,logo_item) REFERENCES gateway.catalogue_request_items(tenant_id,id);
DO $$
DECLARE tab text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['payment_orders','payment_events','credit_grants','credit_ledger','catalogue_photos','photo_attempts','photo_versions'] LOOP
 EXECUTE format('ALTER TABLE gateway.%I ENABLE ROW LEVEL SECURITY',tab);
 EXECUTE format('CREATE POLICY scoped ON gateway.%I USING(tenant_id=nullif(current_setting(''gateway.tenant_id'',true),'''')::uuid)',tab);
 END LOOP;
END $$;
