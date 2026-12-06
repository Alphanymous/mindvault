/** Works out what a file is from its first bytes, for files that arrive without a usable name or type. */
export type SniffedKind = 'pdf' | 'png' | 'jpeg' | 'gif' | 'webp' | 'text' | 'binary'

export const SNIFF_EXT: Record<Exclude<SniffedKind, 'binary'>, { ext: string; mime: string }> = {
  pdf: { ext: '.pdf', mime: 'application/pdf' },
  png: { ext: '.png', mime: 'image/png' },
  jpeg: { ext: '.jpg', mime: 'image/jpeg' },
  gif: { ext: '.gif', mime: 'image/gif' },
  webp: { ext: '.webp', mime: 'image/webp' },
  text: { ext: '.txt', mime: 'text/plain' },
}

const starts = (b: Uint8Array, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v)

export function sniffBytes(b: Uint8Array): SniffedKind {
  if (starts(b, [0x25, 0x50, 0x44, 0x46])) return 'pdf' // %PDF
  if (starts(b, [0x89, 0x50, 0x4e, 0x47])) return 'png'
  if (starts(b, [0xff, 0xd8, 0xff])) return 'jpeg'
  if (starts(b, [0x47, 0x49, 0x46, 0x38])) return 'gif' // GIF8
  if (starts(b, [0x52, 0x49, 0x46, 0x46]) && starts(b, [0x57, 0x45, 0x42, 0x50], 8)) return 'webp' // RIFF....WEBP
  if (b.length === 0 || b.includes(0)) return 'binary'
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(b)
    return 'text'
  } catch {
    // A multi-byte character cut at the end of the sample is still text.
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(b.subarray(0, Math.max(0, b.length - 3)))
      return 'text'
    } catch {
      return 'binary'
    }
  }
}

/** File names Mindvault already knows how to read by their extension. */
export const KNOWN_EXT = /\.(pdf|md|markdown|txt|png|jpe?g|gif|webp|avif|bmp|svg|docx?|xlsx?|pptx?|zip|csv|json|html?)$/i
