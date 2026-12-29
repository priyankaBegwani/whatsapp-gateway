import { createHash } from 'node:crypto'
import type { Database } from '../../database/client.js'
import { insertEvent } from '../../database/repositories/inbox.js'
export async function persist(db: Database, body: Buffer, payload: unknown) {
  await insertEvent(db, createHash('sha256').update(body).digest('hex'), payload)
}
