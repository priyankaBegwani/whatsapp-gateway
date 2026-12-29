import { defineConfig } from 'drizzle-kit'
import { existsSync } from 'node:fs'
if (existsSync('.env')) process.loadEnvFile()
const uri = process.env.MIGRATION_DATABASE_URL
function migrationUrl(input: string) {
  if (!URL.canParse(input)) throw Error('Invalid migration URI')
  const parsed = new URL(input)
  if (
    !['postgresql:', 'postgres:'].includes(parsed.protocol) ||
    !parsed.hostname ||
    parsed.search ||
    parsed.hash
  )
    throw Error('Use a PostgreSQL migration URI without query parameters')
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname))
    parsed.searchParams.set('sslmode', 'verify-full')
  return parsed.href
}
const url = uri ? migrationUrl(uri) : undefined
if (process.argv.includes('migrate') && !url) throw Error('Set MIGRATION_DATABASE_URL for migrations')
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/database/schema/index.ts',
  out: './drizzle',
  schemaFilter: ['gateway'],
  dbCredentials: { url: url ?? '' },
})
