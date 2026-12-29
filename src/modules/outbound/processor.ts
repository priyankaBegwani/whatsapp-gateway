import type { Logger } from 'pino'
import type { Database } from '../../database/client.js'
import { claimOutbound, settle } from '../../database/repositories/outbound.js'
import type { SendText, Delivery } from '../messages/messaging.js'

export async function sendOne(db: Database, max: number, send: SendText, logger: Logger) {
  const job = await claimOutbound(db, max)
  if (!job) return false
  if (job.status !== 'sending') {
    logger.warn({ jobId: job.id, status: job.status }, 'outbound held')
    return true
  }
  let result: Delivery
  try {
    result = await send({
      phoneId: job.phone_number_id,
      target: job.target,
      body: job.body,
      ...(job.rich ? { rich: job.rich } : {}),
    })
  } catch {
    result = { status: 'uncertain', reason: 'transport_unknown' }
  }
  const status = await settle(db, job, result, max)
  if (status !== 'sent')
    logger.warn({ jobId: job.id, status, attempt: job.attempts }, 'outbound attempt ended')
  return true
}
