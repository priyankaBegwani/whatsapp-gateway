import { expect, it } from 'vitest'
import { envelope, normalize } from '../../src/providers/meta-whatsapp/payload.js'

function receive(fields: Record<string, unknown>) {
  const messages = [{ id: 'msg', timestamp: '1700000000', from: '123', ...fields }]
  const parsed = envelope.parse({
    object: 'whatsapp_business_account',
    entry: [{ id: 'account', changes: [{ field: 'messages', value: { messages } }] }],
  })
  return normalize(parsed.entry[0]!.changes[0]!.messages![0]!, new Map(), 'account', 'phone')
}

it.each(['pick-luxury', 'pick-classic', 'pick-vivek'])(
  'keeps the full carousel token for %s',
  (choice) => {
    const id = 'screen-token:' + choice
    const reply = { id, title: 'Select' }
    expect(receive({ type: 'button', button: { payload: id, text: 'Select' } })).toMatchObject({
      providerType: 'button',
      kind: 'button_reply',
      reply,
    })
    expect(
      receive({ type: 'interactive', interactive: { type: 'button_reply', button_reply: reply } })
        ?.reply,
    ).toEqual(reply)
  },
)

it('never treats a label or malformed payload as a selection', () => {
  for (const payload of [undefined, '', 123, 'a'.repeat(513)]) {
    expect(receive({ type: 'button', button: { payload, text: 'Select' } })?.reply).toBeUndefined()
  }
  expect(receive({ type: 'text', text: { body: 'Select' } })?.reply).toBeUndefined()
})
