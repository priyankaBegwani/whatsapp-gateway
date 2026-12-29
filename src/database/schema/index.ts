import { sql } from 'drizzle-orm'
import {
  pgSchema,
  uuid,
  text,
  timestamp,
  jsonb,
  integer,
  unique,
  index,
  foreignKey,
  check,
} from 'drizzle-orm/pg-core'
export const gateway = pgSchema('gateway')
const id = () => uuid('id').primaryKey().defaultRandom()
const time = (name: string) => timestamp(name, { withTimezone: true })
const created = () => time('created_at').defaultNow().notNull()
const updated = () => time('updated_at').defaultNow().notNull()
const status = () =>
  text('status', { enum: ['active', 'disabled'] })
    .notNull()
    .default('active')
export const tenants = gateway.table(
  'tenants',
  {
    id: id(),
    name: text('name').notNull(),
    status: status(),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [check('tenant_status', sql`${t.status} in ('active','disabled')`)],
)
export const accounts = gateway.table(
  'whatsapp_accounts',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    wabaId: text('waba_id').notNull(),
    phoneId: text('phone_number_id').unique().notNull(),
    displayPhone: text('display_phone_number').notNull(),
    status: status(),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    check('account_status', sql`${t.status} in ('active','disabled')`),
  ],
)
const scoped = () => ({
  tenantId: uuid('tenant_id').notNull(),
  accountId: uuid('whatsapp_account_id').notNull(),
})
export const contacts = gateway
  .table(
    'contacts',
    {
      id: id(),
      ...scoped(),
      userId: text('whatsapp_user_id').notNull(),
      displayName: text('display_name'),
      nameObservedAt: time('name_observed_at'),
      createdAt: created(),
      updatedAt: updated(),
    },
    (t) => [
      foreignKey({
        name: 'contact_account',
        columns: [t.tenantId, t.accountId],
        foreignColumns: [accounts.tenantId, accounts.id],
      }),
      unique().on(t.accountId, t.userId),
      unique('scoped_contact').on(t.tenantId, t.accountId, t.id),
    ],
  )
  .enableRLS()
export const events = gateway.table(
  'webhook_events',
  {
    id: id(),
    provider: text('provider').notNull().default('meta'),
    hash: text('payload_hash').notNull(),
    payload: jsonb('raw_payload').notNull(),
    state: text('processing_status', {
      enum: ['pending', 'processing', 'processed', 'review', 'failed'],
    })
      .notNull()
      .default('pending'),
    attempts: integer('processing_attempts').notNull().default(0),
    receivedAt: time('received_at').defaultNow().notNull(),
    processedAt: time('processed_at'),
    lastError: text('last_error'),
    availableAt: time('available_at').notNull().defaultNow(),
    claim: uuid('claim_id'),
  },
  (t) => [
    unique().on(t.provider, t.hash),
    index('inbox_due')
      .on(t.availableAt, t.receivedAt)
      .where(sql`${t.state} in ('pending','processing')`),
    check(
      'valid_state',
      sql`${t.state} in ('pending','processing','processed','review','failed') and (${t.state}='processing')=(${t.claim} is not null) and ${t.attempts}>=0`,
    ),
  ],
)
const providerFields = () => ({
  ...scoped(),
  messageId: text('provider_message_id').notNull(),
  sentAt: time('provider_timestamp').notNull(),
  createdAt: created(),
})
export const messages = gateway
  .table(
    'messages',
    {
      id: id(),
      ...providerFields(),
      contactId: uuid('contact_id').notNull(),
      direction: text('direction').notNull().default('inbound'),
      kind: text('message_type').notNull(),
      body: text('text_content'),
      normalized: jsonb('normalized_payload').notNull(),
      raw: jsonb('provider_payload').notNull(),
    },
    (t) => [
      foreignKey({
        name: 'message_contact',
        columns: [t.tenantId, t.accountId, t.contactId],
        foreignColumns: [contacts.tenantId, contacts.accountId, contacts.id],
      }),
      unique('account_message').on(t.accountId, t.messageId),
      index('contact_timeline').on(t.tenantId, t.contactId, t.sentAt),
      index('message_age').on(t.createdAt),
    ],
  )
  .enableRLS()
export const statuses = gateway
  .table(
    'message_status_events',
    {
      id: id(),
      ...providerFields(),
      status: text('status').notNull(),
      recipient: text('participant_id').notNull().default(''),
      errors: jsonb('error_details'),
      raw: jsonb('provider_payload').notNull(),
    },
    (t) => [
      foreignKey({
        name: 'status_account',
        columns: [t.tenantId, t.accountId],
        foreignColumns: [accounts.tenantId, accounts.id],
      }),
      unique('status_identity').on(t.accountId, t.messageId, t.recipient, t.status, t.sentAt),
      index('status_age').on(t.createdAt),
    ],
  )
  .enableRLS()
