import { readFile, stat } from 'node:fs/promises'
import sharp from 'sharp'
import { assetPath } from './library-actions.js'
export async function validateImage(option: string, role: string, file: string) {
  if ((await stat(file)).size > 32000000) throw Error('Asset too large')
  const data = await readFile(file)
  const image = sharp(data, { limitInputPixels: 40000000, failOn: 'warning' })
  const { format, width, height } = await image.metadata()
  if (!['jpeg', 'png', 'webp'].includes(format) || Math.min(width, height) < 300)
    throw Error('Invalid reference')
  if (['preview', 'result'].includes(role) && (format === 'webp' || data.length > 5000000))
    throw Error('Use JPEG or PNG up to 5 MB')
  await image.resize(300).raw().toBuffer()
  const path = assetPath(option, role, data, format)
  return { path, data, width, height, format }
}
