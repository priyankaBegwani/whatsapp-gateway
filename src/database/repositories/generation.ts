import { randomUUID } from 'node:crypto'
import { transaction, type Database } from '../client.js'
import { scope } from './accounts.js'
import { catalogueRepo, loadOptions, type Snapshot, type Selection } from './catalogue.js'
import { photosRepo } from './photos.js'
import { enqueue } from './outbound.js'
import type { Profile } from '../../modules/contacts/profile.js'
import { availableLibrary, libraryDigest } from '../../modules/catalogue/library.js'
import { previewMessage } from '../../modules/catalogue/photo-flow.js'
import type { Generation, Result } from '../../providers/catalogue-api.js'
import type { Recipient } from '../../modules/messages/messaging.js'

type Work = {
  attempt: string
  photo: string
  contact: string
  preferences: Selection
  instructions: string | null
  provider: string | null
  account: string
  retries: number
  snapshot: Snapshot
  previous?: string
}
// The non-idempotent submit is claimed once. Only status reads can be reclaimed after a crash.
export async function processGeneration(db: Database, run: (job: Generation) => Promise<Result>) {
  const tenants = await db.query<{ id: string }>(`SELECT id FROM gateway.tenants WHERE status='active'
 AND onboarding_config @> '{"catalogue":{"enabled":true,"photoWorkflow":true,"generation":true}}'`)
  for (const { id: tenant } of tenants.rows) {
    const job = await transaction(db, async (tx) => {
      await scope(tx, tenant)
      const work = (
        await tx.query<Work>(
          `SELECT a.id attempt,p.id photo,p.contact_id contact,coalesce(a.preferences,p.preferences) preferences,a.instructions,a.provider_id provider,
 a.retries,d.whatsapp_account_id account,r.snapshot,(SELECT object_key FROM gateway.photo_versions WHERE photo_id=p.id ORDER BY version DESC LIMIT 1) AS previous
 FROM gateway.photo_attempts a JOIN gateway.catalogue_photos p ON a.photo_id=p.id
 JOIN gateway.catalogue_drafts d ON d.id=p.draft_id JOIN gateway.catalogue_requests r ON r.draft_id=d.id
 JOIN gateway.whatsapp_accounts w ON w.id=d.whatsapp_account_id AND w.status='active'
 WHERE a.tenant_id=$1 AND a.available_at<=now() AND (a.status='queued' OR (a.status='running' AND a.provider_id IS NOT NULL))
 AND p.status='generating' AND NOT r.demo ORDER BY a.available_at LIMIT 1 FOR UPDATE OF a SKIP LOCKED`,
          [tenant],
        )
      ).rows[0]
      if (!work) return
      await tx.query(
        `UPDATE gateway.photo_attempts SET status=CASE WHEN provider_id IS NULL THEN 'unknown' ELSE 'running' END,available_at=now()+interval '2 minutes' WHERE id=$1`,
        [work.attempt],
      )
      const library = availableLibrary(await loadOptions(tx, tenant))
      return {
        ...work,
        tenant,
        previous: work.previous ?? undefined,
        items: work.snapshot.items,
        library,
      }
    })
    if (!job) continue
    let result: Result
    try {
      result = await run(job)
    } catch {
      result = { status: job.provider ? 'retry' : 'unknown' }
    }
    await transaction(db, async (tx) => {
      await scope(tx, tenant)
      const c = (
        await tx.query<Profile>(
          'SELECT * FROM gateway.contacts WHERE id=$1 AND whatsapp_account_id=$2 FOR UPDATE',
          [job.contact, job.account],
        )
      ).rows[0]!
      if (result.status === 'pending') {
        await tx.query(
          `UPDATE gateway.photo_attempts SET status='running',provider_id=$2,preferences=coalesce($3,preferences),available_at=now()+interval '5 seconds',retries=0 WHERE id=$1 AND status IN ('unknown','running')`,
          [job.attempt, result.id, result.preferences],
        )
        return
      }
      if (result.status === 'unknown' || result.status === 'retry') {
        await tx.query(
          `UPDATE gateway.photo_attempts SET retries=retries+1,status=CASE WHEN retries>=4 OR provider_id IS NULL THEN 'unknown' ELSE 'running' END,available_at=now()+interval '20 seconds' WHERE id=$1 AND status IN ('unknown','running')`,
          [job.attempt],
        )
        return
      }
      const account = { accountId: job.account, tenantId: tenant, settings: {} }
      const wallet = photosRepo(tx, account, c)
      if (
        !(await wallet.settle(job.photo, job.attempt, result.status === 'success' ? result : undefined))
      )
        return
      const repo = catalogueRepo(tx, account, c.id)
      const { profile, options } = await repo.load()
      const state = profile.conversation
      const interrupted =
        state.interrupted?.screen === 'working' &&
        (state.screen === 'pricing' || state.screen === 'checkout')
      if (state.currentPhoto !== job.photo || (state.screen !== 'working' && !interrupted)) return
      const target = (
        await tx.query<{ target: Recipient }>(
          'SELECT target FROM gateway.outbound_jobs WHERE contact_id=$1 ORDER BY created_at DESC LIMIT 1',
          [c.id],
        )
      ).rows[0]?.target
      if (!target) return
      const photo = (await wallet.photo(job.photo))!
      const versions = await wallet.versions(job.photo)
      const balance = await wallet.open()
      const v = versions[0]
      const prompt = v
        ? previewMessage(
            photo.revision_limit - photo.used,
            balance.free + balance.paid,
            v,
            versions.length,
          )
        : {
            body: 'Generation failed. Your photo credit is available again.',
            choices: [{ id: 'menu', title: 'Main Menu' }],
            extra: {},
          }
      if (v) state.chosenVersion = v.id
      const token = randomUUID(),
        screen = v ? 'previewPhoto' : 'failed'
      if (interrupted) {
        state.interrupted = { ...prompt, screen, page: 0 }
        await repo.save(profile)
        return
      }
      Object.assign(state, {
        screen,
        token,
        choices: prompt.choices,
        prompt: { ...prompt, screen, page: 0 },
      })
      await repo.save(profile)
      await enqueue(
        tx,
        account,
        c.id,
        target,
        c.last_seen_at,
        'result:' + job.attempt,
        (result.status === 'failed' && v ? 'Revision failed. Your allowance is unchanged.\n' : '') +
          prompt.body,
        {
          ...prompt.extra,
          libraryDigest: libraryDigest(availableLibrary(options)),
          choices: prompt.choices.map((x) => ({ ...x, id: token + ':' + x.id })),
        },
      )
    })
    return true
  }
  return false
}
