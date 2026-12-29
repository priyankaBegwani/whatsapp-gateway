import { createHmac } from 'node:crypto'
export const testSecret = 'synthetic-secret-only'
export const sign = (bytes: string, secret = testSecret) =>
  'sha256=' + createHmac('sha256', secret).update(bytes).digest('hex')
export const sample = (phone = '2001', waba = '1001') => {
  const from = '15550100000',
    timestamp = '1760000000'
  const msg = (id: string, type: string, data: unknown) => ({
    from,
    id: 'wamid.' + id,
    timestamp,
    type,
    [type]: data,
  })
  const media = { id: '123456', mime_type: 'image/jpeg', caption: 'Synthetic sample' }
  const messages = [
    {
      ...msg('one', 'text', { body: 'Synthetic message' }),
      context: { id: 'wamid.previous', from },
      tenant_id: 'spoof',
    },
    msg('two', 'image', media),
    msg('three', 'audio', { ...media, mime_type: 'audio/ogg', voice: true }),
    msg('four', 'interactive', {
      type: 'button_reply',
      button_reply: { id: 'choice', title: 'Choose' },
    }),
    msg('five', 'interactive', {
      type: 'list_reply',
      list_reply: { id: 'row', title: 'Pick', description: 'Details' },
    }),
    msg('six', 'location', { latitude: 1.2, longitude: -2.4 }),
    msg('seven', 'contacts', [{ name: { formatted_name: 'Example' } }]),
    msg('eight', 'document', { ...media, mime_type: 'application/pdf', filename: 'test.pdf' }),
    msg('nine', 'video', { ...media, mime_type: 'video/mp4' }),
    msg('ten', 'sticker', { ...media, mime_type: 'image/webp' }),
    msg('eleven', 'audio', { id: '789', mime_type: 'audio/aac' }),
    msg('twelve', 'future_type', { v: 1 }),
    {
      from_user_id: 'US.12345',
      id: 'wamid.bsuid',
      type: 'text',
      text: { body: 'User ID only' },
      timestamp,
    },
  ]
  const metadata = { phone_number_id: phone, display_phone_number: '15550109999' }
  const statuses = ['read', 'delivered', 'sent', 'failed'].map((status, i) => ({
    id: 'wamid.outbound',
    status,
    timestamp: String(1760000100 - i),
    ...(status === 'failed'
      ? { errors: [{ code: 131000, title: 'Test failure' }] }
      : { recipient_id: from }),
  }))
  const base = { messaging_product: 'whatsapp', metadata }
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: waba,
        changes: [
          {
            field: 'messages',
            value: {
              ...base,
              contacts: [
                { wa_id: from, profile: { name: 'Example' } },
                { user_id: 'US.12345', profile: { name: 'Alias' } },
              ],
              messages,
            },
          },
          { field: 'messages', value: { ...base, statuses } },
        ],
      },
    ],
  }
}
