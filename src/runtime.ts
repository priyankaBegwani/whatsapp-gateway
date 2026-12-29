import { pino } from 'pino'
import { createApp } from './app.js'
import { connect, ready } from './database/client.js'
import type { HttpConfig, WorkerConfig } from './config/env.js'
import { persist } from './modules/webhooks/ingest.js'
import { metaSender } from './providers/meta-whatsapp/send.js'
import { sendOne } from './modules/outbound/processor.js'
import { poll, processOne } from './workers/processor.js'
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
        'WHATSAPP_ACCESS_TOKEN',
        'err',
      ],
      remove: true,
    },
  })
  const pool = connect(config.DATABASE_URL, logger)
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
            ingest: (bytes, payload) => persist(pool, bytes, payload),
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
  const loops: Promise<void>[] = []
  if (enabled) {
    loops.push(poll(() => processOne(pool, config, logger), logger, stop.signal, 'inbox'))
    if (config.OUTBOUND_ENABLED && config.WHATSAPP_ACCESS_TOKEN) {
      const sender = metaSender(config.WHATSAPP_GRAPH_API_VERSION, config.WHATSAPP_ACCESS_TOKEN)
      loops.push(
        poll(
          () => sendOne(pool, config.OUTBOUND_MAX_ATTEMPTS, sender, logger),
          logger,
          stop.signal,
          'outbound',
        ),
      )
    }
  }
  const loop = Promise.all(loops)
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
