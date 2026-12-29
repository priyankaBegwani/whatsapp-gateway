import type { Tx } from '../client.js'
import type { Account } from './accounts.js'
import type { Incoming, Status } from '../../providers/meta-whatsapp/payload.js'
export async function recordMessage(tx: Tx, a: Account, id: string, m: Incoming, raw: unknown) {
  const result = await tx.query(
    `INSERT INTO gateway.messages
 (tenant_id,whatsapp_account_id,contact_id,provider_message_id,message_type,text_content,normalized_payload,provider_payload,provider_timestamp)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING RETURNING id`,
    [a.tenantId, a.accountId, id, m.messageId, m.kind, m.text ?? null, m, raw, m.timestamp],
  )
  return result.rowCount === 1
}
export async function recordStatus(tx: Tx, a: Account, s: Status) {
  await tx.query(
    `INSERT INTO gateway.message_status_events
 (tenant_id,whatsapp_account_id,provider_message_id,status,provider_timestamp,participant_id,error_details,provider_payload)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
    [
      a.tenantId,
      a.accountId,
      s.id,
      s.status,
      new Date(Number(s.timestamp) * 1000),
      s.recipient_participant_user_id ?? s.recipient_participant_id ?? '',
      s.errors ? JSON.stringify(s.errors) : null,
      s,
    ],
  )
}
