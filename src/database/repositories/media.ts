import { transaction, type Database } from '../client.js'
import { scope } from './accounts.js'
import type { retrieve } from '../../providers/storage.js'
export async function transfer(
  db: Database,
  download: (id: string, phone: string) => ReturnType<typeof retrieve>,
  put: (key: string, data: Buffer, type: string) => Promise<void>,
) {
  const work = await transaction(db, async (tx) => {
    const job = (
      await tx.query<{
        id: string
        tenant_id: string
        attempts: number
      }>(`UPDATE gateway.media_jobs SET attempts=attempts+1,available_at=now()+interval '90 seconds'
 WHERE id=(SELECT id FROM gateway.media_jobs WHERE available_at<=now() ORDER BY available_at LIMIT 1 FOR UPDATE SKIP LOCKED)
 RETURNING *`)
    ).rows[0]
    if (!job) return
    await scope(tx, job.tenant_id)
    const row = (
      await tx.query<{ media_id: string; phone_number_id: string; draft_id: string }>(
        `SELECT i.media_id,a.phone_number_id,i.draft_id FROM gateway.catalogue_request_items i
 JOIN gateway.catalogue_drafts d ON d.id=i.draft_id JOIN gateway.whatsapp_accounts a ON a.id=d.whatsapp_account_id
 JOIN gateway.tenants t ON t.id=d.tenant_id
 WHERE i.id=$1 AND i.state='received' AND d.status='draft' AND a.status='active' AND t.status='active'`,
        [job.id],
      )
    ).rows[0]
    if (!row) await tx.query('UPDATE gateway.media_jobs SET available_at=NULL WHERE id=$1', [job.id])
    return row ? { ...job, ...row } : undefined
  })
  if (!work) return false
  const key = [work.tenant_id, 'originals', work.draft_id, work.id].join('/')
  let digest: string | null = null
  try {
    const photo = await download(work.media_id, work.phone_number_id)
    await put(key, photo.bytes, photo.type)
    digest = photo.digest
  } catch {
    /* retry under the lease fence */
  }
  await transaction(db, async (tx) => {
    await scope(tx, work.tenant_id)
    const retry = !digest && work.attempts < 3
    const locked = await tx.query(
      "UPDATE gateway.media_jobs SET available_at=CASE WHEN $3 THEN now()+interval '3 seconds' END WHERE id=$1 AND attempts=$2",
      [work.id, work.attempts, retry],
    )
    if (!locked.rowCount || retry) return
    await tx.query('SELECT id FROM gateway.catalogue_drafts WHERE id=$1 FOR UPDATE', [work.draft_id])
    await tx.query(
      `UPDATE gateway.catalogue_request_items SET digest=$2,object_key=$3,state=CASE
 WHEN $2::text IS NULL THEN 'failed'
 WHEN EXISTS(SELECT FROM gateway.catalogue_request_items WHERE draft_id=$4 AND digest=$2 AND state='stored') THEN 'duplicate'
 ELSE 'stored' END WHERE id=$1 AND state='received'`,
      [work.id, digest, digest ? key : null, work.draft_id],
    )
  })
  return true
}
