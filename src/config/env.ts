import { z } from 'zod'
const secret = z.string().trim().min(1)
const positive = z.coerce.number().int().positive()
export const connection = z.url({ protocol: /^postgres(ql)?$/ }).refine((value) => {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  return Boolean(url.hostname) && !url.search && !url.hash
}, 'Use a PostgreSQL URI without query parameters')
const flag = z.enum(['true', 'false']).transform((v) => v === 'true')
const common = z.object({
  BUSINESS_DISPLAY_NAME: z.string().trim().min(1).max(120).default('Our team'),
  WELCOME_MESSAGE: z.string().trim().min(1).max(800).default('Welcome to {business}!'),
  REGISTRATION_ENABLED: flag.default(true),
  DEFAULT_LANGUAGE: z.literal('en').default('en'),
  OUTBOUND_ENABLED: flag.default(false),
  OUTBOUND_MAX_ATTEMPTS: positive.max(10).default(5),
  WHATSAPP_ACCESS_TOKEN: z.string().trim().optional(),
  WHATSAPP_GRAPH_API_VERSION: z
    .string()
    .regex(/^v[1-9]\d*\.0$/)
    .default('v26.0'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent']).default('info'),
  DATABASE_URL: connection,
  EVENT_MAX_ATTEMPTS: positive.max(50).default(5),
  EVENT_LEASE_SECONDS: positive.max(3600).default(120),
})
const tokenCheck = (v: z.output<typeof common>) =>
  !v.OUTBOUND_ENABLED || Boolean(v.WHATSAPP_ACCESS_TOKEN)
const tokenIssue = { path: ['WHATSAPP_ACCESS_TOKEN'], message: 'Token required for sending' }
export const workerEnv = common.refine(tokenCheck, tokenIssue)
export const httpEnv = common
  .extend({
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
  .refine(tokenCheck, tokenIssue)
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
