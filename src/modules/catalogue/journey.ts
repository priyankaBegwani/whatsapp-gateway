import { razorpayConfig } from '../../providers/razorpay.js'
import { generationConfig } from '../../providers/catalogue-api.js'
import { photosRepo } from '../../database/repositories/photos.js'
import { photoFlow, type Lab } from './photo-flow.js'
import { availableLibrary, libraryDigest, validSelection } from './library.js'
import { commands, prompts, selectOption } from './choices.js'
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Tx } from '../../database/client.js'
import type { Account } from '../../database/repositories/accounts.js'
import { catalogueRepo, type Selection, type Option } from '../../database/repositories/catalogue.js'
import { enqueue } from '../../database/repositories/outbound.js'
import type { Incoming } from '../../providers/meta-whatsapp/payload.js'
import type { Choice, Rich } from '../../providers/meta-whatsapp/rich.js'
import type { Profile } from '../contacts/profile.js'
import type { Recipient } from '../messages/messaging.js'
import type { Workflow } from '../onboarding/config.js'
import { valid } from '../onboarding/workflow.js'

const form = z.object({
  flow_token: z.string(),
  category: z.string().max(40).optional(),
  design: z.string().max(40).optional(),
  colour: z.string().max(40).optional(),
  description: z.string().max(120).optional(),
})
function styleOnly(s: Selection) {
  const copy = { ...s }
  delete copy.group
  delete copy.details
  delete copy.sample
  return copy
}
export async function journey(
  tx: Tx,
  a: Account,
  c: Profile,
  m: Incoming,
  target: Recipient,
  f: NonNullable<Workflow['catalogue']>,
  fresh = false,
  lab?: Lab,
) {
  const repo = catalogueRepo(tx, a, c.id)
  const loaded = await repo.load()
  const { profile: p, history } = loaded
  let d = loaded.draft
  const state = p.conversation
  const wallet = f.photoWorkflow ? photosRepo(tx, a, c) : undefined
  const balance = await wallet?.open()
  const input = fresh ? '' : (m.text?.trim() ?? '')
  const command = input.toLowerCase()
  if (
    !wallet &&
    state.paused &&
    !['resume', 'जारी'].includes(command) &&
    m.reply?.id !== state.token + ':resume'
  )
    return
  state.paused = false
  const library = availableLibrary(loaded.options)
  const last = history.find((item) => !item.demo && item.status === 'confirmed')
  const saved = p.preferences.style ? p.preferences : last ? styleOnly(last.selection) : undefined
  const preferred = saved && validSelection(saved, library) ? saved : undefined
  const by = (kind: string) => library.filter((o) => o.kind === kind)
  const find = (id?: string) => library.find((o) => o.id === id)
  const demoImage = f.demo ? by('gallery').find((o) => o.id === 'pair')?.assets.preview : undefined
  const samples = f.demo ? by('sample') : []
  const gallery = f.gallery
    ? library.filter((o) => ['style', 'gallery', 'character'].includes(o.kind) && o.assets.preview)
    : []
  const showSamples = !!(gallery.length || samples.length)
  const packages = by('package').length > 0 && find('wholesale')?.kind === 'output'
  const quick = f.quick && packages && find('classic')?.kind === 'style'
  const preset = f.preset && packages && by('style').length > 0
  const custom = f.custom && by('style').length > 0 && by('output').length > 0 && by('pose').length > 0
  const canCreate = quick || preset || custom
  let photos = d ? await repo.items(d.id) : []
  const screen = state.screen ?? 'menu'
  const stamp = () =>
    createHash('sha256')
      .update(JSON.stringify([d?.status === 'draft' ? d.id : null, f, library]))
      .digest('hex')
  if (m.reply && screen === 'language' && state.stamp === stamp()) {
    const language = state.choices?.find((x) => state.token + ':' + x.id === m.reply?.id)?.id
    if (language === 'hi' || language === 'en') p.language = language
  }
  const hi = () => f.hindi && p.language === 'hi'
  const t = (en: string, h: string) => (hi() ? h : en)
  function b(id: string, en: string, h: string): Choice {
    const pair = f.labels[id]
    return { id, title: pair ? t(...pair) : t(en, h) }
  }
  const menu = b('menu', 'Main Menu', 'मुख्य मेन्यू'),
    resume = b('resume', 'Resume Request', 'जारी रखें'),
    cancel = b('cancel', 'Cancel', 'रद्द करें'),
    back = b('back', 'Back', 'वापस'),
    create = b('create', 'Create Catalogue', 'कैटलॉग बनाएं'),
    historyButton = b('history', 'My Catalogues', 'मेरे कैटलॉग'),
    sample = b('gallery', 'View Samples', 'नमूने देखें'),
    edit = b('edit', 'Edit', 'बदलें')
  const modes = () => [
    ...(quick ? [b('quick', 'Quick Catalogue', 'झटपट कैटलॉग')] : []),
    ...(preset ? [b('preset', 'Preset Photoshoot', 'तैयार स्टाइल')] : []),
    ...(custom ? [b('custom', 'Custom Photoshoot', 'अपनी पसंद')] : []),
  ]
  let prefix = ''
  let finalJob: string | undefined
  async function say(next: string, body: string, choices: Choice[] = [], extra: Partial<Rich> = {}) {
    // Receiving another photo must not invalidate the current upload buttons.
    const currentStamp = stamp()
    const token =
      next === 'upload' && screen === next && state.stamp === currentStamp && state.token
        ? state.token
        : randomUUID()
    choices = choices.filter(
      (x) => (canCreate || x.id !== 'create') && (showSamples || x.id !== 'gallery'),
    )
    if (!choices.length && !extra.flow) choices = [menu]
    Object.assign(state, { screen: next, token, choices, stamp: currentStamp })
    if (wallet) state.prompt = { screen: next, body, choices, extra, page: state.page ?? 0 }
    await repo.save(p, d)
    const rich: Rich = {
      ...extra,
      ...(finalJob ? { afterFinal: finalJob } : {}),
      libraryDigest: libraryDigest(library),
      hi: hi(),
      choices: choices.map((x) => ({ ...x, id: token + ':' + x.id })),
    }
    if (rich.flow) rich.flow.token = token
    await enqueue(
      tx,
      a,
      c.id,
      target,
      m.timestamp,
      'studio:' + m.messageId,
      (prefix + body).slice(0, 990),
      rich,
    )
  }
  function page(next: string, body: string, choices: Choice[], visual = false) {
    const native =
      visual &&
      f.carousel &&
      choices.length >= 2 &&
      choices.length <= 10 &&
      choices.every((x) => x.image)
    if (native && !state.page)
      return say(next, body, [...choices, b('next', 'Next', 'आगे')], { carousel: true })
    const single = visual && choices.some((x) => x.image)
    const limit = single ? 1 : 9
    const start = ((state.page ?? 0) * limit) % Math.max(1, choices.length)
    const rows = choices.slice(start, start + limit)
    if (choices.length > limit) rows.push(b('next', 'Next', 'आगे'))
    const row = rows[0]
    if (single && row)
      return say(next, body + '\n*' + row.title + '*\n' + (row.description ?? ''), [...rows, back], {
        image: row.image,
      })
    return say(next, body, rows)
  }
  const picker = (next: string, title: string, options: Option[]) =>
    page(
      next,
      title,
      options.map((o) => ({
        id: 'pick-' + o.id,
        title: o.title,
        description: o.description,
        image: o.assets.preview,
      })),
      true,
    )
  const greeting = t('Hello, ', 'नमस्ते ') + (c.customer_name ?? '') + '!'
  const home = () =>
    say('menu', greeting + '\n' + t('What would you like to do?', 'आप क्या करना चाहेंगे?'), [
      ...(canCreate ? [create] : []),
      ...(demoImage
        ? [b('showDemo', 'Show Demo', 'डेमो देखें')]
        : !fresh && f.history
          ? [historyButton]
          : showSamples
            ? [sample]
            : []),
      b('more', 'More Options', 'अन्य विकल्प'),
    ])
  const stale = () =>
    say(
      'stale',
      t('That choice has expired. Please continue here.', 'पुराना विकल्प समाप्त हुआ। यहाँ से जारी रखें।'),
      d ? [resume, menu] : [menu],
    )
  const uploading = screen === 'upload' && d && !d.demo && d.step === 'upload'
  let action = ''
  if (m.reply) {
    const selected = state.choices?.find((x) => state.token + ':' + x.id === m.reply?.id)
    if (!selected || state.stamp !== stamp()) {
      if (!uploading) return stale()
      // Refresh the current screen without executing a stale action.
      prefix =
        t(
          'That choice has expired. Your photos are unchanged.',
          'पुराना विकल्प समाप्त हुआ। आपकी फोटो नहीं बदली हैं।',
        ) + '\n\n'
      action = 'upload'
    } else action = selected.id
  }
  if (m.flow) {
    let data
    try {
      data = form.safeParse(JSON.parse(m.flow)).data
    } catch {
      return stale()
    }
    if (!data || screen !== 'form' || !d || data.flow_token !== state.token || state.stamp !== stamp())
      return stale()
    inputDetails([data.category, data.design, data.colour, data.description].filter(Boolean).join(' · '))
    action = 'upload'
  }
  function inputDetails(value: string) {
    if (!d) return
    const s = d.selection
    s.details = { ...s.details, [s.group ?? 1]: value }
  }
  if (Object.hasOwn(commands, command)) action = commands[command]!
  if (action === 'next') {
    state.page = (state.page ?? 0) + 1
    action = screen
  } else state.page = 0
  const media = ['image', 'document'].includes(m.kind)
  const flow =
    wallet && balance
      ? photoFlow({
          wallet,
          balance,
          state,
          c,
          screen,
          say,
          library,
          lab,
          repo,
          menu,
          canCreate,
          input,
          command,
          media: m.media,
          draft: () => d,
          setDraft: async (draft) => {
            d = draft
            photos = await repo.items(draft.id)
          },
          demoImage,
          tenant: a.tenantId,
          live: f.generation && !!generationConfig(),
          payments: f.payments && !!razorpayConfig(),
          deliver: async (id, key, logoKey) =>
            (finalJob = await enqueue(
              tx,
              a,
              c.id,
              target,
              m.timestamp,
              'photo-final:' + id + ':' + m.messageId,
              'Your approved catalogue photo',
              {
                image: key,
                choices: [],
                libraryDigest: libraryDigest(library),
                finalPhoto: true,
                ...(logoKey ? { logoKey } : {}),
              },
            )),
        })
      : undefined
  if (flow) {
    const result = await flow.before(action)
    if (result === null) return
    action = result
  }
  if (media && !fresh) {
    if (!m.media?.id || d?.demo || !canCreate)
      return say(
        'error',
        t('Please open a garment request and send a JPG or PNG.', 'अनुरोध खोलकर JPG या PNG भेजें।'),
        [menu],
      )
    if (!d) d = await repo.create('pending', {})
    const logo = screen === 'logo'
    const currentGroup = d.selection.group ?? 1
    if (logo) d.selection.group = 0
    const added = await repo.receive(d, m.media.id, m.media.filename)
    if (flow && added && !logo && m.media.caption?.trim())
      inputDetails(m.media.caption.trim().slice(0, 240))
    if (logo) d.selection.group = currentGroup
    photos = await repo.items(d.id)
    if (logo && added) d.selection.logo = photos.findLast((x) => x.group_no === 0)?.id ?? ''
    if (!added) prefix = t('Already received. ', 'पहले मिल चुका है। ')
    if (
      d.mode !== 'pending' &&
      !logo &&
      screen === 'upload' &&
      photos.filter((x) => x.group_no === currentGroup).length > 1 &&
      added &&
      Date.now() - (state.lastAck ?? 0) < 5000
    )
      return repo.save(p, d)
    state.lastAck = Date.now()
    if (flow && !state.started && !logo) return flow.home()
    action = logo ? 'branding' : !flow && d.mode === 'pending' ? 'mode' : 'upload'
  }
  if (!action && uploading) {
    const doneLabel = state.choices?.find((x) => x.id === 'done')?.title.toLowerCase()
    action =
      command &&
      (command === doneLabel ||
        ['done', 'done uploading', 'next', 'continue', 'हो गया', 'फोटो पूरी', 'आगे'].includes(command))
        ? 'done'
        : 'upload'
  }
  if (!action && ['hi', 'hello', 'hey', 'start', 'नमस्ते'].includes(command)) action = d ? 'offer' : 'menu'
  if (screen === 'form' && input && !action && input.length <= 240) {
    inputDetails(input)
    action = 'upload'
  }
  if (
    !action &&
    input &&
    ['name', 'company', 'details', 'notes', 'colours', 'dimensions', 'count'].includes(screen)
  ) {
    if (screen === 'name' || screen === 'company') {
      const value = valid(input, screen === 'company')
      if (!value) return say(screen, t('Please enter a valid name.', 'कृपया सही नाम लिखें।'), [back])
      await repo.rename(screen, value)
      if (screen === 'name') c.customer_name = value
      else c.company_name = value
      action = 'profile'
    } else if (d && input.length <= 240) {
      if (screen === 'details') {
        inputDetails(input)
        action = 'upload'
      } else if (screen === 'count') {
        if (!/^([1-9]|10)$/.test(input)) return say(screen, t('Enter 1 to 10.', '1 से 10 लिखें।'), [back])
        d.selection.count = Number(input)
        action = 'output'
      } else if (screen === 'notes') {
        d.selection.notes = input
        action = 'summary'
      } else if (screen === 'dimensions' || screen === 'colours') {
        d.selection[screen] = input
        action = 'branding'
      }
    }
  }
  if (!action) {
    if (fresh || !state.screen)
      return d ? say('offer', greeting, [resume, b('new', 'Start New', 'नया अनुरोध'), menu]) : home()
    return say('recover', t('Choose an option below.', 'नीचे से चुनें।'), d ? [resume, menu] : [menu])
  }
  if (action === 'back') {
    const prior: Record<string, string> = {
      more: 'menu',
      showDemo: 'menu',
      profile: 'more',
      language: 'profile',
      name: 'profile',
      company: 'profile',
      gallery: 'more',
      sample: 'gallery',
      history: 'menu',
      mode: 'menu',
      style: 'upload',
      character: 'upload',
      background: 'character',
      lighting: 'background',
      pose: 'lighting',
      count: 'pose',
      output: 'pose',
      branding: 'output',
      summary: 'edit',
      package: d?.mode === 'preset' ? 'style' : 'upload',
      dimensions: 'branding',
      colours: 'branding',
      logo: 'branding',
      details: 'upload',
      remove: 'upload',
      form: 'upload',
      upload: 'mode',
      edit: 'summary',
    }
    action = prior[screen] ?? (d ? 'resume' : 'menu')
    if (!d && ['style', 'upload', 'edit'].includes(action)) action = 'menu'
  }
  if (action === 'menu') return flow ? flow.home() : home()
  if (action === 'showDemo') {
    if (!demoImage) return stale()
    return say(
      'showDemo',
      t(
        '*Before & After*\n\nOn the left, a kurta on a hanger. On the right, the same style on a model.\n\nThis is a prerecorded AI example. No upload or payment needed.',
        '*पहले और बाद में*\n\nबाईं ओर हैंगर पर कुर्ता है। दाईं ओर उसी स्टाइल का कुर्ता मॉडल पर है।\n\nयह AI से बनाया गया डेमो है। फोटो भेजने या भुगतान करने की ज़रूरत नहीं है।',
      ),
      [d ? resume : create, ...(showSamples ? [sample] : []), menu],
      {
        image: demoImage,
        imageFallback: t(
          'The demo image is unavailable right now. Please try again shortly.',
          'डेमो की तस्वीर अभी उपलब्ध नहीं है। कृपया थोड़ी देर बाद फिर कोशिश करें।',
        ),
      },
    )
  }
  if (action === 'more')
    return say('more', t('Explore', 'अन्य विकल्प'), [
      ...(demoImage && f.history ? [historyButton] : []),
      ...(showSamples ? [sample] : []),
      b('profile', 'My Profile', 'मेरी प्रोफ़ाइल'),
      b('saved', 'My Saved Style', 'मेरी पसंद'),
      ...(f.pricing ? [b('pricing', 'Pricing Information', 'कीमत')] : []),
      b('help', 'Help and Support', 'सहायता'),
      menu,
    ])
  if (action === 'pricing' && f.pricing) return say('pricing', f.pricing, [back, menu])
  if (action === 'help')
    return say(
      'help',
      t(
        'Send clear photos of the full garment. Type Menu, Back, Cancel or Resume anytime.',
        'पूरे कपड़े की साफ़ फोटो भेजें। मेन्यू, वापस, रद्द या जारी लिखें।',
      ),
      [...(f.support ? [b('support', 'Contact support', 'संपर्क करें')] : []), ...(d ? [resume] : []), menu],
    )
  if (action === 'support' && f.support) {
    state.paused = true
    return say(
      'support',
      t('Contact ', 'संपर्क करें ') +
        f.support +
        t('. Replies paused. Type Resume to return.', '। जवाब रुके हैं। जारी लिखें।'),
      [resume],
    )
  }
  if (action === 'profile')
    return say('profile', [c.customer_name, c.company_name, p.language].join(' · '), [
      b('name', 'Change name', 'नाम बदलें'),
      b('company', 'Change company', 'कंपनी बदलें'),
      ...(f.hindi ? [b('language', 'Language', 'भाषा')] : []),
    ])
  if (action === 'name' || action === 'company')
    return say(action, t('Enter the new name.', 'नया नाम लिखें।'), [back])
  if (action === 'language')
    return say('language', t('Choose a language', 'भाषा चुनें'), [
      b('en', 'English', 'English'),
      b('hi', 'हिन्दी', 'हिन्दी'),
    ])
  if (action === 'hi' || action === 'en') {
    p.language = action
    return home()
  }
  if (action === 'history' && f.history && !history.some((x) => !x.demo || f.demo))
    return say('history', t('No requests yet.', 'अभी कोई अनुरोध नहीं।'), [menu])
  if (action === 'history' && f.history)
    return page(
      'history',
      t('My catalogues', 'मेरे कैटलॉग'),
      history
        .filter((x) => !x.demo || f.demo)
        .map((x) => ({
          id: 'open-' + x.id,
          title: x.label + ' · ' + x.status,
          description: (x.demo ? 'Demo · ' : '') + (x.mode || 'Photos') + ' · ' + x.id.slice(0, 6),
        })),
    )
  if (action.startsWith('open-')) {
    const item = history.find((x) => x.id === action.slice(5))
    if (!item) return stale()
    if (item.status === 'draft') action = 'resume'
    else if (item.demo && item.status === 'preview') {
      state.focus = item.id
      action = 'preview'
    } else return say('record', item.summary || t('Request cancelled.', 'अनुरोध रद्द।'), [back, menu])
  }
  if (action === 'gallery')
    return picker('gallery', t('Illustrative examples • Choose a look', 'उदाहरण • स्टाइल चुनें'), [
      ...samples,
      ...gallery,
    ])
  if (action.startsWith('pick-') && screen === 'gallery') {
    const o = find(action.slice(5))
    if (!o) return stale()
    if (o.kind !== 'sample')
      return say('example', t('Illustration · ', 'उदाहरण · ') + o.title, [sample, create, menu], {
        image: o.assets.preview,
      })
    if (d)
      return say('offer', t('Finish or cancel your draft first.', 'पहले पुराना अनुरोध पूरा या रद्द करें।'), [
        resume,
        cancel,
        menu,
      ])
    d = await repo.create('sample', {
      sample: o.id,
      style: o.config.style!,
      package: o.config.package!,
      output: o.config.output!,
    })
    action = 'summary'
  }
  if (action === 'preview' || action === 'approve' || action === 'changes') {
    const item = history.find((x) => x.id === state.focus && x.demo && x.status === 'preview')
    const example = samples.find((o) => o.id === item?.selection.sample)
    if (!item || !example) return stale()
    if (action === 'approve') {
      await repo.approve(item.id)
      return say(
        'complete',
        t('Demo approved and complete. No charge.', 'डेमो स्वीकृत और पूरा। कोई शुल्क नहीं।'),
        [menu],
      )
    }
    if (action === 'changes')
      return say(
        'changes',
        t(
          'This is a recording. Try another sample or plan your own request.',
          'यह पुराना नमूना है। दूसरा चुनें या अपना अनुरोध बनाएं।',
        ),
        [sample, create, menu],
      )
    return say(
      'preview',
      t('Prerecorded demo • Download within 15 minutes', 'पहले से तैयार डेमो • 15 मिनट में डाउनलोड करें'),
      [b('approve', 'Approve', 'स्वीकार'), b('changes', 'Request changes', 'बदलाव चाहिए'), menu],
      { image: example.assets.result, download: true },
    )
  }
  const label = (id?: string) => find(id)?.title ?? t('To be chosen', 'चुनना बाकी')
  function describe(s: Selection) {
    return [
      label(s.style),
      s.character ? label(s.character) : '',
      label(s.background),
      s.package ? label(s.package) : '',
      s.poses?.map(label).join(', '),
      s.count ? t(s.count + ' photos', s.count + ' फोटो') : '',
      label(s.output),
      s.brand,
      s.colours,
      s.dimensions,
      s.logo ? t('Logo', 'लोगो') : '',
      s.notes,
    ]
      .filter(Boolean)
      .join(' · ')
  }
  if (action === 'save') {
    const item = history.find((x) => x.id === state.focus && !x.demo && x.status === 'confirmed')
    if (!item) return stale()
    if (!validSelection(item.selection, library)) return stale()
    p.preferences = styleOnly(item.selection)
    return say('saved', t('Default style saved.', 'पसंद सहेजी गई।'), [create, menu])
  }
  if (action === 'clear')
    return say('clear', t('Remove your default style?', 'सहेजी हुई पसंद हटाएं?'), [
      b('clearYes', 'Remove default', 'हटाएं'),
      menu,
    ])
  if (action === 'clearYes') {
    p.preferences = {}
    return say('saved', t('Saved style cleared.', 'पसंद हटाई गई।'), [menu])
  }
  if (action === 'saved')
    return say(
      'saved',
      p.preferences.style
        ? describe(p.preferences)
        : t('Confirm a request to save your style.', 'अनुरोध के बाद पसंद सहेजें।'),
      [create, ...(p.preferences.style ? [b('clear', 'Clear style', 'पसंद हटाएं')] : []), menu],
    )
  if (action === 'offer' || (action === 'create' && d))
    return say('offer', greeting + ' ' + t('Continue your draft?', 'अधूरा अनुरोध जारी रखें?'), [
      resume,
      b('new', 'Start New', 'नया अनुरोध'),
      menu,
    ])
  if ((action === 'cancel' || action === 'new') && d)
    return say('cancel', t('Cancel this draft?', 'अनुरोध रद्द करें?'), [
      b(action === 'new' ? 'replace' : 'discard', 'Yes, cancel', 'हाँ, रद्द करें'),
      resume,
      menu,
    ])
  if (['replace', 'discard', 'switchSample'].includes(action) && d) {
    d.status = 'cancelled'
    await repo.save(p, d)
    d = undefined
    photos = []
    if (action === 'switchSample') return picker('gallery', t('Choose a sample', 'नमूना चुनें'), samples)
    if (action === 'discard')
      return say('cancelled', t('Draft cancelled.', 'अनुरोध रद्द।'), [create, menu])
    action = 'create'
  }
  if (action === 'reuse' && (!preferred || !canCreate)) return stale()
  if (action === 'create' && preferred)
    return say(
      'reuse',
      t('Use your saved style?', 'पिछली पसंद इस्तेमाल करें?') + '\n' + describe(preferred),
      [b('reuse', 'Use Last Style', 'पिछली पसंद'), b('mode', 'Choose New Style', 'नई पसंद'), menu],
    )
  if (action === 'resume') action = d ? (d.mode === 'pending' ? 'mode' : d.step) : 'menu'
  if (action === 'menu') return flow ? flow.home() : home()
  if (
    d?.demo &&
    [
      'mode',
      'upload',
      'package',
      'pose',
      'background',
      'character',
      'style',
      'output',
      'branding',
    ].includes(action)
  )
    action = 'summary'
  if (action === 'mode' || action === 'create')
    return say(
      'mode',
      media
        ? t(
            '📷 Photo received! Choose a shoot for this design.',
            '📷 फोटो मिल गई! इस डिज़ाइन के लिए शूट चुनें।',
          )
        : t('How would you like to plan your shoot?', 'फोटोशूट कैसे चुनेंगे?'),
      modes(),
    )
  function defaults(id: string): Selection {
    const style = find(id)
    return {
      style: id,
      output: 'wholesale',
      ...(style?.config.background ? { background: style.config.background } : {}),
      ...(find(style?.config.character) ? { character: style!.config.character! } : {}),
    }
  }
  if (modes().some((x) => x.id === action) || action === 'reuse') {
    const initial =
      action === 'reuse' && preferred ? preferred : action === 'quick' ? defaults('classic') : {}
    if (!d) d = await repo.create(action, initial)
    else {
      d.mode = action
      d.selection = {
        ...initial,
        ...(d.selection.details ? { details: d.selection.details } : {}),
        group: d.selection.group ?? 1,
      }
    }
    action = 'upload'
  }
  if (!d) return stale()
  if (['quick', 'preset', 'custom'].includes(d.mode) && !modes().some((x) => x.id === d?.mode))
    return say('disabled', t('Choose another shoot.', 'दूसरा फोटोशूट चुनें।'), [
      b('mode', 'Change shoot', 'बदलें'),
      cancel,
    ])
  if (d.demo && !f.demo) return say('error', t('Demo unavailable.', 'डेमो उपलब्ध नहीं।'), [cancel, menu])
  const s = d.selection
  const garments = photos.filter((x) => x.group_no > 0)
  const groups = new Set(garments.map((x) => x.group_no))
  const ready = garments.length > 0 && photos.every((x) => x.state === 'stored')
  const manage = b('manage', 'Manage photos', 'फोटो बदलें')
  if (action === 'group') {
    s.group = Math.max(...groups, 0) + 1
    action = 'upload'
  }
  if (action === 'manage')
    return say(
      'manage',
      t('Photos in one group belong to one design.', 'एक समूह में एक डिज़ाइन की फोटो रखें।'),
      [
        b('group', 'New design', 'नया डिज़ाइन'),
        b('details', 'Add details', 'विवरण दें'),
        b('remove', 'Remove photo', 'फोटो हटाएं'),
        b('upload', 'Add photos', 'और फोटो'),
        cancel,
      ],
    )
  if (action === 'remove')
    return page(
      'remove',
      t('Select a photo to remove', 'हटाने के लिए चुनें'),
      photos.map((x, i) => ({
        id: 'remove-' + x.id,
        title: '#' + (i + 1) + ' · ' + x.state,
        description: (x.group_no ? 'Design ' + x.group_no : 'Logo') + ' ' + (x.filename ?? ''),
      })),
    )
  if (action.startsWith('remove-')) {
    const id = action.slice(7)
    await repo.remove(id, d)
    if (s.logo === id) delete s.logo
    photos = await repo.items(d.id)
    action = 'upload'
  }
  if (action === 'details' || action === 'chat') {
    const message = t(
      'Send category, design number, colour and notes together. All optional.',
      'श्रेणी, डिज़ाइन नंबर, रंग और विवरण साथ भेजें। सब वैकल्पिक हैं।',
    )
    if (f.flowId && action === 'details')
      return say(
        'form',
        message + t(' Or reply here.', ' या यहीं लिखें।'),
        [b('chat', 'Use chat', 'चैट में लिखें')],
        { flow: { id: f.flowId, token: '' } },
      )
    return say('details', message, [back])
  }
  if (action === 'upload' || (action === 'done' && !ready)) {
    d.step = 'upload'
    const failed = photos.some((x) => ['failed', 'duplicate'].includes(x.state))
    const waiting = action === 'done' && !failed && garments.length > 0
    const done = waiting
      ? b('done', 'Check again', 'फिर जाँचें')
      : d.mode === 'quick' && garments.length && !failed
        ? b('done', 'Choose package', 'पैकेज चुनें')
        : b('done', 'Done uploading', 'फोटो पूरी')
    const group = s.group ?? 1
    const count = garments.filter((x) => x.group_no === group).length
    const heading =
      (d.mode === 'quick' ? t('⚡ *Quick Catalogue*', '⚡ *झटपट कैटलॉग*') + ' · ' : '📷 ') +
      t('Design ', 'डिज़ाइन ') +
      group
    const status = count
      ? t(
          `✓ ${count} photo${count === 1 ? '' : 's'} received for this design.`,
          `✓ इस डिज़ाइन की ${count} फोटो मिलीं।`,
        )
      : ''
    let hint: string
    if (failed)
      hint = t(
        'Remove duplicates or failed files under Manage photos. Send a JPG or PNG up to 16 MB, at least 600 px per side.',
        'फोटो बदलें में जाकर डुप्लिकेट या विफल फोटो हटाएं। JPG या PNG भेजें, कम से कम 600 पिक्सेल और अधिकतम 16 MB।',
      )
    else if (waiting)
      hint = t(
        'Still saving your photos. No need to resend. Tap Check again in a moment.',
        'फोटो सहेजी जा रही हैं। दोबारा न भेजें। थोड़ी देर में फिर जाँचें।',
      )
    else if (!count)
      hint = t(
        'Send a clear front photo of the garment. You can add more angles here.',
        'कपड़े की सामने से एक साफ फोटो भेजें। दूसरे एंगल की फोटो भी यहीं भेज सकते हैं।',
      )
    else
      hint = t(
        `Send another angle or tap *${done.title}*. For a different design, tap Manage photos.`,
        `और फोटो भेजें या *${done.title}* दबाएं। दूसरे डिज़ाइन के लिए फोटो बदलें चुनें।`,
      )
    return say('upload', [heading, status, hint].filter(Boolean).join('\n\n'), [done, manage, cancel])
  }
  if (flow && action === 'done' && ready && !d.demo) return flow.analyse(d, garments)
  if (action === 'done')
    action =
      d.mode === 'quick'
        ? 'package'
        : d.mode === 'preset'
          ? 'style'
          : d.mode === 'custom'
            ? 'character'
            : d.mode === 'pending'
              ? 'mode'
              : 'summary'
  if (action === 'mode') return say('mode', t('Choose a shoot', 'फोटोशूट चुनें'), modes())
  if (action === 'edit') {
    if (d.demo)
      return say(
        'cancel',
        t('Cancel this demo draft to choose another sample?', 'दूसरा नमूना चुनने के लिए यह डेमो रद्द करें?'),
        [b('switchSample', 'Yes, change', 'हाँ, बदलें'), resume, menu],
      )
    return say('edit', t('What would you like to change?', 'क्या बदलना चाहेंगे?'), [
      b('upload', 'Photos', 'फोटो'),
      b('mode', 'Shoot mode', 'फोटोशूट'),
      b('style', 'Style', 'स्टाइल'),
      ...(by('character').length ? [b('character', 'Character', 'मॉडल')] : []),
      b('background', 'Background', 'बैकग्राउंड'),
      ...(by('package').length ? [b('package', 'Package', 'पैकेज')] : []),
      b('pose', 'Poses', 'पोज़'),
      b('output', 'Format', 'फॉर्मेट'),
      b('branding', 'Branding', 'ब्रांडिंग'),
      b('summary', 'Review', 'समीक्षा'),
    ])
  }
  if (action.startsWith('pick-')) {
    const o = find(action.slice(5))
    if (!o || o.kind !== (screen === 'lighting' ? 'style' : screen)) return stale()
    const next = selectOption(screen, o, s, defaults)
    if (flow && screen === 'style' && !d.demo) return flow.settings(d)
    if (!next) return stale()
    action = next
  }
  if (Object.hasOwn(prompts, action)) {
    d.step = action
    return picker(action, t(...prompts[action]!), by(action === 'lighting' ? 'style' : action))
  }
  if (action === 'bundle') {
    d.step = 'bundle'
    return say('bundle', s.poses?.map(label).join(', ') ?? '', [
      b('pose', 'Add pose', 'पोज़ जोड़ें'),
      b('count', 'Set photo count', 'फोटो की संख्या'),
      b('reset', 'Start again', 'दोबारा चुनें'),
    ])
  }
  if (action === 'reset') {
    s.poses = []
    d.step = 'pose'
    return picker('pose', t('Select pose', 'पोज़ चुनें'), by('pose'))
  }
  if (action === 'count')
    return say(
      'count',
      t('How many photos per design? Enter 1 to 10.', 'हर डिज़ाइन की कितनी फोटो? 1 से 10 लिखें।'),
      [back],
    )
  if (flow && action === 'branding' && !d.demo) action = 'summary'
  if (action === 'branding') {
    d.step = 'branding'
    return say('branding', t('Brand preferences for future output', 'ब्रांड की पसंद'), [
      b('logo', 'Upload logo', 'लोगो भेजें'),
      b('colours', 'Brand colours', 'ब्रांड रंग'),
      b('dimensions', 'Image dimensions', 'फोटो का आकार'),
      b('notes', 'Special requests', 'खास निर्देश'),
      b('watermark', 'Use watermark', 'वॉटरमार्क'),
      b('plain', 'No watermark', 'बिना वॉटरमार्क'),
    ])
  }
  if (['logo', 'colours', 'dimensions', 'notes'].includes(action))
    return say(
      action,
      action === 'logo'
        ? t('Send your logo as JPG or PNG.', 'लोगो JPG या PNG में भेजें।')
        : t('Send your preference in one message.', 'अपनी पसंद एक संदेश में लिखें।'),
      [back],
    )
  if (action === 'watermark' || action === 'plain') {
    s.brand = action
    action = 'summary'
  }
  if (action !== 'summary' && action !== 'confirm') return stale()
  if (s.package && find(s.package)) {
    const bundle = find(s.package)!.config
    s.count = bundle.count ?? 1
    s.poses = bundle.poses ?? []
  }
  if (d.demo && s.style) {
    const preset = defaults(s.style)
    Object.assign(s, preset, { output: find(s.sample)?.config.output ?? preset.output! })
  }
  if (d.mode === 'custom' && !s.character)
    return say('error', t('Please select a character.', 'मॉडल चुनें।'), [edit, cancel])
  const refs = [
    s.style,
    s.background,
    s.character,
    s.output,
    s.package,
    s.sample,
    ...(s.poses ?? []),
  ].filter(Boolean)
  if (!d.demo && !ready)
    return say('waiting', t('Check storage and remove any failed files.', 'फोटो की स्थिति देखें।'), [
      b('upload', 'Check photos', 'फोटो जाँचें'),
      cancel,
    ])
  if (d.demo && !samples.some((x) => x.id === s.sample)) return stale()
  if (
    !s.style ||
    !s.output ||
    (!d.demo && (!s.background || !s.count || !s.poses?.length)) ||
    !validSelection(s, library)
  ) {
    d.step = 'upload'
    return say(
      'invalid',
      t('Please update your selections before confirming.', 'पुष्टि से पहले विकल्प बदलें।'),
      [edit, cancel],
    )
  }
  const summary =
    (d.demo
      ? t('Prerecorded demo · ', 'पहले से तैयार डेमो · ') + label(s.sample)
      : t('Design groups: ', 'डिज़ाइन समूह: ') +
        groups.size +
        ' · ' +
        garments.length +
        t(' photos', ' फोटो')) +
    '\n' +
    describe(s).slice(0, 620) +
    '\n' +
    (flow && !d.demo
      ? flow.cost(s, groups.size)
      : t(
          'Planning only. Live photoshoots are not connected. No charge.',
          'केवल योजना। अभी नई फोटो नहीं बनेंगी। कोई शुल्क नहीं।',
        ))
  d.step = 'summary'
  if (action === 'summary')
    return say('summary', summary, [b('confirm', 'Confirm', 'पुष्टि करें'), edit, cancel], {
      image: find(s.sample)?.assets.preview,
    })
  if (flow && !d.demo && !(await flow.start(d, groups))) return
  await repo.confirm(
    {
      version: 1,
      tenantId: a.tenantId,
      customerId: c.id,
      requestId: d.id,
      mode: d.mode,
      demo: d.demo,
      selection: s,
      items: photos,
      definitions: library.filter((o) => refs.includes(o.id)),
      summary,
    },
    !flow,
  )
  state.focus = d.id
  d.status = d.demo ? 'preview' : 'confirmed'
  if (flow && !d.demo) return flow.showPhoto()
  if (d.demo)
    return say(
      'preview',
      t('Prerecorded demo • Download within 15 minutes', 'तैयार डेमो • 15 मिनट में डाउनलोड करें'),
      [b('approve', 'Approve', 'स्वीकार'), b('changes', 'Request changes', 'बदलाव चाहिए'), menu],
      { image: find(s.sample)?.assets.result, download: true },
    )
  return say(
    'confirmed',
    t('Request saved. Save this as your default style?', 'अनुरोध सहेजा गया। इसे अपनी पसंद बनाएं?'),
    [b('save', 'Save style', 'पसंद सहेजें'), ...(showSamples ? [sample] : []), menu],
  )
}
