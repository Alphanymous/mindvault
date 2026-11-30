import { blobRefs } from '../core/images'
import type { BlobRecord, Item } from '../core/types'
import { blobsDb } from '../data/db'
import { getState, replaceItemsFromSync, saveSettings } from '../data/store'
import { getAccessToken, signOut } from './google'
import { isValidId, isValidItem } from './pairing'
import { newestRemote, planSync } from './plan'

const API = 'https://www.googleapis.com/drive/v3'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3'

interface RemoteFile {
  id: string
  name: string
  appProperties?: { updatedAt?: string; mime?: string }
}

export interface SyncReport {
  pushed: number
  pulled: number
  at: number
}

async function call(token: string, url: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, { ...init, headers: { ...(init.headers ?? {}), authorization: `Bearer ${token}` } })
  if (res.status === 401) {
    await signOut()
    throw new Error('Google session expired. Sign in again.')
  }
  if (!res.ok) throw new Error(`Google Drive error ${res.status}: ${(await res.text()).slice(0, 200)}`)
  return res
}

async function listRemote(token: string): Promise<RemoteFile[]> {
  const files: RemoteFile[] = []
  let pageToken = ''
  do {
    const qs = new URLSearchParams({
      spaces: 'appDataFolder',
      pageSize: '1000',
      fields: 'nextPageToken,files(id,name,appProperties)',
    })
    if (pageToken) qs.set('pageToken', pageToken)
    const json = await (await call(token, `${API}/files?${qs}`)).json()
    files.push(...(json.files ?? []))
    pageToken = json.nextPageToken ?? ''
  } while (pageToken)
  return files
}

async function upload(token: string, existingId: string | undefined, name: string, body: Blob, props: Record<string, string>) {
  const boundary = `mv${Math.random().toString(36).slice(2)}`
  const metadata = existingId ? { appProperties: props } : { name, parents: ['appDataFolder'], appProperties: props }
  const payload = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
    `--${boundary}\r\nContent-Type: ${body.type || 'application/octet-stream'}\r\n\r\n`,
    body,
    `\r\n--${boundary}--`,
  ])
  const url = existingId
    ? `${UPLOAD}/files/${existingId}?uploadType=multipart`
    : `${UPLOAD}/files?uploadType=multipart`
  await call(token, url, {
    method: existingId ? 'PATCH' : 'POST',
    headers: { 'content-type': `multipart/related; boundary=${boundary}` },
    body: payload,
  })
}

const itemName = (id: string) => `item-${id}.json`
const blobName = (id: string) => `blob-${id}`

let running: Promise<SyncReport> | null = null

/**
 * Sync with Google Drive. Calls made while a sync is running share its result: two syncs at once would both
 * create the same file, and Drive keeps both copies.
 */
export function syncNow(interactive: boolean): Promise<SyncReport> {
  running ??= runSync(interactive).finally(() => {
    running = null
  })
  return running
}

async function runSync(interactive: boolean): Promise<SyncReport> {
  const { settings } = getState()
  const token = await getAccessToken(settings.googleClientId, interactive)
  const remoteFiles = await listRemote(token)
  const byName = new Map(remoteFiles.map((f) => [f.name, f]))

  const itemFiles = remoteFiles.flatMap((f) => {
    const m = /^item-(.+)\.json$/.exec(f.name)
    return m ? [{ key: m[1], updatedAt: Number(f.appProperties?.updatedAt ?? 0), file: f }] : []
  })
  const remoteItems = newestRemote(itemFiles)
  const local = getState().items
  const localMap = new Map(local.map((i) => [i.id, i]))
  const plan = planSync(localMap, remoteItems)

  // pull
  const pulled: Item[] = []
  for (const id of plan.pull) {
    const f = remoteItems.get(id)!.file
    const item: unknown = await (await call(token, `${API}/files/${f.id}?alt=media`)).json()
    // Drive content is outside this device's control: check it like data from a paired device.
    if (!isValidItem(item) || item.id !== id) continue
    pulled.push(item)
    // Files travel with their item: the attached original and every picture in the text (core/images).
    for (const ref of blobRefs(item).filter(isValidId)) {
      const bf = byName.get(blobName(ref))
      if (bf && !(await blobsDb.get(ref))) {
        const data = await (await call(token, `${API}/files/${bf.id}?alt=media`)).blob()
        const rec: BlobRecord = { id: ref, mime: bf.appProperties?.mime ?? data.type, data, updatedAt: item.updatedAt }
        await blobsDb.put(rec)
      }
    }
  }
  await replaceItemsFromSync(pulled)

  // A file is uploaded once, under its own id; a picture shown by two notes is uploaded once too.
  const uploaded = new Set<string>()
  const uploadMissingBlobs = async (item: Item) => {
    for (const ref of blobRefs(item)) {
      if (uploaded.has(ref) || byName.has(blobName(ref))) continue
      const rec = await blobsDb.get(ref)
      if (!rec) continue
      await upload(token, undefined, blobName(ref), rec.data, { updatedAt: String(item.updatedAt), mime: rec.mime })
      uploaded.add(ref)
    }
  }

  // push
  for (const id of plan.push) {
    const item = localMap.get(id)!
    const existing = remoteItems.get(id)?.file
    const json = new Blob([JSON.stringify(item)], { type: 'application/json' })
    await upload(token, existing?.id, itemName(id), json, { updatedAt: String(item.updatedAt) })
    await uploadMissingBlobs(item)
    if (item.deleted) {
      const bf = byName.get(blobName(id))
      if (bf) await call(token, `${API}/files/${bf.id}`, { method: 'DELETE' })
    }
  }
  // Blobs that exist locally for unchanged items but are missing remotely (e.g. first sync after an interrupted one).
  for (const item of local) {
    if (!plan.push.includes(item.id)) await uploadMissingBlobs(item)
  }
  // Older duplicate copies (from syncs that overlapped in earlier versions) are removed so they never win again.
  for (const entry of remoteItems.values()) {
    for (const dup of entry.duplicates) {
      try {
        await call(token, `${API}/files/${dup.id}`, { method: 'DELETE' })
      } catch {
        // Cleanup only: the newest copy already won, so a failed delete is retried on the next sync.
      }
    }
  }

  const report = { pushed: plan.push.length, pulled: pulled.length, at: Date.now() }
  await saveSettings({ lastSyncAt: report.at })
  return report
}
