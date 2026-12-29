import { z } from 'zod'
import { pino } from 'pino'
import { connection, load } from '../config/env.js'
import { connect } from './client.js'
const days = z.coerce.number().int().min(1).max(3650)
const env = load(
  z.object({
    MIGRATION_DATABASE_URL: connection,
    PAYLOAD_RETENTION_DAYS: days.default(30),
    MESSAGE_RETENTION_DAYS: days.default(90),
  }),
)
const logger = pino()
const pool = connect(env.MIGRATION_DATABASE_URL, logger)
const apply = process.argv.includes('--apply')
async function prune() {
  const client = await pool.connect()
  try {
    await client.query(apply ? 'BEGIN' : 'BEGIN READ ONLY')
    const expired = 'created_at < now()-make_interval(days=>$1)'
    const statements = [
      [
        'webhook_events',
        "processing_status IN ('processed','failed','review') AND received_at < now()-make_interval(days=>$1)",
        env.PAYLOAD_RETENTION_DAYS,
      ],
      [
        'outbound_jobs',
        expired + " AND status IN ('sent','failed','expired')",
        env.MESSAGE_RETENTION_DAYS,
      ],
      ['messages', expired, env.MESSAGE_RETENTION_DAYS],
      ['message_status_events', expired, env.MESSAGE_RETENTION_DAYS],
      [
        'contacts',
        `updated_at < now()-make_interval(days=>$1) AND NOT EXISTS (SELECT 1 FROM gateway.customer_brand_preferences b WHERE b.contact_id=contacts.id) AND NOT EXISTS (SELECT 1 FROM gateway.outbound_jobs j WHERE j.contact_id=contacts.id ${apply ? '' : "AND (j.created_at>=now()-make_interval(days=>$1) OR j.status IN ('pending','sending','uncertain'))"}) AND NOT EXISTS(SELECT 1 FROM gateway.messages m WHERE m.contact_id=contacts.id ${apply ? '' : 'AND m.created_at >= now()-make_interval(days=>$1)'})`,
        env.MESSAGE_RETENTION_DAYS,
      ],
    ] as const
    for (const [table, condition, count] of statements) {
      const result = await client.query(
        (apply ? 'DELETE' : 'SELECT count(*) AS total') +
          ' FROM gateway.' +
          table +
          ' WHERE ' +
          condition,
        [count],
      )
      logger.info(
        { table, rows: apply ? result.rowCount : Number(result.rows[0].total), apply },
        'retention',
      )
    }
    await client.query('COMMIT')
  } catch {
    await client.query('ROLLBACK')
    throw Error('retention transaction failed')
  } finally {
    client.release()
  }
}
try {
  await prune()
} catch {
  logger.error('Retention failed')
  process.exitCode = 1
} finally {
  await pool.end()
}
