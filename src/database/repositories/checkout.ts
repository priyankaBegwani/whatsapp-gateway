import { randomUUID } from 'node:crypto'
import { type Database, type Tx, transaction } from '../client.js'
import { scope, type Account } from './accounts.js'
import { catalogueRepo, type Conversation } from './catalogue.js'
import { photosRepo } from './photos.js'
import { enqueue } from './outbound.js'
import { availableLibrary, libraryDigest } from '../../modules/catalogue/library.js'
import { price, type Pack } from '../../modules/catalogue/plans.js'
import type { Profile } from '../../modules/contacts/profile.js'
import type { Recipient } from '../../modules/messages/messaging.js'
import type { links, verifyRazorpay } from '../../providers/razorpay.js'
export async function customer(tx: Tx, tenant: string, contact: string) {
  const c = (
    await tx.query<Profile & { whatsapp_account_id: string }>(
      'SELECT * FROM gateway.contacts WHERE tenant_id=$1 AND id=$2 FOR UPDATE',
      [tenant, contact],
    )
  ).rows[0]!
  const a: Account = { tenantId: tenant, accountId: c.whatsapp_account_id, settings: {} }
  const repo = catalogueRepo(tx, a, c.id)
  const { profile, options, draft } = await repo.load()
  const state = profile.conversation
  const wallet = photosRepo(tx, a, c)
  async function publish(key: string, prompt: NonNullable<Conversation['prompt']>) {
    const target = (
      await tx.query<{ target: Recipient }>(
        'SELECT target FROM gateway.outbound_jobs WHERE contact_id=$1 ORDER BY created_at DESC LIMIT 1',
        [c.id],
      )
    ).rows[0]?.target
    const token = randomUUID()
    const { screen, choices, body, page, extra } = prompt
    Object.assign(state, { screen, token, choices, page, prompt })
    await repo.save(profile)
    if (target)
      await enqueue(tx, a, c.id, target, c.last_seen_at, key, body, {
        ...extra,
        ...(extra.flow ? { flow: { ...extra.flow, token } } : {}),
        libraryDigest: libraryDigest(availableLibrary(options)),
        choices: choices.map((x) => ({ ...x, id: token + ':' + x.id })),
      })
  }
  return { wallet, publish, state, draft, options }
}
export async function createCheckout(db: Database, create: ReturnType<typeof links>) {
  const tenants = await db.query<{ id: string }>(
    `SELECT id FROM gateway.tenants WHERE status='active' AND onboarding_config @> '{"catalogue":{"enabled":true,"photoWorkflow":true,"payments":true}}'`,
  )
  for (const { id: tenant } of tenants.rows) {
    const order = await transaction(db, async (tx) => {
      await scope(tx, tenant)
      return (
        await tx.query<{ id: string; contact_id: string; offer: Pack }>(
          `UPDATE gateway.payment_orders SET claimed_at=now() WHERE id=(SELECT o.id FROM gateway.payment_orders o JOIN gateway.whatsapp_accounts a ON a.id=o.whatsapp_account_id
 WHERE o.tenant_id=$1 AND o.status='pending' AND o.claimed_at IS NULL AND o.live AND a.status='active' ORDER BY o.created_at LIMIT 1 FOR UPDATE OF o SKIP LOCKED) RETURNING *`,
          [tenant],
        )
      ).rows[0]
    })
    if (!order) continue
    const link = await create(tenant, order.id, order.offer).catch(() => undefined)
    await transaction(db, async (tx) => {
      await scope(tx, tenant)
      const { publish, state } = await customer(tx, tenant, order.contact_id)
      await tx.query('UPDATE gateway.payment_orders SET link_ref=$2,link_url=$3,status=$4 WHERE id=$1', [
        order.id,
        link?.id,
        link?.short_url,
        link ? 'pending' : 'failed',
      ])
      if (state.order !== order.id || state.screen !== 'checkout') return
      const p = order.offer
      await publish('checkout:' + order.id, {
        screen: 'checkout',
        body:
          p.name +
          ' · ' +
          p.credits +
          ' photo credits · ' +
          p.revisions +
          ' revisions per photo\nTotal payable ' +
          price(p) +
          '\n' +
          (link?.short_url ?? 'Unable to create payment link.'),
        choices: [
          link
            ? { id: 'checkPayment', title: 'Check Status' }
            : { id: 'buy-' + p.id, title: 'Retry Payment' },
          { id: 'pricing', title: 'Change Package' },
          { id: 'return', title: 'Back' },
        ],
        extra: {},
        page: 0,
      })
    })
    return true
  }
  return false
}
export async function paymentNotice(
  db: Database,
  notice: NonNullable<ReturnType<typeof verifyRazorpay>>,
) {
  const { tenant, link, event } = notice
  await transaction(db, async (tx) => {
    await scope(tx, tenant)
    const row = (
      await tx.query<{ contact_id: string }>(
        `SELECT contact_id FROM gateway.payment_orders WHERE tenant_id=$1 AND id=$2 AND link_ref=$3 AND live`,
        [tenant, event.order, link],
      )
    ).rows[0]
    if (!row) return
    const { wallet, state, publish } = await customer(tx, tenant, row.contact_id)
    const credited = await wallet.payment(event)
    if (!credited && event.status === 'verified') return
    const order = await wallet.getOrder(event.order)
    if (!order || state.order !== order.id || state.screen !== 'checkout') return
    if (!credited) {
      if (order.status === 'failed')
        await publish('unsuccessful:' + order.id, {
          screen: 'checkout',
          body: 'Payment was not completed.',
          choices: [
            { id: 'buy-' + order.offer.id, title: 'Retry Payment' },
            { id: 'pricing', title: 'Change Package' },
          ],
          extra: {},
          page: 0,
        })
      return
    }
    const balance = await wallet.open()
    const prior = state.interrupted
    delete state.interrupted
    delete state.order
    const body = 'Payment verified. ' + balance.paid + ' paid photo credits available.'
    await publish(
      'paid:' + event.order,
      prior && !['welcome', 'empty', 'trialDone', 'dashboard', 'paidDone'].includes(prior.screen)
        ? { ...prior, body: body + '\n\n' + prior.body.slice(0, 900) }
        : {
            screen: 'paid',
            body,
            choices: [
              { id: 'try', title: 'Create Catalogue' },
              { id: 'menu', title: 'Main Menu' },
            ],
            extra: {},
            page: 0,
          },
    )
  })
}
