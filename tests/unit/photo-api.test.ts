import { createHmac } from 'node:crypto'
import { verifyRazorpay, links } from '../../src/providers/razorpay.js'
import { mergeChanges } from '../../src/providers/catalogue-api.js'
import { test, expect, vi } from 'vitest'
import sharp from 'sharp'
import { catalogueApi, type Generation } from '../../src/providers/catalogue-api.js'
import { brandPhoto } from '../../src/providers/storage.js'
import { offers } from '../../src/modules/catalogue/plans.js'

const image = async (colour: string) =>
  sharp({ create: { width: 700, height: 800, channels: 3, background: colour } })
    .jpeg()
    .toBuffer()
test('signed references are scoped, unknown submissions are held and completed output belongs to one customer', async () => {
  const http = vi.fn<typeof fetch>()
  const store = {
    signInput: vi.fn(async (key: string) => 'https://private.invalid/' + key),
    putNew: vi.fn(async () => {}),
    exists: vi.fn(async () => false),
  }
  const run = catalogueApi({ url: 'https://api.invalid/photos', key: 'secret' }, store, http)
  const w: Generation = {
    tenant: 'tenant',
    contact: 'user',
    photo: 'photo',
    attempt: 'version',
    instructions: null,
    previous: undefined,
    provider: null,
    preferences: {
      style: 'style',
      character: 'character',
      background: 'background',
      poses: ['pose'],
      output: 'output',
    },
    items: [
      {
        group_no: 1,
        state: 'stored',
        id: 'one',
        object_key: 'other/original',
        digest: null,
        filename: null,
      },
    ],
    library: ['style', 'character', 'background', 'pose', 'output'].map((kind) => ({
      kind,
      id: kind,
      title: kind,
      description: '',
      version: 1,
      config: {},
      assets: { front: 'tenant/front', side: 'tenant/side', reference: 'tenant/' + kind },
    })),
  }
  expect(await run(w)).toEqual({ status: 'failed' })
  expect(http).not.toHaveBeenCalled()
  w.items[0]!.object_key = 'tenant/original'
  expect(mergeChanges(w.preferences, { pose: 'pose' }, w.library)).toEqual(w.preferences)
  expect(() => mergeChanges(w.preferences, { background: 'missing' }, w.library)).toThrow()
  expect(() => mergeChanges(w.preferences, { count: 20 }, w.library)).toThrow()
  http.mockRejectedValueOnce(Error('timeout'))
  expect(await run(w)).toEqual({ status: 'unknown' })
  http.mockResolvedValueOnce(Response.json({ requestId: 'request-id' }, { status: 202 }))
  expect(await run(w)).toEqual({ status: 'pending', id: 'request-id' })
  const payload = JSON.parse(String(http.mock.calls[1]![1]?.body))
  expect(payload.images).toHaveLength(5)
  w.provider = 'request-id'
  http.mockResolvedValueOnce(
    new Response(new Uint8Array(await image('white')), { headers: { 'Content-Type': 'image/jpeg' } }),
  )
  const key = 'tenant/customers/user/photos/photo/version.jpg'
  expect(await run(w)).toMatchObject({ status: 'success', key })
  expect(store.putNew).toHaveBeenCalledWith(key, expect.any(Buffer), 'image/jpeg')
  store.exists.mockResolvedValueOnce(true)
  await run(w)
  expect(store.putNew).toHaveBeenCalledTimes(1)
})
test('logo overlay keeps the original unchanged and changes only the branded copy', async () => {
  const base = await image('white')
  const original = Buffer.from(base)
  const result = await brandPhoto(base, await image('red'))
  expect(original.equals(base)).toBe(true)
  const sample = async (left: number) =>
    sharp(result).extract({ left, top: 40, width: 1, height: 1 }).raw().toBuffer()
  expect((await sample(630))[1]).toBeLessThan(20)
  expect((await sample(20))[1]).toBeGreaterThan(240)
})
test('approved prices, disabled offers and promotion windows', () => {
  expect(offers().map((p) => [p.paise, p.credits, p.revisions])).toEqual([
    [4900, 1, 3],
    [39900, 10, 3],
    [149900, 50, 3],
    [249900, 100, 3],
  ])
  const plan = offers()[0]!
  expect(offers(0, [{ ...plan, active: false }])).toHaveLength(0)
  const item = {
    ...plan,
    promotion: { paise: 100, from: new Date(1).toISOString(), until: new Date(10).toISOString() },
  }
  expect(offers(5, [item])[0]?.paise).toBe(100)
  expect(offers(10, [item])[0]?.paise).toBe(plan.paise)
})
test('Razorpay standard links require verified full INR capture and exact webhook bytes', async () => {
  const tenant = '11111111-1111-4111-a111-111111111111',
    order = '22222222-2222-4222-a222-222222222222'
  const link = {
    id: 'plink_test',
    amount: 4900,
    reference_id: order,
    currency: 'INR',
    short_url: 'https://example.invalid/test',
  }
  const http = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(link))
  expect(await links({ id: 'mock', key: 'mock' }, http)(tenant, order, offers()[0]!)).toEqual(link)
  const data = {
    event: 'payment_link.paid',
    payload: {
      payment_link: { entity: { ...link, status: 'paid', notes: { tenant }, amount_paid: 4900 } },
      payment: {
        entity: { id: 'pay_test', captured: true, status: 'captured', currency: 'INR', amount: 4900 },
      },
    },
  }
  const bytes = () => Buffer.from(JSON.stringify(data))
  const sign = () => createHmac('sha256', 'secret').update(bytes()).digest('hex')
  const signature = sign()
  expect(verifyRazorpay(bytes(), signature, 'evt', 'secret')?.event.status).toBe('verified')
  data.payload.payment.entity.amount = 1
  expect(verifyRazorpay(bytes(), signature, 'evt', 'secret')).toBeUndefined()
  expect(verifyRazorpay(bytes(), sign(), 'evt', 'secret')).toBeUndefined()
})
