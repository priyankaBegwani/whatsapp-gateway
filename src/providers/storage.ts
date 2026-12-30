import { S3Client, GetObjectCommand, PutObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import sharp from 'sharp'
import { createHash } from 'node:crypto'
import { z } from 'zod'
export function storage() {
  const {
    R2_ACCOUNT_ID: account,
    R2_BUCKET: Bucket,
    R2_ACCESS_KEY_ID: accessKeyId,
    R2_SECRET_ACCESS_KEY: secretAccessKey,
  } = process.env
  if (!account || !Bucket || !accessKeyId || !secretAccessKey || !/^([a-f0-9]{32})$/i.test(account))
    return
  const client = new S3Client({
    endpoint: 'https://' + account + '.r2.cloudflarestorage.com',
    region: 'auto',
    credentials: { accessKeyId, secretAccessKey },
    maxAttempts: 1,
  })
  return {
    async exists(Key: string) {
      try {
        await client.send(new HeadObjectCommand({ Bucket, Key }), {
          abortSignal: AbortSignal.timeout(10000),
        })
        return true
      } catch (error) {
        if (error instanceof Error && error.name === 'NotFound') return false
        throw error
      }
    },
    async putNew(Key: string, Body: Buffer, ContentType: string) {
      await client.send(new PutObjectCommand({ Bucket, Key, Body, ContentType, IfNoneMatch: '*' }), {
        abortSignal: AbortSignal.timeout(12000),
      })
    },
    async sign(Key: string) {
      try {
        const obj = await client.send(new HeadObjectCommand({ Bucket, Key }), {
          abortSignal: AbortSignal.timeout(3000),
        })
        if (
          !obj.ContentLength ||
          obj.ContentLength > 5000000 ||
          !['image/jpeg', 'image/png'].includes(obj.ContentType ?? '')
        )
          return
        return await getSignedUrl(client, new GetObjectCommand({ Bucket, Key }), { expiresIn: 900 })
      } catch {
        return
      }
    },
    async verify(Key: string, expected: Buffer, type: string) {
      const response = await client.send(new GetObjectCommand({ Bucket, Key }), {
        abortSignal: AbortSignal.timeout(12000),
      })
      if (
        !response.Body ||
        response.ContentLength !== expected.length ||
        response.ContentType !== type
      ) {
        if (response.Body && 'destroy' in response.Body) response.Body.destroy()
        throw Error('Published asset metadata mismatch')
      }
      if (!expected.equals(await response.Body.transformToByteArray()))
        throw Error('Published bytes mismatch')
    },
    async put(Key: string, Body: Buffer, ContentType: string) {
      await client.send(new PutObjectCommand({ Bucket, Key, Body, ContentType }), {
        abortSignal: AbortSignal.timeout(12000),
      })
    },
  }
}
export async function retrieve(version: string, token: string, id: string, phone: string, get = fetch) {
  const headers = { Authorization: 'Bearer ' + token }
  const options = { headers, redirect: 'error' as const, signal: AbortSignal.timeout(12000) }
  if (!/^\d+$/.test(id)) throw Error('missing')
  const info = await get(
    'https://graph.facebook.com/' + version + '/' + id + '?phone_number_id=' + encodeURIComponent(phone),
    options,
  )
  if (!info.ok) throw Error('missing')
  const data = z
    .object({ url: z.url(), file_size: z.number().positive(), sha256: z.string().optional() })
    .parse(await info.json())
  const url = new URL(data.url)
  if (url.protocol !== 'https:' || url.host !== 'lookaside.fbsbx.com' || data.file_size > 16000000)
    throw Error('size')
  const response = await get(url, options)
  if (!response.ok || !response.body) throw Error('missing')
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const part of response.body) {
    size += part.length
    if (size > data.file_size) throw Error('size')
    chunks.push(part)
  }
  const bytes = Buffer.concat(chunks)
  const digest = createHash('sha256').update(bytes).digest('hex')
  if (
    size !== data.file_size ||
    (data.sha256 && ![digest, Buffer.from(digest, 'hex').toString('base64')].includes(data.sha256))
  )
    throw Error('missing')
  const image = sharp(bytes, { failOn: 'warning', limitInputPixels: 40000000 })
  const meta = await image.metadata()
  if (!['jpeg', 'png'].includes(meta.format) || Math.min(meta.width, meta.height) < 600)
    throw Error('quality')
  await image.resize(600).raw().toBuffer()
  return { bytes, digest, type: 'image/' + meta.format }
}
