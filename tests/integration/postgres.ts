import { randomUUID } from 'node:crypto'
import { pino } from 'pino'
import { connect } from '../../src/database/client.js'
export const logger = pino({ level: 'silent' })

export async function temporaryDatabase() {
  const ownerUrl = new URL(process.env.TEST_ADMIN_URL!)
  const runtime = new URL(process.env.TEST_RUNTIME_URL!)
  if (
    ownerUrl.hostname !== '127.0.0.1' ||
    runtime.host !== ownerUrl.host ||
    runtime.username !== 'gateway_app' ||
    ownerUrl.search ||
    runtime.search
  )
    throw Error('Use local test roles')
  const name = 'test_' + randomUUID().replaceAll('-', '')
  const control = connect(ownerUrl.href, logger)
  ownerUrl.pathname = runtime.pathname = '/' + name
  try {
    await control.query('CREATE DATABASE ' + name)
  } catch (error) {
    await control.end()
    throw error
  }
  const owner = connect(ownerUrl.href, logger)
  let db = connect(runtime.href, logger)
  return {
    owner,
    runtime,
    get db() {
      return db
    },
    async restart() {
      await db.end()
      db = connect(runtime.href, logger)
    },
    async close() {
      await Promise.all([db.end(), owner.end()])
      try {
        await control.query('DROP DATABASE ' + name)
      } finally {
        await control.end()
      }
    },
  }
}
