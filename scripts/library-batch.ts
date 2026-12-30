import { readFile, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { pino } from 'pino'
import { z } from 'zod'
import { connect, transaction } from '../src/database/client.js'
import { scope } from '../src/database/repositories/accounts.js'
import { storage } from '../src/providers/storage.js'
import { connection } from '../src/config/env.js'
import { acceptsRole, availableLibrary } from '../src/modules/catalogue/library.js'
import { loadOptions } from '../src/database/repositories/catalogue.js'
import { validateImage } from './library-image.js'
import { applyAsset } from './library-actions.js'

const sha = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
let stage = 'arguments'
export async function runBatch(args: string[]) {
  const [folder, action, token] = args
  if (
    !folder ||
    (action !== undefined && (!['--publish', '--stage'].includes(action) || !token || args.length !== 3))
  )
    throw Error()
  const tenant = z.uuid().parse(process.env.LIBRARY_TENANT_ID)
  const bucket = z
    .string()
    .regex(/^[a-z0-9-]{3,63}$/)
    .parse(process.env.R2_BUCKET)
  const root = await realpath(resolve(folder))
  const csv = await readFile(join(root, 'manifest.csv'))
  const plan = sha(JSON.stringify([tenant, bucket, process.env.R2_ACCOUNT_ID, sha(csv)]))
  console.log({ tenant, bucket, plan })
  if (action && token !== plan) throw Error()
  stage = 'manifest'
  const lines = csv.toString('utf8').trim().split(/\r?\n/)
  if (
    lines.shift() !==
      'library,option_id,role,path,width,height,bytes,sha256,provenance,approval,r2_status' ||
    lines.length !== 80
  )
    throw Error()
  const seen = new Set<string>(),
    hashes = new Set<string>()
  const rows = []
  for (const line of lines) {
    // The first eight columns use a restricted alphabet. Free text may contain quoted commas.
    const [kind, id, role, file, w, h, size, hash] = line.split(',', 8)
    if (
      !kind ||
      !id ||
      !role ||
      !hash ||
      ![kind, id, role].every((v) => /^[a-z0-9_-]{1,32}$/.test(v)) ||
      !acceptsRole(kind, role) ||
      file !== [kind, id, role + '.jpg'].join('/')
    )
      throw Error()
    stage = 'local ' + file
    if (seen.has(id + '/' + role) || hashes.has(hash)) throw Error('duplicate')
    seen.add(id + '/' + role)
    hashes.add(hash)
    const abs = join(root, file)
    if ((await realpath(abs)) !== abs) throw Error()
    const image = await validateImage(id, role, abs)
    if (
      image.format !== 'jpeg' ||
      String(image.width) !== w ||
      String(image.height) !== h ||
      String(image.data.length) !== size ||
      sha(image.data) !== hash
    )
      throw Error()
    rows.push({ kind, id, role, abs, hash, key: tenant + '/' + image.path, size: image.data.length })
  }
  console.log(
    'validated',
    rows.length,
    'bytes',
    rows.reduce((n, r) => n + r.size, 0),
  )
  stage = 'configuration'
  const r2 = storage()
  if (!r2) throw Error()
  const db = connect(
    connection.parse(
      action === '--publish' ? process.env.MIGRATION_DATABASE_URL : process.env.DATABASE_URL,
    ),
    pino({ level: 'silent' }),
  )
  try {
    const inspect = () =>
      transaction(db, async (tx) => {
        await tx.query('SET TRANSACTION READ ONLY')
        await scope(tx, tenant)
        const info = await tx.query<{ approval: boolean; writer: boolean; enabled: boolean }>(
          `SELECT
 EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='gateway' AND table_name='visual_assets' AND column_name='approved_object_key') approval,
 has_table_privilege('gateway.visual_assets','INSERT') AND has_table_privilege('gateway.visual_assets','UPDATE') writer,
 coalesce(onboarding_config->'catalogue'->>'enabled','false')='true' enabled
 FROM gateway.tenants WHERE id=$1 AND status='active'`,
          [tenant],
        )
        const target = info.rows[0]
        if (!target) throw Error()
        const options = (
          await tx.query<{ id: string; kind: string; active: boolean }>(
            `SELECT id,kind,active FROM gateway.catalogue_options WHERE tenant_id IS NULL OR tenant_id=$1`,
            [tenant],
          )
        ).rows
        const mapped = (
          await tx.query<{ option_id: string; role: string; object_key: string }>(
            'SELECT option_id,role,object_key FROM gateway.visual_assets WHERE tenant_id=$1',
            [tenant],
          )
        ).rows
        const eligible = target.approval
          ? availableLibrary(await loadOptions(tx, tenant)).map((o) => o.id)
          : []
        return { target, options, mapped, eligible }
      })
    stage = 'tenant and schema'
    const before = await inspect()
    console.log(
      before.target,
      'options',
      before.options.length,
      'mappings',
      before.mapped.length,
      'eligible',
      before.eligible,
    )
    for (const o of before.options) {
      for (const role of ['preview', 'front', 'side', 'sheet', 'back', 'full', 'reference', 'result']) {
        if (acceptsRole(o.kind, role) && !seen.has(o.id + '/' + role)) {
          stage = 'missing ' + o.id + '/' + role
          throw Error()
        }
      }
    }
    for (const r of rows) {
      stage = 'database ' + r.id + '/' + r.role
      if (!before.options.some((o) => o.id === r.id && o.kind === r.kind)) throw Error()
      const mapping = before.mapped.find((m) => m.option_id === r.id && m.role === r.role)
      if (mapping && mapping.object_key !== r.key) throw Error('conflicting mapping')
    }
    console.log(
      'matched IDs and roles',
      rows.length,
      'inactive',
      before.options.filter((o) => !o.active).map((o) => o.id),
    )
    const existing = new Set<string>()
    stage = 'private object checks'
    for (let i = 0; i < rows.length; i += 4)
      await Promise.all(
        rows.slice(i, i + 4).map(async (r) => {
          if (await r2.exists(r.key)) {
            const data = await readFile(r.abs)
            if (sha(data) !== r.hash) throw Error()
            await r2.verify(r.key, data, 'image/jpeg')
            existing.add(r.key)
          }
        }),
      )
    console.log(
      'verified existing',
      existing.size,
      'new objects',
      rows.length - existing.size,
      'new mappings',
      rows.filter((r) => !before.mapped.some((m) => m.object_key === r.key)).length,
    )
    if (action === '--stage') {
      if (
        before.target.enabled ||
        rows.some((r) => !existing.has(r.key) && before.mapped.some((m) => m.object_key === r.key))
      )
        throw Error('Cannot stage mapped assets')
      for (const r of rows) {
        if (existing.has(r.key)) continue
        stage = 'private staging ' + r.id + '/' + r.role
        const data = await readFile(r.abs)
        if (sha(data) !== r.hash) throw Error()
        await r2.putNew(r.key, data, 'image/jpeg')
        await r2.verify(r.key, data, 'image/jpeg')
        existing.add(r.key)
      }
      console.log('private objects verified', existing.size, 'database unchanged')
    }
    if (action === '--publish') {
      stage = 'approval schema, tenant mode and writer privileges'
      if (!before.target.approval || !before.target.writer || before.target.enabled) throw Error()
      for (const r of rows.sort((a, b) => Number(a.role === 'preview') - Number(b.role === 'preview'))) {
        stage = 'publish ' + r.id + '/' + r.role
        const data = await readFile(r.abs)
        if (sha(data) !== r.hash) throw Error()
        if (!existing.has(r.key) || !before.mapped.some((m) => m.object_key === r.key)) {
          await applyAsset(
            db,
            {
              verify: r2.verify,
              put: async (key, bytes, type) => {
                if (!existing.has(key)) await r2.putNew(key, bytes, type)
                await r2.verify(key, bytes, type)
              },
            },
            '--publish',
            tenant,
            r.id,
            r.role,
            data,
            'jpeg',
            true,
          )
        }
      }
      stage = 'mapping readback'
      const after = await inspect()
      if (
        rows.some(
          (r) =>
            !after.mapped.some(
              (m) => m.option_id === r.id && m.role === r.role && m.object_key === r.key,
            ),
        )
      )
        throw Error()
      console.log('verified mappings', rows.length, 'eligible', after.eligible)
    }
    let signed = 0
    for (const r of rows.filter((r) => r.role === 'preview' && (action || existing.has(r.key)))) {
      stage = 'signed retrieval ' + r.id
      const link = await r2.sign(r.key)
      if (!link) throw Error()
      const response = await fetch(link, { redirect: 'error', signal: AbortSignal.timeout(12000) })
      if (
        !response.ok ||
        response.headers.get('content-type') !== 'image/jpeg' ||
        sha(Buffer.from(await response.arrayBuffer())) !== r.hash
      )
        throw Error()
      signed++
    }
    console.log('verified signed previews', signed)
    return { plan, signed }
  } finally {
    await db.end()
  }
}
export async function batchCli(args: string[]) {
  await runBatch(args).catch(() => {
    console.error('Stopped at', stage)
    process.exitCode = 1
  })
}
