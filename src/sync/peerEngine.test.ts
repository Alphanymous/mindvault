import { describe, expect, it } from 'vitest'
import type { Item } from '../core/types'
import { handleRpc, syncWithPeer, type BlobPayload, type LocalSide, type Transport } from './peerEngine'

let n = 0
const mk = (title: string, updatedAt: number, over: Partial<Item> = {}): Item => ({
  id: `item${String(++n).padStart(4, '0')}`,
  type: 'note',
  title,
  content: `${title} body`,
  folder: '',
  tags: [],
  status: 'organized',
  createdAt: 1,
  updatedAt,
  ...over,
})

/** In-memory device. */
function device(initial: Item[] = [], blobs: Record<string, BlobPayload> = {}): LocalSide & { map: Map<string, Item>; blobs: Map<string, BlobPayload> } {
  const map = new Map(initial.map((i) => [i.id, i]))
  const blobMap = new Map(Object.entries(blobs))
  return {
    map,
    blobs: blobMap,
    items: () => [...map.values()],
    applyItems: async (items) => {
      for (const i of items) map.set(i.id, i)
    },
    hasBlob: async (id) => blobMap.has(id),
    blobIds: async () => [...blobMap.keys()],
    readBlob: async (id) => blobMap.get(id),
    writeBlob: async (id, p) => {
      blobMap.set(id, p)
    },
  }
}

/** Client talks to host through a JSON round trip, like the real network would. */
const link = (host: LocalSide): Transport => ({
  call: async (msg) => handleRpc(host, JSON.parse(JSON.stringify(msg))),
})

describe('peer sync protocol', () => {
  it('copies new items both ways', async () => {
    const a = mk('on phone', 10)
    const b = mk('on pc', 20)
    const phone = device([a])
    const pc = device([b])
    const report = await syncWithPeer(phone, link(pc))
    expect(report).toEqual({ pushed: 1, pulled: 1, skipped: 0 })
    expect([...phone.map.keys()].sort()).toEqual([a.id, b.id].sort())
    expect([...pc.map.keys()].sort()).toEqual([a.id, b.id].sort())
  })

  it('newer edit wins in either direction and a second sync is a no-op', async () => {
    const shared = mk('v1', 5)
    const phone = device([{ ...shared, title: 'phone edit', updatedAt: 50 }])
    const pc = device([{ ...shared, title: 'pc edit', updatedAt: 40 }])
    await syncWithPeer(phone, link(pc))
    expect(pc.map.get(shared.id)!.title).toBe('phone edit')
    expect(await syncWithPeer(phone, link(pc))).toEqual({ pushed: 0, pulled: 0, skipped: 0 })
  })

  it('propagates deletions (tombstones)', async () => {
    const it = mk('doomed', 5)
    const phone = device([{ ...it, deleted: true, content: '', updatedAt: 9 }])
    const pc = device([it])
    await syncWithPeer(phone, link(pc))
    expect(pc.map.get(it.id)!.deleted).toBe(true)
  })

  it('moves PDF originals with their item, both directions', async () => {
    const pdfOnPhone = mk('phone.pdf', 10, { type: 'pdf', blobId: 'blobphone01' })
    const pdfOnPc = mk('pc.pdf', 11, { type: 'pdf', blobId: 'blobpc00001' })
    const phone = device([pdfOnPhone], { blobphone01: { mime: 'application/pdf', b64: 'UEhPTkU=' } })
    const pc = device([pdfOnPc], { blobpc00001: { mime: 'application/pdf', b64: 'UENQREY=' } })
    await syncWithPeer(phone, link(pc))
    expect(pc.blobs.get('blobphone01')).toEqual({ mime: 'application/pdf', b64: 'UEhPTkU=' })
    expect(phone.blobs.get('blobpc00001')).toEqual({ mime: 'application/pdf', b64: 'UENQREY=' })
  })

  it('repairs a file missing on either side for an item both sides already agree on', async () => {
    // an earlier sync copied the items but was cut off before the files arrived
    const onPc = mk('pc.pdf', 30, { type: 'pdf', blobId: 'blobpc00002' })
    const onPhone = mk('phone.pdf', 31, { type: 'pdf', blobId: 'blobphone02' })
    const phone = device([onPc, onPhone], { blobphone02: { mime: 'application/pdf', b64: 'UEg=' } })
    const pc = device([onPc, onPhone], { blobpc00002: { mime: 'application/pdf', b64: 'UEM=' } })
    const report = await syncWithPeer(phone, link(pc))
    expect(report).toEqual({ pushed: 0, pulled: 0, skipped: 0 })
    expect(phone.blobs.get('blobpc00002')).toEqual({ mime: 'application/pdf', b64: 'UEM=' })
    expect(pc.blobs.get('blobphone02')).toEqual({ mime: 'application/pdf', b64: 'UEg=' })
  })

  it('moves pictures inside notes with their note, both directions', async () => {
    const onPhone = mk('trip', 10, { content: 'Day one\n\n![beach](mv-image:imgphone01)' })
    const onPc = mk('plan', 11, { content: '![board](mv-image:imgpc00001) and ![beach](mv-image:imgphone01)' })
    const phone = device([onPhone], { imgphone01: { mime: 'image/jpeg', b64: 'SlBH' } })
    const pc = device([onPc], { imgpc00001: { mime: 'image/png', b64: 'UE5H' } })

    const report = await syncWithPeer(phone, link(pc))

    expect(report).toEqual({ pushed: 1, pulled: 1, skipped: 0 })
    expect(pc.blobs.get('imgphone01')).toEqual({ mime: 'image/jpeg', b64: 'SlBH' })
    expect(phone.blobs.get('imgpc00001')).toEqual({ mime: 'image/png', b64: 'UE5H' })
  })

  it('repairs a picture missing on either side for a note both sides already agree on', async () => {
    const note = mk('shared', 30, { content: '![a](mv-image:imgaaaaa01) ![b](mv-image:imgbbbbb02)' })
    const phone = device([note], { imgaaaaa01: { mime: 'image/png', b64: 'QQ==' } })
    const pc = device([note], { imgbbbbb02: { mime: 'image/png', b64: 'Qg==' } })

    expect(await syncWithPeer(phone, link(pc))).toEqual({ pushed: 0, pulled: 0, skipped: 0 })
    expect(pc.blobs.get('imgaaaaa01')).toEqual({ mime: 'image/png', b64: 'QQ==' })
    expect(phone.blobs.get('imgbbbbb02')).toEqual({ mime: 'image/png', b64: 'Qg==' })
  })

  it('sends a picture used by two notes only once', async () => {
    const pc = device()
    const calls: string[] = []
    const counting: Transport = {
      call: async (msg) => {
        calls.push(msg.op)
        return handleRpc(pc, JSON.parse(JSON.stringify(msg)))
      },
    }
    const phone = device(
      [mk('one', 10, { content: '![x](mv-image:imgshared1)' }), mk('two', 11, { content: '![x](mv-image:imgshared1)' })],
      { imgshared1: { mime: 'image/png', b64: 'WA==' } },
    )

    await syncWithPeer(phone, counting)

    expect(calls.filter((op) => op === 'putBlob')).toHaveLength(1)
  })

  it('rejects malformed items sent by a peer instead of storing them', async () => {
    const pc = device()
    const bad = { ...mk('x', 1), id: '../../evil' }
    expect(await handleRpc(pc, { op: 'putItem', item: bad })).toEqual({ ok: false, error: 'invalid item' })
    expect(await handleRpc(pc, { op: 'putItem', item: { ...mk('y', 1), type: 'script' } })).toMatchObject({ ok: false })
    expect(pc.map.size).toBe(0)
  })

  it('does not overwrite a newer local copy on putItem', async () => {
    const it = mk('keep', 100)
    const pc = device([it])
    const res = await handleRpc(pc, { op: 'putItem', item: { ...it, title: 'older', updatedAt: 50 } })
    expect(res).toEqual({ ok: true, applied: false })
    expect(pc.map.get(it.id)!.title).toBe('keep')
  })

  it('answers unknown operations and garbage with errors, never throws', async () => {
    const pc = device()
    expect(await handleRpc(pc, { op: 'rm -rf' })).toEqual({ ok: false, error: 'unknown op' })
    expect(await handleRpc(pc, null)).toEqual({ ok: false, error: 'bad request' })
    expect(await handleRpc(pc, { op: 'getItem', id: '..' })).toEqual({ ok: false, error: 'bad id' })
  })

  it('skips an item the peer cannot deliver and reports it', async () => {
    const pc = device([mk('on pc', 5)])
    const flaky: Transport = {
      call: async (msg) => (msg.op === 'getItem' ? { ok: false, error: 'boom' } : handleRpc(pc, msg)),
    }
    const report = await syncWithPeer(device(), flaky)
    expect(report).toEqual({ pushed: 0, pulled: 0, skipped: 1 })
  })

  describe('edits on both sides since the last sync', () => {
    let ids = 0
    const opts = (base: Map<string, number>) => ({ base, newId: () => `copy${String(++ids).padStart(4, '0')}`, now: () => 1000 })

    it('keeps both: the newer edit keeps the note, the older becomes a conflict copy on both devices', async () => {
      const shared = mk('Plan', 10)
      const base = new Map([[shared.id, 10]])
      const phone = device([{ ...shared, content: 'phone edit', updatedAt: 30 }])
      const pc = device([{ ...shared, content: 'pc edit', updatedAt: 40 }])

      const report = await syncWithPeer(phone, link(pc), opts(base))

      expect(phone.map.get(shared.id)!.content).toBe('pc edit')
      expect(pc.map.get(shared.id)!.content).toBe('pc edit')
      const copies = report.conflicts ?? []
      expect(copies).toHaveLength(1)
      expect(copies[0]).toMatchObject({ content: 'phone edit', title: expect.stringMatching(/^Plan \(conflict copy /) })
      expect(phone.map.get(copies[0].id)!.content).toBe('phone edit')
      expect(pc.map.get(copies[0].id)!.content).toBe('phone edit')
      // the base now records what both hold, so the next sync is quiet
      expect(base.get(shared.id)).toBe(40)
      expect(await syncWithPeer(phone, link(pc), opts(base))).toEqual({ pushed: 0, pulled: 0, skipped: 0 })
    })

    it('keeps the other device\'s edit as the copy when this device\'s edit is newer', async () => {
      const shared = mk('Plan', 10)
      const phone = device([{ ...shared, content: 'phone edit', updatedAt: 50 }])
      const pc = device([{ ...shared, content: 'pc edit', updatedAt: 40 }])

      const report = await syncWithPeer(phone, link(pc), opts(new Map([[shared.id, 10]])))

      expect(pc.map.get(shared.id)!.content).toBe('phone edit')
      expect(report.conflicts?.[0].content).toBe('pc edit')
      expect(pc.map.get(report.conflicts![0].id)!.content).toBe('pc edit')
      expect(phone.map.get(report.conflicts![0].id)!.content).toBe('pc edit')
    })

    it('holds back its own edit when it cannot fetch the other side\'s, instead of overwriting it', async () => {
      const shared = mk('Plan', 10)
      const pc = device([{ ...shared, content: 'pc edit', updatedAt: 40 }])
      const noGet: Transport = { call: async (msg) => (msg.op === 'getItem' ? { ok: false, error: 'boom' } : handleRpc(pc, JSON.parse(JSON.stringify(msg)))) }
      const report = await syncWithPeer(device([{ ...shared, content: 'phone edit', updatedAt: 50 }]), noGet, opts(new Map([[shared.id, 10]])))
      expect(pc.map.get(shared.id)!.content).toBe('pc edit')
      expect(report).toMatchObject({ pushed: 0, skipped: 1 })
    })

    it('makes no copy when only one side changed', async () => {
      const shared = mk('Plan', 10)
      const phone = device([shared])
      const pc = device([{ ...shared, content: 'pc edit', updatedAt: 40 }])
      const report = await syncWithPeer(phone, link(pc), opts(new Map([[shared.id, 10]])))
      expect(report.conflicts).toBeUndefined()
      expect(phone.map.size).toBe(1)
    })

    it('stays last-writer-wins for items with no recorded base', async () => {
      const shared = mk('Plan', 10)
      const phone = device([{ ...shared, content: 'phone edit', updatedAt: 30 }])
      const pc = device([{ ...shared, content: 'pc edit', updatedAt: 40 }])
      const base = new Map<string, number>()
      const report = await syncWithPeer(phone, link(pc), opts(base))
      expect(report.conflicts).toBeUndefined()
      expect(base.get(shared.id)).toBe(40)
    })
  })

  it('fails loudly when the peer is not a Mindvault host', async () => {
    await expect(syncWithPeer(device(), { call: async () => ({ ok: false, error: 'nope' }) })).rejects.toThrow('nope')
  })
})
