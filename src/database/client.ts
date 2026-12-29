import { readFileSync } from 'node:fs'
import type { PoolClient } from 'pg'
import { Pool } from 'pg'
import type { Logger } from 'pino'
export function connect(uri: string, logger: Logger) {
  const url = new URL(uri)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  const caFile =
    process.env.GATEWAY_DB_CA_FILE ||
    (url.hostname.endsWith('.pooler.supabase.com')
      ? new URL('../../certs/supabase-prod-ca-2021.crt', import.meta.url)
      : undefined)
  const pool = new Pool({
    connectionString: uri,
    ssl: local
      ? false
      : {
          rejectUnauthorized: true,
          ...(caFile ? { ca: readFileSync(caFile) } : {}),
        },
    max: 8,
    connectionTimeoutMillis: 3000,
    idleTimeoutMillis: 30000,
    statement_timeout: 15000,
    idle_in_transaction_session_timeout: 20000,
    keepAlive: true,
  })
  pool.on('error', () => logger.error('idle database connection failed'))
  return pool
}
export type Database = Pool
export type Tx = PoolClient
export async function transaction<T>(db: Database, work: (tx: Tx) => Promise<T>): Promise<T> {
  const tx = await db.connect()
  let destroy = false
  try {
    await tx.query('BEGIN')
    const result = await work(tx)
    await tx.query('COMMIT')
    return result
  } catch (error) {
    try {
      await tx.query('ROLLBACK')
    } catch {
      destroy = true
    }
    throw error
  } finally {
    tx.release(destroy)
  }
}
export async function ready(pool: Pool, worker: boolean) {
  const result = await pool.query<{ ok: boolean }>(
    `SELECT
 NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls)) AND
 NOT pg_has_role(current_user,(SELECT relowner FROM pg_class WHERE oid='gateway.webhook_events'::regclass),'MEMBER') AND
 has_table_privilege('gateway.webhook_events','INSERT') AND
 has_table_privilege('gateway.webhook_events','SELECT') AND
 (NOT $1::boolean OR (
 has_table_privilege('gateway.webhook_events','UPDATE') AND
 has_column_privilege('gateway.tenants','status','SELECT') AND
 has_column_privilege('gateway.whatsapp_accounts','phone_number_id','SELECT') AND
 has_table_privilege('gateway.contacts','INSERT') AND
 has_column_privilege('gateway.contacts','registration_status','UPDATE') AND
 has_table_privilege('gateway.catalogue_drafts','UPDATE') AND
 has_table_privilege('gateway.catalogue_requests','INSERT') AND
 has_table_privilege('gateway.media_jobs','UPDATE') AND
 has_table_privilege('gateway.outbound_jobs','INSERT') AND
 has_table_privilege('gateway.outbound_jobs','SELECT') AND
 has_column_privilege('gateway.outbound_jobs','status','UPDATE') AND
 has_column_privilege('gateway.tenants','onboarding_config','SELECT') AND
 has_column_privilege('gateway.messages','id','SELECT') AND
 has_table_privilege('gateway.messages','INSERT') AND
 has_table_privilege('gateway.message_status_events','INSERT')
 )) AS ok`,
    [worker],
  )
  if (!result.rows[0]?.ok) throw Error('Gateway permissions missing')
}
