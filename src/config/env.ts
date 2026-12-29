import { z } from 'zod'
const secret = z.string().trim().min(1)
const positive = z.coerce.number().int().positive()
export const connection = z.url({ protocol: /^postgres(ql)?$/ }).refine((value) => {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  return Boolean(url.hostname) && !url.search && !url.hash
}, 'Use a PostgreSQL URI without query parameters')
export const workerEnv = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent']).default('info'),
  DATABASE_URL: connection,
  EVENT_MAX_ATTEMPTS: positive.max(50).default(5),
  EVENT_LEASE_SECONDS: positive.max(3600).default(120),
})
export const httpEnv = workerEnv.extend({
  PORT: positive.max(65535).default(3000),
  META_APP_SECRET: secret,
  WHATSAPP_VERIFY_TOKEN: secret,
  WEBHOOK_MAX_BODY_SIZE: z
    .string()
    .regex(/^[1-9]\d{0,7}(kb|mb|b)$/i)
    .default('1mb')
    .transform((s) => {
      const unit = s.toLowerCase()
      return parseInt(s, 10) * (unit.endsWith('mb') ? 1048576 : unit.endsWith('kb') ? 1024 : 1)
    })
    .pipe(
      z
        .number()
        .int()
        .positive()
        .max(10 * 1048576),
    ),
  EVENT_PROCESSOR_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
})
export function load<T>(schema: z.ZodType<T>): T {
  const result = schema.safeParse(process.env)
  if (!result.success)
    throw Error(
      'Missing or invalid settings: ' + result.error.issues.map((i) => i.path.join('.')).join(', '),
    )
  return result.data
}
export type HttpConfig = z.output<typeof httpEnv>
export type WorkerConfig = z.output<typeof workerEnv>
