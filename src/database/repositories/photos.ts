import type { Tx } from '../client.js'
import type { Account } from './accounts.js'
import type { Profile } from '../../modules/contacts/profile.js'
import { trial, type Pack } from '../../modules/catalogue/plans.js'
import type { Selection } from './catalogue.js'

type Grant = { id: string; remaining: number; revisions: number; free: boolean }
export type Photo = {
  id: string
  draft_id: string
  grant_id: string
  status: string
  used: number
  revision_limit: number
  preferences: Selection
  free: boolean
  approved_version: string | null
  final_key: string | null
}
type Order = { id: string; offer: Pack; status: string; link_url: string | null }
export type VerifiedEvent = {
  id: string
  order: string
  payment: string
  paise: number
  currency: 'INR'
  status: 'pending' | 'failed' | 'verified'
}
// Call only with a tenant-scoped transaction. Lock the customer's grants in stable order.
export function photosRepo(tx: Tx, a: Account, c: Profile) {
  const t = a.tenantId,
    key = c.whatsapp_user_id,
    contact = c.id
  async function record(grant: string, op: string, kind: string, n = 1) {
    await tx.query(
      'INSERT INTO gateway.credit_ledger(tenant_id,grant_id,operation_id,kind,quantity) VALUES($1,$2,$3,$4,$5)',
      [t, grant, op, kind, n],
    )
  }
  async function grant(pack: Pick<Pack, 'credits' | 'revisions' | 'validityDays'>, order?: string) {
    const row = (
      await tx.query<{ id: string }>(
        `INSERT INTO gateway.credit_grants(tenant_id,customer_key,quantity,remaining,revisions,order_id,expires_at)
 VALUES($1,$2,$3,$3,$4,$5,now()+$6::int*interval '1 day') ON CONFLICT DO NOTHING RETURNING id`,
        [t, key, pack.credits, pack.revisions, order, pack.validityDays],
      )
    ).rows[0]
    if (row) await record(row.id, row.id, 'grant', pack.credits)
    return !!row
  }
  async function grants() {
    return (
      await tx.query<Grant>(
        `SELECT id,remaining,revisions,order_id IS NULL AS free FROM gateway.credit_grants
 WHERE tenant_id=$1 AND customer_key=$2 AND (expires_at IS NULL OR expires_at>now())
 ORDER BY free DESC,created_at,id FOR UPDATE`,
        [t, key],
      )
    ).rows
  }
  async function photo(id: string) {
    return (
      await tx.query<Photo>(
        `SELECT p.*,g.order_id IS NULL AS free FROM gateway.catalogue_photos p JOIN gateway.credit_grants g ON g.id=p.grant_id
 WHERE p.tenant_id=$1 AND p.contact_id=$2 AND p.id=$3 AND g.customer_key=$4 FOR UPDATE OF p`,
        [t, contact, id, key],
      )
    ).rows[0]
  }
  async function queue(id: string, instructions?: string) {
    return (
      await tx.query<{ id: string }>(
        `INSERT INTO gateway.photo_attempts(tenant_id,photo_id,kind,instructions)
 VALUES($1,$2,$3,$4) RETURNING id`,
        [t, id, instructions ? 'revision' : 'initial', instructions],
      )
    ).rows[0]!.id
  }
  async function reserve(draft: string, selections: Selection[]) {
    const rows = await grants()
    if (!selections.length || rows.reduce((s, g) => s + g.remaining, 0) < selections.length) return []
    if ((await tx.query('SELECT 1 FROM gateway.catalogue_photos WHERE draft_id=$1', [draft])).rowCount)
      return []
    const result = []
    for (const [pos, s] of selections.entries()) {
      const g = rows.find((x) => x.remaining > 0)!
      g.remaining--
      await tx.query('UPDATE gateway.credit_grants SET remaining=remaining-1 WHERE id=$1', [g.id])
      const id = (
        await tx.query<{ id: string }>(
          `INSERT INTO gateway.catalogue_photos(tenant_id,contact_id,draft_id,grant_id,position,preferences,revision_limit,status)
 VALUES($1,$2,$3,$4,$5,$6,$7,'generating') RETURNING id`,
          [t, contact, draft, g.id, pos, s, g.revisions],
        )
      ).rows[0]!.id
      const attempt = await queue(id)
      await record(g.id, attempt, 'reserve')
      result.push({ id, attempt })
    }
    return result
  }
  return {
    photo,
    reserve,
    async open() {
      const fresh = await grant(trial)
      const rows = await grants()
      return {
        fresh,
        free: rows.find((x) => x.free)?.remaining ?? 0,
        paid: rows.reduce((s, g) => s + (g.free ? 0 : g.remaining), 0),
      }
    },
    async order(pack: Pack, live = false) {
      return (
        await tx.query<Order>(
          'INSERT INTO gateway.payment_orders(tenant_id,whatsapp_account_id,contact_id,offer,live) VALUES($1,$2,$3,$4,$5) RETURNING *',
          [t, a.accountId, contact, pack, live],
        )
      ).rows[0]!
    },
    async getOrder(id: string) {
      return (
        await tx.query<Order>(
          'SELECT * FROM gateway.payment_orders WHERE tenant_id=$1 AND contact_id=$2 AND id=$3 FOR UPDATE',
          [t, contact, id],
        )
      ).rows[0]
    },
    // Provider adapters must authenticate callbacks before invoking this domain operation.
    async payment(e: VerifiedEvent) {
      const o = await this.getOrder(e.order)
      if (
        !o ||
        o.status === 'verified' ||
        e.currency !== 'INR' ||
        e.paise !== o.offer.paise ||
        !e.id ||
        !e.payment
      )
        return false
      if (
        !(
          await tx.query(
            'INSERT INTO gateway.payment_events(tenant_id,event_id,order_id,status) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
            [t, e.id, o.id, e.status],
          )
        ).rowCount
      )
        return false
      if (e.status === 'pending') return false
      await tx.query('UPDATE gateway.payment_orders SET status=$2,payment_ref=$3 WHERE id=$1', [
        o.id,
        e.status,
        e.payment,
      ])
      return e.status === 'verified' && grant(o.offer, o.id)
    },
    async list() {
      return (
        await tx.query<{ id: string; status: string }>(
          `SELECT id,status FROM gateway.catalogue_photos WHERE tenant_id=$1 AND contact_id=$2 AND status<>'failed' ORDER BY created_at DESC,position`,
          [t, contact],
        )
      ).rows
    },
    async versions(id: string) {
      return (
        await tx.query<{ id: string; version: number; object_key: string; preferences: Selection }>(
          `SELECT v.* FROM gateway.photo_versions v JOIN gateway.catalogue_photos p ON p.id=v.photo_id WHERE p.contact_id=$1 AND v.photo_id=$2 ORDER BY version DESC`,
          [contact, id],
        )
      ).rows
    },
    async revise(id: string, input: string) {
      const p = await photo(id)
      if (
        !p ||
        p.status !== 'preview' ||
        p.used >= p.revision_limit ||
        !input.trim() ||
        input.length > 800
      )
        return
      await tx.query("UPDATE gateway.catalogue_photos SET status='generating' WHERE id=$1", [id])
      return queue(id, input.trim())
    },
    async settle(id: string, attempt: string, result?: { key: string; preferences: Selection }) {
      const p = await photo(id)
      if (!p || p.status !== 'generating') return false
      const work = (
        await tx.query<{ kind: string }>(
          `UPDATE gateway.photo_attempts SET status=$3 WHERE id=$1 AND photo_id=$2 AND status IN ('queued','running','unknown') RETURNING kind`,
          [attempt, id, result ? 'success' : 'failed'],
        )
      ).rows[0]
      if (!work) return false
      const revision = work.kind === 'revision'
      if (result) {
        if (result.key !== [t, 'customers', contact, 'photos', id, attempt + '.jpg'].join('/'))
          throw Error('Unexpected photo path')
        await tx.query(
          'INSERT INTO gateway.photo_versions(tenant_id,photo_id,id,preferences,object_key,version) VALUES($1,$2,$3,$4,$5,$6)',
          [t, id, attempt, result.preferences, result.key, revision ? p.used + 2 : 1],
        )
        await record(p.grant_id, attempt, revision ? 'revision' : 'consume')
      } else if (!revision) {
        await tx.query('UPDATE gateway.credit_grants SET remaining=remaining+1 WHERE id=$1', [
          p.grant_id,
        ])
        await record(p.grant_id, attempt, 'release')
      }
      await tx.query(
        'UPDATE gateway.catalogue_photos SET status=$2,used=used+$3,preferences=coalesce($4,preferences) WHERE id=$1',
        [id, result || revision ? 'preview' : 'failed', result && revision ? 1 : 0, result?.preferences],
      )
      return true
    },
    async approve(id: string, version: string) {
      return !!(
        await tx.query(
          `UPDATE gateway.catalogue_photos p SET status='approved',approved_version=v.id,preferences=v.preferences FROM gateway.photo_versions v WHERE p.id=$1 AND p.contact_id=$2 AND p.status='preview' AND v.photo_id=p.id AND v.id=$3`,
          [id, contact, version],
        )
      ).rowCount
    },
    async delivery(id: string, job: string, key: string) {
      await tx.query(
        "UPDATE gateway.catalogue_photos SET final_key=$3,delivery_job=$4 WHERE id=$1 AND contact_id=$2 AND status='approved'",
        [id, contact, key, job],
      )
    },
    async copy(from: string, to: string, group: number) {
      await tx.query(
        `INSERT INTO gateway.catalogue_request_items(tenant_id,contact_id,draft_id,media_id,filename,group_no,state,object_key,digest)
 SELECT tenant_id,contact_id,$3,media_id,filename,1,state,object_key,digest FROM gateway.catalogue_request_items WHERE contact_id=$1 AND draft_id=$2 AND group_no=$4 AND state='stored'`,
        [contact, from, to, group],
      )
    },
    async logo(item?: string) {
      const row = (
        await tx.query<{ id: string; object_key: string }>(
          `SELECT i.id,i.object_key FROM gateway.catalogue_request_items i JOIN gateway.customer_brand_preferences b ON i.contact_id=b.contact_id WHERE i.contact_id=$1 AND i.id=coalesce($2::uuid,b.logo_item) AND i.state='stored' AND i.group_no=0`,
          [contact, item],
        )
      ).rows[0]
      if (item && row)
        await tx.query(
          'UPDATE gateway.customer_brand_preferences SET logo_item=$2 WHERE contact_id=$1',
          [contact, item],
        )
      return row
    },
  }
}
