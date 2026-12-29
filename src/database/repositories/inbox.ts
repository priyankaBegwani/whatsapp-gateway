import type { Database, Tx } from '../client.js'
export async function insertEvent(db: Database, hash: string, payload: unknown) {
  await db.query(
    'INSERT INTO gateway.webhook_events(payload_hash,raw_payload) VALUES ($1,$2) ON CONFLICT (provider,payload_hash) DO NOTHING',
    [hash, payload],
  )
}
type Claim = { id: string; token: string | null; attempts: number }
export async function claimEvent(db: Database, max: number, lease: number) {
  const result = await db.query<Claim>(
    `
 WITH due AS (
 SELECT id FROM gateway.webhook_events
 WHERE processing_status IN ('pending','processing') AND available_at<=now()
 ORDER BY available_at,received_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
 )
 UPDATE gateway.webhook_events e SET
 processing_status=CASE WHEN processing_attempts>=$1 THEN 'failed' ELSE 'processing' END,
 claim_id=CASE WHEN processing_attempts<$1 THEN gen_random_uuid() END,
 processing_attempts=processing_attempts+CASE WHEN processing_attempts<$1 THEN 1 ELSE 0 END,
 available_at=now()+make_interval(secs=>$2),
 last_error=CASE WHEN processing_attempts>=$1 THEN 'claim_expired' ELSE last_error END
 FROM due WHERE e.id=due.id RETURNING e.id,e.claim_id AS token,e.processing_attempts AS attempts`,
    [max, lease],
  )
  return result.rows[0]
}
const owned = " WHERE id=$1 AND processing_status='processing' AND claim_id=$2"
export async function lockEvent(tx: Tx, job: Claim) {
  return (
    await tx.query<{ raw_payload: unknown; received_at: Date }>(
      'SELECT raw_payload,received_at FROM gateway.webhook_events' + owned + ' FOR UPDATE',
      [job.id, job.token],
    )
  ).rows[0]
}
export async function completeEvent(tx: Tx, job: Claim, issue: string | null) {
  await tx.query(
    'UPDATE gateway.webhook_events SET processing_status=$3,last_error=$4,processed_at=now(),claim_id=NULL' +
      owned,
    [job.id, job.token, issue ? 'review' : 'processed', issue],
  )
}
export async function retryEvent(db: Database, job: Claim, failed: boolean) {
  await db.query(
    `UPDATE gateway.webhook_events SET processing_status=$3,last_error='processing_failed',claim_id=NULL,available_at=now()+make_interval(secs=>$4)` +
      owned,
    [job.id, job.token, failed ? 'failed' : 'pending', Math.min(900, 2 ** job.attempts)],
  )
}
