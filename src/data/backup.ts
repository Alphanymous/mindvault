/** Export and restore a whole vault as one JSON file (core/backup holds the format and the restore rules). */
import { Capacitor, registerPlugin } from '@capacitor/core'
import { BACKUP_VERSION, parseBackup, planRestore, restoreMessage, type BackupBlob, type BackupFile } from '../core/backup'
import { blobRefs } from '../core/images'
import { base64ToBlob, blobToBase64 } from '../sync/localSide'
import { blobsDb } from './db'
import { getState, liveItems, replaceItemsFromSync } from './store'

/**
 * Pictures and files travel in the backup up to this size in total; the rest are left to sync. Lower in the
 * Android app, where the whole backup crosses to Java as one message.
 */
export const MAX_BACKUP_BLOB_BYTES = 40 * 1024 * 1024
const MAX_NATIVE_BLOB_BYTES = 20 * 1024 * 1024

export interface BuiltBackup {
  text: string
  items: number
  blobs: number
  /** Files left out because the backup would get too large. */
  skippedBlobs: number
}

export async function buildBackup(): Promise<BuiltBackup> {
  const items = liveItems()
  const blobs: Record<string, BackupBlob> = {}
  let bytes = 0
  let skippedBlobs = 0
  const budget = Capacitor.isNativePlatform() ? MAX_NATIVE_BLOB_BYTES : MAX_BACKUP_BLOB_BYTES
  const refs = new Set(items.flatMap(blobRefs))
  for (const id of refs) {
    const rec = await blobsDb.get(id)
    if (!rec) continue
    if (bytes + rec.data.size > budget) {
      skippedBlobs++
      continue
    }
    bytes += rec.data.size
    blobs[id] = { mime: rec.mime, b64: await blobToBase64(rec.data) }
  }
  const file: BackupFile = { version: BACKUP_VERSION, exportedAt: Date.now(), items, blobs }
  return { text: JSON.stringify(file), items: items.length, blobs: Object.keys(blobs).length, skippedBlobs }
}

interface FileSaverPlugin {
  saveFile(opts: { name: string; mime: string; text: string }): Promise<{ saved: boolean }>
}

/**
 * Save text as a file. The Android app's web view can't download, so there the system "Save to" screen is used
 * (ShareReceiverPlugin.saveFile). Returns false when the user cancels.
 */
export async function saveTextFile(name: string, mime: string, text: string): Promise<boolean> {
  if (Capacitor.isNativePlatform()) {
    const plugin = registerPlugin<FileSaverPlugin>('ShareReceiver')
    return (await plugin.saveFile({ name, mime, text })).saved
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type: mime }))
  a.download = name
  a.style.display = 'none'
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
  return true
}

/** Restore a backup file into this device. Returns a summary for the user. */
export async function restoreBackup(text: string): Promise<string> {
  const { items, blobs, invalid } = parseBackup(text)
  if (!items.length) throw new Error(invalid ? 'None of the items in that backup could be read.' : 'That backup is empty.')
  const local = new Map(getState().items.map((i) => [i.id, i]))
  const plan = planRestore(local, items, Date.now())
  // Only the files of items that are actually restored, so skipped items leave nothing unused behind.
  let pictures = 0
  for (const id of new Set(plan.write.flatMap(blobRefs))) {
    const b = blobs[id]
    if (!b || (await blobsDb.get(id))) continue
    await blobsDb.put({ id, mime: b.mime, data: base64ToBlob(b.b64, b.mime), updatedAt: Date.now() })
    pictures++
  }
  await replaceItemsFromSync(plan.write)
  const note = invalid ? ` ${invalid} unreadable item${invalid === 1 ? ' was' : 's were'} skipped.` : ''
  return restoreMessage(plan, pictures) + note
}
