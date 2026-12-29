import { setTimeout as delay } from 'node:timers/promises'
import { claimEvent, completeEvent, lockEvent, retryEvent } from '../database/repositories/inbox.js'
import type { Logger } from 'pino'
import type { Database } from '../database/client.js'
import { transaction } from '../database/client.js'
import type { WorkerConfig } from '../config/env.js'
import { project } from '../modules/events/project.js'

type Settings = WorkerConfig
export function claim(db: Database, config: Settings) {
  return claimEvent(db, config.EVENT_MAX_ATTEMPTS, config.EVENT_LEASE_SECONDS)
}
export async function processOne(db: Database, config: Settings, logger: Logger, write = project) {
  const job = await claim(db, config)
  if (!job) return false
  if (!job.token) {
    logger.error({ eventId: job.id }, 'claim expired at attempt limit')
    return true
  }
  try {
    await transaction(db, async (tx) => {
      const row = await lockEvent(tx, job)
      if (!row) return
      const issue = await write(tx, row.raw_payload, config, row.received_at)
      await completeEvent(tx, job, issue)
    })
  } catch {
    const failed = job.attempts >= config.EVENT_MAX_ATTEMPTS
    await retryEvent(db, job, failed)
    logger.warn({ eventId: job.id, attempt: job.attempts, failed }, 'projection rolled back')
  }
  return true
}

export async function poll(
  task: () => Promise<boolean>,
  logger: Logger,
  signal: AbortSignal,
  queue: string,
) {
  while (!signal.aborted) {
    try {
      if (await task()) continue
    } catch {
      logger.error({ queue }, 'queue poll failed')
    }
    await delay(1000, undefined, { signal }).catch(() => undefined)
  }
}
