import type { Profile } from '../contacts/profile.js'
import type { Choice, Rich } from '../../providers/meta-whatsapp/rich.js'
import type { Incoming } from '../../providers/meta-whatsapp/payload.js'
import type {
  catalogueRepo,
  Conversation,
  Draft,
  Item,
  Option,
  Selection,
} from '../../database/repositories/catalogue.js'
import type { photosRepo } from '../../database/repositories/photos.js'
import { offers, price, welcome, trial } from './plans.js'
import { validSelection } from './library.js'

type Wallet = ReturnType<typeof photosRepo>
// Injected by the local simulator only. Never selected by incoming text, metadata or tenant settings.
export type Lab = {
  garment: string
  payment: 'pending' | 'failed' | 'verified'
  fail: boolean
  changes?: Partial<Selection>
}
type Context = {
  wallet: Wallet
  balance: Awaited<ReturnType<Wallet['open']>>
  state: Conversation
  c: Profile
  screen: string
  say: (screen: string, body: string, choices?: Choice[], extra?: Partial<Rich>) => Promise<void>
  library: Option[]
  lab: Lab | undefined
  repo: ReturnType<typeof catalogueRepo>
  menu: Choice
  canCreate: boolean
  input: string
  command: string
  media: Incoming['media']
  draft: () => Draft | undefined
  setDraft: (d: Draft) => Promise<void>
  demoImage: string | undefined
  tenant: string
  live: boolean
  payments: boolean
  deliver: (id: string, key: string, logo?: string) => Promise<string | undefined>
}
const choice = (id: string, title: string) => ({ id, title })
const pricing = choice('pricing', 'View Pricing'),
  back = choice('return', 'Back'),
  again = choice('another', 'Create Another Photo'),
  same = choice('same', 'Use Same Garment'),
  upload = choice('newGarment', 'Upload New Garment'),
  credit = choice('balance', 'View Credit Balance'),
  recharge = choice('pricing', 'Recharge'),
  approve = choice('approvePhoto', 'Approve Photo'),
  older = choice('versions', 'Previous Versions')
export function previewMessage(
  left: number,
  total: number,
  v: { version: number; object_key: string },
  count: number,
) {
  return {
    body:
      '✨ Photo preview · Version ' +
      v.version +
      '\n' +
      left +
      (left === 1 ? ' revision' : ' revisions') +
      ' remaining for this photo.',
    choices: [
      approve,
      ...(left ? [choice('changes', 'Request Changes')] : [total ? again : pricing]),
      ...(count > 1 ? [older] : []),
    ],
    extra: { image: v.object_key },
  }
}
export function photoFlow(ctx: Context) {
  const {
    wallet,
    balance,
    state,
    c,
    screen,
    say,
    library,
    lab,
    menu,
    command,
    media,
    draft,
    setDraft,
    repo,
  } = ctx
  const name = (c.customer_name?.trim() || c.whatsapp_profile_name?.trim() || 'there')
    .replace(/[\r\n*_~]/g, ' ')
    .slice(0, 80)
  const total = balance.free + balance.paid
  const available = offers()
  const sample = ctx.demoImage ? [choice('beforeAfter', 'View Before & After')] : []
  const startButton = choice('try', balance.free ? 'Try for Free' : 'Create Catalogue')
  const balanceText = () => balance.free + ' free · ' + balance.paid + ' paid photo credits available'
  const view = async (prompt: Conversation['prompt']) => {
    if (!prompt) return home()
    state.page = prompt.page
    return say(prompt.screen, prompt.body, prompt.choices, prompt.extra)
  }
  async function home(): Promise<void> {
    const hello = '👋 Welcome back, ' + name + '!\n\n'
    if (!state.started && balance.free === trial.credits && !balance.paid && !state.order)
      return say('welcome', welcome(name), [...(ctx.canCreate ? [startButton] : []), ...sample, pricing])
    const active = (await wallet.list()).find((x) =>
      ['preview', 'approved', 'generating'].includes(x.status),
    )
    if (active) {
      state.currentPhoto = active.id
      return showPhoto()
    }
    if (draft())
      return say('offer', hello + 'Continue your unfinished photoshoot?', [
        choice('resume', 'Continue Photoshoot'),
        choice('new', 'Start New'),
        menu,
      ])
    if (state.order) {
      const o = await wallet.getOrder(state.order)
      if (o && o.status !== 'verified') return orderSummary(o)
    }
    if (!total)
      return say('empty', hello + 'You have used all your photo credits.', [
        choice('pricing', 'View Packages'),
        choice('buy-single', 'Buy Single Photo'),
        ...sample,
      ])
    return say('dashboard', hello + balanceText(), [
      ...(ctx.canCreate ? [choice('try', balance.free ? 'Create Free Photo' : 'Create Catalogue')] : []),
      ...(balance.free
        ? [...sample, pricing]
        : [choice('myPhotos', 'My Photos'), choice('account', 'My Account')]),
    ])
  }
  function packages(message = '') {
    if (!state.interrupted && state.prompt) state.interrupted = state.prompt
    return say(
      'pricing',
      message +
        '*Whollio Catalogue Packages*\n\n' +
        available
          .map(
            (p) =>
              p.name +
              ' · ' +
              price(p) +
              '\n' +
              p.credits +
              ' photo credits · ' +
              p.revisions +
              ' revisions per photo',
          )
          .join('\n\n'),
      [...available.map((p) => choice('buy-' + p.id, p.name)), back],
    )
  }
  async function orderSummary(o: {
    link_url?: string | null
    id: string
    offer: ReturnType<typeof offers>[number]
    status: string
  }) {
    const p = o.offer
    return say(
      'checkout',
      '*' +
        p.name +
        '*\n' +
        p.credits +
        ' photo credits\n' +
        p.revisions +
        ' revisions per photo\nTotal payable ' +
        price(p) +
        '\n' +
        (lab
          ? 'Simulated payment link https://example.invalid/' + o.id + '\nPayment ' + o.status
          : !ctx.payments
            ? 'Payments are currently unavailable.'
            : o.status === 'failed'
              ? 'Payment was not completed.'
              : (o.link_url ?? 'Preparing payment link…')),
      [
        ...(ctx.payments && o.status === 'failed'
          ? [choice('buy-' + p.id, 'Retry Payment')]
          : lab || ctx.payments
            ? [choice('checkPayment', o.status === 'failed' ? 'Retry Payment' : 'Check Status')]
            : []),
        choice('pricing', 'Change Package'),
        back,
      ],
    )
  }
  const current = () => (state.currentPhoto ? wallet.photo(state.currentPhoto) : undefined)
  async function branding() {
    const logo = await wallet.logo()
    return say('brandPhoto', 'Would you like to include your company logo?', [
      ...(logo ? [choice('reuseLogo', 'Use Saved Logo')] : []),
      choice('addLogo', 'Upload Logo'),
      choice('plain', 'No Logo'),
    ])
  }
  async function showPhoto(): Promise<void> {
    const p = await current()
    if (!p || p.status === 'failed')
      return say('failed', 'Generation failed. Your photo credit is available again.', [again, menu])
    if (p.status === 'generating')
      return say('working', 'Your photo is being prepared.', [
        choice('previewPhoto', 'Check Status'),
        menu,
      ])
    if (p.status === 'approved') {
      if (p.final_key) return say('hold', 'Your delivery is being checked.', [menu])
      if (draft()?.selection.group === 0)
        return say('logoPhoto', 'Continue with your uploaded logo.', [choice('logoReady', 'Continue')])
      return branding()
    }
    if (p.status === 'delivered')
      return say('finished', 'Your approved photo', [again, menu], { image: p.final_key ?? undefined })
    const versions = await wallet.versions(p.id)
    const v = versions.find((x) => x.id === state.chosenVersion) ?? versions[0]!
    state.chosenVersion = v.id
    const left = p.revision_limit - p.used
    const prompt = previewMessage(left, total, v, versions.length)
    return say('previewPhoto', prompt.body, prompt.choices, prompt.extra)
  }
  async function mock(id: string, attempt: string, s: Selection) {
    if (!lab) return
    const next = { ...s, ...lab.changes }
    await wallet.settle(
      id,
      attempt,
      lab.fail || !validSelection(next, library)
        ? undefined
        : {
            key: [ctx.tenant, 'customers', c.id, 'photos', id, attempt + '.jpg'].join('/'),
            preferences: next,
          },
    )
  }
  async function finish(logo?: string) {
    const p = await current()
    if (!p || p.status !== 'approved' || p.final_key)
      return say('hold', 'Your delivery is being checked.', [menu])
    const v = (await wallet.versions(p.id)).find((x) => x.id === p.approved_version)!
    const job = await ctx.deliver(p.id, v.object_key, logo)
    if (!job) return say('hold', 'Please try delivery again.', [menu])
    await wallet.delivery(p.id, job, logo ? v.object_key.replace('.jpg', '-branded.jpg') : v.object_key)
    const pending = (await wallet.list()).filter(
      (x) => x.id !== p.id && ['generating', 'preview'].includes(x.status),
    )
    if (pending.length)
      return say('nextPhoto', 'Your next photo is available for review.', [choice('menu', 'Continue')])
    if (!p.free) return say('paidDone', balanceText(), [again, same, upload, credit, recharge])
    if (balance.free)
      return say('firstDone', 'Your final photo is ready! You still have one free photo remaining.', [
        choice('another', 'Create Second Free Photo'),
        pricing,
        choice('finish', 'Finish for Now'),
      ])
    return say(
      'trialDone',
      'You have completed your free trial! Want to create more professional catalogue photos? All paid photos include up to three regenerations.',
      [choice('pricing', 'View Packages'), choice('buy-single', 'Buy Single Photo')],
    )
  }
  async function before(action: string): Promise<string | null> {
    if (['pricing', 'view pricing', 'prices'].includes(command) || action === 'pricing') {
      await packages()
      return null
    }
    if (action === 'return' || (action === 'back' && ['pricing', 'checkout'].includes(screen))) {
      const prompt = state.interrupted
      delete state.interrupted
      await view(prompt)
      return null
    }
    if (action.startsWith('buy-')) {
      const offer = available.find((x) => x.id === action.slice(4))
      if (!offer) {
        await packages()
        return null
      }
      if (!lab && !ctx.payments) {
        await orderSummary({ id: '', offer, status: 'pending' })
        return null
      }
      const previous = state.order ? await wallet.getOrder(state.order) : undefined
      const o =
        previous?.status === 'pending' &&
        previous.offer.id === offer.id &&
        previous.offer.paise === offer.paise
          ? previous
          : await wallet.order(offer, !lab)
      state.order = o.id
      await orderSummary(o)
      return null
    }
    if (action === 'checkPayment' && !lab && state.order) {
      const o = await wallet.getOrder(state.order)
      if (o && o.status !== 'verified') await orderSummary(o)
      else await home()
      return null
    }
    if (action === 'checkPayment' && lab && state.order) {
      const o = await wallet.getOrder(state.order)
      if (o) {
        const paid = await wallet.payment({
          id: o.id + lab.payment,
          order: o.id,
          payment: o.id,
          paise: o.offer.paise,
          currency: 'INR',
          status: lab.payment,
        })
        if (paid || o.status === 'verified') {
          delete state.order
          Object.assign(balance, await wallet.open())
          const prior = state.interrupted
          delete state.interrupted
          if (prior && draft()) await view(prior)
          else await say('paid', balanceText(), [choice('try', 'Create Catalogue'), menu])
        } else await orderSummary({ ...o, status: lab.payment })
      }
      return null
    }
    if (action === 'beforeAfter' && ctx.demoImage) {
      await say('demoPhoto', 'Before & After · AI illustration', [startButton, menu], {
        image: ctx.demoImage,
      })
      return null
    }
    if (action === 'finish') {
      await say('finished', 'Your unused free photo is saved.', [menu])
      return null
    }
    if (action === 'balance' || action === 'account') {
      await say('balance', balanceText(), [pricing, choice('more', 'More Options'), menu])
      return null
    }
    if (action === 'myPhotos') {
      const rows = (await wallet.list()).slice(0, 9)
      await say('myPhotos', 'My Photos', [
        ...rows.map((x, i) => choice('photo-' + x.id, 'Photo ' + (i + 1) + ' · ' + x.status)),
        menu,
      ])
      return null
    }
    if (action.startsWith('photo-')) {
      state.currentPhoto = action.slice(6)
      delete state.chosenVersion
      await showPhoto()
      return null
    }
    if (
      action === 'menu' ||
      (!media && !action && (!state.screen || ['hi', 'hello', 'hey', 'start', 'नमस्ते'].includes(command)))
    ) {
      await home()
      return null
    }
    const d = draft()
    if (action === 'another') {
      if (!total) await packages()
      else
        await say('garmentChoice', 'Which garment would you like to use?', [
          choice('same', 'Same Garment'),
          upload,
        ])
      return null
    }
    if (media && !state.started && !d && total && (balance.paid || balance.free < trial.credits))
      state.started = true
    if (['try', 'newGarment', 'same', 'sameSettings', 'customiseAgain'].includes(action)) {
      if (!total) {
        await packages()
        return null
      }
      if (!ctx.canCreate) {
        await home()
        return null
      }
      state.started = true
      if (action === 'same') {
        await say('reuseSettings', 'Choose photoshoot settings', [
          choice('sameSettings', 'Use Same Settings'),
          choice('customiseAgain', 'Customise Photoshoot'),
        ])
        return null
      }
      if (action === 'sameSettings' || action === 'customiseAgain') {
        const p = await current()
        if (!p || d) {
          await home()
          return null
        }
        const group = p.preferences.group ?? 1
        const details = p.preferences.details?.[group]
        const settings: Selection = {
          ...(action === 'sameSettings' ? p.preferences : {}),
          group: 1,
          details: details ? { '1': details } : {},
        }
        const copy = await repo.create('reuse', settings)
        await wallet.copy(p.draft_id, copy.id, group)
        await setDraft(copy)
        return action === 'sameSettings' && validSelection(settings, library) ? 'summary' : 'style'
      }
      if (!d) await setDraft(await repo.create('pending', {}))
      return 'upload'
    }
    if (action === 'resume' && d?.mode === 'pending') return 'upload'
    if (action === 'confirmGarment' && d) {
      d.mode = 'reuse'
      return 'style'
    }
    if (action === 'recommended' && d) {
      const style = library.find((x) => x.id === d.selection.style)
      const pose = style?.config.poses?.[0]
      if (!pose) return 'style'
      delete d.selection.package
      Object.assign(d.selection, { poses: [pose], count: 1 })
      return 'summary'
    }
    if (action === 'advanced' && d) {
      d.mode = 'custom'
      return 'character'
    }
    if (action === 'previewPhoto') {
      await showPhoto()
      return null
    }
    const p = await current()
    if (p && action === 'versions') {
      await say(
        'versions',
        'Choose a successful preview',
        (await wallet.versions(p.id)).map((x) => choice('version-' + x.id, 'Version ' + x.version)),
      )
      return null
    }
    if (action.startsWith('version-')) {
      state.chosenVersion = action.slice(8)
      await showPhoto()
      return null
    }
    if (p && action === 'approvePhoto' && state.chosenVersion) {
      if (await wallet.approve(p.id, state.chosenVersion)) await branding()
      else await showPhoto()
      return null
    }
    if (p && action === 'changes') {
      if (p.used >= p.revision_limit) await showPhoto()
      else
        await say(
          'instructions',
          'What would you like to change? Your other settings will stay the same.',
          [choice('previewPhoto', 'Back')],
        )
      return null
    }
    if (p && screen === 'instructions' && !action && ctx.input) {
      if (!lab && !ctx.live) {
        await say('offline', 'Generation is unavailable. Your allowance is unchanged.', [menu])
        return null
      }
      const attempt = await wallet.revise(p.id, ctx.input)
      if (attempt) {
        delete state.chosenVersion
        await mock(p.id, attempt, p.preferences)
      }
      await showPhoto()
      return null
    }
    if (p?.status === 'approved') {
      if (action === 'plain') {
        await finish()
        return null
      }
      if (action === 'reuseLogo') {
        const logo = await wallet.logo()
        if (logo) await finish(logo.object_key)
        else await branding()
        return null
      }
      if (action === 'addLogo') {
        await say('logoPhoto', 'Send your company logo as a PNG or JPEG.', [choice('plain', 'No Logo')])
        return null
      }
      if (screen === 'logoPhoto' && media?.id) {
        const holder = d ?? (await repo.create('pending', { group: 0 }))
        if (d && d.selection.group !== 0) {
          await home()
          return null
        }
        await repo.receive(holder, media.id, media.filename)
        await setDraft(holder)
        await say('logoPhoto', 'Logo received. Tap Continue once it has been saved.', [
          choice('logoReady', 'Continue'),
        ])
        return null
      }
      if (action === 'logoReady' && d?.selection.group === 0) {
        const item = (await repo.items(d.id)).at(-1)
        const logo = item && (await wallet.logo(item.id))
        if (!logo) {
          await say('logoPhoto', 'If your upload failed, send a new logo.', [
            choice('logoReady', 'Check Again'),
          ])
          return null
        }
        d.status = 'completed'
        await finish(logo.object_key)
        return null
      }
    }
    if (!action && media && !d && !total) {
      await packages()
      return null
    }
    return action
  }
  return {
    before,
    home,
    showPhoto,
    async analyse(d: Draft, garments: Item[]) {
      if (!lab && ctx.live && process.env.CATALOGUE_ANALYSIS_ENABLED === 'true') {
        d.step = 'analyse'
        return say('analysing', 'Checking your garment photos…', [choice('details', 'Edit Details')])
      }
      state.garment = lab?.garment ?? d.selection.details?.['1'] ?? 'Garment'
      const details = d.selection.details?.['1']
      return say(
        'confirmGarment',
        [
          state.garment,
          details !== state.garment ? details : '',
          'Confirm your garment and optional design number.',
        ]
          .filter(Boolean)
          .join('\n'),
        [
          choice('confirmGarment', 'Confirm'),
          choice('details', 'Edit Details'),
          choice('mode', 'More Options'),
        ],
        { image: garments[0]?.object_key ?? undefined },
      )
    },
    settings(d: Draft) {
      d.step = 'style'
      return say('settings', 'Choose your photoshoot settings.', [
        choice('recommended', 'Recommended'),
        choice('advanced', 'Customise Photoshoot'),
      ])
    },
    cost(s: Selection, n: number) {
      return (s.count ?? 1) * n + ' photo credit(s) · ' + balanceText()
    },
    async start(d: Draft, groups: Set<number>) {
      if (!lab && !ctx.live) {
        await say('offline', 'Photo generation is currently unavailable. Your credits are unchanged.', [
          menu,
        ])
        return false
      }
      const s = d.selection
      const selections = [...groups].flatMap((group) =>
        Array.from({ length: s.count ?? 1 }, (_, i) => ({
          ...s,
          group,
          count: 1,
          poses: [s.poses![i % s.poses!.length]!],
        })),
      )
      const jobs = await wallet.reserve(d.id, selections)
      if (!jobs.length) {
        await packages('This request needs ' + selections.length + ' photo credits.\n')
        return false
      }
      state.currentPhoto = jobs[0]!.id
      delete state.chosenVersion
      for (const [i, job] of jobs.entries()) await mock(job.id, job.attempt, selections[i]!)
      return true
    },
  }
}
