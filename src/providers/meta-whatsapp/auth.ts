import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
export function validToken(input: unknown, expected: string) {
  const hash = (v: string) => createHash('sha256').update(v).digest()
  return typeof input === 'string' && timingSafeEqual(hash(input), hash(expected))
}
export function authenticated(body: Buffer, header: string | undefined, secret: string) {
  if (!header || !/^sha256=[a-fA-F0-9]{64}$/.test(header)) return false
  return timingSafeEqual(
    createHmac('sha256', secret).update(body).digest(),
    Buffer.from(header.slice(7), 'hex'),
  )
}
