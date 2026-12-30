import { createHash } from 'node:crypto'
import type { Option, Selection } from '../../database/repositories/catalogue.js'

const roles = new Map<string, string[]>([
  ['character', ['preview', 'sheet', 'front', 'side', 'back', 'full']],
  ['background', ['preview', 'reference']],
  ['pose', ['preview', 'reference']],
  ['style', ['preview']],
  ['output', ['preview']],
  ['gallery', ['preview']],
  ['sample', ['preview', 'result']],
  ['package', []],
])
export function acceptsRole(kind: string, role: string) {
  return roles.get(kind)?.includes(role) ?? false
}

// Only approved mappings from loadOptions enter this function.
export function availableLibrary(options: Option[]) {
  const complete = options.filter((o) => roles.get(o.kind)?.every((r) => o.assets[r]?.trim()))
  const ready = new Map(complete.map((o) => [o.id, o.kind]))
  const has = (kind: string, id?: string) => !!id && ready.get(id) === kind
  // Resolve leaves before presets and packages, then prerecorded samples.
  for (const kind of ['style', 'package', 'sample']) {
    for (const o of complete.filter((o) => o.kind === kind)) {
      const c = o.config
      const valid =
        kind === 'sample'
          ? has('style', c.style) && has('package', c.package) && has('output', c.output)
          : Array.isArray(c.poses) &&
            c.poses.length > 0 &&
            c.poses.every((id) => has('pose', id)) &&
            (kind === 'package' || (has('character', c.character) && has('background', c.background)))
      if (!valid) ready.delete(o.id)
    }
  }
  return complete.filter((o) => ready.has(o.id))
}
export function libraryDigest(options: Option[]) {
  return createHash('sha256').update(JSON.stringify(options)).digest('hex')
}
export function validSelection(s: Selection, options: Option[]) {
  const has = (kind: string, id?: string) => options.some((o) => o.id === id && o.kind === kind)
  return (
    has('style', s.style) &&
    has('background', s.background) &&
    has('character', s.character) &&
    has('output', s.output) &&
    (!s.package || has('package', s.package)) &&
    (!s.sample || has('sample', s.sample)) &&
    !!s.poses?.length &&
    s.poses.every((id) => has('pose', id))
  )
}
