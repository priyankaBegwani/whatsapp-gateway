import { setTimeout as delay } from 'node:timers/promises'
import { and, eq, sql } from 'drizzle-orm'
import type { Logger } from 'pino'
import type { Database } from '../database/client.js'
import { events } from '../database/schema/index.js'
import type { WorkerConfig } from '../config/env.js'
import { project } from '../modules/events/project.js'

type Settings = Pick<WorkerConfig, 'EVENT_MAX_ATTEMPTS' | 'EVENT_LEASE_SECONDS'>
type Claim = { id: string; token: string | null; attempts: number }
// Lock only one due row. Expired claims at the retry limit transition directly to failed.
export async function claim(db: Database, config: Settings) {
  const max = config.EVENT_MAX_ATTEMPTS
  const result = await db.execute<Claim>(sql`
 WITH due AS (
 SELECT id FROM gateway.webhook_events
 WHERE processing_status in ('pending','processing') AND available_at<=now()
 ORDER BY available_at,received_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
 )
 UPDATE gateway.webhook_events e SET
 processing_status=CASE WHEN processing_attempts>=${max} THEN 'failed' ELSE 'processing' END,
 claim_id=CASE WHEN processing_attempts<${max} THEN gen_random_uuid() END,
 processing_attempts=processing_attempts+CASE WHEN processing_attempts<${max} THEN 1 ELSE 0 END,
 available_at=now()+make_interval(secs=>${config.EVENT_LEASE_SECONDS}),
 last_error=CASE WHEN processing_attempts>=${max} THEN 'claim_expired' ELSE last_error END
 FROM due WHERE e.id=due.id RETURNING e.id,e.claim_id AS token,e.processing_attempts AS attempts`)
  return result.rows[0]
}

export async function processOne(db: Database, config: Settings, logger: Logger, write = project) {
  const job = await claim(db, config)
  if (!job) return false
  if (!job.token) {
    logger.error({ eventId: job.id }, 'claim expired at attempt limit')
    return true
  }
  const owned = and(eq(events.id, job.id), eq(events.state, 'processing'), eq(events.claim, job.token))
  try {
    await db.transaction(async (tx) => {
      // The row lock protects long transactions even if the lease expires mid-write.
      const [row] = await tx.select({ payload: events.payload }).from(events).where(owned).for('update')
      if (!row) return
      const issue = await write(tx, row.payload)
      await tx
        .update(events)
        .set({
          state: issue ? 'review' : 'processed',
          lastError: issue,
          processedAt: sql`now()`,
          claim: null,
        })
        .where(owned)
    })
  } catch {
    const failed = job.attempts >= config.EVENT_MAX_ATTEMPTS
    const seconds = Math.min(900, 2 ** job.attempts)
    await db
      .update(events)
      .set({
        state: failed ? 'failed' : 'pending',
        claim: null,
        lastError: 'processing_failed',
        availableAt: sql`now()+make_interval(secs=>${seconds})`,
      })
      .where(owned)
    logger.warn({ eventId: job.id, attempt: job.attempts, failed }, 'projection rolled back')
  }
  return true
}

export async function poll(db: Database, config: Settings, logger: Logger, signal: AbortSignal) {
  while (!signal.aborted) {
    try {
      if (await processOne(db, config, logger)) continue
    } catch {
      logger.error('inbox poll failed')
    }
    await delay(1000, undefined, { signal }).catch(() => undefined)
  }
}
