import type { Profile, Progress } from '../contacts/profile.js'
import type { Workflow } from './config.js'

export type Decision = { next: Progress; key: string; body: string }

export function valid(value: string | undefined, company = false) {
  const name = value?.trim()
  if (
    !name ||
    name.length > 100 ||
    !/\p{L}/u.test(name) ||
    /[\p{Cc}\p{Cf}]/u.test(name) ||
    /^(yes|no|ok|hi|hello|hey|stop|cancel|start|skip|thanks)[.!?]*$/i.test(name)
  )
    return null
  return company || /^[\p{L}\p{M} .’'-]+$/u.test(name) ? name : null
}

function nameQuestion(config: Workflow, offered: string | null) {
  return offered ? config.confirmName.replace('{name}', () => offered) : config.askName
}

export function advance(
  c: Profile,
  config: Workflow,
  input: string | undefined,
  messageId: string,
): Decision | null {
  if (!config.enabled || c.registration_status === 'COMPLETED') return null
  const repeat = 'retry:' + messageId
  const next: Progress = {
    registration_status: c.registration_status,
    customer_name: c.customer_name,
    company_name: c.company_name,
    offered_name: c.offered_name,
  }
  switch (c.registration_status) {
    case 'NEW': {
      if (config.catalogue?.enabled) {
        next.registration_status = 'AWAITING_COMPANY_NAME'
        next.customer_name = valid(c.whatsapp_profile_name ?? undefined, true)
        return {
          next,
          key: 'welcome',
          body: [
            next.customer_name
              ? 'Welcome, ' + next.customer_name + '!'
              : 'Welcome to ' + config.businessName + '!',
            'Plan a catalogue for your garments right here in WhatsApp.',
            config.askCompany,
          ].join('\n\n'),
        }
      }
      next.registration_status = 'AWAITING_NAME'
      next.offered_name = valid(c.whatsapp_profile_name ?? undefined)
      const welcome = config.welcomeMessage.replace('{business}', () => config.businessName)
      return {
        next,
        key: 'welcome',
        body: [welcome, config.purpose, nameQuestion(config, next.offered_name)].join('\n\n'),
      }
    }
    case 'AWAITING_NAME': {
      const name = input?.trim().toLowerCase() === 'yes' ? c.offered_name : valid(input)
      if (!name) return { next, key: repeat, body: nameQuestion(config, c.offered_name) }
      next.customer_name = name
      next.offered_name = null
      if (config.requireCompany && !next.company_name) {
        next.registration_status = 'AWAITING_COMPANY_NAME'
        return { next, key: 'company', body: config.askCompany }
      }
      break
    }
    case 'AWAITING_COMPANY_NAME': {
      const company = valid(input, true)
      if (!company) return { next, key: repeat, body: config.askCompany }
      next.company_name = company
      if (!next.customer_name) {
        next.customer_name = valid(c.whatsapp_profile_name ?? undefined, true)
        if (!next.customer_name) {
          next.registration_status = 'AWAITING_NAME'
          return { next, key: 'name', body: config.askName }
        }
      }
      break
    }
  }
  next.registration_status = 'COMPLETED'
  return { next, key: 'confirmation', body: config.confirmation }
}
