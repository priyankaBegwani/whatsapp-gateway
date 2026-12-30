import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import type { Pack } from '../modules/catalogue/plans.js'
export function razorpayConfig() {
  const { RAZORPAY_KEY_ID: id, RAZORPAY_KEY_SECRET: key, RAZORPAY_WEBHOOK_SECRET: secret } = process.env
  if (id && key && secret) return { id, key, secret }
}
export function links(config: { id: string; key: string }, http: typeof fetch = fetch) {
  return async (tenant: string, order: string, offer: Pack) => {
    const response = await http('https://api.razorpay.com/v1/payment_links/', {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      redirect: 'error',
      headers: {
        Authorization: 'Basic ' + Buffer.from(config.id + ':' + config.key).toString('base64'),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: offer.paise,
        currency: 'INR',
        accept_partial: false,
        reference_id: order,
        description: offer.name + ' • ' + offer.credits + ' catalogue photos',
        notes: { tenant },
        notify: { sms: false, email: false },
        reminder_enable: false,
      }),
    })
    if (!response.ok) throw Error('Payment link unavailable')
    return z
      .object({
        id: z.string().regex(/^plink_[A-Za-z0-9]+$/),
        reference_id: z.literal(order),
        amount: z.literal(offer.paise),
        currency: z.literal('INR'),
        short_url: z.url({ protocol: /^https$/ }),
      })
      .parse(await response.json())
  }
}
const event = z.object({
  event: z.string(),
  payload: z.object({
    payment_link: z.object({
      entity: z.object({
        id: z.string().min(1),
        reference_id: z.uuid(),
        amount: z.int().positive(),
        amount_paid: z.int().nonnegative(),
        currency: z.literal('INR'),
        notes: z.object({ tenant: z.uuid() }),
        status: z.string(),
      }),
    }),
    payment: z
      .object({
        entity: z.object({
          id: z.string().min(1),
          captured: z.boolean(),
          status: z.string(),
          amount: z.int(),
          currency: z.literal('INR'),
        }),
      })
      .optional(),
  }),
})
export function verifyRazorpay(body: Buffer, signature: string, id: string, secret: string) {
  if (!/^[0-9a-f]{64}$/i.test(signature) || !id || id.length > 200 || !secret) return
  if (
    !timingSafeEqual(createHmac('sha256', secret).update(body).digest(), Buffer.from(signature, 'hex'))
  )
    return
  const data = event.safeParse(JSON.parse(body.toString('utf8'))).data
  if (!data) return
  const l = data.payload.payment_link.entity,
    p = data.payload.payment?.entity
  const paid =
    data.event === 'payment_link.paid' &&
    l.status === 'paid' &&
    p?.captured &&
    p.status === 'captured' &&
    p.amount === l.amount &&
    l.amount_paid === l.amount
  const failed =
    ['expired', 'cancelled'].includes(l.status) &&
    data.event === 'payment_link.' + l.status &&
    l.amount_paid === 0
  if (!paid && !failed) return
  return {
    tenant: l.notes.tenant,
    link: l.id,
    event: {
      id,
      order: l.reference_id,
      payment: paid ? p!.id : l.id,
      paise: l.amount,
      currency: l.currency,
      status: paid ? ('verified' as const) : ('failed' as const),
    },
  }
}
