import { test, expect, vi } from 'vitest'
import { metaSender } from '../../src/providers/meta-whatsapp/send.js'
import { workerEnv } from '../../src/config/env.js'
const message = { phoneId: '1234', target: { to: '15550101000' }, body: 'Test' }

test('Meta Cloud API uses bearer auth, the configured version and separate recipient fields', async () => {
  const post = vi.fn<typeof fetch>(async () => Response.json({ messages: [{ id: 'wamid.test' }] }))
  const send = metaSender('v26.0', 'example', post)
  expect(await send(message)).toEqual({ status: 'sent', providerId: 'wamid.test' })
  await send({ ...message, target: { recipient: 'US.synthetic' } })
  const [url, opts] = post.mock.calls[0]!
  expect(url).toBe('https://graph.facebook.com/v26.0/1234/messages')
  expect(opts?.headers).toMatchObject({ Authorization: 'Bearer example' })
  expect(JSON.parse(String(opts?.body))).toEqual({
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: '15550101000',
    type: 'text',
    text: { body: 'Test', preview_url: false },
  })
  const payload = JSON.parse(String(post.mock.calls[1]![1]?.body))
  expect(payload.recipient).toBe('US.synthetic')
  expect(payload.to).toBeUndefined()
})
test.each([
  [200, {}, 'uncertain'],
  [429, {}, 'retry'],
  [400, { error: { code: 131056 } }, 'retry'],
  [500, { error: { code: 131000 } }, 'retry'],
  [502, {}, 'uncertain'],
  [504, {}, 'uncertain'],
  [400, { error: { code: 131047 } }, 'failed'],
  [401, { error: { code: 190 } }, 'failed'],
] as const)('classifies HTTP %i with body %j as %s', async (code, data, status) => {
  const send = metaSender('v26.0', 'test', async () => Response.json(data, { status: code }))
  expect((await send(message)).status).toBe(status)
})
test('transport timeout is ambiguous', async () => {
  const send = metaSender('v26.0', 'test', async () => {
    throw Error('timeout')
  })
  expect((await send(message)).status).toBe('uncertain')
})
test('only explicit outbound activation requires the sending token', () => {
  const env = { DATABASE_URL: 'postgresql://localhost/local' }
  expect(workerEnv.parse(env).OUTBOUND_ENABLED).toBe(false)
  expect(workerEnv.safeParse({ ...env, OUTBOUND_ENABLED: 'true' }).success).toBe(false)
  expect(workerEnv.safeParse({ ...env, WHATSAPP_GRAPH_API_VERSION: '../invalid' }).success).toBe(false)
})
