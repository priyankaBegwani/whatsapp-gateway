import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { pino } from 'pino'
import { z } from 'zod'
import { connection, load } from '../config/env.js'
import { connect, transaction, type Database, type Tx } from './client.js'

// Compare catalog definitions on the target server, avoiding version-specific SQL formatting.
async function snapshot(tx: Tx, schema: string) {
  const result = await tx.query<{ definition: unknown }>(
    `
 WITH tables AS (
 SELECT oid,relname,relrowsecurity,relforcerowsecurity FROM pg_class
 WHERE relnamespace=$1::regnamespace AND relkind IN ('r','p')
 )
 SELECT jsonb_build_array('table',relname,relrowsecurity,relforcerowsecurity) definition FROM tables
 UNION ALL SELECT jsonb_build_array('column',relname,a.attname,format_type(a.atttypid,a.atttypmod),
 a.attnotnull,pg_get_expr(d.adbin,d.adrelid),a.attidentity,a.attgenerated)
 FROM tables t JOIN pg_attribute a ON a.attrelid=t.oid
 LEFT JOIN pg_attrdef d ON d.adrelid=t.oid AND d.adnum=a.attnum
 WHERE a.attnum>0 AND NOT a.attisdropped
 UNION ALL SELECT jsonb_build_array('constraint',relname,c.conname,pg_get_constraintdef(c.oid),c.convalidated)
 FROM tables t JOIN pg_constraint c ON c.conrelid=t.oid
 UNION ALL SELECT jsonb_build_array('index',relname,pg_get_indexdef(i.indexrelid),i.indisvalid)
 FROM tables t JOIN pg_index i ON i.indrelid=t.oid
 UNION ALL SELECT jsonb_build_array('policy',relname,p.polname,p.polcmd,p.polroles,p.polpermissive,
 pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid))
 FROM tables t JOIN pg_policy p ON p.polrelid=t.oid`,
    [schema],
  )
  return result.rows.map((r) => JSON.stringify(r.definition).replaceAll(schema + '.', 'gateway.')).sort()
}

async function verifyBaseline(tx: Tx, sql: string) {
  const actual = await snapshot(tx, 'gateway')
  await tx.query('SAVEPOINT baseline_check')
  await tx.query(sql.replaceAll(/\bgateway\b/g, 'gateway_reference'))
  const expected = await snapshot(tx, 'gateway_reference')
  await tx.query('ROLLBACK TO SAVEPOINT baseline_check')
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    throw Error('Existing gateway schema differs from baseline')
}

export async function migrate(db: Database, checkOnly = false) {
  const dir = new URL('./migrations/', import.meta.url)
  const names = (await readdir(dir)).filter((n) => n.endsWith('.sql')).sort()
  if (!names.length || names.some((n, i) => !n.startsWith(String(i + 1).padStart(4, '0') + '_')))
    throw Error('Invalid migration sequence')
  const files = await Promise.all(
    names.map(async (name) => {
      const sql = await readFile(new URL(name, dir), 'utf8')
      return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') }
    }),
  )
  return transaction(db, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(134590,1)')
    await tx.query('SET LOCAL search_path=pg_catalog')
    await tx.query("SET LOCAL lock_timeout='5s'")
    await tx.query("SET LOCAL statement_timeout='5min'")
    await tx.query('SAVEPOINT changes')
    await tx.query(`CREATE SCHEMA IF NOT EXISTS gateway_meta;
 REVOKE ALL ON SCHEMA gateway_meta FROM PUBLIC;
 CREATE TABLE IF NOT EXISTS gateway_meta.migrations(
 version text PRIMARY KEY, checksum text NOT NULL, baseline boolean NOT NULL,
 applied_at timestamptz NOT NULL DEFAULT clock_timestamp())`)
    const history = await tx.query<{ version: string; checksum: string }>(
      'SELECT version,checksum FROM gateway_meta.migrations ORDER BY version',
    )
    if (
      history.rows.some(
        (row, i) => files[i]?.name !== row.version || files[i]?.checksum !== row.checksum,
      )
    )
      throw Error('Migration history mismatch')
    const applied = []
    for (const file of files.slice(history.rows.length)) {
      const baseline =
        file === files[0] &&
        Boolean((await tx.query("SELECT to_regnamespace('gateway') AS existing")).rows[0].existing)
      if (baseline) await verifyBaseline(tx, file.sql)
      else await tx.query(file.sql)
      await tx.query(
        'INSERT INTO gateway_meta.migrations(version,checksum,baseline) VALUES ($1,$2,$3)',
        [file.name, file.checksum, baseline],
      )
      applied.push({ version: file.name, baseline })
    }
    if (checkOnly) await tx.query('ROLLBACK TO SAVEPOINT changes')
    return applied
  })
}

if (import.meta.main) {
  if (process.argv.slice(2).some((arg) => arg !== '--check'))
    throw Error('Expected db:migrate or db:migrate -- --check')
  const env = load(z.object({ MIGRATION_DATABASE_URL: connection }))
  const logger = pino()
  const pool = connect(env.MIGRATION_DATABASE_URL, logger)
  try {
    const checkOnly = process.argv.includes('--check')
    const applied = await migrate(pool, checkOnly)
    logger.info(
      { applied, checkOnly },
      checkOnly ? 'Migration rehearsal rolled back' : 'Migration complete',
    )
  } catch (e) {
    const reason =
      e instanceof Error &&
      [
        'Existing gateway schema differs from baseline',
        'Invalid migration sequence',
        'Migration history mismatch',
      ].includes(e.message)
        ? e.message
        : 'Check SQL, schema, connection and grants'
    logger.error({ reason }, 'Migration failed')
    process.exitCode = 1
  } finally {
    await pool.end()
  }
}
