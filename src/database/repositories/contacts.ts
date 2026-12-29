import type { Tx } from '../client.js'
import type { Account } from './accounts.js'
import { phoneNumber, type Profile, type Progress } from '../../modules/contacts/profile.js'
import type { Incoming } from '../../providers/meta-whatsapp/payload.js'

// This upsert also serializes state transitions across workers for one account and sender.
export async function identify(tx: Tx, a: Account, m: Incoming) {
  const profile = m.displayName?.trim() || null
  const {
    rows: [contact],
  } = await tx.query<Profile>(
    `
 INSERT INTO gateway.contacts AS c
 (tenant_id,whatsapp_account_id,whatsapp_user_id,phone_number,whatsapp_profile_name,name_observed_at,first_seen_at,last_seen_at)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$7)
 ON CONFLICT (whatsapp_account_id,whatsapp_user_id) DO UPDATE SET
 whatsapp_profile_name=CASE WHEN c.name_observed_at IS NULL OR excluded.name_observed_at>c.name_observed_at
 THEN coalesce(excluded.whatsapp_profile_name,c.whatsapp_profile_name) ELSE c.whatsapp_profile_name END,
 name_observed_at=greatest(c.name_observed_at,excluded.name_observed_at),
 phone_number=CASE WHEN excluded.last_seen_at>=c.last_seen_at THEN coalesce(excluded.phone_number,c.phone_number) ELSE c.phone_number END,
 first_seen_at=least(c.first_seen_at,excluded.first_seen_at),
 last_seen_at=greatest(c.last_seen_at,excluded.last_seen_at),
 updated_at=CASE WHEN excluded.last_seen_at>c.last_seen_at THEN now() ELSE c.updated_at END
 WHERE c.tenant_id=excluded.tenant_id
 RETURNING *`,
    [
      a.tenantId,
      a.accountId,
      m.sender,
      phoneNumber(m.phoneNumber),
      profile,
      profile ? m.timestamp : null,
      m.timestamp,
    ],
  )
  if (!contact) throw Error('Missing contact')
  return contact
}
export async function saveProgress(tx: Tx, id: string, next: Progress, prompt: string | null) {
  await tx.query(
    `UPDATE gateway.contacts SET registration_status=$2,customer_name=$3,company_name=$4,offered_name=$5,prompt_id=$6,
 onboarding_completed_at=CASE WHEN $2='COMPLETED' THEN now() END,updated_at=now() WHERE id=$1`,
    [id, next.registration_status, next.customer_name, next.company_name, next.offered_name, prompt],
  )
}
