import { z } from 'zod'
import type { WorkerConfig } from '../../config/env.js'
const text = z.string().trim().min(1).max(800)
export const workflowSchema = z.strictObject({
  catalogue: z
    .strictObject({
      enabled: z.boolean().default(false),
      demo: z.boolean().default(false),
      gallery: z.boolean().default(false),
      carousel: z.boolean().default(false),
      flowId: z.string().regex(/^\d+$/).optional(),
      quick: z.boolean().default(true),
      preset: z.boolean().default(true),
      custom: z.boolean().default(true),
      history: z.boolean().default(true),
      hindi: z.boolean().default(true),
      support: z
        .string()
        .regex(/^\+?[1-9]\d{6,14}$/)
        .optional(),
      pricing: text.optional(),
      photoWorkflow: z.boolean().default(false),
      generation: z.boolean().default(false),
      payments: z.boolean().default(false),
      version: z.number().int().positive().default(1),
      labels: z.record(z.string(), z.tuple([text.max(20), text.max(20)])).default({}),
    })
    .refine((f) => (!f.generation && !f.payments) || (f.enabled && f.photoWorkflow))
    .optional(),
  businessName: text.max(120),
  welcomeMessage: text,
  enabled: z.boolean(),
  language: z.literal('en'),
  requireCompany: z.boolean(),
  purpose: text,
  askName: text,
  confirmName: text,
  askCompany: text,
  confirmation: text,
})
export type Workflow = z.infer<typeof workflowSchema>
export function workflow(env: WorkerConfig, settings: unknown): Workflow {
  return workflowSchema.parse({
    businessName: env.BUSINESS_DISPLAY_NAME,
    welcomeMessage: env.WELCOME_MESSAGE,
    enabled: env.REGISTRATION_ENABLED,
    language: env.DEFAULT_LANGUAGE,
    requireCompany: true,
    purpose: 'We use your details to identify you and keep your requests together.',
    askName: 'What name should we use for you?',
    confirmName: 'Should we use “{name}”? Reply yes or type your preferred name.',
    askCompany: 'What is your company name?',
    confirmation: 'Thank you. Your registration is complete.',
    ...workflowSchema.partial().parse(settings),
  })
}
