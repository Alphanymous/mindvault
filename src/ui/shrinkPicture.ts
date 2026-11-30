import { fitWithin, shrinkTarget } from '../core/images'

/** Longest side a picture is stored at: sharp on any phone or laptop screen, a fraction of a camera photo's size. */
const MAX_SIDE = 1600
/** Encoder quality: no visible loss at this size. */
const QUALITY = 0.82

const EXTENSION: Record<string, string> = { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/png': 'png' }

/**
 * Make a picture smaller before it is stored and synced: scale it down to MAX_SIDE and re-encode it. Returns the
 * original when it can't be decoded here (it is then checked and refused or kept by saveImage), when it is a kind
 * kept as it is (GIF, SVG), or when the result would not be smaller.
 */
export async function shrinkPicture(file: File): Promise<File> {
  const target = shrinkTarget(file.type)
  if (!target || typeof createImageBitmap !== 'function') return file
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    return file
  }
  try {
    const blob = await encode(bitmap, target)
    if (!blob || blob.size >= file.size) return file
    const name = file.name.replace(/\.[^.]+$/, '') || 'Picture'
    return new File([blob], `${name}.${EXTENSION[blob.type] ?? 'img'}`, { type: blob.type, lastModified: file.lastModified })
  } finally {
    bitmap.close()
  }
}

/** Draw the picture at its stored size and encode it. A browser that can't write WebP gives PNG instead. */
function encode(bitmap: ImageBitmap, type: string): Promise<Blob | null> {
  const { width, height } = fitWithin(bitmap.width, bitmap.height, MAX_SIDE)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return Promise.resolve(null)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, 0, 0, width, height)
  return new Promise((resolve) => canvas.toBlob(resolve, type, QUALITY))
}
