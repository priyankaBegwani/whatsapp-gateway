import { test, expect, vi } from 'vitest'
import { temporaryDatabase, logger } from './postgres.js'
import request from 'supertest'

import { readFile } from 'node:fs/promises'
import { migrate } from '../../src/database/migrate.js'
import { ready } from '../../src/database/client.js'
import { register } from '../../src/database/repositories/accounts.js'
import { transaction } from '../../src/database/client.js'
import { createApp } from '../../src/app.js'
import { httpEnv } from '../../src/config/env.js'
import { claim, processOne } from '../../src/workers/processor.js'
import { project } from '../../src/modules/events/project.js'
import { persist } from '../../src/modules/webhooks/ingest.js'
import { sample, sign, testSecret } from '../fixtures/meta.js'
const admin = process.env.TEST_ADMIN_URL

test.skipIf(!admin)(
  'real PostgreSQL inbox, role isolation, concurrency, rollback and lease recovery',
  async () => {
    const cluster = await temporaryDatabase()
    const { owner, runtime, db } = cluster
    const pool = db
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
    const sql = (s: string) => owner.query(s)
    const drain = () => processOne(db, config, logger)
    try {
      expect(await migrate(owner)).toHaveLength(4)
      expect(await migrate(owner)).toHaveLength(0)
      await sql(await readFile('scripts/grants.sql', 'utf8'))
      await expect(ready(owner, true)).rejects.toThrow()
      await request(app).get('/ready').expect(200)
      for (const n of [1, 2]) {
        await transaction(owner, (tx) => register(tx, 'org' + n, '100' + n, '200' + n, 'synthetic'))
      }
      const data = sample()
      data.entry.push(
        ...sample('2002', '1002').entry,
        ...sample('unknown').entry,
        ...sample('2002', '1001').entry,
      )
      await Promise.all([submit(data), submit(data), submit(data)])
      expect(
        (
          await sql(
            'select processing_status as state,processing_attempts as attempts,last_error as "lastError" from gateway.webhook_events',
          )
        ).rows,
      ).toHaveLength(1)
      expect((await sql('select * from gateway.messages')).rowCount).toBe(0)
      const outcomes = await Promise.all([drain(), drain(), drain()])
      expect(outcomes.filter(Boolean)).toHaveLength(1)
      const [event] = (
        await sql(
          'select processing_status as state,processing_attempts as attempts,last_error as "lastError" from gateway.webhook_events',
        )
      ).rows
      expect(event).toMatchObject({ state: 'review', attempts: 1, lastError: 'unmapped_receiver' })
      const records = (await sql('select * from gateway.messages')).rows
      expect(records).toHaveLength(26)
      // The entire historical batch is outside the service window.
      expect((await sql('select id from gateway.outbound_jobs')).rowCount).toBe(0)
      expect(
        (await sql("select id from gateway.contacts where registration_status<>'NEW'")).rowCount,
      ).toBe(0)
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
      await cluster.close()
    }
  },
  30000,
)
