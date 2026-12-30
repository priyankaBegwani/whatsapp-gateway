import { S3Client, GetObjectCommand, PutObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import sharp from 'sharp'
import { createHash } from 'node:crypto'
import { z } from 'zod'
// Leave headroom for clients that centre-crop the card to a wider aspect ratio.
export async function carouselPreview(bytes: Buffer) {
  const background = '#f3f1ed'
  return sharp(bytes, { limitInputPixels: 40000000 })
    .rotate()
    .flatten({ background })
    .resize(1200, 552, { fit: 'contain', background })
    .extend({ top: 62, bottom: 62, left: 0, right: 0, background })
    .jpeg({ quality: 92 })
    .toBuffer()
}
export async function brandPhoto(bytes: Buffer, logo: Buffer) {
  const base = sharp(bytes, { limitInputPixels: 40000000 })
  const { width, height } = await base.metadata()
  const stamp = await sharp(logo, { limitInputPixels: 40000000 })
    .rotate()
    .resize({
      width: Math.round(width * 0.18),
      height: Math.round(height * 0.12),
      fit: 'inside',
      withoutEnlargement: true,
    })
    .png()
    .toBuffer({ resolveWithObject: true })
  const margin = Math.round(width * 0.03)
  return base
    .composite([{ input: stamp.data, top: margin, left: width - margin - stamp.info.width }])
    .jpeg({ quality: 94 })
    .toBuffer()
}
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
  async function read(Key: string) {
    const object = await client.send(new GetObjectCommand({ Bucket, Key }), {
      abortSignal: AbortSignal.timeout(12000),
    })
    if (!object.Body || !object.ContentLength || object.ContentLength > 16000000)
      throw Error('Invalid image')
    return Buffer.from(await object.Body.transformToByteArray())
  }
  const store = {
    signInput(Key: string) {
      return getSignedUrl(client, new GetObjectCommand({ Bucket, Key }), { expiresIn: 900 })
    },
    async brand(key: string, logo: string) {
      if (key.split('/')[0] !== logo.split('/')[0]) throw Error('Wrong tenant')
      const output = key.replace(/\.jpg$/, '-branded.jpg')
      if (!(await this.exists(output))) {
        const result = await brandPhoto(await read(key), await read(logo))
        if (result.length > 5000000) throw Error('Image too large')
        await this.putNew(output, result, 'image/jpeg')
      }
      return output
    },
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
    async sign(Key: string, layout?: 'carousel'): Promise<string | undefined> {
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
        if (layout === 'carousel') {
          const tenant = Key.split('/')[0]
          if (!tenant || !obj.ETag) return
          const hash = createHash('sha256')
            .update(JSON.stringify([Key, obj.ETag]))
            .digest('hex')
          const card = tenant + '/carousel/v1/' + hash + '.jpg'
          if (!(await store.exists(card))) {
            const bytes = await carouselPreview(await read(Key))
            try {
              await store.putNew(card, bytes, 'image/jpeg')
            } catch (error) {
              if (!(error instanceof Error && error.name === 'PreconditionFailed')) throw error
            }
          }
          return getSignedUrl(client, new GetObjectCommand({ Bucket, Key: card }), { expiresIn: 900 })
        }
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
  return store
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
