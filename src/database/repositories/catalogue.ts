import type { Tx } from '../client.js'
import type { Account } from './accounts.js'
import type { Choice } from '../../providers/meta-whatsapp/rich.js'
export type Option = {
  id: string
  kind: string
  title: string
  description: string
  version: number
  config: {
    character?: string
    background?: string
    poses?: string[]
    count?: number
    style?: string
    package?: string
    output?: string
  }
  assets: Record<string, string>
}
export type Selection = {
  style?: string
  character?: string
  background?: string
  package?: string
  output?: string
  poses?: string[]
  count?: number
  brand?: string
  sample?: string
  group?: number
  details?: Record<string, string>
  notes?: string
  dimensions?: string
  colours?: string
  logo?: string
}
export type Draft = {
  id: string
  step: string
  mode: string
  selection: Selection
  demo: boolean
  status: string
  version: number
}
export type Item = {
  id: string
  group_no: number
  state: string
  filename: string | null
  object_key: string | null
  digest: string | null
}
export type Conversation = {
  started?: boolean
  currentPhoto?: string
  chosenVersion?: string
  order?: string
  garment?: string
  prompt?: {
    screen: string
    body: string
    choices: Choice[]
    extra: Partial<import('../../providers/meta-whatsapp/rich.js').Rich>
    page: number
  }
  interrupted?: Conversation['prompt']
  screen?: string
  token?: string
  stamp?: string
  choices?: Choice[]
  page?: number
  focus?: string
  paused?: boolean
  previous?: string
  edit?: boolean
  lastAck?: number
}
export type Studio = { language: string; preferences: Selection; conversation: Conversation }
export type Snapshot = {
  version: 1
  tenantId: string
  customerId: string
  requestId: string
  mode: string
  demo: boolean
  selection: Selection
  items: Item[]
  definitions: Option[]
  summary: string
}
export async function loadOptions(tx: Tx, tenant: string) {
  return (
    await tx.query<Option>(
      `SELECT o.id,o.title,o.kind,o.description,o.version,o.config,
 coalesce(jsonb_object_agg(v.role,v.object_key) FILTER(WHERE v.role IS NOT NULL),'{}') assets
 FROM gateway.catalogue_options o LEFT JOIN gateway.visual_assets v ON v.option_id=o.id AND v.tenant_id=$1 AND v.approved_at IS NOT NULL AND v.approved_object_key=v.object_key
 WHERE (o.tenant_id IS NULL OR o.tenant_id=$1) AND o.active AND 'mens-ethnic'=ANY(o.categories) GROUP BY o.id ORDER BY o.kind,o.position,o.id`,
      [tenant],
    )
  ).rows
}
export function catalogueRepo(tx: Tx, a: Account, contact: string) {
  const ids = [a.tenantId, a.accountId, contact]
  async function items(id: string) {
    return (
      await tx.query<Item>(
        "SELECT id,group_no,state,filename,object_key,digest FROM gateway.catalogue_request_items WHERE draft_id=$1 AND contact_id=$2 AND state<>'removed' ORDER BY created_at,id",
        [id, contact],
      )
    ).rows
  }
  return {
    items,
    async load() {
      const profile = (
        await tx.query<Studio>('SELECT * FROM gateway.customer_brand_preferences WHERE contact_id=$1', [
          contact,
        ])
      ).rows[0] ?? { language: 'en', preferences: {}, conversation: {} }
      const options = await loadOptions(tx, a.tenantId)
      const draft = (
        await tx.query<Draft>(
          "SELECT * FROM gateway.catalogue_drafts WHERE contact_id=$1 AND status='draft' FOR UPDATE",
          [contact],
        )
      ).rows[0]
      const history = (
        await tx.query<Draft & { label: string; summary: string }>(
          `SELECT d.*,to_char(d.created_at,'DD Mon YY') label,r.snapshot->>'summary' summary
 FROM gateway.catalogue_drafts d LEFT JOIN gateway.catalogue_requests r ON r.draft_id=d.id WHERE d.contact_id=$1 ORDER BY d.updated_at DESC`,
          [contact],
        )
      ).rows
      return { profile, options, draft, history }
    },
    async save(p: Studio, d?: Draft) {
      await tx.query(
        `INSERT INTO gateway.customer_brand_preferences(tenant_id,whatsapp_account_id,contact_id,language,preferences,conversation)
 VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(contact_id) DO UPDATE SET language=$4,preferences=$5,conversation=$6`,
        [...ids, p.language, p.preferences, p.conversation],
      )
      if (d)
        await tx.query(
          `UPDATE gateway.catalogue_drafts SET mode=$3,step=$4,selection=$5,status=$6,updated_at=now() WHERE id=$1 AND contact_id=$2`,
          [d.id, contact, d.mode, d.step, d.selection, d.status],
        )
    },
    async create(mode: string, selection: Selection) {
      return (
        await tx.query<Draft>(
          `INSERT INTO gateway.catalogue_drafts(tenant_id,whatsapp_account_id,contact_id,mode,demo,selection)
 VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,
          [...ids, mode, mode === 'sample', selection],
        )
      ).rows[0]!
    },
    async receive(d: Draft, media: string, filename?: string) {
      return (
        await tx.query(
          `WITH item AS (INSERT INTO gateway.catalogue_request_items(tenant_id,contact_id,draft_id,media_id,filename,group_no)
 VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id,tenant_id)
 INSERT INTO gateway.media_jobs(id,tenant_id) SELECT id,tenant_id FROM item`,
          [a.tenantId, contact, d.id, media, filename, d.selection.group ?? 1],
        )
      ).rowCount
    },
    async remove(id: string, d: Draft) {
      await tx.query(
        "UPDATE gateway.catalogue_request_items SET state='removed' WHERE id=$1 AND draft_id=$2 AND contact_id=$3",
        [id, d.id, contact],
      )
    },
    async rename(field: string, value: string) {
      await tx.query(
        "UPDATE gateway.contacts SET customer_name=CASE WHEN $2='name' THEN $3 ELSE customer_name END,company_name=CASE WHEN $2='company' THEN $3 ELSE company_name END,updated_at=now() WHERE id=$1",
        [contact, field, value],
      )
    },
    async confirm(snapshot: Snapshot, planOnly = true) {
      await tx.query(
        `WITH request AS(INSERT INTO gateway.catalogue_requests(tenant_id,contact_id,draft_id,demo,snapshot)
 VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING tenant_id,contact_id,draft_id,demo)
 INSERT INTO gateway.catalogue_events(tenant_id,contact_id,draft_id) SELECT tenant_id,contact_id,draft_id FROM request WHERE NOT demo AND $6`,
        [a.tenantId, contact, snapshot.requestId, snapshot.demo, snapshot, planOnly],
      )
    },
    async approve(id: string) {
      await tx.query(
        "UPDATE gateway.catalogue_drafts SET status='completed',updated_at=now() WHERE contact_id=$1 AND id=$2 AND demo AND status='preview'",
        [contact, id],
      )
    },
  }
}
