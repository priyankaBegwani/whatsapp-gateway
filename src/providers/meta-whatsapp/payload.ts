import { z } from 'zod'
const id = z.string().min(1).max(512)
const timestamp = z.string().regex(/^\d{1,11}$/)
const object = z.record(z.string(), z.unknown())
const sender = z.looseObject({
  wa_id: id.optional(),
  user_id: id.optional(),
  profile: z.looseObject({ name: z.string().optional() }).optional(),
})
const media = z.looseObject({
  id: id.optional(),
  mime_type: z.string().optional(),
  caption: z.string().optional(),
  voice: z.boolean().optional(),
  filename: z.string().optional(),
})
const reply = z.looseObject({ id: id, title: z.string(), description: z.string().optional() })
// Native carousel quick replies carry the option token in button.payload.
const quickReply = z.object({ payload: id, text: z.string() })
const message = z.looseObject({
  id,
  from: id.optional(),
  from_user_id: id.optional(),
  timestamp,
  type: id,
  context: object.optional(),
  text: z.looseObject({ body: z.string() }).optional(),
  image: media.optional(),
  audio: media.optional(),
  video: media.optional(),
  document: media.optional(),
  sticker: media.optional(),
  location: object.optional(),
  contacts: z.array(object).optional(),
  interactive: z
    .looseObject({
      type: id,
      nfm_reply: z.object({ response_json: z.string().max(4096) }).optional(),
      button_reply: reply.optional(),
      list_reply: reply.optional(),
    })
    .optional(),
})
const status = z.looseObject({
  id,
  status: id,
  timestamp,
  errors: z.array(object).optional(),
  recipient_participant_id: id.optional(),
  recipient_participant_user_id: id.optional(),
})
const value = z.looseObject({
  metadata: z.looseObject({ phone_number_id: id.optional() }).optional(),
  contacts: z.array(sender).optional(),
  messages: z.array(message).optional(),
  statuses: z.array(status).optional(),
})
// Unrelated subscription fields are opaque. Keep the original parsed object for JSONB.
const change = z
  .looseObject({ field: id, value: z.unknown().refine((v) => v !== undefined) })
  .transform((c, ctx) => {
    if (c.field !== 'messages') return null
    const parsed = value.safeParse(c.value)
    if (!parsed.success) {
      ctx.addIssue({ code: 'custom', message: 'Invalid message change' })
      return z.NEVER
    }
    return parsed.data
  })
export const envelope = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z.array(z.object({ id, changes: z.array(change).min(1) })).min(1),
})
export type Envelope = z.output<typeof envelope>
type Message = z.output<typeof message>
type Sender = z.output<typeof sender>
export function senderIndex(contacts: Sender[]) {
  const map = new Map<string, Sender>()
  for (const c of contacts) {
    if (c.wa_id) map.set(c.wa_id, c)
    if (c.user_id) map.set(c.user_id, c)
  }
  return map
}
export function normalize(
  m: Message,
  profiles: Map<string, Sender>,
  wabaId: string,
  phoneNumberId: string,
) {
  const sender = m.from_user_id ?? m.from
  if (!sender) return null
  const profile = profiles.get(sender) ?? (m.from ? profiles.get(m.from) : undefined)
  const type = m.type
  const attachment =
    type === 'image' || type === 'document' || type === 'video' || type === 'audio' || type === 'sticker'
      ? m[type]
      : undefined
  const interactive = type === 'interactive' ? m.interactive : undefined
  const button = type === 'button' ? quickReply.safeParse(m.button).data : undefined
  const action =
    interactive?.type === 'button_reply'
      ? interactive.button_reply
      : interactive?.type === 'list_reply'
        ? interactive.list_reply
        : button
          ? { id: button.payload, title: button.text }
          : undefined
  const kind = interactive?.nfm_reply
    ? 'flow'
    : attachment
      ? type === 'audio' && attachment.voice
        ? 'voice'
        : type
      : type === 'text' && m.text
        ? 'text'
        : type === 'contacts' && m.contacts
          ? 'contacts'
          : type === 'location' && m.location
            ? 'location'
            : action
              ? (interactive?.type ?? 'button_reply')
              : 'unknown'
  return {
    wabaId,
    phoneNumberId,
    sender: m.from_user_id ?? profile?.user_id ?? sender,
    phoneNumber: m.from,
    whatsappId: m.from ?? profile?.wa_id,
    userId: m.from_user_id ?? profile?.user_id,
    displayName: profile?.profile?.name,
    messageId: m.id,
    providerType: type,
    kind,
    timestamp: new Date(Number(m.timestamp) * 1000),
    text: kind === 'text' ? m.text?.body : undefined,
    media: attachment
      ? {
          id: attachment.id,
          mimeType: attachment.mime_type,
          caption: attachment.caption,
          filename: attachment.filename,
          voice: attachment.voice,
        }
      : undefined,
    reply: action,
    flow: interactive?.nfm_reply?.response_json,
    context: m.context,
    location: m.location,
    contacts: m.contacts,
  }
}
export type Incoming = NonNullable<ReturnType<typeof normalize>>
export type Status = z.output<typeof status>
