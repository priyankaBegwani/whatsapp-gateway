import { transaction, type Database } from '../client.js'
import { scope } from './accounts.js'
import { customer } from './checkout.js'

export async function processAnalysis(db: Database, detect: (key: string) => Promise<string>) {
  const tenants = await db.query<{ id: string }>(
    `SELECT id FROM gateway.tenants WHERE status='active' AND onboarding_config @> '{"catalogue":{"enabled":true,"photoWorkflow":true,"generation":true}}'`,
  )
  for (const { id: tenant } of tenants.rows) {
    const job = await transaction(db, async (tx) => {
      await scope(tx, tenant)
      const draft = (
        await tx.query<{ contact_id: string; id: string; expired: boolean }>(
          `SELECT d.id,d.contact_id,d.step='detecting' expired FROM gateway.catalogue_drafts d JOIN gateway.whatsapp_accounts a ON a.id=d.whatsapp_account_id WHERE d.tenant_id=$1 AND a.status='active' AND d.status='draft' AND (step='analyse' OR (step='detecting' AND d.updated_at<now()-interval '2 minutes')) ORDER BY d.updated_at LIMIT 1 FOR UPDATE OF d SKIP LOCKED`,
          [tenant],
        )
      ).rows[0]
      if (!draft) return
      const item = (
        await tx.query<{ object_key: string }>(
          `SELECT object_key FROM gateway.catalogue_request_items WHERE draft_id=$1 AND contact_id=$2 AND state='stored' AND group_no>0 ORDER BY group_no,created_at LIMIT 1`,
          [draft.id, draft.contact_id],
        )
      ).rows[0]
      await tx.query(
        "UPDATE gateway.catalogue_drafts SET step='detecting',updated_at=now() WHERE id=$1",
        [draft.id],
      )
      return { ...draft, key: item?.object_key }
    })
    if (!job) continue
    const label =
      !job.expired && job.key?.startsWith(tenant + '/')
        ? await detect(job.key).catch(() => undefined)
        : undefined
    await transaction(db, async (tx) => {
      await scope(tx, tenant)
      const { draft, state, publish } = await customer(tx, tenant, job.contact_id)
      if (draft?.id !== job.id || draft.step !== 'detecting') return
      await tx.query("UPDATE gateway.catalogue_drafts SET step='upload' WHERE id=$1", [job.id])
      const prompt = {
        screen: 'confirmGarment',
        body: [
          label ?? 'Please confirm the garment.',
          draft.selection.details?.['1'],
          'Confirm your garment and optional design number.',
        ]
          .filter(Boolean)
          .join('\n'),
        choices: [
          { id: 'confirmGarment', title: 'Confirm' },
          { id: 'details', title: 'Edit Details' },
          { id: 'mode', title: 'More Options' },
        ],
        extra: { image: job.key },
        page: 0,
      }
      if (state.screen === 'analysing') {
        if (label) state.garment = label
        await publish('analysis:' + state.token, prompt)
      } else if (state.interrupted?.screen === 'analysing') {
        state.interrupted = prompt
        await tx.query(
          'UPDATE gateway.customer_brand_preferences SET conversation=$2 WHERE contact_id=$1',
          [job.contact_id, state],
        )
      }
    })
    return true
  }
  return false
}
