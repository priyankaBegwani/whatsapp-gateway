export type State = 'NEW' | 'AWAITING_NAME' | 'AWAITING_COMPANY_NAME' | 'COMPLETED'
export type Profile = {
  id: string
  registration_status: State
  whatsapp_user_id: string
  phone_number: string | null
  whatsapp_profile_name: string | null
  customer_name: string | null
  company_name: string | null
  offered_name: string | null
  prompt_id: string | null
  last_seen_at: Date
}
export function phoneNumber(from: string | undefined) {
  return from && /^\+?[1-9]\d{6,14}$/.test(from) ? from : null
}
export type Progress = Pick<
  Profile,
  'registration_status' | 'customer_name' | 'company_name' | 'offered_name'
>
