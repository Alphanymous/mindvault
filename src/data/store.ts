import { useSyncExternalStore } from 'react'
import { buildLinkIndex, renameWikiLinks, type LinkIndex } from '../core/links'
import { classify, refineWithLlm, type ClassifyInput } from '../core/classify'
import { DEFAULT_SETTINGS, type Item, type ItemType, type Settings, type Suggestion } from '../core/types'
import { onlyNewer } from '../sync/plan'
import { copyToMemory } from '../core/memoryBlob'
import { addVersion, changesText, expiredTrash, freeableFiles, VERSION_GAP_MS, type TrashEntry, type Version } from '../core/history'
import { blobsDb, itemsDb, metaDb, trashDb, versionsDb } from './db'

export interface State {
  ready: boolean
  items: Item[]
  settings: Settings
  /** Derived and rebuilt on every change. */
  links: LinkIndex
  folders: string[]
  tags: Map<string, number>
}

const listeners = new Set<() => void>()
let state: State = {
  ready: false,
  items: [],
  settings: DEFAULT_SETTINGS,
  links: buildLinkIndex([]),
  folders: [],
  tags: new Map(),
}

function derive(items: Item[], settings: Settings, ready = true): State {
  const live = items.filter((i) => !i.deleted)
  const folders = new Set<string>()
  const tags = new Map<string, number>()
  for (const it of live) {
    if (it.status === 'organized' && it.folder) {
      // register every ancestor so "Dev/Code" also yields "Dev"
      const parts = it.folder.split('/')
      for (let i = 1; i <= parts.length; i++) folders.add(parts.slice(0, i).join('/'))
    }
    for (const t of it.tags) tags.set(t, (tags.get(t) ?? 0) + 1)
  }
  return { ready, items, settings, links: buildLinkIndex(live), folders: [...folders].sort(), tags }
}

function commit(items: Item[], settings = state.settings) {
  state = derive(items, settings)
  listeners.forEach((l) => l())
}

export function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}
export const getState = () => state
export function useStore<T>(selector: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state))
}
export const useAppState = () => useSyncExternalStore(subscribe, () => state)

export function newId(): string {
  // crypto.randomUUID needs a secure context; the app can also be served over plain http from a paired computer.
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function initStore() {
  const [items, settings] = await Promise.all([itemsDb.all(), metaDb.get<Settings>('settings')])
  const merged = { ...DEFAULT_SETTINGS, ...(settings ?? {}) }
  const envClientId = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ?? ''
  if (!merged.googleClientId && envClientId) merged.googleClientId = envClientId
  state = derive(items, merged)
  listeners.forEach((l) => l())
  void purgeExpiredTrash().catch(() => {})
}

export function liveItems(): Item[] {
  return state.items.filter((i) => !i.deleted)
}

export async function saveSettings(patch: Partial<Settings>) {
  const settings = { ...state.settings, ...patch }
  await metaDb.set('settings', settings)
  commit(state.items, settings)
}

export interface NewItemInput extends ClassifyInput {
  /** A fixed id instead of a new one (daily notes, so every device writes to the same note). Must not exist yet. */
  id?: string
  type?: ItemType
  blob?: Blob
  size?: number
  /** Skip the inbox and file directly (used by the "new note" shortcut). */
  organized?: boolean
  folder?: string
  tags?: string[]
  skipLlm?: boolean
}

/** Create an item, classify it and place it in the inbox (or straight into the library). */
export async function createItem(input: NewItemInput): Promise<Item> {
  // Read the bytes first and store that copy, never the picked File itself: IndexedDB can't write a File whose
  // file on disk changed after it was picked ("Failed to write blobs"), and classifying can take a while.
  const blob = input.blob ? await copyToMemory(input.blob, input.mime || input.blob.type || 'application/octet-stream') : undefined
  const now = Date.now()
  const id = input.id ?? newId()
  if (input.id && state.items.some((i) => i.id === input.id)) throw new Error(`An item with id ${input.id} already exists.`)
  const existing = state.items
  let suggestion: Suggestion = classify({ ...input, forcedType: input.type ?? input.forcedType }, { items: existing })
  const s = state.settings
  if (s.llmEndpoint && !input.skipLlm && !input.organized) {
    suggestion = await refineWithLlm(
      suggestion,
      { ...input, forcedType: input.type ?? input.forcedType },
      state.folders,
      { endpoint: s.llmEndpoint, model: s.llmModel, apiKey: s.llmApiKey },
    )
  }
  const title = (input.title?.trim() || firstLine(input.content) || input.fileName || 'Untitled').slice(0, 140)
  let blobId: string | undefined
  if (blob) {
    blobId = id
    await blobsDb.put({ id, mime: blob.type, data: blob, updatedAt: now })
  }
  // Captures file themselves: the suggested folder and tags are applied straight away.
  const item: Item = {
    id,
    type: suggestion.type,
    title,
    content: input.content,
    url: input.url,
    folder: input.organized ? (input.folder ?? '') : suggestion.folder,
    tags: input.organized ? (input.tags ?? []) : suggestion.tags,
    status: 'organized',
    blobId,
    mime: input.mime,
    fileName: input.fileName,
    size: input.size,
    createdAt: now,
    updatedAt: now,
  }
  await itemsDb.put(item)
  commit([...state.items, item])
  return item
}

function firstLine(s: string): string {
  const line = (s.split('\n').find((l) => l.trim()) ?? '').replace(/^#+\s*/, '').trim()
  if (line.length <= 70) return line
  const cut = line.slice(0, 70)
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), 40)).replace(/[\s,;:.-]+$/, '') + '…'
}

export async function updateItem(id: string, patch: Partial<Item>) {
  const prev = state.items.find((i) => i.id === id)
  if (!prev) return
  const next: Item = { ...prev, ...patch, updatedAt: Date.now() }
  if (!prev.deleted && !next.deleted && changesText(prev, next)) void recordVersion(prev, next.updatedAt)
  const writes: Item[] = [next]
  let items = state.items.map((i) => (i.id === id ? next : i))

  // Renaming keeps incoming [[links]] working.
  if (patch.title !== undefined && patch.title !== prev.title && prev.title) {
    items = items.map((i) => {
      if (i.id === id || i.deleted) return i
      const content = renameWikiLinks(i.content, prev.title, next.title)
      if (content === i.content) return i
      const edited = { ...i, content, updatedAt: next.updatedAt }
      writes.push(edited)
      return edited
    })
  }
  await itemsDb.putMany(writes)
  commit(items)
}

/** Apply edits to several items in one write (used by Tidy up). */
export async function updateItems(patches: ReadonlyMap<string, Partial<Item>>) {
  if (!patches.size) return
  const now = Date.now()
  const writes: Item[] = []
  const items = state.items.map((i) => {
    const patch = patches.get(i.id)
    if (!patch || i.deleted) return i
    const next = { ...i, ...patch, updatedAt: now }
    writes.push(next)
    return next
  })
  await itemsDb.putMany(writes)
  commit(items)
}

export async function acceptSuggestion(id: string, override: Partial<Pick<Item, 'folder' | 'tags' | 'type'>> = {}) {
  const it = state.items.find((i) => i.id === id)
  if (!it?.suggestion) return
  const s = it.suggestion
  await updateItem(id, {
    status: 'organized',
    type: override.type ?? s.type,
    folder: override.folder ?? s.folder,
    tags: override.tags ?? s.tags,
    suggestion: undefined,
  })
}

/** Files items still waiting in the old inbox (from earlier versions or older synced devices). */
export async function fileWaitingItems() {
  const pending = state.items.filter((i) => !i.deleted && i.status === 'inbox')
  for (const it of pending) {
    if (it.suggestion) await acceptSuggestion(it.id)
    else await updateItem(it.id, { status: 'organized' })
  }
  return pending.length
}

/**
 * Soft delete (tombstone) so removal syncs across devices. The item as it was goes to this device's Trash, and its
 * files stay until it leaves the Trash (deleteForever, or after TRASH_DAYS).
 */
export async function deleteItem(id: string) {
  const it = state.items.find((i) => i.id === id)
  if (!it || it.deleted) return
  await moveToTrash([it])
  await updateItem(id, { deleted: true, content: '', blobId: undefined })
}

/** Soft delete several items in one write (Tidy up removing duplicates). They go to the Trash like deleteItem. */
export async function deleteItems(ids: readonly string[]) {
  const gone = new Set(ids)
  const doomed = state.items.filter((i) => gone.has(i.id) && !i.deleted)
  if (!doomed.length) return
  await moveToTrash(doomed)
  await updateItems(new Map(doomed.map((i) => [i.id, { deleted: true, content: '', blobId: undefined }])))
}

// ---- Trash -------------------------------------------------------------------------------------------------

function trashChanged() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('mv:trash-changed'))
}

async function moveToTrash(items: readonly Item[], now = Date.now()) {
  await trashDb.putMany(items.map((item) => ({ id: item.id, item, deletedAt: now })))
  trashChanged()
}

/** What is in this device's Trash, most recently deleted first. */
export async function listTrash(): Promise<TrashEntry[]> {
  return (await trashDb.all()).sort((a, b) => b.deletedAt - a.deletedAt)
}

/**
 * Bring a deleted item back as it was. The restore counts as a new edit, so it syncs to the other devices.
 * Returns the item, or undefined when it is no longer in the Trash.
 */
export async function restoreFromTrash(id: string): Promise<Item | undefined> {
  const entry = await trashDb.get(id)
  if (!entry) return undefined
  const current = state.items.find((i) => i.id === id)
  if (current && !current.deleted) {
    // Already back (restored on another device and synced here).
    await trashDb.deleteMany([id])
    trashChanged()
    return current
  }
  const { deleted: _gone, ...rest } = entry.item
  const restored: Item = { ...rest, updatedAt: Math.max(Date.now(), (current?.updatedAt ?? 0) + 1) }
  await itemsDb.put(restored)
  commit(current ? state.items.map((i) => (i.id === id ? restored : i)) : [...state.items, restored])
  await trashDb.deleteMany([id])
  trashChanged()
  return restored
}

/** Remove items from the Trash for good, freeing files nothing else uses, and their version history. */
export async function deleteForever(ids: readonly string[]) {
  if (!ids.length) return
  const all = await trashDb.all()
  const leaving = new Set(ids)
  const going = all.filter((e) => leaving.has(e.id))
  const staying = all.filter((e) => !leaving.has(e.id))
  for (const ref of freeableFiles(going.map((e) => e.item), state.items, staying.map((e) => e.item))) await blobsDb.delete(ref)
  await trashDb.deleteMany(going.map((e) => e.id))
  // History goes too, unless the item came back meanwhile.
  const stillGone = (id: string) => {
    const it = state.items.find((i) => i.id === id)
    return !it || !!it.deleted
  }
  await versionsDb.deleteMany(going.map((e) => e.id).filter(stillGone))
  trashChanged()
}

/** Empty entries older than the keep period (run at start-up). */
export async function purgeExpiredTrash(now = Date.now()) {
  await deleteForever(expiredTrash(await trashDb.all(), now))
}

// ---- Version history ---------------------------------------------------------------------------------------

/** When this device last saved a version of each item, so autosave doesn't read the history on every keystroke. */
const lastVersionAt = new Map<string, number>()

/** Keep `before` (an item as it was before an edit) in its history. Never fails the edit that called it. */
async function recordVersion(before: Item, now: number, force = false) {
  if (!force && now - (lastVersionAt.get(before.id) ?? -Infinity) < VERSION_GAP_MS) return
  try {
    const list = await versionsDb.get(before.id)
    const next = addVersion(list, before, now, force)
    if (next !== list) await versionsDb.put(before.id, next)
    if (next[0]) lastVersionAt.set(before.id, next[0].savedAt)
    if (next !== list && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('mv:versions-changed', { detail: before.id }))
  } catch {
    /* history is a safety net; an edit still saves without it */
  }
}

/** Earlier versions of an item's title and text on this device, newest first. */
export function listVersions(id: string): Promise<readonly Version[]> {
  return versionsDb.get(id)
}

/** Put an earlier version back. The text it replaces is kept as a version first, so a restore can be undone. */
export async function restoreVersion(id: string, version: Pick<Version, 'title' | 'content'>) {
  const current = state.items.find((i) => i.id === id)
  if (!current || current.deleted) return
  await recordVersion(current, Date.now(), true)
  await updateItem(id, { title: version.title, content: version.content })
}

/** Largest picture a note can hold: big enough for any phone photo, small enough to sync between devices. */
export const MAX_IMAGE_MB = 25
const IMAGE_NAME = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i

/** Store a picture for a note and return its id (write it into the text with core/images `imageMarkdown`). */
export async function saveImage(file: Blob): Promise<string> {
  const name = file instanceof File && file.name ? file.name : 'The picture'
  if (/\.hei[cf]$/i.test(name) || /^image\/hei[cf]/.test(file.type)) {
    throw new Error(`${name} is a HEIC photo, which can't be shown here. Save it as JPG first.`)
  }
  const isImage = file.type ? file.type.startsWith('image/') : IMAGE_NAME.test(name)
  if (!isImage) throw new Error(`${name} is not a picture.`)
  const mb = file.size / (1024 * 1024)
  if (mb > MAX_IMAGE_MB) throw new Error(`${name} is too large (${Math.round(mb)} MB). Pictures can be up to ${MAX_IMAGE_MB} MB.`)
  const data = await copyToMemory(file, file.type || 'image/png')
  const id = newId()
  await blobsDb.put({ id, mime: data.type, data, updatedAt: Date.now() })
  return id
}

/** Apply items downloaded by a sync. Copies older than what is stored now (edited during the sync) are dropped. */
export async function replaceItemsFromSync(incoming: Item[]) {
  const before = new Map(state.items.map((i) => [i.id, i]))
  const items = onlyNewer(before, incoming)
  if (!items.length) return
  // Nothing arriving from another device removes text here without a way back: a deletion puts this device's
  // copy in the Trash, and replaced text is kept as a version.
  const now = Date.now()
  const trashed: Item[] = []
  for (const i of items) {
    const old = before.get(i.id)
    if (!old || old.deleted) continue
    if (i.deleted) trashed.push(old)
    else if (changesText(old, i)) await recordVersion(old, now, true)
  }
  if (trashed.length) await moveToTrash(trashed, now)
  // An edit made during this write queues its own write after this one, so the database keeps the edit.
  await itemsDb.putMany(items)
  // Re-read state: it may have changed while the write was awaited.
  const map = new Map(state.items.map((i) => [i.id, i]))
  for (const i of onlyNewer(map, items)) map.set(i.id, i)
  commit([...map.values()])
  // The files of an item deleted on another device stay with its Trash entry and are freed when it leaves the Trash.
}

export async function getBlob(id: string): Promise<Blob | undefined> {
  return (await blobsDb.get(id))?.data
}
