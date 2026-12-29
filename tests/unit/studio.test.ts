import { test, expect, vi } from 'vitest'
import sharp from 'sharp'
import { retrieve } from '../../src/providers/storage.js'
import { metaSender } from '../../src/providers/meta-whatsapp/send.js'
import { render, sendInteractiveCarousel } from '../../src/providers/meta-whatsapp/rich.js'
const choices = ['a', 'b'].map((id) => ({ title: id, id, image: id }))
test('carousel selection ids, fallback on unavailable images, and rejection without ambiguous retry', async () => {
  const sign = async (key: string) => 'https://example.org/' + key
  const rich = { choices, carousel: true }
  expect(await render('Look', rich, sign)).toMatchObject({
    interactive: { type: 'carousel', action: { cards: [{ card_index: 0 }, { card_index: 1 }] } },
  })
  expect(() => sendInteractiveCarousel('Look', choices.slice(1))).toThrow()
  expect(await render('Look', rich, async () => undefined)).toMatchObject({
    interactive: { type: 'button' },
  })
  const post = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ error: { code: 100 } }, { status: 400 }))
    .mockResolvedValueOnce(Response.json({ messages: [{ id: 'sent' }] }))
  const send = metaSender('v26.0', 'test', post, sign)
  expect(await send({ target: { to: '123' }, body: 'Look', phoneId: '1', rich })).toMatchObject({
    status: 'sent',
  })
  expect(post).toHaveBeenCalledTimes(2)
})
test('bounded Meta download validates actual pixels and rejects corrupt, small or redirected media', async () => {
  const request = (bytes: Buffer, url = 'https://lookaside.fbsbx.com/file') =>
    retrieve(
      'v26.0',
      'test',
      '1',
      '2',
      vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(Response.json({ file_size: bytes.length, url }))
        .mockResolvedValueOnce(new Response(new Uint8Array(bytes))),
    )
  const image = (width: number) =>
    sharp({ create: { width, height: 800, channels: 3, background: 'red' } })
      .jpeg()
      .toBuffer()
  expect((await request(await image(601))).type).toBe('image/jpeg')
  await expect(request(await image(400))).rejects.toThrow()
  await expect(request(Buffer.from('broken'))).rejects.toThrow()
  await expect(request(Buffer.from('test'), 'https://example.org/file')).rejects.toThrow()
})
test('Flow and signed fallback media use outbound dispatch time', async () => {
  const sign = vi.fn(async () => 'https://example.org/image')
  const flow = { id: '88', token: 'fresh' }
  expect(await render('Details', { flow, choices }, sign)).toMatchObject({
    interactive: { type: 'flow', action: { parameters: { flow_token: 'fresh' } } },
  })
  expect(await render('Choose', { choices, image: 'asset' }, sign)).toMatchObject({
    interactive: { header: { image: { link: 'https://example.org/image' } } },
  })
  expect(
    await render('Demo', { choices, image: 'missing', download: true }, async () => undefined),
  ).toMatchObject({ type: 'text' })
})
