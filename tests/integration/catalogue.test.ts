import { createCheckout, paymentNotice } from '../../src/database/repositories/checkout.js'
import { processAnalysis } from '../../src/database/repositories/analysis.js'
import * as studio from '../../src/modules/catalogue/journey.js'
import type { Lab } from '../../src/modules/catalogue/photo-flow.js'
import { processGeneration } from '../../src/database/repositories/generation.js'
import { photosRepo } from '../../src/database/repositories/photos.js'
import { offers } from '../../src/modules/catalogue/plans.js'
import { runBatch } from '../../scripts/library-batch.js'
import * as storeModule from '../../src/providers/storage.js'
import sharp from 'sharp'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { applyAsset } from '../../scripts/library-actions.js'
import { availableLibrary, validSelection, acceptsRole } from '../../src/modules/catalogue/library.js'
import { loadOptions } from '../../src/database/repositories/catalogue.js'
import { test, expect, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { temporaryDatabase, logger } from './postgres.js'
import { migrate } from '../../src/database/migrate.js'
import { transaction } from '../../src/database/client.js'
import { register, scope } from '../../src/database/repositories/accounts.js'
import { project } from '../../src/modules/events/project.js'
import { sendOne } from '../../src/modules/outbound/processor.js'
import { transfer } from '../../src/database/repositories/media.js'
import { workerEnv } from '../../src/config/env.js'
import { render, type Rich } from '../../src/providers/meta-whatsapp/rich.js'
const local = test.skipIf(!process.env.TEST_ADMIN_URL)
async function setup(seed = true) {
  const cluster = await temporaryDatabase()
  const { owner } = cluster
  const config = workerEnv.parse({ DATABASE_URL: cluster.runtime.href, BUSINESS_DISPLAY_NAME: 'Store' })
  await migrate(owner)
  await owner.query(await readFile('scripts/grants.sql', 'utf8'))
  for (const n of ['1', '2']) await transaction(owner, (tx) => register(tx, 'Brand' + n, n, n, 'Demo'))
  await owner.query('UPDATE gateway.tenants SET onboarding_config=$1', [
    { catalogue: { enabled: true, demo: true, gallery: true } },
  ])
  const tenants = (await owner.query('SELECT id FROM gateway.tenants ORDER BY name')).rows
  async function assets() {
    await owner.query(`INSERT INTO gateway.visual_assets(tenant_id,option_id,role,object_key,verified_at)
 SELECT t.id,o.id,x.role,t.id||'/'||o.id||'/'||repeat('a',64)||'/'||x.role||'.jpg',now()
 FROM gateway.tenants t CROSS JOIN gateway.catalogue_options o
 CROSS JOIN LATERAL unnest(CASE o.kind
 WHEN 'character' THEN ARRAY['preview','front','sheet','side','back','full']
 WHEN 'sample' THEN ARRAY['preview','result']
 WHEN 'pose' THEN ARRAY['preview','reference']
 WHEN 'background' THEN ARRAY['preview','reference']
 ELSE ARRAY['preview'] END) x(role)
 WHERE t.name='Brand1' AND o.id IN ('vivek','kurta','classic','shop','grey','beige','white','front','quarter','side','detail','wholesale','website','pair')`)
    await owner.query(
      'UPDATE gateway.visual_assets SET approved_at=now(),approved_object_key=object_key',
    )
  }
  if (seed) await assets()
  const send = vi.fn(async () => ({ status: 'sent' as const, providerId: randomUUID() }))
  async function inbound(
    payload: object,
    id = randomUUID(),
    name: string | undefined = 'Ravi',
    dispatch = true,
  ) {
    const raw = {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: '1',
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: '1' },
                contacts: [{ wa_id: '919999999998', profile: { name } }],
                messages: [
                  {
                    from: '919999999998',
                    id,
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    ...payload,
                  },
                ],
              },
            },
          ],
        },
      ],
    }
    await transaction(cluster.db, (tx) => project(tx, raw, config, new Date()))
    if (dispatch) await sendOne(cluster.db, 2, send, logger)
  }
  const say = (body: string, name?: string) =>
    inbound({ type: 'text', text: { body } }, randomUUID(), name)
  const latest = async () =>
    (
      await owner.query<{ rich: Rich; body: string }>(
        'SELECT rich,body FROM gateway.outbound_jobs ORDER BY created_at DESC LIMIT 1',
      )
    ).rows[0]!
  const reply = async (id: string) => {
    const job = await latest()
    const choice = job.rich.choices.find((x) => x.id.endsWith(':' + id))
    expect(choice, job.body + ' ' + id).toBeDefined()
    return {
      type: 'interactive',
      interactive: { type: 'button_reply', button_reply: { id: choice!.id, title: choice!.title } },
    }
  }
  async function tap(...ids: string[]) {
    for (const id of ids) await inbound(await reply(id))
  }
  const upload = (id: string) => inbound({ type: 'image', image: { id } })
  const put = vi.fn(async () => {})
  async function store() {
    while (
      await transfer(
        cluster.db,
        async (id) => ({ bytes: Buffer.from(id), digest: id, type: 'image/jpeg' }),
        put,
      )
    )
      continue
  }
  return { cluster, owner, assets, say, latest, tap, reply, inbound, upload, store, put, tenants }
}
async function labSetup(live = false) {
  const fixture = await setup()
  await fixture.owner.query('UPDATE gateway.tenants SET onboarding_config=$1', [
    { catalogue: { enabled: true, photoWorkflow: true, generation: live, demo: true } },
  ])
  const lab: Lab = { garment: 'Kurta', payment: 'pending', fail: false }
  const journey = studio.journey
  const spy = vi
    .spyOn(studio, 'journey')
    .mockImplementation((tx, a, c, m, t, f, fresh) =>
      journey(tx, a, c, m, t, f, fresh, live ? undefined : lab),
    )
  async function close() {
    spy.mockRestore()
    vi.unstubAllEnvs()
    await fixture.cluster.close()
  }
  return { ...fixture, lab, close }
}
local(
  'Conversation Lab: signed checkout mapping resumes an interrupted upload, analysis runs only once',
  async () => {
    const { cluster, owner, say, tap, upload, store, latest, close } = await labSetup(true)
    for (const [key, value] of Object.entries({
      RAZORPAY_KEY_ID: 'test',
      RAZORPAY_KEY_SECRET: 'test',
      RAZORPAY_WEBHOOK_SECRET: 'test',
      CATALOGUE_API_BASE_URL: 'https://example.invalid',
      CATALOGUE_API_KEY: 'x'.repeat(32),
      CATALOGUE_ANALYSIS_ENABLED: 'true',
    }))
      vi.stubEnv(key, value)
    try {
      await owner.query('UPDATE gateway.tenants SET onboarding_config=$1', [
        {
          catalogue: {
            enabled: true,
            photoWorkflow: true,
            demo: true,
            payments: true,
            generation: true,
          },
        },
      ])
      await say('Hi')
      await tap('try')
      await upload('999')
      await store()
      await say('pricing')
      await tap('buy-starter')
      const link = vi.fn(async (_tenant: string, order: string) => ({
        id: 'plink_test',
        reference_id: order,
        amount: 39900,
        currency: 'INR' as const,
        short_url: 'https://example.invalid/pay',
      }))
      await createCheckout(cluster.db, link)
      expect((await latest()).body).toContain('https://example.invalid/pay')
      expect(await createCheckout(cluster.db, link)).toBe(false)
      const [tenant, order] = link.mock.calls[0]!
      const notice = {
        tenant,
        link: 'plink_test',
        event: {
          order,
          id: 'evt1',
          payment: 'pay_1',
          currency: 'INR' as const,
          paise: 39900,
          status: 'verified' as const,
        },
      }
      await paymentNotice(cluster.db, notice)
      await paymentNotice(cluster.db, notice)
      expect((await latest()).body).toContain('10 paid')
      await tap('done')
      expect(await processAnalysis(cluster.db, async () => 'Kurta')).toBe(true)
      expect((await latest()).body).toContain('Kurta')
      expect(await processAnalysis(cluster.db, async () => 'Kurta')).toBe(false)
    } finally {
      await close()
    }
  },
  60000,
)
local(
  'Conversation Lab: photo-first, pricing interruption, revisions, earlier approval, second garment, paid package and retries',
  async () => {
    const { cluster, owner, lab, say, tap, latest, store, inbound, upload, close } = await labSetup()
    const flush = async () => {
      while (
        await sendOne(cluster.db, 2, async () => ({ status: 'sent', providerId: randomUUID() }), logger)
      )
        continue
    }
    try {
      await inbound({ type: 'image', image: { id: '800', caption: '101' } })
      expect((await latest()).body).toContain('Hi Ravi, welcome to Whollio!')
      expect((await latest()).rich.choices.map((x) => x.title)).toEqual([
        'Try for Free',
        'View Before & After',
        'View Pricing',
      ])
      await store()
      await tap('beforeAfter', 'menu', 'pricing')
      expect((await latest()).body).toContain('₹2,499')
      await tap('return', 'try', 'done')
      expect((await latest()).body).toContain('101')
      await tap('confirmGarment', 'pick-classic', 'recommended', 'confirm')
      const first = await latest()
      expect(first.body).toContain('1 revision remaining')
      await say('pricing')
      await tap('return', 'changes')
      lab.fail = true
      await say('new background')
      expect((await latest()).body).toContain('1 revision remaining')
      lab.fail = false
      lab.changes = { background: 'white' }
      await tap('changes')
      await say('white background')
      delete lab.changes
      expect((await latest()).body).toContain('0 revisions remaining')
      expect((await latest()).rich.choices.some((x) => x.id.endsWith(':changes'))).toBe(false)
      await tap('versions')
      const original = (await latest()).rich.choices[1]!.id.split(':')[1]!
      await tap(original, 'approvePhoto', 'plain')
      await flush()
      expect((await latest()).body).toContain('one free photo remaining')
      expect(
        (await owner.query('SELECT final_key FROM gateway.catalogue_photos')).rows[0].final_key,
      ).toBe(first.rich.image)
      await tap('finish')
      await say('Hi')
      expect((await latest()).body).toContain('1 free')
      await tap('try')
      await upload('801')
      await store()
      await tap('done', 'confirmGarment', 'pick-classic', 'recommended', 'confirm')
      expect((await latest()).body).toContain('1 revision remaining')
      await tap('approvePhoto', 'plain')
      await flush()
      expect((await latest()).body).toContain('completed your free trial')
      await tap('pricing', 'buy-starter', 'checkPayment')
      expect((await latest()).body).toContain('pending')
      lab.payment = 'failed'
      await tap('checkPayment')
      expect((await latest()).body).toContain('failed')
      lab.payment = 'verified'
      await tap('checkPayment')
      expect((await latest()).body).toContain('10 paid')
      await tap('try')
      await upload('802')
      await store()
      await tap('done', 'confirmGarment', 'pick-classic', 'recommended', 'confirm')
      for (let i = 3; i > 0; i--) {
        expect((await latest()).body).toContain(
          i + (i === 1 ? ' revision remaining' : ' revisions remaining'),
        )
        await tap('changes')
        await say('change pose')
      }
      expect((await latest()).body).toContain('0 revisions remaining')
      await tap('approvePhoto', 'plain')
      await flush()
      expect((await latest()).body).toContain('9 paid')
      expect((await owner.query('SELECT count(*)::int n FROM gateway.photo_versions')).rows[0].n).toBe(7)
    } finally {
      await close()
    }
  },
  60000,
)
local(
  'Conversation Lab: greeting, same garment, one-time payment, no revision transfer',
  async () => {
    const { cluster, owner, say, tap, upload, store, latest, close } = await labSetup()
    try {
      await say('Hi')
      await tap('try')
      await upload('900')
      await store()
      await tap(
        'done',
        'confirmGarment',
        'pick-classic',
        'recommended',
        'confirm',
        'approvePhoto',
        'plain',
      )
      await sendOne(cluster.db, 2, async () => ({ status: 'sent', providerId: randomUUID() }), logger)
      await tap('another', 'same', 'sameSettings', 'confirm')
      expect((await latest()).body).toContain('1 revision remaining')
      const c = (await owner.query('SELECT * FROM gateway.contacts')).rows[0]
      const account = { tenantId: c.tenant_id, accountId: c.whatsapp_account_id, settings: {} }
      const work = <T>(task: (w: ReturnType<typeof photosRepo>) => Promise<T>) =>
        transaction(cluster.db, async (tx) => {
          await scope(tx, c.tenant_id)
          return task(photosRepo(tx, account, c))
        })
      const order = await work((w) => w.order(offers()[0]!))
      const event = {
        order: order.id,
        id: 'abc',
        payment: '123',
        status: 'verified' as const,
        paise: 4900,
        currency: 'INR' as const,
      }
      expect(await work((w) => w.payment({ ...event, paise: 1 }))).toBe(false)
      expect(
        (await Promise.all([work((w) => w.payment(event)), work((w) => w.payment(event))])).filter(
          Boolean,
        ),
      ).toHaveLength(1)
      expect(await work((w) => w.open())).toMatchObject({ free: 0, paid: 1 })
      const photo = (await work((w) => w.list()))[0]!
      expect(
        (
          await Promise.all([
            work((w) => w.revise(photo.id, 'one')),
            work((w) => w.revise(photo.id, 'two')),
          ])
        ).filter(Boolean),
      ).toHaveLength(1)
    } finally {
      await close()
    }
  },
  60000,
)
local(
  'Conversation Lab: asynchronous provider submission and polling publish a private preview once',
  async () => {
    const { cluster, say, tap, upload, store, latest, close } = await labSetup(true)
    vi.stubEnv('CATALOGUE_API_BASE_URL', 'https://example.invalid')
    vi.stubEnv('CATALOGUE_API_KEY', 'x'.repeat(32))
    try {
      await say('Hi')
      await tap('try')
      await upload('901')
      await store()
      await tap('done', 'confirmGarment', 'pick-classic', 'recommended', 'confirm')
      expect((await latest()).body).toContain('being prepared')
      await processGeneration(cluster.db, async () => ({ status: 'pending', id: 'request-1' }))
      await say('pricing')
      await cluster.owner.query('UPDATE gateway.photo_attempts SET available_at=now()')
      await processGeneration(cluster.db, async (w) => ({
        status: 'success',
        key: [w.tenant, 'customers', w.contact, 'photos', w.photo, w.attempt + '.jpg'].join('/'),
        preferences: w.preferences,
      }))
      expect((await latest()).body).toContain('Whollio Catalogue Packages')
      await tap('return')
      expect((await latest()).rich.image).toContain('/customers/')
      expect(await processGeneration(cluster.db, async () => ({ status: 'failed' }))).toBe(false)
    } finally {
      await close()
    }
  },
  60000,
)
local(
  'Quick upload keeps the next step visible and accepts the original button or typed Done',
  async () => {
    const { cluster, say, latest, tap, upload, store, reply, inbound } = await setup()
    try {
      await say('Hi')
      await say('Shop')
      await tap('create', 'quick')
      const original = await reply('done')
      const oldCancel = await reply('cancel')
      await upload('700')
      expect((await latest()).body).toContain('1 photo received')
      expect((await latest()).rich.choices.map((c) => c.title)).toEqual([
        'Choose package',
        'Manage photos',
        'Cancel',
      ])
      await inbound(original)
      expect((await latest()).body).toContain('Still saving')
      await store()
      await say('hello')
      expect((await latest()).body).toContain('Choose package')
      await say('ok')
      expect((await latest()).rich.choices.some((c) => c.id.endsWith(':resume'))).toBe(false)
      await say('Done')
      await reply('pick-basic')
      await inbound(oldCancel)
      expect((await latest()).body).toContain('expired')
      await tap('resume')
      await reply('pick-basic')
    } finally {
      await cluster.close()
    }
  },
  30000,
)

local(
  'company first, saved identity, concurrent intake, grouping, restart, stale buttons and exactly one scoped snapshot',
  async () => {
    const { cluster, owner, say, latest, tap, reply, inbound, upload, store, put, tenants } =
      await setup()
    try {
      await say('Hi')
      expect((await latest()).body).toContain('Ravi')
      await say('Royal House')
      await tap('create', 'quick')
      await Promise.all([upload('1'), upload('2')])
      await tap('manage', 'group')
      await upload('3')
      await tap('done')
      expect((await latest()).body).toContain('Still saving')
      await store()
      expect(put).toHaveBeenCalledTimes(3)
      await cluster.restart()
      await say('Hi')
      await tap('done', 'pick-standard')
      expect((await latest()).body).toContain('Design groups: 2')
      const payload = await reply('confirm')
      const id = randomUUID()
      await Promise.all([inbound(payload, id), inbound(payload, id)])
      await tap('save', 'create', 'reuse')
      await inbound(payload)
      expect((await latest()).body).toContain('expired')
      expect((await latest()).rich.choices.some((c) => c.id.endsWith(':resume'))).toBe(false)
      await reply('done')
      expect((await owner.query('SELECT * FROM gateway.catalogue_events')).rows).toHaveLength(1)
      const snapshots = (await owner.query('SELECT snapshot FROM gateway.catalogue_requests')).rows
      expect(snapshots[0].snapshot.items).toHaveLength(3)
      expect(snapshots[0].snapshot.selection.package).toBe('standard')
      expect(
        (await owner.query("SELECT selection FROM gateway.catalogue_drafts WHERE status='draft'"))
          .rows[0].selection.package,
      ).toBe('standard')
      await transaction(cluster.db, async (tx) => {
        await scope(tx, tenants[1].id)
        expect((await tx.query('SELECT * FROM gateway.catalogue_requests')).rows).toHaveLength(0)
      })
      await say('Cancel')
      await tap('discard', 'menu', 'more', 'profile', 'name')
      await say('Raj')
      expect((await latest()).body).toContain('Raj')
    } finally {
      await cluster.close()
    }
  },
  30000,
)
local(
  'Show Demo opens the approved pair for new and returning customers without changing a request',
  async () => {
    const { cluster, owner, say, latest, tap, reply, inbound, upload, tenants } = await setup()
    try {
      await owner.query('UPDATE gateway.tenants SET onboarding_config=$1', [
        { catalogue: { enabled: true, demo: true, gallery: false } },
      ])
      await say('Hi')
      await say('Store')
      const home = ['Create Catalogue', 'Show Demo', 'More Options']
      expect((await latest()).rich.choices.map((c) => c.title)).toEqual(home)
      await tap('showDemo')
      const { rich, body } = await latest()
      expect(body).toContain('prerecorded AI example')
      expect(rich.image).toBe(tenants[0].id + '/pair/' + 'a'.repeat(64) + '/preview.jpg')
      expect(await render(body, rich, async () => 'https://example.org/signed')).toMatchObject({
        interactive: { type: 'button', header: { image: { link: 'https://example.org/signed' } } },
      })
      expect(await render(body, rich, async () => undefined)).toMatchObject({
        interactive: { body: { text: expect.stringContaining('unavailable') } },
      })
      expect((await owner.query('select * from gateway.catalogue_drafts')).rowCount).toBe(0)
      await tap('menu')
      expect((await latest()).rich.choices.map((c) => c.title)).toEqual(home)
      await tap('more')
      await reply('history')
      await say('menu')
      await tap('create', 'quick')
      await upload('300')
      const draft = async () =>
        (await owner.query('select id,mode,step,selection,status from gateway.catalogue_drafts')).rows
      const before = await draft()
      await say('menu')
      await tap('showDemo', 'resume')
      expect(await draft()).toEqual(before)
      expect((await latest()).body).toContain('1 photo received')
      expect((await owner.query('select * from gateway.catalogue_events')).rowCount).toBe(0)
      await say('menu')
      const old = await reply('showDemo')
      await owner.query(
        "UPDATE gateway.visual_assets SET approved_at=NULL,approved_object_key=NULL WHERE option_id='pair'",
      )
      await inbound(old)
      expect((await latest()).rich.image).toBeUndefined()
      await say('menu')
      expect((await latest()).rich.choices.map((c) => c.title)).toEqual([
        'Create Catalogue',
        'My Catalogues',
        'More Options',
      ])
    } finally {
      await cluster.close()
    }
  },
  30000,
)

local(
  'incomplete registration, missing assets, gallery, demo isolation, custom and preset selections',
  async () => {
    const { cluster, owner, say, assets, tap, latest, upload, store } = await setup(false)
    try {
      await say('Hello', '')
      await say('Company', '')
      expect((await latest()).body).toContain('name')
      await say('Raj', '')
      expect((await latest()).rich.choices.some((x) => x.title === 'View Samples')).toBe(false)
      await assets()
      await say('menu')
      await tap('more', 'gallery', 'pick-kurta', 'confirm', 'approve')
      expect((await latest()).body).toContain('Demo approved')
      expect((await owner.query('SELECT * FROM gateway.catalogue_events')).rows).toHaveLength(0)
      await tap('menu', 'create', 'custom')
      await upload('4')
      await store()
      await tap(
        'done',
        'pick-vivek',
        'next',
        'next',
        'pick-grey',
        'next',
        'pick-shop',
        'pick-front',
        'count',
      )
      await say('2')
      await tap('next', 'pick-website', 'plain', 'confirm', 'menu', 'create', 'mode', 'preset')
      await upload('5')
      await store()
      await tap('done', 'pick-classic', 'pick-basic', 'confirm')
      const requests = (
        await owner.query(
          'SELECT snapshot FROM gateway.catalogue_requests WHERE NOT demo ORDER BY created_at',
        )
      ).rows
      expect(requests[0].snapshot.selection).toMatchObject({
        character: 'vivek',
        background: 'grey',
        style: 'shop',
        count: 2,
      })
      expect(requests[1].snapshot.selection.style).toBe('classic')
    } finally {
      await cluster.close()
    }
  },
  30000,
)
local(
  'unsolicited photos, metadata, Flow binding, duplicate recovery, changed version, support pause and language',
  async () => {
    const { cluster, owner, say, latest, tap, inbound, upload, store } = await setup()
    try {
      await owner.query('UPDATE gateway.tenants SET onboarding_config=$1', [
        { catalogue: { enabled: true, flowId: '123', support: '+919999999999' } },
      ])
      await say('Hi')
      await say('Company')
      expect((await latest()).rich.choices.some((c) => c.title === 'Show Demo')).toBe(false)
      await upload('9')
      await tap('quick', 'manage', 'details')
      const flow = (await latest()).rich.flow!
      await inbound({
        type: 'interactive',
        interactive: {
          type: 'nfm_reply',
          nfm_reply: {
            response_json: JSON.stringify({
              flow_token: flow.token,
              category: 'kurta',
              design: '111',
              colour: 'red',
            }),
          },
        },
      })
      await upload('9')
      await store()
      await tap('done')
      expect(
        (await owner.query('SELECT selection FROM gateway.catalogue_drafts')).rows[0].selection.details[
          '1'
        ],
      ).toContain('111')
      await owner.query("UPDATE gateway.catalogue_options SET version=2 WHERE id='basic'")
      await tap('pick-basic')
      expect((await latest()).body).toContain('expired')
      await say('Help')
      await tap('support')
      await say('Hello')
      expect((await latest()).body).toContain('paused')
      await say('Resume')
      await say('Menu')
      await tap('more', 'profile', 'language', 'hi')
      expect((await latest()).body).toContain('नमस्ते')
    } finally {
      await cluster.close()
    }
  },
  30000,
)
local(
  'two media IDs with the same bytes require removal, cancel can be declined',
  async () => {
    const { cluster, say, tap, upload, put, latest, owner } = await setup()
    try {
      await say('Hi')
      await say('Store')
      await tap('create', 'quick')
      await upload('800')
      await upload('801')
      const download = async () => ({ bytes: Buffer.from('photo'), digest: 'same', type: 'image/jpeg' })
      await Promise.all([transfer(cluster.db, download, put), transfer(cluster.db, download, put)])
      await tap('done')
      expect((await latest()).body).toContain('Remove duplicates')
      await tap('manage', 'remove')
      const duplicate = (
        await owner.query("SELECT id FROM gateway.catalogue_request_items WHERE state='duplicate'")
      ).rows[0]
      await tap('remove-' + duplicate.id, 'cancel', 'resume', 'done', 'pick-standard')
      expect((await latest()).body).toContain('Design groups: 1')
    } finally {
      await cluster.close()
    }
  },
  30000,
)

local(
  'approved tenant library gates menus, revocation expires replies and replacements need review',
  async () => {
    const { cluster, owner, say, latest, reply, inbound, tenants } = await setup()
    try {
      await say('Hi')
      await say('Royal House')
      await reply('create')
      await inbound({ type: 'text', text: { body: 'menu' } }, randomUUID(), 'Ravi', false)
      const queuedChoice = await reply('create')
      await owner.query(
        "UPDATE gateway.visual_assets SET approved_at=NULL, approved_object_key=NULL WHERE role='front' AND option_id='vivek'",
      )
      const send = vi.fn()
      await sendOne(cluster.db, 2, send, logger)
      expect(send).not.toHaveBeenCalled()
      expect(
        (
          await owner.query(
            "SELECT id FROM gateway.outbound_jobs WHERE last_error='catalogue_library_changed'",
          )
        ).rowCount,
      ).toBe(1)
      await inbound(queuedChoice)
      expect((await latest()).body).toContain('expired')
      await say('menu')
      expect((await latest()).rich.choices.some((c) => c.id.endsWith(':create'))).toBe(false)
      await owner.query(
        "UPDATE gateway.visual_assets SET approved_at=now(),approved_object_key=object_key WHERE option_id='vivek'",
      )
      await say('menu')
      await reply('create')
      await expect(
        owner.query(
          "UPDATE gateway.visual_assets SET object_key=replace(object_key,repeat('a',64),repeat('b',64)) WHERE option_id='vivek'",
        ),
      ).rejects.toMatchObject({ code: '23514' })
      await transaction(cluster.db, async (tx) => {
        await scope(tx, tenants[1].id)
        expect((await tx.query('SELECT * FROM gateway.visual_assets')).rows).toHaveLength(0)
      })
      await expect(
        cluster.db.query('UPDATE gateway.visual_assets SET approved_at=now()'),
      ).rejects.toMatchObject({ code: '42501' })
    } finally {
      await cluster.close()
    }
  },
  30000,
)

local(
  'all 80 required mappings gate their seeded options and dependent presets',
  async () => {
    const { cluster, tenants } = await setup(false)
    try {
      const options = await transaction(cluster.db, async (tx) => {
        await scope(tx, tenants[0].id)
        return loadOptions(tx, tenants[0].id)
      })
      const roles: Record<string, string[]> = {
        character: ['preview', 'sheet', 'front', 'side', 'back', 'full'],
        background: ['preview', 'reference'],
        pose: ['preview', 'reference'],
        sample: ['preview', 'result'],
        package: [],
      }
      expect(availableLibrary(options)).toHaveLength(0)
      for (const o of options)
        for (const r of roles[o.kind] ?? ['preview']) {
          expect(acceptsRole(o.kind, r)).toBe(true)
          o.assets[r] = o.id + '/' + r
        }
      expect(availableLibrary(options)).toHaveLength(42)
      expect(acceptsRole('output', 'result')).toBe(false)
      let total = 0
      const saved = {
        style: 'classic',
        character: 'vivek',
        background: 'beige',
        package: 'basic',
        poses: ['front'],
        output: 'wholesale',
      }
      expect(validSelection(saved, availableLibrary(options))).toBe(true)
      for (const o of options)
        for (const [role, key] of Object.entries(o.assets)) {
          delete o.assets[role]
          const library = availableLibrary(options)
          expect(library.map((x) => x.id)).not.toContain(o.id)
          if (o.id === 'front') {
            expect(library.some((x) => ['package', 'style', 'sample'].includes(x.kind))).toBe(false)
            expect(validSelection(saved, library)).toBe(false)
          }
          o.assets[role] = key
          total++
        }
      expect(total).toBe(80)
    } finally {
      await cluster.close()
    }
  },
  30000,
)

local(
  'publication is pending, approval reads back exact bytes and replacement resets review',
  async () => {
    const { cluster, owner, tenants } = await setup(false)
    try {
      const put = vi.fn(async () => {})
      const verify = vi.fn(async () => {})
      const apply = (
        action: '--publish' | '--approve' | '--revoke',
        content = 'first',
        role = 'preview',
      ) =>
        applyAsset(
          owner,
          { put, verify },
          action,
          tenants[0].id,
          'people',
          role,
          Buffer.from(content),
          'jpeg',
        )
      const visible = async () =>
        transaction(cluster.db, async (tx) => {
          await scope(tx, tenants[0].id)
          return availableLibrary(await loadOptions(tx, tenants[0].id)).map((o) => o.id)
        })
      await expect(apply('--publish', 'first', 'front')).rejects.toThrow('Invalid role')
      expect(put).not.toHaveBeenCalled()
      await apply('--publish')
      expect(await visible()).toEqual([])
      verify.mockRejectedValueOnce(Error('mismatch'))
      await expect(apply('--approve')).rejects.toThrow('mismatch')
      expect(await visible()).toEqual([])
      await apply('--approve')
      expect(verify).toHaveBeenCalledWith(
        expect.stringContaining(tenants[0].id + '/people/'),
        Buffer.from('first'),
        'image/jpeg',
      )
      await apply('--publish')
      expect(await visible()).toEqual(['people'])
      await apply('--publish', 'second')
      expect(await visible()).toEqual([])
      await expect(apply('--approve')).rejects.toThrow('No matching')
      await apply('--approve', 'second')
      await apply('--revoke', 'second')
      expect(await visible()).toEqual([])
    } finally {
      await cluster.close()
    }
  },
  30000,
)

local(
  'private batch validates, resumes without overwrites and checks all signed previews',
  async () => {
    const { cluster, owner, tenants } = await setup(false)
    const root = await mkdtemp(join(tmpdir(), 'library-fixture-'))
    try {
      await owner.query("UPDATE gateway.tenants SET onboarding_config='{}'")
      const admin = new URL(process.env.TEST_ADMIN_URL!)
      admin.pathname = cluster.runtime.pathname
      vi.stubEnv('DATABASE_URL', cluster.runtime.href)
      vi.stubEnv('MIGRATION_DATABASE_URL', admin.href)
      vi.stubEnv('LIBRARY_TENANT_ID', tenants[0].id)
      vi.stubEnv('R2_BUCKET', 'test-bucket')
      const objects = new Map<string, Buffer>()
      const putNew = vi.fn(async (key: string, data: Buffer) => {
        if (objects.has(key)) throw Error('duplicate')
        objects.set(key, data)
      })
      vi.spyOn(storeModule, 'storage').mockReturnValue({
        signInput: async () => {
          throw Error('unexpected generation')
        },
        brand: async () => {
          throw Error('unexpected branding')
        },
        exists: async (key) => objects.has(key),
        putNew,
        put: async () => {
          throw Error('overwrite')
        },
        verify: async (key, data) => {
          expect(objects.get(key)?.equals(data)).toBe(true)
        },
        sign: async (key) => 'https://mock.invalid/' + key,
      })
      vi.stubGlobal(
        'fetch',
        async (link: string) =>
          new Response(new Uint8Array(objects.get(new URL(link).pathname.slice(1))!), {
            headers: { 'content-type': 'image/jpeg' },
          }),
      )
      const csv = ['library,option_id,role,path,width,height,bytes,sha256,provenance,approval,r2_status']
      for (const { kind, id } of (await owner.query('SELECT kind,id FROM gateway.catalogue_options'))
        .rows) {
        await mkdir(join(root, kind, id), { recursive: true })
        for (const role of [
          'preview',
          'front',
          'side',
          'sheet',
          'back',
          'full',
          'reference',
          'result',
        ]) {
          if (!acceptsRole(kind, role)) continue
          const file = [kind, id, role + '.jpg'].join('/')
          const width = 300 + csv.length
          const data = await sharp({ create: { width, height: 300, channels: 3, background: 'white' } })
            .jpeg()
            .toBuffer()
          await writeFile(join(root, file), data)
          csv.push(
            [
              kind,
              id,
              role,
              file,
              width,
              300,
              data.length,
              createHash('sha256').update(data).digest('hex'),
              'fixture',
              'pending',
              '',
            ].join(','),
          )
        }
      }
      await writeFile(join(root, 'manifest.csv'), csv.join('\n'))
      await writeFile(join(root, 'unrelated.jpg'), 'ignored')
      const { plan } = await runBatch([root])
      await expect(runBatch([root, '--publish', 'wrong'])).rejects.toThrow()
      expect(objects.size).toBe(0)
      expect((await runBatch([root, '--stage', plan])).signed).toBe(39)
      expect((await owner.query('SELECT * FROM gateway.visual_assets')).rowCount).toBe(0)
      const publish = () => runBatch([root, '--publish', plan])
      expect((await publish()).signed).toBe(39)
      expect((await publish()).signed).toBe(39)
      expect(putNew).toHaveBeenCalledTimes(80)
      expect(
        (await owner.query('SELECT * FROM gateway.visual_assets WHERE approved_at IS NULL')).rowCount,
      ).toBe(80)
      await owner.query(
        "UPDATE gateway.visual_assets SET object_key=tenant_id::text||'/changed' WHERE option_id='people'",
      )
      await expect(publish()).rejects.toThrow('conflicting mapping')
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
      await cluster.close()
      await rm(root, { recursive: true, force: true })
    }
  },
  90000,
)
