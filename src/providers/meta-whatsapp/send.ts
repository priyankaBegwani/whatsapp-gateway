import { z } from 'zod'
import type { SendText } from '../../modules/messages/messaging.js'
const accepted = z.object({ messages: z.array(z.object({ id: z.string().min(1) })).min(1) })
const rejection = z.object({
  error: z.object({ code: z.number().int(), is_transient: z.boolean().optional() }),
})
export function metaSender(version: string, token: string, post: typeof fetch = fetch): SendText {
  return async ({ phoneId, target, body }) => {
    if (!/^\d+$/.test(phoneId)) return { status: 'failed', reason: 'invalid_phone_id' }
    try {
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
            type: 'text',
            text: { preview_url: false, body },
          }),
        },
      )
      const json: unknown = await response.json().catch(() => null)
      if (response.ok) {
        const parsed = accepted.safeParse(json)
        return parsed.success
          ? { status: 'sent', providerId: parsed.data.messages[0]!.id }
          : { status: 'uncertain', reason: 'missing_receipt' }
      }
      const error = rejection.safeParse(json).data?.error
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
      return { status: 'failed', reason }
    } catch {
      return { status: 'uncertain', reason: 'transport_unknown' }
    }
  }
}
