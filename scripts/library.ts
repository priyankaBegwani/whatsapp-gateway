import { applyAsset } from './library-actions.js'
import { validateImage } from './library-image.js'
import { z } from 'zod'
import { pino } from 'pino'
import { storage } from '../src/providers/storage.js'
import { connect } from '../src/database/client.js'
import { connection } from '../src/config/env.js'

const args = process.argv.slice(2)
if (args[0] === '--batch') {
  const { batchCli } = await import('./library-batch.js')
  await batchCli(args.slice(1))
} else {
  const action = z.enum(['--publish', '--approve', '--revoke']).optional().parse(args[3])
  if (args.length > 4) throw Error('Unexpected arguments')
  const [option, role, file] = z
    .tuple([
      z.string().regex(/^[a-z0-9_-]{1,32}$/),
      z.enum(['sheet', 'front', 'side', 'back', 'full', 'reference', 'preview', 'result']),
      z.string().min(1),
    ])
    .parse(args.slice(0, 3))
  const { path, data, width, height, format } = await validateImage(option, role, file)
  console.log('Validated', path, width, height)
  if (action) {
    const tenant = z.uuid().parse(process.env.LIBRARY_TENANT_ID)
    const r2 = storage()

    const pool = connect(connection.parse(process.env.MIGRATION_DATABASE_URL), pino())
    try {
      await applyAsset(pool, r2, action, tenant, option, role, data, format)
      console.log(action.slice(2), path)
    } finally {
      await pool.end()
    }
  }
}
