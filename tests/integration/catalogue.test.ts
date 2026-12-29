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
import type { Rich } from '../../src/providers/meta-whatsapp/rich.js'
const local = test.skipIf(!process.env.TEST_ADMIN_URL)
async function setup() {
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
    await owner.query(`INSERT INTO gateway.visual_assets SELECT id,option_id,role,id||'/'||option_id||'/'||role||'.jpg',now()
 FROM gateway.tenants CROSS JOIN (VALUES('vivek','preview'),('vivek','sheet'),('vivek','front'),('vivek','side'),('vivek','back'),('vivek','full'),('kurta','preview'),('kurta','result'),('classic','preview')) x(option_id,role) WHERE name='Brand1'`)
  }
  const send = vi.fn(async () => ({ status: 'sent' as const, providerId: randomUUID() }))
  async function inbound(payload: object, id = randomUUID(), name: string | undefined = 'Ravi') {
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
    await sendOne(cluster.db, 2, send, logger)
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
      expect((await latest()).body).toContain('Stored 0')
      await store()
      expect(put).toHaveBeenCalledTimes(3)
      await cluster.restart()
      await say('Hi')
      await tap('resume', 'done', 'pick-standard')
      expect((await latest()).body).toContain('Design groups: 2')
      const payload = await reply('confirm')
      const id = randomUUID()
      await Promise.all([inbound(payload, id), inbound(payload, id)])
      await tap('save', 'create', 'reuse')
      await inbound(payload)
      expect((await latest()).body).toContain('expired')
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
  'incomplete registration, missing assets, gallery, demo isolation, custom and preset selections',
  async () => {
    const { cluster, owner, say, assets, tap, latest, upload, store } = await setup()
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
      await tap('done', 'pick-vivek', 'pick-grey', 'next', 'pick-shop', 'pick-front', 'count')
      await say('2')
      await tap('pick-website', 'plain', 'confirm', 'menu', 'create', 'mode', 'preset')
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
      await upload('9')
      await tap('resume', 'quick', 'manage', 'details')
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
