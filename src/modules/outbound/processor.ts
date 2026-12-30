import { transaction } from '../../database/client.js'
import { scope } from '../../database/repositories/accounts.js'
import { loadOptions } from '../../database/repositories/catalogue.js'
import { availableLibrary, libraryDigest } from '../catalogue/library.js'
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
    const rich = job.rich
    const visual = rich?.image || rich?.choices.some((c) => c.image)
    if (rich?.libraryDigest || visual) {
      const current = await transaction(db, async (tx) => {
        await scope(tx, job.tenant_id)
        return libraryDigest(availableLibrary(await loadOptions(tx, job.tenant_id)))
      })
      if (current !== rich?.libraryDigest) {
        await settle(db, job, { status: 'failed', reason: 'catalogue_library_changed' }, max)
        return true
      }
    }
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
