import { test, expect, vi } from 'vitest'
import { pino } from 'pino'
import request from 'supertest'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { connect, ready } from '../../src/database/client.js'
import { accounts, tenants, events } from '../../src/database/schema/index.js'
import { createApp } from '../../src/app.js'
import { httpEnv } from '../../src/config/env.js'
import { claim, processOne } from '../../src/workers/processor.js'
import { project } from '../../src/modules/events/project.js'
import { persist } from '../../src/modules/webhooks/ingest.js'
import { sample, sign, testSecret } from '../fixtures/meta.js'
const admin = process.env.TEST_ADMIN_URL
const logger = pino({ level: 'silent' })
test.skipIf(!admin)(
  'real PostgreSQL inbox, role isolation, concurrency, rollback and lease recovery',
  async () => {
    const base = new URL(admin!)
    const runtime = new URL(process.env.TEST_RUNTIME_URL!)
    if (
      base.hostname !== '127.0.0.1' ||
      runtime.host !== base.host ||
      runtime.username !== 'gateway_app'
    )
      throw Error('Use local test roles')
    const name = 'test_' + randomUUID().replaceAll('-', '')
    const control = connect(base.href, logger)
    base.pathname = runtime.pathname = '/' + name
    const owner = connect(base.href, logger)
    const { db, pool } = connect(runtime.href, logger)
    const config = httpEnv.parse({
      DATABASE_URL: runtime.href,
      META_APP_SECRET: testSecret,
      WHATSAPP_VERIFY_TOKEN: 'test',
      EVENT_MAX_ATTEMPTS: 2,
    })
    const app = createApp({
      config,
      logger,
      ready: () => ready(pool, true),
      ingest: (bytes, payload) => persist(db, bytes, payload),
    })
    const submit = (data: unknown) => {
      const raw = JSON.stringify(data)
      return request(app)
        .post('/webhooks/whatsapp')
        .set('X-Hub-Signature-256', sign(raw))
        .type('json')
        .send(raw)
        .expect(200)
    }
    const sql = (s: string) => owner.pool.query(s)
    const drain = () => processOne(db, config, logger)
    try {
      await control.pool.query('CREATE DATABASE ' + name)
      await migrate(owner.db, { migrationsFolder: 'drizzle' })
      await sql(await readFile('scripts/grants.sql', 'utf8'))
      await expect(ready(owner.pool, true)).rejects.toThrow()
      await request(app).get('/ready').expect(200)
      for (const n of [1, 2]) {
        const [t] = await owner.db
          .insert(tenants)
          .values({ name: 'org' + n })
          .returning()
        await owner.db
          .insert(accounts)
          .values({ tenantId: t!.id, wabaId: '100' + n, phoneId: '200' + n, displayPhone: 'synthetic' })
      }
      const data = sample()
      data.entry.push(
        ...sample('2002', '1002').entry,
        ...sample('unknown').entry,
        ...sample('2002', '1001').entry,
      )
      await Promise.all([submit(data), submit(data), submit(data)])
      expect(await owner.db.select().from(events)).toHaveLength(1)
      expect((await sql('select * from gateway.messages')).rowCount).toBe(0)
      const outcomes = await Promise.all([drain(), drain(), drain()])
      expect(outcomes.filter(Boolean)).toHaveLength(1)
      const [event] = await owner.db.select().from(events)
      expect(event).toMatchObject({ state: 'review', attempts: 1, lastError: 'unmapped_receiver' })
      const records = (await sql('select * from gateway.messages')).rows
      expect(records).toHaveLength(26)
      expect(new Set(records.map((r) => r.tenant_id)).size).toBe(2)
      const payloads = records.map((r) => r.normalized_payload)
      expect(payloads).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: 'text',
            displayName: 'Example',
            text: 'Synthetic message',
            context: expect.objectContaining({ id: 'wamid.previous' }),
          }),
          expect.objectContaining({
            kind: 'image',
            media: { id: '123456', mimeType: 'image/jpeg', caption: 'Synthetic sample' },
          }),
          expect.objectContaining({ kind: 'voice' }),
          expect.objectContaining({ kind: 'unknown' }),
          expect.objectContaining({ kind: 'button_reply', reply: { id: 'choice', title: 'Choose' } }),
          expect.objectContaining({ kind: 'list_reply' }),
          expect.objectContaining({ sender: 'US.12345', displayName: 'Alias' }),
        ]),
      )
      expect(new Set(records.map((r) => r.message_type))).toEqual(
        new Set([
          'text',
          'image',
          'audio',
          'video',
          'document',
          'voice',
          'location',
          'contacts',
          'sticker',
          'button_reply',
          'list_reply',
          'unknown',
        ]),
      )
      expect((await sql('select * from gateway.contacts')).rowCount).toBe(4)
      expect((await sql('select * from gateway.message_status_events')).rowCount).toBe(8)
      expect(
        (
          await sql(
            "select * from gateway.message_status_events where status='failed' and error_details is not null",
          )
        ).rowCount,
      ).toBe(2)
      expect((await pool.query('select * from gateway.contacts')).rowCount).toBe(0)
      await expect(pool.query('select * from gateway.messages')).rejects.toThrow()
      await expect(pool.query('delete from gateway.webhook_events')).rejects.toThrow()
      // Distinct delivery bodies may contain exactly the same messages and statuses.
      await Promise.all([submit({ ...data, delivery: 2 }), submit({ ...data, delivery: 3 })])
      await Promise.all([drain(), drain()])
      expect((await sql('select * from gateway.messages')).rowCount).toBe(26)
      expect((await sql('select * from gateway.message_status_events')).rowCount).toBe(8)
      const fresh = sample()
      const first = fresh.entry[0]!.changes[0]!.value
      if (!('messages' in first)) throw Error('fixture')
      first.messages[0]!.id = 'new'
      await submit(fresh)
      const broken = vi.fn(async (...args: Parameters<typeof project>) => {
        await project(...args)
        throw Error('forced rollback')
      })
      await processOne(db, config, logger, broken)
      expect(broken).toHaveBeenCalledOnce()
      expect((await sql('select * from gateway.messages')).rowCount).toBe(26)
      expect(
        (
          await sql(
            "select * from gateway.webhook_events where processing_status='pending' and available_at>now()",
          )
        ).rowCount,
      ).toBe(1)
      await sql("update gateway.webhook_events set available_at=now() where processing_status='pending'")
      await processOne(db, config, logger, broken)
      expect(
        (
          await sql(
            "select * from gateway.webhook_events where processing_status='failed' and processing_attempts=2",
          )
        ).rowCount,
      ).toBe(1)
      await submit({ ...fresh, delivery: 4 })
      const lost = await claim(db, config)
      expect(lost?.token).toBeTruthy()
      expect(await drain()).toBe(false)
      await sql(
        "update gateway.webhook_events set available_at=now() where processing_status='processing'",
      )
      await drain()
      expect((await sql('select * from gateway.messages')).rowCount).toBe(27)
      expect(
        (
          await sql(
            "select * from gateway.webhook_events where processing_status='processed' and processing_attempts=2",
          )
        ).rowCount,
      ).toBe(1)
    } finally {
      await Promise.all([owner.pool.end(), pool.end()])
      try {
        await control.pool.query('DROP DATABASE IF EXISTS ' + name)
      } finally {
        await control.pool.end()
      }
    }
  },
  30000,
)
