import { test, expect, vi } from 'vitest'
import sharp from 'sharp'
import { pino } from 'pino'
import { carouselPreview, retrieve } from '../../src/providers/storage.js'
import { metaSender } from '../../src/providers/meta-whatsapp/send.js'
import { render, sendInteractiveCarousel } from '../../src/providers/meta-whatsapp/rich.js'
const choices = ['a', 'b'].map((id) => ({ title: id, id, image: id }))
test('portrait top and bottom survive a wide centre crop on carousel cards', async () => {
  const source = await sharp({ create: { width: 310, height: 590, channels: 3, background: 'white' } })
    .composite([
      {
        input: { create: { width: 310, height: 16, channels: 3, background: 'red' } },
        gravity: 'north',
      },
      {
        input: { create: { width: 310, height: 16, channels: 3, background: 'blue' } },
        gravity: 'south',
      },
    ])
    .png()
    .toBuffer()
  const card = await carouselPreview(source)
  expect(await sharp(card).metadata()).toMatchObject({ width: 1200, height: 676, format: 'jpeg' })
  const crop = await sharp(card).extract({ left: 0, top: 38, width: 1200, height: 600 }).raw().toBuffer()
  expect(crop[(30 * 1200 + 600) * 3 + 1]).toBeLessThan(30)
  expect(crop[(570 * 1200 + 600) * 3]).toBeLessThan(30)
})
test('only native carousel cards request fitted previews', async () => {
  const sign = vi.fn(async (key: string, layout?: 'carousel') => (layout ? 'card/' + key : key))
  await render('Look', { choices, carousel: true }, sign)
  expect(sign.mock.calls).toEqual([
    ['a', 'carousel'],
    ['b', 'carousel'],
  ])
  await render('Look', { choices, carousel: true }, sign, true)
  expect(sign).toHaveBeenLastCalledWith('a')
})
test('carousel selection ids, fallback on unavailable images, and rejection without ambiguous retry', async () => {
  const sign = async (key: string) => 'https://example.org/' + key
  const rich = { choices, carousel: true }
  expect(await render('Look', rich, sign)).toMatchObject({
    interactive: {
      type: 'carousel',
      action: {
        cards: choices.map((c, card_index) => ({
          card_index,
          type: 'cta_url',
          header: { image: { link: 'https://example.org/' + c.id } },
          action: { buttons: [{ type: 'quick_reply', quick_reply: { id: c.id, title: 'Select' } }] },
        })),
      },
    },
  })
  expect(() => sendInteractiveCarousel('Look', choices.slice(1))).toThrow()
  expect(await render('Look', rich, async () => undefined)).toMatchObject({
    interactive: { type: 'button' },
  })
  const post = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ error: { code: 100 } }, { status: 400 }))
    .mockResolvedValueOnce(Response.json({ messages: [{ id: 'sent' }] }))
  const logger = pino({ level: 'silent' })
  const warn = vi.spyOn(logger, 'warn')
  const send = metaSender('v26.0', 'test', post, sign, logger)
  expect(await send({ target: { to: '123' }, body: 'Look', phoneId: '1', rich })).toMatchObject({
    status: 'sent',
  })
  expect(post).toHaveBeenCalledTimes(2)
  expect(warn).toHaveBeenCalledWith(
    expect.objectContaining({ metaCode: 100, cardCount: 2 }),
    'carousel request rejected',
  )
  expect(JSON.parse(String(post.mock.calls[1]?.[1]?.body)).interactive.type).toBe('button')
})
test('carousel diagnostics distinguish missing media, native acceptance and uncertain delivery', async () => {
  const logger = pino({ level: 'silent' })
  const warn = vi.spyOn(logger, 'warn')
  const info = vi.spyOn(logger, 'info')
  const post = vi
    .fn<typeof fetch>()
    .mockImplementation(async () => Response.json({ messages: [{ id: 'accepted' }] }))
  const msg = {
    target: { to: '123' },
    body: 'Look',
    phoneId: '1',
    rich: { carousel: true, choices: [...choices, { id: 't:next', title: 'Next' }] },
  }
  const sign = async (key: string) => 'https://example.org/' + key
  await metaSender(
    'v26.0',
    'test',
    post,
    async (key) => (key === 'b' ? undefined : sign(key)),
    logger,
  )(msg)
  expect(warn).toHaveBeenCalledWith({ cardCount: 2, reason: 'preview_unavailable' }, 'carousel fallback')
  expect(info).not.toHaveBeenCalled()
  const send = metaSender('v26.0', 'test', post, sign, logger)
  await send(msg)
  expect(info).toHaveBeenCalledWith({ cardCount: 2 }, 'carousel accepted by Meta')
  post.mockRejectedValueOnce(Error('timeout'))
  expect(await send(msg)).toMatchObject({ status: 'uncertain' })
  expect(post).toHaveBeenCalledTimes(3)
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
