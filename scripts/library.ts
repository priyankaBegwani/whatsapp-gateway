import { readFile, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { z } from 'zod'
import { pino } from 'pino'
import { storage } from '../src/providers/storage.js'
import { connect } from '../src/database/client.js'
import { connection } from '../src/config/env.js'

const args = process.argv.slice(2)
const [option, role, file] = z
  .tuple([
    z.string().regex(/^[a-z0-9_-]{1,32}$/),
    z.enum(['sheet', 'front', 'side', 'back', 'full', 'reference', 'preview', 'result']),
    z.string().min(1),
  ])
  .parse(args.slice(0, 3))
if ((await stat(file)).size > 32000000) throw Error('Asset too large')
const data = await readFile(file)
const image = sharp(data, { limitInputPixels: 40000000, failOn: 'warning' })
const { format, width, height } = await image.metadata()
if (!['jpeg', 'png', 'webp'].includes(format) || Math.min(width, height) < 300)
  throw Error('Invalid reference')
if (['preview', 'result'].includes(role) && (format === 'webp' || data.length > 5000000))
  throw Error('Use JPEG or PNG up to 5 MB')
await image.resize(300).raw().toBuffer()
const hash = createHash('sha256').update(data).digest('hex')
const path = [option, hash, role + '.' + (format === 'jpeg' ? 'jpg' : format)].join('/')
console.log('Validated', path, width, height)
if (args.length === 4 && args[3] === '--publish') {
  const tenant = z.uuid().parse(process.env.LIBRARY_TENANT_ID)
  const r2 = storage()
  if (!r2) throw Error('R2 settings missing')
  const pool = connect(connection.parse(process.env.MIGRATION_DATABASE_URL), pino())
  try {
    const ok = await pool.query(
      'SELECT 1 FROM gateway.catalogue_options o JOIN gateway.tenants t ON t.id=$1 WHERE o.id=$2 AND (o.tenant_id IS NULL OR o.tenant_id=t.id)',
      [tenant, option],
    )
    if (!ok.rowCount) throw Error('Unknown option or tenant')
    const key = tenant + '/' + path
    await r2.put(key, data, 'image/' + format)
    await pool.query(
      `INSERT INTO gateway.visual_assets(tenant_id,option_id,role,object_key,verified_at)
 VALUES($1,$2,$3,$4,now()) ON CONFLICT(tenant_id,option_id,role) DO UPDATE SET object_key=$4,verified_at=now()`,
      [tenant, option, role, key],
    )
  } finally {
    await pool.end()
  }
}
