import { z } from 'zod'
import { pino } from 'pino'
import { register } from './repositories/accounts.js'
import { connection, load } from '../config/env.js'
import { connect, transaction } from './client.js'

const name = z.string().trim().min(1)
const env = load(
  z.object({
    MIGRATION_DATABASE_URL: connection,
    SEED_TENANT_NAME: name,
    SEED_WABA_ID: name,
    SEED_PHONE_NUMBER_ID: name,
    SEED_DISPLAY_PHONE_NUMBER: name,
  }),
)
const logger = pino()
const pool = connect(env.MIGRATION_DATABASE_URL, logger)
try {
  await transaction(pool, (tx) =>
    register(
      tx,
      env.SEED_TENANT_NAME,
      env.SEED_WABA_ID,
      env.SEED_PHONE_NUMBER_ID,
      env.SEED_DISPLAY_PHONE_NUMBER,
    ),
  )
  logger.info('Seed mapping present')
} catch {
  logger.error('Seed failed: check mapping conflict and database configuration')
  process.exitCode = 1
} finally {
  await pool.end()
}
