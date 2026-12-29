import { createHash } from 'node:crypto'
import type { Database } from '../../database/client.js'
import { events } from '../../database/schema/index.js'
export async function persist(db: Database, body: Buffer, payload: unknown) {
  const hash = createHash('sha256').update(body).digest('hex')
  await db
    .insert(events)
    .values({ hash, payload })
    .onConflictDoNothing({ target: [events.provider, events.hash] })
}
