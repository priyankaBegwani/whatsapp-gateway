import { randomUUID } from 'node:crypto'
import express, { type ErrorRequestHandler } from 'express'
import helmet from 'helmet'
import type { Logger } from 'pino'
import type { HttpConfig } from './config/env.js'
import { authenticated, validToken } from './providers/meta-whatsapp/auth.js'
import { envelope } from './providers/meta-whatsapp/payload.js'

interface Dependencies {
  payment?: (body: Buffer, signature: string, id: string) => Promise<boolean>
  config: HttpConfig
  logger: Logger
  ingest: (body: Buffer, payload: unknown) => Promise<void>
  ready: () => Promise<void>
}
export function createApp({ config, logger, ingest, ready, payment }: Dependencies) {
  const app = express()
  app.disable('x-powered-by')
  app.disable('etag')
  app.set('query parser', 'simple')
  app.use(helmet())
  app.use((req, res, next) => {
    const requestId = randomUUID()
    res.set('X-Request-ID', requestId).set('Cache-Control', 'no-store')
    const start = performance.now()
    res.on('finish', () =>
      logger.info(
        {
          requestId,
          method: req.method,
          status: res.statusCode,
          ms: Math.round(performance.now() - start),
        },
        'request',
      ),
    )
    next()
  })
  app.get('/health', (_req, res) => res.json({ ok: true }))
  app.get('/ready', async (_req, res) => {
    try {
      await ready()
      res.json({ ok: true })
    } catch {
      res.status(503).json({ ok: false })
    }
  })
  const path = '/webhooks/whatsapp'
  if (payment)
    app.post(
      '/webhooks/razorpay',
      express.raw({ type: 'application/json', inflate: false, limit: '256kb' }),
      async (req, res) => {
        if (!Buffer.isBuffer(req.body)) {
          res.sendStatus(400)
          return
        }
        const ok = await payment(
          req.body,
          req.get('X-Razorpay-Signature') ?? '',
          req.get('X-Razorpay-Event-Id') ?? '',
        )
        res.sendStatus(ok ? 200 : 401)
      },
    )
  app.get(path, (req, res) => {
    const q = req.query
    const challenge = q['hub.challenge']
    if (q['hub.mode'] !== 'subscribe' || typeof challenge !== 'string' || !challenge) {
      res.sendStatus(400)
      return
    }
    if (!validToken(q['hub.verify_token'], config.WHATSAPP_VERIFY_TOKEN)) {
      res.sendStatus(403)
      return
    }
    res.type('text/plain').send(challenge)
  })
  app.post(
    path,
    express.raw({ type: () => true, inflate: false, limit: config.WEBHOOK_MAX_BODY_SIZE }),
    async (req, res) => {
      const bytes: unknown = req.body
      if (
        !Buffer.isBuffer(bytes) ||
        !authenticated(bytes, req.get('x-hub-signature-256'), config.META_APP_SECRET)
      ) {
        res.sendStatus(401)
        return
      }
      if (!req.is('application/json')) {
        res.sendStatus(415)
        return
      }
      let payload: unknown
      try {
        payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
        if (!envelope.safeParse(payload).success) {
          res.sendStatus(400)
          return
        }
      } catch {
        res.sendStatus(400)
        return
      }
      try {
        await ingest(bytes, payload)
      } catch {
        logger.error({ requestId: res.get('x-request-id') }, 'inbox write failed')
        res.set('Retry-After', '5').sendStatus(503)
        return
      }
      res.sendStatus(200)
    },
  )
  app.use((_req, res) => res.sendStatus(404))
  const errors: ErrorRequestHandler = (err, _req, res, _next) => {
    const status = [400, 413, 415].includes(err?.status) ? err.status : 500
    logger.warn({ requestId: res.get('x-request-id'), status }, 'request failed')
    if (!res.headersSent) res.sendStatus(status)
  }
  app.use(errors)
  return app
}
