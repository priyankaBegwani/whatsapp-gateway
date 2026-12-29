import { pino } from 'pino'
import { createApp } from './app.js'
import { connect, ready } from './database/client.js'
import type { HttpConfig, WorkerConfig } from './config/env.js'
import { persist } from './modules/webhooks/ingest.js'
import { poll } from './workers/processor.js'
import { createServer } from 'node:http'
import { once } from 'node:events'

export async function start(config: HttpConfig | WorkerConfig) {
  const logger = pino({
    level: config.LOG_LEVEL,
    redact: {
      paths: [
        'req',
        'res',
        'headers',
        'payload',
        'body',
        'token',
        'secret',
        'password',
        'DATABASE_URL',
        'META_APP_SECRET',
        'WHATSAPP_VERIFY_TOKEN',
        'err',
      ],
      remove: true,
    },
  })
  const { db, pool } = connect(config.DATABASE_URL, logger)
  const enabled = !('PORT' in config) || config.EVENT_PROCESSOR_ENABLED
  const stop = new AbortController()
  const check = async () => {
    if (stop.signal.aborted) throw Error('draining')
    await ready(pool, enabled)
  }
  const server =
    'PORT' in config
      ? createServer(
          { requestTimeout: 15000, headersTimeout: 10000 },
          createApp({
            logger,
            config,
            ready: check,
            ingest: (bytes, payload) => persist(db, bytes, payload),
          }),
        )
      : null
  try {
    await check()
    if (server && 'PORT' in config) {
      server.listen(config.PORT, '0.0.0.0')
      await once(server, 'listening')
    }
  } catch {
    logger.fatal('startup failed: check database access, migrations and port')
    await pool.end()
    process.exitCode = 1
    return
  }
  const loop = enabled ? poll(db, config, logger, stop.signal) : Promise.resolve()
  logger.info({ http: Boolean(server), processor: enabled }, 'gateway ready')
  async function shutdown() {
    if (stop.signal.aborted) return
    stop.abort()
    const timer = setTimeout(() => process.exit(1), 25000).unref()
    const closed = server
      ? new Promise<void>((resolve) => server.close(() => resolve()))
      : Promise.resolve()
    await Promise.all([loop, closed])
    await pool.end()
    clearTimeout(timer)
  }
  for (const signal of ['SIGTERM', 'SIGINT'])
    process.on(signal, () => {
      void shutdown()
    })
}
