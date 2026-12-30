import sharp from 'sharp'
import { z } from 'zod'
import type { storage } from './storage.js'
import type { Selection, Option, Item } from '../database/repositories/catalogue.js'
import { validSelection } from '../modules/catalogue/library.js'

type Store = Pick<NonNullable<ReturnType<typeof storage>>, 'putNew' | 'signInput' | 'exists'>
export type Generation = {
  tenant: string
  contact: string
  photo: string
  attempt: string
  preferences: Selection
  instructions: string | null
  previous: string | undefined
  items: Item[]
  library: Option[]
  provider: string | null
}
export type Result =
  | { status: 'pending'; id: string; preferences?: Selection }
  | { status: 'success'; key: string; preferences: Selection }
  | { status: 'failed' | 'unknown' | 'retry' }
export function generationConfig() {
  const url = process.env.CATALOGUE_API_BASE_URL
  const key = process.env.CATALOGUE_API_KEY
  if (!url || !key || key.length < 32) return
  const target = new URL(url)
  if (
    target.protocol !== 'https:' ||
    target.username ||
    target.password ||
    target.pathname !== '/' ||
    target.search ||
    target.hash
  )
    return
  return {
    url: target.origin + '/api/v1/photos',
    key,
    analysis: process.env.CATALOGUE_ANALYSIS_ENABLED === 'true',
  }
}
type Config = { url: string; key: string; analysis?: boolean }
async function analyse(config: Config, input: unknown, http: typeof fetch) {
  const response = await http(new URL('/api/v1/analysis', config.url), {
    method: 'POST',
    body: JSON.stringify(input),
    headers: { authorization: 'Bearer ' + config.key, 'content-type': 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  })
  if (!response.ok) throw Error('Analysis unavailable')
  return response.json() as Promise<unknown>
}
export async function detect(config: Config, image: string, http: typeof fetch = fetch) {
  const data = await analyse(config, { kind: 'garment', image }, http)
  return z.object({ garment: z.string().trim().min(1).max(64) }).parse(data).garment
}
export function mergeChanges(s: Selection, patch: unknown, library: Option[]) {
  const id = z
    .string()
    .regex(/^[a-z0-9_-]{1,32}$/)
    .optional()
  const { pose, ...changes } = z
    .strictObject({ pose: id, character: id, style: id, background: id, output: id })
    .parse(patch)
  const result: Selection = { ...s }
  for (const [kind, value] of Object.entries(changes)) {
    if (value && !library.some((o) => o.kind === kind && o.id === value))
      throw Error('Unavailable preference')
    if (value) Object.assign(result, { [kind]: value })
  }
  if (pose) {
    result.poses = [pose]
    delete result.package
  }
  if (!validSelection(result, library)) throw Error('Unavailable selection')
  return result
}
export function catalogueApi(config: Config, store: Store, http: typeof fetch = fetch) {
  return async function run(w: Generation): Promise<Result> {
    let s = w.preferences
    if (!w.provider && w.instructions && config.analysis) {
      try {
        const patch = await analyse(
          config,
          {
            kind: 'changes',
            instructions: w.instructions,
            options: w.library
              .filter((o) => ['style', 'character', 'pose', 'background', 'output'].includes(o.kind))
              .map(({ id, title, kind }) => ({ id, title, kind })),
          },
          http,
        )
        s = mergeChanges(s, patch, w.library)
      } catch {
        return { status: 'failed' }
      }
    }
    const key = [w.tenant, 'customers', w.contact, 'photos', w.photo, w.attempt + '.jpg'].join('/')
    const request = {
      headers: { authorization: 'Bearer ' + config.key, 'content-type': 'application/json' },
      redirect: 'error' as const,
      signal: AbortSignal.timeout(35000),
    }
    if (!w.provider) {
      if (!validSelection(s, w.library) || !!w.instructions !== !!w.previous) return { status: 'failed' }
      const garments = w.items
        .filter((i) => i.group_no === (s.group ?? 1) && i.state === 'stored')
        .map((i) => i.object_key)
      const refs: [string, string | undefined][] = []
      const opt = (id?: string) => w.library.find((o) => o.id === id)
      const character = opt(s.character)
      refs.push(
        ['character identity: ' + character?.title, character?.assets.front],
        ['character profile', character?.assets.side],
        ['background only', opt(s.background)?.assets.reference],
        ['pose only', opt(s.poses?.[0])?.assets.reference],
      )
      if (w.previous) refs.push(['previous photo to revise', w.previous])
      const keys = [...garments, ...refs.map((r) => r[1])]
      if (!garments.length || keys.length > 16 || keys.some((k) => !k?.startsWith(w.tenant + '/')))
        return { status: 'failed' }
      const images = await Promise.all(keys.map((k) => store.signInput(k!)))
      const settings = [s.style, s.character, s.background, s.poses?.[0], s.output]
        .map((id) => opt(id)?.title)
        .concat(s.notes, s.details?.[s.group ?? 1])
        .filter(Boolean)
        .join(' · ')
      const body = JSON.stringify({
        images,
        garmentCount: garments.length,
        refs: refs.map((r) => r[0]),
        settings,
        changes: w.instructions ?? undefined,
      })
      try {
        const response = await http(config.url, { ...request, method: 'POST', body })
        if ([400, 401, 403, 422].includes(response.status)) return { status: 'failed' }
        if (response.status !== 202) return { status: 'unknown' }
        const id = z
          .object({ requestId: z.string().regex(/^[a-zA-Z0-9_-]{8,128}$/) })
          .parse(await response.json()).requestId
        return { status: 'pending', id, ...(w.instructions ? { preferences: s } : {}) }
      } catch {
        return { status: 'unknown' }
      }
    }
    if (await store.exists(key)) return { status: 'success', key, preferences: s }
    const response = await http(config.url + '/' + encodeURIComponent(w.provider), request)
    if (response.status === 202) return { status: 'pending', id: w.provider }
    if (!response.ok) return { status: 'retry' }
    if (!response.headers.get('content-type')?.startsWith('image/jpeg')) {
      return ((await response.json()) as { status: string }).status === 'failed'
        ? { status: 'failed' }
        : { status: 'retry' }
    }
    if (!response.body) return { status: 'retry' }
    const parts: Uint8Array[] = []
    let size = 0
    for await (const chunk of response.body) {
      size += chunk.length
      if (size > 16000000) throw Error('Image size')
      parts.push(chunk)
    }
    const image = sharp(Buffer.concat(parts), { limitInputPixels: 40000000, failOn: 'warning' })
    const meta = await image.metadata()
    if (meta.format !== 'jpeg' || Math.min(meta.width, meta.height) < 600) throw Error('Invalid output')
    const bytes = await image.jpeg({ quality: 94 }).toBuffer()
    if (bytes.length > 5000000) throw Error('Output too large')
    await store.putNew(key, bytes, 'image/jpeg')
    return { status: 'success', key, preferences: s }
  }
}
