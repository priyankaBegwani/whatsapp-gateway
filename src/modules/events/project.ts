import { and, eq, sql } from 'drizzle-orm'
import type { Tx } from '../../database/client.js'
import { accounts, contacts, messages, statuses, tenants } from '../../database/schema/index.js'
import { envelope, normalize, senderIndex } from '../../providers/meta-whatsapp/payload.js'

async function resolve(tx: Tx, phoneId: string, waba: string) {
  const [account] = await tx
    .select({ accountId: accounts.id, tenantId: accounts.tenantId })
    .from(accounts)
    .innerJoin(tenants, eq(accounts.tenantId, tenants.id))
    .where(
      and(
        eq(accounts.phoneId, phoneId),
        eq(accounts.wabaId, waba),
        eq(accounts.status, 'active'),
        eq(tenants.status, 'active'),
      ),
    )
  if (account) await tx.execute(sql`select set_config('gateway.tenant_id',${account.tenantId},true)`)
  return account
}

// Return a non-sensitive review reason. Other valid changes in this envelope still commit.
export async function project(tx: Tx, raw: unknown) {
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
        const named = item.displayName !== undefined
        const newer = sql`excluded.name_observed_at is not null and
       (contacts.name_observed_at is null or excluded.name_observed_at > contacts.name_observed_at)`
        const [contact] = await tx
          .insert(contacts)
          .values({
            ...account,
            userId: item.sender,
            displayName: item.displayName ?? null,
            nameObservedAt: named ? item.timestamp : null,
          })
          .onConflictDoUpdate({
            target: [contacts.accountId, contacts.userId],
            set: {
              displayName: sql`case when ${newer} then excluded.display_name else contacts.display_name end`,
              nameObservedAt: sql`greatest(contacts.name_observed_at,excluded.name_observed_at)`,
              updatedAt: sql`case when ${newer} then now() else contacts.updated_at end`,
            },
          })
          .returning({ id: contacts.id })
        if (!contact) throw Error('Missing contact')
        await tx
          .insert(messages)
          .values({
            ...account,
            contactId: contact.id,
            messageId: item.messageId,
            kind: item.kind,
            body: item.text ?? null,
            normalized: item,
            raw: m,
            sentAt: item.timestamp,
          })
          .onConflictDoNothing()
      }
      for (const s of change.statuses ?? []) {
        await tx
          .insert(statuses)
          .values({
            ...account,
            messageId: s.id,
            status: s.status,
            sentAt: new Date(Number(s.timestamp) * 1000),
            recipient: s.recipient_participant_user_id ?? s.recipient_participant_id ?? '',
            errors: s.errors ?? null,
            raw: s,
          })
          .onConflictDoNothing()
      }
    }
  }
  return review
}
