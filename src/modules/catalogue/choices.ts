import type { Option, Selection } from '../../database/repositories/catalogue.js'
export const commands: Record<string, string> = {
  menu: 'menu',
  back: 'back',
  help: 'help',
  resume: 'resume',
  cancel: 'cancel',
  मेन्यू: 'menu',
  वापस: 'back',
  मदद: 'help',
  जारी: 'resume',
  रद्द: 'cancel',
}
export const prompts: Record<string, [string, string]> = {
  style: [
    'Choose a look. The photos illustrate the style. Check the model in your request summary.',
    'स्टाइल चुनें। तस्वीरें स्टाइल के उदाहरण हैं। अनुरोध के सारांश में मॉडल का नाम देखें।',
  ],
  lighting: [
    'Choose lighting and composition. The photos are examples. Your selected model stays the same.',
    'रोशनी और स्टाइल चुनें। तस्वीरें उदाहरण हैं। आपका चुना हुआ मॉडल नहीं बदलेगा।',
  ],
  character: ['Choose a character', 'मॉडल चुनें'],
  background: ['Select a setting', 'बैकग्राउंड चुनें'],
  pose: ['Choose a pose', 'पोज़ चुनें'],
  package: ['Choose a photo package', 'पैकेज चुनें'],
  output: ['Plan a future format', 'फॉर्मेट चुनें'],
}
export function selectOption(
  screen: string,
  o: Option,
  s: Selection,
  defaults: (id: string) => Selection,
) {
  let action: string
  switch (screen) {
    case 'style':
      Object.assign(s, defaults(o.id))
      action = 'package'
      break
    case 'lighting':
      s.style = o.id
      action = 'pose'
      break
    case 'character':
      s.character = o.id
      action = 'background'
      break
    case 'background':
      s.background = o.id
      action = 'lighting'
      break
    case 'package':
      s.package = o.id
      s.count = o.config.count ?? 1
      s.poses = o.config.poses ?? []
      action = 'summary'
      break
    case 'pose':
      delete s.package
      s.poses = [...new Set([...(s.poses ?? []), o.id])]
      action = 'bundle'
      break
    case 'output':
      s.output = o.id
      action = 'branding'
      break
    default:
      return undefined
  }
  return action
}
