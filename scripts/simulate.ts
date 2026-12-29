import { sample, sign, testSecret } from '../tests/fixtures/meta.js'
const port = Number(process.env.PORT ?? 3000)
if (process.env.NODE_ENV === 'production' || !Number.isInteger(port) || port < 1 || port > 65535)
  throw Error('Local development only')
const raw = JSON.stringify(
  sample(process.env.SEED_PHONE_NUMBER_ID || '2001', process.env.SEED_WABA_ID || '1001'),
)
const response = await fetch('http://127.0.0.1:' + port + '/webhooks/whatsapp', {
  method: 'POST',
  redirect: 'error',
  body: raw,
  headers: {
    'content-type': 'application/json',
    'x-hub-signature-256': sign(raw, process.env.TEST_APP_SECRET || testSecret),
  },
  signal: AbortSignal.timeout(10000),
})
console.log('Synthetic delivery HTTP', response.status)
if (!response.ok) process.exitCode = 1
