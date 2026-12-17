import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BlobRecord, Item } from '../core/types'

/**
 * Runs the real Drive sync against an in-memory stand-in for the Drive v3 REST API. The fake checks requests the
 * way Drive does (bearer token, multipart/related upload with JSON metadata first, `parents` only on create,
 * appDataFolder space, paging), so a malformed request fails here before it fails against Google.
 */

interface FakeFile {
  id: string
  name: string
  parents: string[]
  appProperties: Record<string, string>
  body: Uint8Array
  mime: string
}

const TOKEN = 'test-token'

function createFakeDrive(pageSize = 2) {
  const files = new Map<string, FakeFile>()
  let seq = 0
  const requests: string[] = []

  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const fail = (status: number, message: string) => json({ error: { code: status, message } }, status)

  async function parseMultipart(contentType: string, body: unknown) {
    const boundary = /boundary=([^;]+)/.exec(contentType)?.[1]
    if (!/^multipart\/related/.test(contentType) || !boundary) throw new Error('not multipart/related')
    const bytes = new Uint8Array(await (body as Blob).arrayBuffer())
    // One char per byte (TextDecoder's 'latin1' is really windows-1252 and would change bytes 0x80-0x9f).
    let text = ''
    for (const b of bytes) text += String.fromCharCode(b)
    const parts = text.split(`--${boundary}`).slice(1, -1)
    if (parts.length !== 2 || !text.trimEnd().endsWith(`--${boundary}--`)) throw new Error('expected two parts and a closing boundary')
    const [metaPart, mediaPart] = parts.map((p) => {
      const split = p.indexOf('\r\n\r\n')
      return { headers: p.slice(0, split), body: p.slice(split + 4, p.endsWith('\r\n') ? -2 : undefined) }
    })
    if (!/content-type: application\/json/i.test(metaPart.headers)) throw new Error('first part must be JSON metadata')
    const mime = /content-type: ([^\r\n]+)/i.exec(mediaPart.headers)?.[1] ?? 'application/octet-stream'
    const media = Uint8Array.from(mediaPart.body, (c) => c.charCodeAt(0))
    return { metadata: JSON.parse(metaPart.body) as Record<string, unknown>, media, mime }
  }

  async function handle(input: string, init: RequestInit = {}): Promise<Response> {
    const url = new URL(input)
    const method = init.method ?? 'GET'
    requests.push(`${method} ${url.pathname}`)
    const auth = new Headers(init.headers).get('authorization')
    if (auth !== `Bearer ${TOKEN}`) return fail(401, 'Invalid Credentials')
    const path = url.pathname

    if (method === 'GET' && path === '/drive/v3/files') {
      if (url.searchParams.get('spaces') !== 'appDataFolder') return fail(400, 'spaces must be appDataFolder')
      const all = [...files.values()].filter((f) => f.parents.includes('appDataFolder'))
      const start = Number(url.searchParams.get('pageToken') || 0)
      const page = all.slice(start, start + pageSize)
      const next = start + pageSize < all.length ? String(start + pageSize) : undefined
      return json({ files: page.map((f) => ({ id: f.id, name: f.name, appProperties: f.appProperties })), ...(next ? { nextPageToken: next } : {}) })
    }

    const media = /^\/drive\/v3\/files\/([^/]+)$/.exec(path)
    if (media && method === 'GET') {
      const f = files.get(media[1])
      if (!f) return fail(404, 'File not found')
      if (url.searchParams.get('alt') !== 'media') return json({ id: f.id, name: f.name })
      return new Response(f.body.slice(), { headers: { 'content-type': f.mime } })
    }
    if (media && method === 'DELETE') {
      if (!files.delete(media[1])) return fail(404, 'File not found')
      return new Response(null, { status: 204 })
    }

    const isUpload = path === '/upload/drive/v3/files' || /^\/upload\/drive\/v3\/files\/[^/]+$/.test(path)
    if (isUpload) {
      if (url.searchParams.get('uploadType') !== 'multipart') return fail(400, 'uploadType must be multipart')
      let parsed
      try {
        parsed = await parseMultipart(new Headers(init.headers).get('content-type') ?? '', init.body)
      } catch (e) {
        return fail(400, `Bad multipart body: ${(e as Error).message}`)
      }
      const { metadata, media: body, mime } = parsed
      if (method === 'POST' && path === '/upload/drive/v3/files') {
        const parents = metadata.parents as string[] | undefined
        if (!parents?.includes('appDataFolder')) return fail(403, 'The user does not have sufficient permissions (parent must be appDataFolder)')
        const id = `f${++seq}`
        files.set(id, { id, name: String(metadata.name), parents, appProperties: (metadata.appProperties as Record<string, string>) ?? {}, body, mime })
        return json({ id, name: metadata.name })
      }
      const id = path.split('/').pop()!
      if (method === 'PATCH') {
        const f = files.get(id)
        if (!f) return fail(404, 'File not found')
        // Drive rejects `parents` in an update; it must use addParents/removeParents.
        if ('parents' in metadata) return fail(403, 'The parents field is not directly writable in update requests.')
        files.set(id, { ...f, appProperties: { ...f.appProperties, ...((metadata.appProperties as Record<string, string>) ?? {}) }, body, mime })
        return json({ id, name: f.name })
      }
    }
    return fail(404, `No fake route for ${method} ${path}`)
  }

  return { files, requests, handle }
}

// The sync module's dependencies: app state, the blob store and Google sign-in.
const state = { items: [] as Item[], settings: { googleClientId: 'x.apps.googleusercontent.com' } as Record<string, unknown> }
const blobs = new Map<string, BlobRecord>()
let copySeq = 0

vi.mock('../data/store', () => ({
  getState: () => state,
  replaceItemsFromSync: async (incoming: Item[]) => {
    const map = new Map(state.items.map((i) => [i.id, i]))
    for (const i of incoming) if (!map.has(i.id) || i.updatedAt > map.get(i.id)!.updatedAt) map.set(i.id, i)
    state.items = [...map.values()]
  },
  newId: () => `copy${String(++copySeq).padStart(4, '0')}`,
  saveSettings: async (patch: Record<string, unknown>) => {
    state.settings = { ...state.settings, ...patch }
  },
}))
vi.mock('../data/db', () => ({
  blobsDb: {
    get: async (id: string) => blobs.get(id),
    put: async (rec: BlobRecord) => void blobs.set(rec.id, rec),
    delete: async (id: string) => void blobs.delete(id),
  },
}))
const signOut = vi.fn(async () => {})
vi.mock('./google', () => ({ getAccessToken: async () => TOKEN, signOut: () => signOut() }))

const { syncNow } = await import('./drive')

let n = 0
const mk = (title: string, updatedAt: number, over: Partial<Item> = {}): Item => ({
  id: `drv${String(++n).padStart(5, '0')}`, type: 'note', title, content: `${title} body`, folder: '', tags: [], status: 'organized', createdAt: 1, updatedAt, ...over,
})

/** Per-device localStorage: the sync base (what this device and Drive last agreed on) lives there. */
function storage() {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
}

/** One device: its own items, blob store and local storage, swapped in while it syncs. */
function device(items: Item[] = [], blobRecs: BlobRecord[] = []) {
  return { items, blobs: new Map(blobRecs.map((b) => [b.id, b])), storage: storage() }
}
async function syncAs(dev: ReturnType<typeof device>) {
  vi.stubGlobal('localStorage', dev.storage)
  state.items = dev.items
  blobs.clear()
  dev.blobs.forEach((v, k) => blobs.set(k, v))
  const report = await syncNow(true)
  dev.items = state.items
  dev.blobs = new Map(blobs)
  return report
}

let drive: ReturnType<typeof createFakeDrive>
beforeEach(() => {
  drive = createFakeDrive()
  vi.stubGlobal('fetch', (input: string, init?: RequestInit) => drive.handle(input, init))
  signOut.mockClear()
})

describe('Google Drive sync against a Drive v3 stand-in', () => {
  it('two devices converge, across more than one page of files', async () => {
    const a = device([mk('A1', 10), mk('A2', 11), mk('A3', 12)])
    const b = device([mk('B1', 20)])
    expect(await syncAs(a)).toMatchObject({ pushed: 3, pulled: 0 })
    expect(await syncAs(b)).toMatchObject({ pushed: 1, pulled: 3 })
    expect(await syncAs(a)).toMatchObject({ pushed: 0, pulled: 1 })
    expect(a.items.map((i) => i.title).sort()).toEqual(['A1', 'A2', 'A3', 'B1'])
    expect(b.items.map((i) => i.title).sort()).toEqual(['A1', 'A2', 'A3', 'B1'])
    expect(await syncAs(b)).toMatchObject({ pushed: 0, pulled: 0 })
    expect(drive.files.size).toBe(4)
  })

  it('an edit updates the same Drive file instead of making a second one', async () => {
    const note = mk('draft', 10)
    const a = device([note])
    const b = device()
    await syncAs(a)
    await syncAs(b)
    b.items = b.items.map((i) => (i.id === note.id ? { ...i, content: 'edited on B', updatedAt: 50 } : i))
    expect(await syncAs(b)).toMatchObject({ pushed: 1 })
    expect(drive.requests.filter((r) => r.startsWith('PATCH'))).toHaveLength(1)
    expect(drive.files.size).toBe(1)
    await syncAs(a)
    expect(a.items.find((i) => i.id === note.id)?.content).toBe('edited on B')
  })

  it('carries an attached original byte for byte, and removes it when the note is deleted', async () => {
    const note = mk('scan.pdf', 10, { type: 'pdf' })
    const bytes = Uint8Array.from({ length: 256 }, (_, i) => i)
    const a = device([{ ...note, blobId: note.id }], [{ id: note.id, mime: 'application/pdf', data: new Blob([bytes], { type: 'application/pdf' }), updatedAt: 10 }])
    const b = device()
    await syncAs(a)
    await syncAs(b)
    const got = b.blobs.get(note.id)
    expect(got?.mime).toBe('application/pdf')
    expect(new Uint8Array(await got!.data.arrayBuffer())).toEqual(bytes)

    a.items = a.items.map((i) => (i.id === note.id ? { ...i, deleted: true, content: '', blobId: undefined, updatedAt: 20 } : i))
    await syncAs(a)
    expect([...drive.files.values()].map((f) => f.name)).toEqual([`item-${note.id}.json`])
    await syncAs(b)
    expect(b.items.find((i) => i.id === note.id)?.deleted).toBe(true)
  })

  it('removes an older duplicate copy so it can never win again', async () => {
    const note = mk('dup', 10)
    const a = device([note])
    await syncAs(a)
    // A copy left behind by two syncs that overlapped in an older version.
    drive.files.set('stale', { id: 'stale', name: `item-${note.id}.json`, parents: ['appDataFolder'], appProperties: { updatedAt: '5' }, body: new TextEncoder().encode(JSON.stringify({ ...note, title: 'old', updatedAt: 5 })), mime: 'application/json' })
    await syncAs(a)
    expect(drive.files.has('stale')).toBe(false)
    expect(drive.files.size).toBe(1)
  })

  it('ignores a Drive file that is not a valid item', async () => {
    drive.files.set('junk', { id: 'junk', name: 'item-drv99999.json', parents: ['appDataFolder'], appProperties: { updatedAt: '99' }, body: new TextEncoder().encode('{"id":"drv99999","title":5}'), mime: 'application/json' })
    const a = device()
    expect(await syncAs(a)).toMatchObject({ pulled: 0 })
    expect(a.items).toHaveLength(0)
  })

  it('keeps both edits when two devices changed the same note between syncs', async () => {
    const note = mk('Plan', 10)
    const a = device([note])
    const b = device()
    await syncAs(a)
    await syncAs(b)
    a.items = a.items.map((i) => (i.id === note.id ? { ...i, content: 'edited on A', updatedAt: 30 } : i))
    b.items = b.items.map((i) => (i.id === note.id ? { ...i, content: 'edited on B', updatedAt: 40 } : i))

    await syncAs(b) // B first: nothing changed on Drive since B last synced, so a plain push
    const report = await syncAs(a) // A: both A and Drive moved on, so A keeps its own edit as a copy

    expect(report).toMatchObject({ pulled: 1, conflicts: 1 })
    expect(a.items.find((i) => i.id === note.id)?.content).toBe('edited on B')
    const copy = a.items.find((i) => i.id !== note.id)!
    expect(copy).toMatchObject({ content: 'edited on A', title: expect.stringMatching(/^Plan \(conflict copy /) })
    await syncAs(b)
    expect(b.items.map((i) => i.content).sort()).toEqual(['edited on A', 'edited on B'])
    expect(await syncAs(a)).toMatchObject({ pushed: 0, pulled: 0 })
  })

  it('keeps the Drive version as the copy when this device has the newer edit', async () => {
    const note = mk('Plan', 10)
    const a = device([note])
    const b = device()
    await syncAs(a)
    await syncAs(b)
    b.items = b.items.map((i) => (i.id === note.id ? { ...i, content: 'edited on B', updatedAt: 40 } : i))
    a.items = a.items.map((i) => (i.id === note.id ? { ...i, content: 'edited on A', updatedAt: 50 } : i))
    await syncAs(b)
    expect(await syncAs(a)).toMatchObject({ pushed: 1, conflicts: 1 })
    await syncAs(b)
    expect(b.items.find((i) => i.id === note.id)?.content).toBe('edited on A')
    expect(b.items.map((i) => i.content).sort()).toEqual(['edited on A', 'edited on B'])
  })

  it('signs out and says so when Google rejects the token', async () => {
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 401 }))
    await expect(syncAs(device([mk('x', 1)]))).rejects.toThrow('Google session expired')
    expect(signOut).toHaveBeenCalled()
  })
})
