import { test, expect, vi } from 'vitest'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { temporaryDatabase, logger } from './postgres.js'
import { migrate } from '../../src/database/migrate.js'
import { transaction } from '../../src/database/client.js'
import { register } from '../../src/database/repositories/accounts.js'
import { claimOutbound } from '../../src/database/repositories/outbound.js'
import { workerEnv } from '../../src/config/env.js'
import { persist } from '../../src/modules/webhooks/ingest.js'
import { project } from '../../src/modules/events/project.js'
import { processOne } from '../../src/workers/processor.js'
import { sendOne } from '../../src/modules/outbound/processor.js'
import type { SendText } from '../../src/modules/messages/messaging.js'

const pgTest = test.skipIf(!process.env.TEST_ADMIN_URL)
async function setup() {
  const cluster = await temporaryDatabase()
  const { owner } = cluster
  const config = workerEnv.parse({
    DATABASE_URL: cluster.runtime.href,
    BUSINESS_DISPLAY_NAME: 'Example',
  })
  try {
    await migrate(owner)
    await owner.query(await readFile('scripts/grants.sql', 'utf8'))
    for (const n of [1, 2])
      await transaction(owner, (tx) => register(tx, 'Org' + n, '100' + n, '200' + n, 'synthetic'))
  } catch (error) {
    await cluster.close()
    throw error
  }
  const send = vi.fn<SendText>(async () => ({ status: 'sent', providerId: 'wamid.' + randomUUID() }))
  const dispatch = () => sendOne(cluster.db, 2, send, logger)
  const drain = () => processOne(cluster.db, config, logger)
  const jobs = async () =>
    (await owner.query('SELECT * FROM gateway.outbound_jobs ORDER BY created_at')).rows
  const profiles = async () =>
    (await owner.query('SELECT * FROM gateway.contacts ORDER BY created_at')).rows
  const baseSeconds = Math.floor(Date.now() / 1000)
  async function submit(
    id: string,
    text: string,
    opts: {
      tenant?: number
      profile?: string
      seconds?: number
      phone?: boolean
      delivery?: number
    } = {},
  ) {
    const n = opts.tenant ?? 1
    const message = {
      object: 'whatsapp_business_account',
      delivery: opts.delivery,
      entry: [
        {
          id: '100' + n,
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: '200' + n },
                contacts: [{ user_id: 'US.test', profile: { name: opts.profile } }],
                messages: [
                  {
                    id,
                    from_user_id: 'US.test',
                    from: opts.phone ? '15550101999' : undefined,
                    type: 'text',
                    timestamp: String(
                      opts.seconds === undefined
                        ? Math.floor(Date.now() / 1000)
                        : baseSeconds + opts.seconds,
                    ),
                    text: { body: text },
                  },
                ],
              },
            },
          ],
        },
      ],
    }
    await persist(cluster.db, Buffer.from(JSON.stringify(message)), message)
  }
  return { cluster, owner, send, dispatch, drain, jobs, profiles, submit, config }
}
pgTest(
  'concurrent first messages, duplicates, restart at each step, partial and registered customers',
  async () => {
    const { cluster, submit, send, dispatch, drain, profiles, jobs } = await setup()
    try {
      const options = { profile: 'Sam', phone: true, seconds: -10 }
      await Promise.all([
        submit('a', 'Hi', options),
        submit('b', 'Hello', options),
        submit('a', 'Hi', options),
      ])
      expect(await Promise.all([drain(), drain()])).toEqual([true, true])
      expect(await drain()).toBe(false)
      expect(await profiles()).toHaveLength(1)
      expect((await profiles())[0]).toMatchObject({
        registration_status: 'AWAITING_NAME',
        phone_number: '15550101999',
        whatsapp_user_id: 'US.test',
        welcome_sent_at: null,
      })
      expect(await jobs()).toHaveLength(1)
      await Promise.all([dispatch(), dispatch()])
      expect(send).toHaveBeenCalledTimes(1)
      expect(send.mock.calls[0]![0].body).toContain('Welcome to Example!')
      expect(send.mock.calls[0]![0].body).toContain('Sam')
      expect((await profiles())[0].welcome_sent_at).toBeInstanceOf(Date)
      await cluster.restart()
      await submit('a', 'Hi', { ...options, delivery: 2 })
      await drain()
      expect(await jobs()).toHaveLength(1)
      await submit('empty', '  ')
      await drain()
      expect((await profiles())[0].registration_status).toBe('AWAITING_NAME')
      await dispatch()
      await submit('c', 'Alex Smith', { profile: 'New Profile' })
      await drain()
      expect((await profiles())[0]).toMatchObject({
        customer_name: 'Alex Smith',
        whatsapp_profile_name: 'New Profile',
        registration_status: 'AWAITING_COMPANY_NAME',
      })
      await cluster.restart()
      await dispatch()
      await submit('bad', '1234')
      await drain()
      expect((await profiles())[0].company_name).toBeNull()
      await dispatch()
      await submit('company', 'Example & Co')
      await drain()
      await dispatch()
      await cluster.restart()
      await submit('return', 'Another request', { profile: 'Latest', seconds: 30 })
      await drain()
      expect((await profiles())[0]).toMatchObject({
        registration_status: 'COMPLETED',
        customer_name: 'Alex Smith',
        company_name: 'Example & Co',
        whatsapp_profile_name: 'Latest',
        onboarding_completed_at: expect.any(Date),
      })
      expect((await jobs()).map((j) => j.logical_key)).toEqual([
        'welcome',
        'retry:empty',
        'company',
        'retry:bad',
        'confirmation',
      ])
      expect((await jobs()).every((j) => j.provider_message_id && j.status === 'sent')).toBe(true)
    } finally {
      await cluster.close()
    }
  },
  30000,
)
pgTest(
  'tenant-specific requirements, missing profile, confirmed snapshot and disabled registration',
  async () => {
    const { cluster, owner, submit, dispatch, drain, profiles, jobs } = await setup()
    try {
      await owner.query("UPDATE gateway.tenants SET onboarding_config=$1 WHERE name='Org2'", [
        { requireCompany: false, welcomeMessage: 'Tenant two' },
      ])
      await submit('same', 'Hi')
      await drain()
      await dispatch()
      await submit('same', 'Hi', { tenant: 2, profile: 'Dee', seconds: -5 })
      await drain()
      await dispatch()
      expect(await profiles()).toHaveLength(2)
      expect((await profiles())[0].phone_number).toBeNull()
      expect((await jobs())[0].target).toEqual({ recipient: 'US.test' })
      expect((await jobs())[0].body).toContain('What name')
      expect((await jobs())[1].body).toContain('Tenant two')
      await submit('answer', 'yes', { tenant: 2, profile: 'Different' })
      await drain()
      await submit('answer', 'yes')
      await drain()
      expect((await profiles())[0].registration_status).toBe('AWAITING_NAME')
      expect((await profiles())[1]).toMatchObject({
        customer_name: 'Dee',
        registration_status: 'COMPLETED',
      })
      await owner.query("UPDATE gateway.tenants SET onboarding_config=$1 WHERE name='Org1'", [
        { enabled: false },
      ])
      await dispatch()
      await dispatch()
      await submit('disabled', 'Sam')
      await drain()
      expect((await profiles())[0].customer_name).toBeNull()
      expect(await jobs()).toHaveLength(4)
    } finally {
      await cluster.close()
    }
  },
  30000,
)
pgTest(
  'forced rollback leaves no profile, message, transition or reply',
  async () => {
    const { cluster, owner, submit, profiles, jobs, config } = await setup()
    try {
      await submit('1', 'Hi')
      let reached = false
      await processOne(cluster.db, config, logger, async (...args) => {
        await project(...args)
        reached = true
        throw Error('rollback')
      })
      expect(reached).toBe(true)
      expect(await jobs()).toHaveLength(0)
      expect(await profiles()).toHaveLength(0)
      expect((await owner.query('SELECT * FROM gateway.messages')).rowCount).toBe(0)
    } finally {
      await cluster.close()
    }
  },
  30000,
)
pgTest(
  'bounded retries, permanent rejection, crash after claim and ambiguous timeout',
  async () => {
    const { cluster, owner, submit, dispatch, send, drain, jobs } = await setup()
    try {
      await submit('1', 'Hi')
      await drain()
      send
        .mockResolvedValueOnce({ status: 'retry', reason: 'rate_limited' })
        .mockResolvedValueOnce({ status: 'retry', reason: 'rate_limited' })
      await dispatch()
      expect(await dispatch()).toBe(false)
      await owner.query('UPDATE gateway.outbound_jobs SET available_at=now()')
      await dispatch()
      expect((await jobs())[0]).toMatchObject({ status: 'failed', attempts: 2 })
      await submit('2', 'Hello')
      await drain()
      send.mockResolvedValueOnce({ status: 'failed', reason: 'rejected' })
      await dispatch()
      expect((await jobs())[1]).toMatchObject({ status: 'failed', attempts: 1 })
      await submit('3', 'Hello')
      await drain()
      send.mockRejectedValueOnce(Error('timeout'))
      await dispatch()
      expect((await jobs())[2].status).toBe('uncertain')
      await submit('4', 'Hi', { tenant: 2 })
      await drain()
      await claimOutbound(cluster.db, 2)
      await owner.query("UPDATE gateway.outbound_jobs SET available_at=now() WHERE status='sending'")
      await dispatch()
      expect((await jobs())[3].status).toBe('uncertain')
      expect(send).toHaveBeenCalledTimes(4)
      expect(await dispatch()).toBe(false)
    } finally {
      await cluster.close()
    }
  },
  30000,
)
pgTest(
  'closed window never sends free-form text and a fresh inbound resumes without another welcome',
  async () => {
    const { cluster, owner, submit, dispatch, send, drain, jobs } = await setup()
    try {
      await submit('old', 'Hi', { seconds: -60 })
      await drain()
      await owner.query('UPDATE gateway.outbound_jobs SET expires_at=now()')
      await dispatch()
      expect(send).not.toHaveBeenCalled()
      expect((await jobs())[0].status).toBe('expired')
      await submit('recent', 'Hello')
      await drain()
      await dispatch()
      expect((await jobs())[1]).toMatchObject({ status: 'sent', logical_key: 'retry:recent' })
      expect(send).toHaveBeenCalledOnce()
    } finally {
      await cluster.close()
    }
  },
  30000,
)

pgTest(
  'independent Node workers resume the saved name and company steps after shutdown',
  async () => {
    const { spawn } = await import('node:child_process')
    const { once } = await import('node:events')
    const { cluster, submit, dispatch, profiles, jobs } = await setup()
    async function runUntil(expected: string) {
      // Windows kill() terminates immediately. Exercise the same graceful handler via a pipe.
      const windows = process.platform === 'win32'
      const entry = windows
        ? [
            '--input-type=module',
            '-e',
            `await import('./src/worker.ts')
        process.stdin.once('data',()=>{process.stdin.pause();process.emit('SIGTERM')})`,
          ]
        : ['src/worker.ts']
      const child = spawn(process.execPath, ['--import', 'tsx', ...entry], {
        env: {
          DATABASE_URL: cluster.runtime.href,
          LOG_LEVEL: 'silent',
          NODE_ENV: 'test',
          OUTBOUND_ENABLED: 'false',
        },
        stdio: windows ? ['pipe', 'ignore', 'ignore'] : 'ignore',
      })
      const closed = once(child, 'close')
      try {
        await vi.waitFor(async () => expect((await profiles())[0]?.registration_status).toBe(expected), {
          timeout: windows ? 20000 : 5000,
        })
      } finally {
        if (windows) child.stdin?.end('stop')
        else child.kill('SIGTERM')
        expect((await closed)[0]).toBe(0)
      }
    }
    try {
      await submit('first', 'Hello')
      await runUntil('AWAITING_NAME')
      await dispatch()
      await submit('name', 'Kiran')
      await runUntil('AWAITING_COMPANY_NAME')
      await dispatch()
      await submit('company', 'Example Ltd')
      await runUntil('COMPLETED')
      expect((await profiles())[0]).toMatchObject({
        customer_name: 'Kiran',
        company_name: 'Example Ltd',
      })
      expect(await jobs()).toHaveLength(3)
    } finally {
      await cluster.close()
    }
  },
  process.platform === 'win32' ? 90000 : 30000,
)

pgTest(
  'a sleeping sender cannot strand a fresh customer behind an expired pending prompt',
  async () => {
    const { cluster, owner, submit, dispatch, send, drain, jobs } = await setup()
    try {
      await submit('old', 'Hi', { seconds: -60 })
      await drain()
      await owner.query('UPDATE gateway.outbound_jobs SET expires_at=now()')
      await submit('recent', 'Hello')
      await drain()
      await dispatch()
      await dispatch()
      expect((await jobs()).map((row) => row.status)).toEqual(['expired', 'sent'])
      expect(send).toHaveBeenCalledOnce()
    } finally {
      await cluster.close()
    }
  },
  30000,
)

pgTest(
  'a rate-limited welcome succeeds once after backoff, and a disabled account cannot send',
  async () => {
    const { cluster, owner, submit, dispatch, send, drain, jobs, profiles } = await setup()
    try {
      await submit('first', 'Hi')
      await drain()
      send.mockResolvedValueOnce({ status: 'retry', reason: 'rate_limited' })
      await dispatch()
      expect((await profiles())[0].welcome_sent_at).toBeNull()
      expect(await dispatch()).toBe(false)
      await owner.query("UPDATE gateway.outbound_jobs SET available_at=now() WHERE status='pending'")
      await dispatch()
      expect((await jobs())[0]).toMatchObject({ status: 'sent', attempts: 2 })
      expect((await profiles())[0].welcome_sent_at).toBeInstanceOf(Date)
      await submit('name', 'Asha')
      await drain()
      await owner.query("UPDATE gateway.whatsapp_accounts SET status='disabled'")
      await dispatch()
      expect((await jobs())[1].status).toBe('failed')
      expect(send).toHaveBeenCalledTimes(2)
    } finally {
      await cluster.close()
    }
  },
  30000,
)
