import { test, expect } from 'vitest'
import { readFile } from 'node:fs/promises'
import { temporaryDatabase } from './postgres.js'
import { migrate } from '../../src/database/migrate.js'
import { transaction } from '../../src/database/client.js'
import { register } from '../../src/database/repositories/accounts.js'

test.skipIf(!process.env.TEST_ADMIN_URL)(
  'adopts matching baseline without losing data, rolls back rehearsal, rejects drift and altered history',
  async () => {
    const cluster = await temporaryDatabase()
    const db = cluster.owner
    try {
      await db.query(await readFile('src/database/migrations/0001_gateway.sql', 'utf8'))
      await transaction(db, (tx) => register(tx, 'Example', '1001', '2001', 'synthetic'))
      const original = (
        await db.query(`INSERT INTO gateway.contacts(tenant_id,whatsapp_account_id,whatsapp_user_id,display_name)
 SELECT tenant_id,id,'US.synthetic','Prior name' FROM gateway.whatsapp_accounts RETURNING id`)
      ).rows[0]
      expect((await migrate(db, true))[0]?.baseline).toBe(true)
      expect((await db.query("SELECT to_regnamespace('gateway_meta') AS meta")).rows[0].meta).toBeNull()
      await db.query('ALTER TABLE gateway.contacts DISABLE ROW LEVEL SECURITY')
      await expect(migrate(db)).rejects.toThrow(/differs/)
      await db.query('ALTER TABLE gateway.contacts ENABLE ROW LEVEL SECURITY')
      const results = await Promise.all([migrate(db), migrate(db)])
      expect(results.flat()).toEqual([
        { version: '0001_gateway.sql', baseline: true },
        { version: '0002_onboarding.sql', baseline: false },
        { version: '0003_catalogue.sql', baseline: false },
        { version: '0004_library.sql', baseline: false },
        { version: '0005_asset_approval.sql', baseline: false },
        { version: '0006_photo_credits.sql', baseline: false },
      ])
      expect((await db.query('SELECT * FROM gateway.contacts')).rows[0]).toMatchObject({
        id: original.id,
        whatsapp_profile_name: 'Prior name',
        registration_status: 'NEW',
      })
      await db.query("UPDATE gateway_meta.migrations SET checksum='bad'")
      await expect(migrate(db)).rejects.toThrow(/history/)
    } finally {
      await cluster.close()
    }
  },
  30000,
)
