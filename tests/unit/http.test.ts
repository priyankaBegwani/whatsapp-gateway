import { test, expect, vi } from 'vitest'
import request from 'supertest'
import { pino } from 'pino'
import { createApp } from '../../src/app.js'
import { httpEnv } from '../../src/config/env.js'
import { sample, sign, testSecret } from '../fixtures/meta.js'
const path = '/webhooks/whatsapp'
const config = httpEnv.parse({
  DATABASE_URL: 'postgresql://localhost/test',
  META_APP_SECRET: testSecret,
  WHATSAPP_VERIFY_TOKEN: 'only-for-tests',
})
const logger = pino({ level: 'silent' })
const raw = JSON.stringify(sample(), null, 2) + '\n'
function setup() {
  const ingest = vi.fn(async (_body: Buffer, _payload: unknown) => {})
  const ready = vi.fn(async () => {})
  const app = createApp({ config, ingest, logger, ready })
  return { app, ingest, ready }
}
test('verification preserves plain text challenge and rejects bad token, mode and ambiguous parameters', async () => {
  const { app } = setup()
  const query = {
    'hub.mode': 'subscribe',
    'hub.verify_token': 'only-for-tests',
    'hub.challenge': '00012+34 <abc>',
  }
  await request(app)
    .get(path)
    .query(query)
    .expect(200, query['hub.challenge'])
    .expect('Content-Type', /text\/plain/)
    .expect('X-Request-ID', /.+/)
  await request(app)
    .get(path)
    .query({ ...query, 'hub.verify_token': 'bad' })
    .expect(403)
  await request(app)
    .get(path)
    .query({ ...query, 'hub.mode': 'bogus' })
    .expect(400)
  await request(app).get(path).query(query).query({ 'hub.verify_token': 'another' }).expect(403)
})
test('verify the actual signed bytes before parsing and await durability', async () => {
  const { app, ingest } = setup()
  let stored = false
  ingest.mockImplementationOnce(async () => {
    await new Promise((resolve) => setTimeout(resolve, 15))
    stored = true
  })
  await request(app).post(path).type('json').set('X-Hub-Signature-256', sign(raw)).send(raw).expect(200)
  expect(stored).toBe(true)
  expect(ingest).toHaveBeenCalledWith(Buffer.from(raw), JSON.parse(raw))
  await request(app)
    .post(path)
    .type('json')
    .set('X-Hub-Signature-256', sign(raw))
    .send(raw.trim())
    .expect(401)
  expect(ingest).toHaveBeenCalledTimes(1)
})
test.each(['', 'sha256=00', 'sha1=invalid', 'sha256=' + 'z'.repeat(64), sign('other')])(
  'reject invalid or missing signature before parsing %s',
  async (header) => {
    const { app, ingest } = setup()
    const req = request(app).post(path).type('json')
    if (header) req.set('X-Hub-Signature-256', header)
    await req.send('{').expect(401)
    expect(ingest).not.toHaveBeenCalled()
  },
)
test.each([
  '{',
  '{}',
  JSON.stringify({ object: 'whatsapp_business_account', entry: [] }),
  JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: '1', changes: [{ field: 'messages', value: { messages: [{}] } }] }],
  }),
])('authenticated invalid JSON or envelope returns 400', async (body) => {
  const { app, ingest } = setup()
  await request(app)
    .post(path)
    .type('json')
    .set('X-Hub-Signature-256', sign(body))
    .send(body)
    .expect(400)
  expect(ingest).not.toHaveBeenCalled()
})
test('non-message subscriptions remain forward compatible', async () => {
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: '1', changes: [{ field: 'new_event', value: { arbitrary: true } }] }],
  })
  await request(setup().app)
    .post(path)
    .type('json')
    .set('X-Hub-Signature-256', sign(body))
    .send(body)
    .expect(200)
})
test('bound payload and reject compressed input', async () => {
  const { app } = setup()
  await request(app).post(path).type('json').send('x'.repeat(1048577)).expect(413)
  await request(app).post(path).type('json').set('Content-Encoding', 'gzip').send(raw).expect(415)
})
test('storage and readiness failures are retryable and sanitized', async () => {
  const { app, ingest, ready } = setup()
  ingest.mockRejectedValueOnce(Error('sensitive'))
  const result = await request(app)
    .post(path)
    .type('json')
    .set('X-Hub-Signature-256', sign(raw))
    .send(raw)
    .expect(503)
  expect(result.text).not.toContain('sensitive')
  await request(app).get('/health').expect(200)
  await request(app).get('/ready').expect(200)
  ready.mockRejectedValueOnce(Error('secret'))
  await request(app).get('/ready').expect(503, { ok: false })
  await request(app).get('/admin').expect(404)
})
test('configuration requires secrets, explicit booleans and bounded sizes', () => {
  expect(httpEnv.safeParse({}).success).toBe(false)
  expect(
    httpEnv.safeParse({ ...config, WEBHOOK_MAX_BODY_SIZE: '100mb', EVENT_PROCESSOR_ENABLED: 'yes' })
      .success,
  ).toBe(false)
})
