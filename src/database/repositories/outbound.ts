import type { Database, Tx } from '../client.js'
import { transaction } from '../client.js'
import { scope, type Account } from './accounts.js'
import type { Recipient, Delivery } from '../../modules/messages/messaging.js'

export async function enqueue(
  tx: Tx,
  a: Account,
  id: string,
  target: Recipient,
  triggerTime: Date,
  key: string,
  body: string,
  rich?: import('../../providers/meta-whatsapp/rich.js').Rich,
) {
  const result = await tx.query<{ id: string }>(
    `
 INSERT INTO gateway.outbound_jobs(tenant_id,whatsapp_account_id,contact_id,target,logical_key,body,expires_at,rich)
 SELECT $1,$2,$3,$4,$5,$6,deadline,$8
 FROM (SELECT least($7::timestamptz,now())+interval '24 hours' AS deadline) AS service_window
 WHERE deadline>clock_timestamp()+interval '30 seconds'
 ON CONFLICT (contact_id,logical_key) DO NOTHING RETURNING id`,
    [a.tenantId, a.accountId, id, target, key, body, triggerTime, rich],
  )
  return result.rows[0]?.id
}

export async function getPrompt(tx: Tx, contactId: string, id: string) {
  const result = await tx.query<{ status: string; sent_at: Date | null }>(
    `SELECT CASE WHEN status='pending' AND expires_at<=clock_timestamp()+interval '30 seconds'
 THEN 'expired' ELSE status END AS status,sent_at
 FROM gateway.outbound_jobs WHERE id=$1 AND contact_id=$2`,
    [id, contactId],
  )
  return result.rows[0]
}
type Job = {
  id: string
  tenant_id: string
  contact_id: string
  claim_id: string
  logical_key: string
  attempts: number
  phone_number_id: string
  target: Recipient
  body: string
  rich: import('../../providers/meta-whatsapp/rich.js').Rich | null
  status: 'sending' | 'expired' | 'uncertain' | 'failed'
  expires_at: Date
}

// A crashed sender might already have submitted the POST. Never reclaim it for automatic delivery.
export async function claimOutbound(db: Database, max: number) {
  const result = await db.query<Job>(
    `
 WITH due AS (
 SELECT j.id,a.phone_number_id,
 CASE WHEN j.status='sending' THEN 'uncertain'
 WHEN j.expires_at<=clock_timestamp()+interval '30 seconds' THEN 'expired'
 WHEN j.attempts>=$1 OR a.status<>'active' OR t.status<>'active' THEN 'failed'
 ELSE 'sending' END AS outcome
 FROM gateway.outbound_jobs j
 JOIN gateway.whatsapp_accounts a ON a.id=j.whatsapp_account_id AND a.tenant_id=j.tenant_id
 JOIN gateway.tenants t ON t.id=j.tenant_id
 WHERE j.status IN ('pending','sending') AND j.available_at<=now()
 AND (j.rich->>'afterFinal' IS NULL OR j.expires_at<=now() OR EXISTS (
 SELECT 1 FROM gateway.outbound_jobs earlier WHERE earlier.id=(j.rich->>'afterFinal')::uuid
 AND earlier.contact_id=j.contact_id AND earlier.status='sent'))
 ORDER BY j.available_at,j.created_at,j.id LIMIT 1 FOR UPDATE OF j SKIP LOCKED
 )
 UPDATE gateway.outbound_jobs j SET status=due.outcome,
 claim_id=CASE WHEN due.outcome='sending' THEN gen_random_uuid() END,
 attempts=attempts+CASE WHEN due.outcome='sending' THEN 1 ELSE 0 END,
 available_at=now()+interval '90 seconds',
 last_error=CASE due.outcome WHEN 'expired' THEN 'window_closed'
 WHEN 'uncertain' THEN 'send_lease_expired' WHEN 'failed' THEN 'disabled_or_exhausted' END
 FROM due WHERE j.id=due.id RETURNING j.*,due.phone_number_id`,
    [max],
  )
  return result.rows[0]
}

export async function settle(db: Database, job: Job, result: Delivery, max: number) {
  const status = result.status === 'retry' ? (job.attempts >= max ? 'failed' : 'pending') : result.status
  const seconds = Math.min(900, 5 * 2 ** (job.attempts - 1))
  await transaction(db, async (tx) => {
    const updated = await tx.query<{ sent_at: Date | null }>(
      `UPDATE gateway.outbound_jobs SET
 status=$3,claim_id=NULL,provider_message_id=$4,last_error=$5,available_at=now()+make_interval(secs=>$6),
 sent_at=CASE WHEN $3='sent' THEN clock_timestamp() END
 WHERE id=$1 AND claim_id=$2 AND status='sending' RETURNING sent_at`,
      [
        job.id,
        job.claim_id,
        status,
        result.status === 'sent' ? result.providerId : null,
        result.status === 'sent' ? null : result.reason,
        seconds,
      ],
    )
    if (updated.rows[0]?.sent_at && job.logical_key.startsWith('photo-final:')) {
      await scope(tx, job.tenant_id)
      await tx.query(
        "UPDATE gateway.catalogue_photos SET status='delivered' WHERE delivery_job=$1 AND contact_id=$2 AND status='approved'",
        [job.id, job.contact_id],
      )
    }
    if (updated.rows[0]?.sent_at && job.logical_key === 'welcome') {
      await scope(tx, job.tenant_id)
      await tx.query(
        'UPDATE gateway.contacts SET welcome_sent_at=coalesce(welcome_sent_at,$2),updated_at=now() WHERE id=$1',
        [job.contact_id, updated.rows[0].sent_at],
      )
    }
  })
  return status
}
