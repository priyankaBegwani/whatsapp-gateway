import { z } from 'zod'
import { pino } from 'pino'
import { eq } from 'drizzle-orm'
import { connection, load } from '../config/env.js'
import { connect, type Database } from './client.js'
import { accounts, tenants } from './schema/index.js'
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
async function seed(db: Database) {
  await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ name: tenants.name, waba: accounts.wabaId })
      .from(accounts)
      .innerJoin(tenants, eq(tenants.id, accounts.tenantId))
      .where(eq(accounts.phoneId, env.SEED_PHONE_NUMBER_ID))
    if (existing) {
      if (existing.waba !== env.SEED_WABA_ID || existing.name !== env.SEED_TENANT_NAME)
        throw Error('Conflicting mapping')
      return
    }
    const [tenant] = await tx.insert(tenants).values({ name: env.SEED_TENANT_NAME }).returning()
    if (!tenant) throw Error('Tenant creation failed')
    await tx.insert(accounts).values({
      tenantId: tenant.id,
      wabaId: env.SEED_WABA_ID,
      phoneId: env.SEED_PHONE_NUMBER_ID,
      displayPhone: env.SEED_DISPLAY_PHONE_NUMBER,
    })
  })
}
const logger = pino()
const { pool, db } = connect(env.MIGRATION_DATABASE_URL, logger)
try {
  await seed(db)
  logger.info('Seed mapping present')
} catch {
  logger.error('Seed failed: check mapping conflict and database configuration')
  process.exitCode = 1
} finally {
  await pool.end()
}
