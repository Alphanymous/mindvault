/**
 * Copies a picked file's bytes into memory. In Chromium (Electron, Android WebView, browsers) a File from a file
 * picker or drop only points at the file on disk or a phone's content:// URI. IndexedDB copies that file when the
 * record is written and fails with "Failed to write blobs (InvalidBlob)" if it no longer matches what was picked
 * (a photo app rewrote it, a camera temp file was cleaned up, the provider reports a different size). An
 * in-memory copy, read once, can always be stored.
 */
export async function copyToMemory(blob: Blob, type?: string): Promise<Blob> {
  let bytes: ArrayBuffer
  try {
    bytes = await blob.arrayBuffer()
  } catch (e) {
    const name = blob instanceof File && blob.name ? blob.name : 'the file'
    throw new Error(`Could not read ${name} (${describe(e)}). Pick it again.`)
  }
  return new Blob([bytes], { type: type || blob.type })
}

function describe(e: unknown): string {
  if (e instanceof Error || e instanceof DOMException) return e.name && e.name !== 'Error' ? `${e.name}: ${e.message}` : e.message
  return String(e)
}
