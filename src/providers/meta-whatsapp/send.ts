import { render, cardFallback } from './rich.js'
import type { Logger } from 'pino'
import { z } from 'zod'
import type { SendText } from '../../modules/messages/messaging.js'
const accepted = z.object({ messages: z.array(z.object({ id: z.string().min(1) })).min(1) })
const rejection = z.object({
  error: z.object({
    code: z.number().int(),
    is_transient: z.boolean().optional(),
    error_subcode: z.number().int().optional(),
  }),
})
export function metaSender(
  version: string,
  token: string,
  post: typeof fetch = fetch,
  sign: (key: string, layout?: 'carousel') => Promise<string | undefined> = async () => undefined,
  logger?: Pick<Logger, 'info' | 'warn'>,
): SendText {
  const send: SendText = async ({ phoneId, target, body, rich }) => {
    if (!/^\d+$/.test(phoneId)) return { status: 'failed', reason: 'invalid_phone_id' }
    try {
      const message = rich
        ? await render(body, rich, sign)
        : { type: 'text', text: { preview_url: false, body } }
      const native =
        rich?.carousel && 'interactive' in message && message.interactive?.type === 'carousel'
      const cardCount = rich?.carousel ? rich.choices.filter((c) => c.image).length : 0
      if (rich?.carousel && !native)
        logger?.warn({ cardCount, reason: 'preview_unavailable' }, 'carousel fallback')
      const response = await post(
        'https://graph.facebook.com/' + version + '/' + phoneId + '/messages',
        {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            ...target,
            ...message,
          }),
        },
      )
      const json: unknown = await response.json().catch(() => null)
      if (response.ok) {
        const parsed = accepted.safeParse(json)
        if (native && parsed.success) logger?.info({ cardCount }, 'carousel accepted by Meta')
        return parsed.success
          ? { status: 'sent', providerId: parsed.data.messages[0]!.id }
          : { status: 'uncertain', reason: 'missing_receipt' }
      }
      const error = rejection.safeParse(json).data?.error
      if (native)
        logger?.warn(
          {
            cardCount,
            httpStatus: response.status,
            metaCode: error?.code,
            metaSubcode: error?.error_subcode,
          },
          'carousel request rejected',
        )
      const reason = error ? 'meta_' + error.code : 'http_' + response.status
      if (response.status === 408 || response.status === 504 || (!error && response.status >= 500))
        return { status: 'uncertain', reason }
      if (
        response.status === 429 ||
        response.status >= 500 ||
        error?.is_transient ||
        [4, 17, 130429, 131000, 131016, 131056].includes(error?.code ?? 0)
      )
        return { status: 'retry', reason }
      if (rich && (native || rich.flow) && [100, 131009, 131051].includes(error?.code ?? 0)) {
        const rest = rich.carousel ? cardFallback(rich) : { ...rich, flow: undefined }
        return send({ phoneId, target, body, rich: rest })
      }
      return { status: 'failed', reason }
    } catch {
      return { status: 'uncertain', reason: 'transport_unknown' }
    }
  }
  return send
}
