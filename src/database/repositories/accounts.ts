import type { Tx } from '../client.js'
export type Account = { tenantId: string; accountId: string; settings: unknown }
export async function scope(tx: Tx, tenantId: string) {
  await tx.query("SELECT set_config('gateway.tenant_id',$1,true)", [tenantId])
}
export async function resolve(tx: Tx, phoneId: string, waba: string) {
  const {
    rows: [account],
  } = await tx.query<Account>(
    `
 SELECT a.id AS "accountId",t.id AS "tenantId",t.onboarding_config AS settings
 FROM gateway.whatsapp_accounts a JOIN gateway.tenants t ON t.id=a.tenant_id
 WHERE a.phone_number_id=$1 AND a.waba_id=$2 AND a.status='active' AND t.status='active'`,
    [phoneId, waba],
  )
  if (account) await scope(tx, account.tenantId)
  return account
}
export async function register(tx: Tx, tenant: string, waba: string, phoneId: string, display: string) {
  const {
    rows: [existing],
  } = await tx.query<{ name: string; waba_id: string }>(
    `
 SELECT t.name,a.waba_id FROM gateway.whatsapp_accounts a JOIN gateway.tenants t ON t.id=a.tenant_id
 WHERE a.phone_number_id=$1`,
    [phoneId],
  )
  if (existing) {
    if (existing.waba_id !== waba || existing.name !== tenant) throw Error('Conflicting mapping')
    return
  }
  await tx.query(
    `WITH t AS (INSERT INTO gateway.tenants(name) VALUES ($1) RETURNING id)
 INSERT INTO gateway.whatsapp_accounts(tenant_id,waba_id,phone_number_id,display_phone_number)
 SELECT id,$2,$3,$4 FROM t`,
    [tenant, waba, phoneId, display],
  )
}
