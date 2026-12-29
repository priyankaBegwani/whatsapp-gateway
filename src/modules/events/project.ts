import type { Tx } from '../../database/client.js'
import type { WorkerConfig } from '../../config/env.js'
import { resolve } from '../../database/repositories/accounts.js'
import { identify } from '../../database/repositories/contacts.js'
import { recordMessage, recordStatus } from '../../database/repositories/messages.js'
import { envelope, normalize, senderIndex } from '../../providers/meta-whatsapp/payload.js'
import { workflow } from '../onboarding/config.js'
import { route } from '../conversations/route.js'

export async function project(tx: Tx, raw: unknown, config: WorkerConfig, received: Date) {
  const data = envelope.parse(raw)
  let review: string | null = null
  for (const entry of data.entry) {
    for (const change of entry.changes) {
      if (!change) continue
      const phoneId = change.metadata?.phone_number_id
      if (!phoneId) {
        review = 'missing_receiver'
        continue
      }
      const account = await resolve(tx, phoneId, entry.id)
      if (!account) {
        review = 'unmapped_receiver'
        continue
      }
      const profiles = senderIndex(change.contacts ?? [])
      for (const m of change.messages ?? []) {
        const item = normalize(m, profiles, entry.id, phoneId)
        if (!item) {
          review = 'missing_sender'
          continue
        }
        const contact = await identify(tx, account, item)
        if (await recordMessage(tx, account, contact.id, item, m)) {
          await route(tx, account, contact, item, workflow(config, account.settings), received)
        }
      }
      for (const s of change.statuses ?? []) await recordStatus(tx, account, s)
    }
  }
  return review
}
