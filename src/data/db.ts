import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { TrashEntry, Version } from '../core/history'
import type { BlobRecord, Item } from '../core/types'

interface MindvaultDB extends DBSchema {
  items: { key: string; value: Item }
  blobs: { key: string; value: BlobRecord }
  meta: { key: string; value: unknown }
  /** Deleted items, kept on this device for a while so they can be brought back. Not synced. */
  trash: { key: string; value: TrashEntry }
  /** Earlier versions of each item's text, newest first. Not synced. */
  versions: { key: string; value: { id: string; list: readonly Version[] } }
}

let dbPromise: Promise<IDBPDatabase<MindvaultDB>> | null = null

function db() {
  dbPromise ??= openDB<MindvaultDB>('mindvault', 2, {
    upgrade(d, oldVersion) {
      if (oldVersion < 1) {
        d.createObjectStore('items', { keyPath: 'id' })
        d.createObjectStore('blobs', { keyPath: 'id' })
        d.createObjectStore('meta')
      }
      if (oldVersion < 2) {
        d.createObjectStore('trash', { keyPath: 'id' })
        d.createObjectStore('versions', { keyPath: 'id' })
      }
    },
    // Another tab still has the older database open: the update waits until it closes.
    blocked() {
      if (typeof document === 'undefined') return
      const msg = document.createElement('p')
      msg.className = 'db-blocked'
      msg.textContent = 'Mindvault is open in another tab with an older version. Close that tab to finish updating.'
      document.body.prepend(msg)
    },
    // A newer version opened in another tab: let it update, then reload into it.
    blocking() {
      void dbPromise?.then((d) => d.close())
      if (typeof location !== 'undefined') location.reload()
    },
  })
  return dbPromise
}

export const itemsDb = {
  async all(): Promise<Item[]> {
    return (await db()).getAll('items')
  },
  async put(item: Item) {
    await (await db()).put('items', item)
  },
  async putMany(items: Item[]) {
    const d = await db()
    const tx = d.transaction('items', 'readwrite')
    await Promise.all([...items.map((i) => tx.store.put(i)), tx.done])
  },
  async clear() {
    const d = await db()
    await d.clear('items')
    await d.clear('blobs')
    await d.clear('trash')
    await d.clear('versions')
  },
}

export const blobsDb = {
  async get(id: string): Promise<BlobRecord | undefined> {
    return (await db()).get('blobs', id)
  },
  async put(rec: BlobRecord) {
    await (await db()).put('blobs', rec)
  },
  async delete(id: string) {
    await (await db()).delete('blobs', id)
  },
  async ids(): Promise<string[]> {
    return (await db()).getAllKeys('blobs')
  },
}

export const metaDb = {
  async get<T>(key: string): Promise<T | undefined> {
    return (await (await db()).get('meta', key)) as T | undefined
  },
  async set(key: string, value: unknown) {
    await (await db()).put('meta', value, key)
  },
}

export const trashDb = {
  async all(): Promise<TrashEntry[]> {
    return (await db()).getAll('trash')
  },
  async get(id: string): Promise<TrashEntry | undefined> {
    return (await db()).get('trash', id)
  },
  async putMany(entries: TrashEntry[]) {
    if (!entries.length) return
    const d = await db()
    const tx = d.transaction('trash', 'readwrite')
    await Promise.all([...entries.map((e) => tx.store.put(e)), tx.done])
  },
  async deleteMany(ids: readonly string[]) {
    if (!ids.length) return
    const d = await db()
    const tx = d.transaction('trash', 'readwrite')
    await Promise.all([...ids.map((id) => tx.store.delete(id)), tx.done])
  },
}

export const versionsDb = {
  async get(id: string): Promise<readonly Version[]> {
    return (await (await db()).get('versions', id))?.list ?? []
  },
  async put(id: string, list: readonly Version[]) {
    await (await db()).put('versions', { id, list })
  },
  async deleteMany(ids: readonly string[]) {
    if (!ids.length) return
    const d = await db()
    const tx = d.transaction('versions', 'readwrite')
    await Promise.all([...ids.map((id) => tx.store.delete(id)), tx.done])
  },
}
