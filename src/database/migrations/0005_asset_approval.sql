-- Existing uploads remain pending until explicitly reviewed by the owner.
ALTER TABLE gateway.visual_assets
 ADD COLUMN approved_at timestamptz,
 ADD COLUMN approved_object_key text,
 ADD CONSTRAINT exact_asset_approval CHECK (
   (approved_at IS NULL AND approved_object_key IS NULL) OR
   (approved_at IS NOT NULL AND approved_object_key IS NOT NULL
    AND approved_object_key = object_key AND approved_at >= verified_at
    AND object_key = tenant_id::text || '/' || option_id || '/' || split_part(object_key,'/',3) || '/' || role || '.' || split_part(object_key,'.',2)
    AND split_part(object_key,'/',3) ~ '^[0-9a-f]{64}$'
    AND split_part(object_key,'.',2) IN ('jpg','png','webp')
    AND (role NOT IN ('preview','result') OR split_part(object_key,'.',2) <> 'webp'))
 );
