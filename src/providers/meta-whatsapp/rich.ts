export type Choice = {
  id: string
  title: string
  image?: string | undefined
  description?: string | undefined
}
export type Rich = {
  logoKey?: string
  afterFinal?: string
  finalPhoto?: boolean
  libraryDigest?: string
  choices: Choice[]
  image?: string | undefined
  carousel?: boolean | undefined
  flow?: { id: string; token: string } | undefined
  download?: boolean | undefined
  imageFallback?: string
  hi?: boolean | undefined
}
const header = (link: string) => ({ type: 'image', image: { link } })
const button = ({ id, title }: Choice) => ({ type: 'reply', reply: { id, title } })
export function sendInteractiveCarousel(text: string, cards: Choice[], hi = false) {
  if (cards.length < 2 || cards.length > 10 || cards.some((c) => !c.image || !c.id || c.id.length > 128))
    throw Error('Invalid carousel')
  return {
    type: 'interactive',
    interactive: {
      type: 'carousel',
      body: { text },
      action: {
        cards: cards.map((c, card_index) => ({
          card_index,
          // The card and the nested quick reply use different types.
          type: 'cta_url',
          header: header(c.image!),
          body: { text: [c.title, c.description].filter(Boolean).join(' · ').slice(0, 150) },
          action: {
            buttons: [{ type: 'quick_reply', quick_reply: { id: c.id, title: hi ? 'चुनें' : 'Select' } }],
          },
        })),
      },
    },
  }
}
export async function render(
  text: string,
  r: Rich,
  sign: (key: string, layout?: 'carousel') => Promise<string | undefined>,
  fallback = false,
) {
  const { flow, hi } = r
  let choices: Choice[]
  if (flow && !fallback)
    return {
      type: 'interactive',
      interactive: {
        type: 'flow',
        body: { text },
        action: {
          name: 'flow',
          parameters: {
            flow_message_version: '3',
            flow_id: flow.id,
            flow_token: flow.token,
            flow_cta: hi ? 'विवरण' : 'Add details',
            flow_action: 'navigate',
            flow_action_payload: { screen: 'DETAILS' },
          },
        },
      },
    }
  if (r.carousel && !fallback) {
    choices = r.choices.filter((x) => x.image)
    const cards = await Promise.all(
      choices.map(async (c) => ({ ...c, image: c.image ? await sign(c.image, 'carousel') : undefined })),
    )
    if (cards.every((c) => c.image)) return sendInteractiveCarousel(text, cards, hi)
  }
  if (r.carousel) r = cardFallback(r)
  choices = r.choices
  const link = r.image ? await sign(r.image) : undefined
  if (r.finalPhoto && !link) throw Error('Final image unavailable')
  if (r.image && !link && r.download)
    return {
      type: 'text',
      text: { body: hi ? 'नमूना उपलब्ध नहीं है। Menu लिखें।' : 'Sample unavailable. Type Menu.' },
    }
  if (r.image && !link && r.imageFallback) text = r.imageFallback
  if (link && r.download) text += '\n' + link
  if (!choices.length)
    return link
      ? { type: 'image', image: { link, caption: text } }
      : { type: 'text', text: { body: text } }
  if (choices.length <= 3 && choices.every((c) => c.title.length <= 20))
    return {
      type: 'interactive',
      interactive: {
        type: 'button',
        ...(link ? { header: header(link) } : {}),
        body: { text },
        action: { buttons: choices.map(button) },
      },
    }
  return {
    type: 'interactive',
    interactive: {
      type: 'list',
      body: { text },
      action: {
        button: hi ? 'विकल्प' : 'Choose',
        sections: [
          {
            rows: choices.map(({ id, title, description }) => ({
              id,
              title,
              description: description?.slice(0, 72),
            })),
          },
        ],
      },
    },
  }
}

export function cardFallback(r: Rich): Rich {
  const first = r.choices.find((x) => x.image)
  const next = r.choices.find((x) => x.id.endsWith(':next'))
  return {
    ...r,
    carousel: false,
    image: first?.image,
    choices: next && first ? [first, next] : r.choices,
  }
}
