import { acceptsRole } from '../src/modules/catalogue/library.js'
import type { Database } from '../src/database/client.js'
import type { storage } from '../src/providers/storage.js'
import { createHash } from 'node:crypto'

export function assetPath(option: string, role: string, data: Buffer, format: string) {
  const hash = createHash('sha256').update(data).digest('hex')
  return [option, hash, role + '.' + (format === 'jpeg' ? 'jpg' : format)].join('/')
}
export async function applyAsset(
  pool: Database,
  r2: Pick<NonNullable<ReturnType<typeof storage>>, 'verify' | 'put'> | undefined,
  action: '--publish' | '--approve' | '--revoke',
  tenant: string,
  option: string,
  role: string,
  data: Buffer,
  format: string,
  insertOnly = false,
) {
  const path = assetPath(option, role, data, format)
  const ok = await pool.query(
    'SELECT o.kind FROM gateway.catalogue_options o JOIN gateway.tenants t ON t.id=$1 WHERE o.id=$2 AND (o.tenant_id IS NULL OR o.tenant_id=t.id)',
    [tenant, option],
  )
  if (!ok.rowCount) throw Error('Unknown option or tenant')
  if (!acceptsRole(ok.rows[0].kind, role)) throw Error('Invalid role for option')
  const key = tenant + '/' + path
  if (action !== '--revoke' && !r2) throw Error('R2 settings missing')
  if (action !== '--publish') {
    if (action === '--approve') await r2!.verify(key, data, 'image/' + format)
    const updated = await pool.query(
      `UPDATE gateway.visual_assets SET approved_at=CASE WHEN $5 THEN clock_timestamp() END,
      approved_object_key=CASE WHEN $5 THEN object_key END
      WHERE tenant_id=$1 AND option_id=$2 AND role=$3 AND object_key=$4`,
      [tenant, option, role, key, action === '--approve'],
    )
    if (updated.rowCount !== 1) throw Error('No matching published asset')
  } else {
    await r2!.put(key, data, 'image/' + format)
    const inserted = await pool.query(
      `INSERT INTO gateway.visual_assets(tenant_id,option_id,role,object_key,verified_at)
 VALUES($1,$2,$3,$4,now()) ON CONFLICT(tenant_id,option_id,role) DO UPDATE SET object_key=$4,verified_at=now(),approved_at=NULL,approved_object_key=NULL
      WHERE NOT $5 AND visual_assets.object_key IS DISTINCT FROM EXCLUDED.object_key`,
      [tenant, option, role, key, insertOnly],
    )
    if (insertOnly && !inserted.rowCount) {
      const same = await pool.query(
        'SELECT 1 FROM gateway.visual_assets WHERE tenant_id=$1 AND option_id=$2 AND role=$3 AND object_key=$4',
        [tenant, option, role, key],
      )
      if (!same.rowCount) throw Error('Mapping changed')
    }
  }
}
