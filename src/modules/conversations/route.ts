import type { Tx } from '../../database/client.js'
import type { Account } from '../../database/repositories/accounts.js'
import { saveProgress } from '../../database/repositories/contacts.js'
import { getPrompt } from '../../database/repositories/outbound.js'
import type { Incoming } from '../../providers/meta-whatsapp/payload.js'
import type { Profile } from '../contacts/profile.js'
import { address, queueText } from '../messages/messaging.js'
import { advance } from '../onboarding/workflow.js'
import type { Workflow } from '../onboarding/config.js'

export function registeredCustomer(_contact: Profile, _message: Incoming) {
  // Future application routing belongs here. No extra automatic reply.
}

export async function route(
  tx: Tx,
  account: Account,
  c: Profile,
  m: Incoming,
  config: Workflow,
  received: Date,
) {
  if (c.registration_status === 'COMPLETED') return registeredCustomer(c, m)
  if (
    !config.enabled ||
    m.kind === 'unknown' ||
    m.timestamp < c.last_seen_at ||
    m.timestamp.getTime() > received.getTime() + 60000
  )
    return
  const target = address(m)
  if (!target) return
  let input = m.text
  if (c.prompt_id) {
    const previous = await getPrompt(tx, c.id, c.prompt_id)
    // Never consume messages that arrived before the customer could have seen the question.
    if (previous) {
      if (previous.status === 'sent' && previous.sent_at) {
        if (
          received < previous.sent_at ||
          m.timestamp.getTime() < Math.floor(previous.sent_at.getTime() / 1000) * 1000
        )
          return
      } else if (previous.status === 'failed' || previous.status === 'expired') input = undefined
      else return
    } else input = undefined
  }
  const decision = advance(c, config, input, m.messageId)
  if (!decision) return
  const jobId = await queueText(tx, account, c.id, target, m.timestamp, decision.key, decision.body)
  if (jobId)
    await saveProgress(
      tx,
      c.id,
      decision.next,
      decision.next.registration_status === 'COMPLETED' ? null : jobId,
    )
}
