import type { Tx } from '../../database/client.js'
import type { Account } from '../../database/repositories/accounts.js'
import { enqueue } from '../../database/repositories/outbound.js'
import type { Incoming } from '../../providers/meta-whatsapp/payload.js'
import { phoneNumber } from '../contacts/profile.js'

export type Recipient = { recipient: string } | { to: string }
export type TextMessage = {
  rich?: import('../../providers/meta-whatsapp/rich.js').Rich | undefined
  phoneId: string
  target: Recipient
  body: string
}
export type Delivery =
  { status: 'sent'; providerId: string } | { status: 'retry' | 'uncertain' | 'failed'; reason: string }
export type SendText = (message: TextMessage) => Promise<Delivery>

export function address(message: Incoming): Recipient | null {
  if (message.userId) return { recipient: message.userId }
  const to = phoneNumber(message.phoneNumber)
  return to ? { to } : null
}
export function queueText(
  tx: Tx,
  account: Account,
  contactId: string,
  target: Recipient,
  triggerTime: Date,
  key: string,
  body: string,
) {
  return enqueue(tx, account, contactId, target, triggerTime, key, body)
}
