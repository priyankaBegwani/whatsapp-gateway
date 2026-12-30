import { z } from 'zod'

const pack = z.strictObject({
  id: z.string().regex(/^[a-z]+$/),
  name: z.string().max(24),
  paise: z.number().int().positive(),
  credits: z.number().int().positive(),
  revisions: z.number().int().nonnegative().max(3).default(3),
  active: z.boolean().default(true),
  validityDays: z.number().int().positive().optional(),
  promotion: z
    .strictObject({
      paise: z.number().int().positive(),
      from: z.iso.datetime(),
      until: z.iso.datetime(),
    })
    .optional(),
})
export type Pack = z.infer<typeof pack>
export const trial = { credits: 2, revisions: 1 }
const plans = z.array(pack).parse([
  { id: 'single', name: 'Single Photo', paise: 4900, credits: 1 },
  { id: 'starter', name: 'Starter', paise: 39900, credits: 10 },
  { id: 'business', name: 'Business', paise: 149900, credits: 50 },
  { id: 'wholesale', name: 'Wholesale', paise: 249900, credits: 100 },
])
export function offers(now = Date.now(), source = plans) {
  return source
    .filter((p) => p.active)
    .map((p) => {
      const promo = p.promotion
      return promo && Date.parse(promo.from) <= now && now < Date.parse(promo.until)
        ? { ...p, paise: promo.paise }
        : p
    })
}
export const price = (p: Pack) => '₹' + (p.paise / 100).toLocaleString('en-IN')
export function welcome(name: string) {
  return (
    '👋 Hi ' +
    name +
    ', welcome to Whollio!\n\nTurn ordinary garment photos into professional AI catalogue photos.\n\n🎁 *Your first ' +
    trial.credits +
    ' photos are FREE!*\n\n✓ One free revision per photo\n✓ Add your company logo\n✓ Get your final photos on WhatsApp\n\nNo registration or payment required.'
  )
}
