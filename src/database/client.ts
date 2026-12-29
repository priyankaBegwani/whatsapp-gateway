import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import type { Logger } from 'pino'
export function connect(uri: string, logger: Logger) {
  const url = new URL(uri)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  const pool = new Pool({
    connectionString: uri,
    ssl: local ? false : { rejectUnauthorized: true },
    max: 8,
    connectionTimeoutMillis: 3000,
    idleTimeoutMillis: 30000,
    statement_timeout: 15000,
    idle_in_transaction_session_timeout: 20000,
    keepAlive: true,
  })
  pool.on('error', () => logger.error('idle database connection failed'))
  return { pool, db: drizzle(pool) }
}
export type Database = ReturnType<typeof connect>['db']
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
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
 has_column_privilege('gateway.contacts','display_name','UPDATE') AND
 has_table_privilege('gateway.messages','INSERT') AND
 has_table_privilege('gateway.message_status_events','INSERT')
 )) AS ok`,
    [worker],
  )
  if (!result.rows[0]?.ok) throw Error('Gateway permissions missing')
}
