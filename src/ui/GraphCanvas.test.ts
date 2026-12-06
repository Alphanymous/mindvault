// @vitest-environment jsdom
import { act, createElement, createRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GraphData, GraphNode } from '../core/types'
import { GraphCanvas, type GraphHandle } from './GraphCanvas'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

/** A 2D context that accepts every call and records method names, enough for the renderer to run. */
function fakeContext(calls: string[]) {
  const target: Record<string, unknown> = {
    measureText: (text: string) => ({ width: String(text).length * 6 }),
    createRadialGradient: () => ({ addColorStop() {} }),
    createLinearGradient: () => ({ addColorStop() {} }),
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
  }
  return new Proxy(target, {
    get(t, key: string) {
      if (key in t) return t[key]
      return (..._args: unknown[]) => {
        calls.push(key)
      }
    },
    set(t, key: string, value) {
      t[key] = value
      return true
    },
  })
}

/** Frames run only when the test asks, so a throw in the draw code fails the test. */
let frames = new Map<number, FrameRequestCallback>()
let nextFrame = 1
let clock = 0
function flush(count: number) {
  for (let i = 0; i < count; i++) {
    const due = [...frames.values()]
    frames = new Map()
    clock += 33
    for (const cb of due) cb(clock)
  }
}

let reduced = false
const calls: string[] = []

beforeEach(() => {
  reduced = false
  calls.length = 0
  frames = new Map()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => fakeContext(calls) as unknown as CanvasRenderingContext2D)
  // jsdom has no layout: give the canvas a desktop-sized box
  // Every element is 800x600, except the 3D axis marker: CSS hides it outside the Space view, so in a browser it measures 0.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const size = this.closest('.graph-gizmo') ? 0 : 1
    return { left: 0, top: 0, right: 800 * size, bottom: 600 * size, x: 0, y: 0, width: 800 * size, height: 600 * size, toJSON() {} } as DOMRect
  })
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    const id = nextFrame++
    frames.set(id, cb)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce') && reduced, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} })
  delete (window as { __graphSettledAt?: number }).__graphSettledAt
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const FOLDERS = ['Research', 'Projects', 'Journal', 'Reading', 'Ideas']
function vault(count: number): GraphData {
  const nodes: GraphNode[] = Array.from({ length: count }, (_, i) => ({
    id: `n${i}`,
    label: `Note number ${i} about ${FOLDERS[i % 5].toLowerCase()}`,
    kind: 'item',
    itemType: (['note', 'web', 'pdf', 'prompt', 'file'] as const)[i % 5],
    degree: 0,
    folder: FOLDERS[i % 5],
    createdAt: i,
  }))
  const edges: GraphData['edges'] = []
  for (let i = 5; i < count; i++) edges.push({ source: `n${i}`, target: `n${i - 5}`, kind: 'link' })
  for (const e of edges) {
    nodes.find((n) => n.id === e.source)!.degree++
    nodes.find((n) => n.id === e.target)!.degree++
  }
  return { nodes, edges }
}

function mount(data: GraphData, extra: Record<string, unknown> = {}) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root: Root = createRoot(host)
  const ref = createRef<GraphHandle>()
  act(() => root.render(createElement(GraphCanvas, { ref, data, selectedId: null, onSelect: () => {}, onOpen: () => {}, ...extra })))
  return { ref, root, host }
}

describe('GraphCanvas (cloud)', () => {
  it.each([0, 1, 50])('renders %i nodes and draws frames without throwing', (count) => {
    const { root } = mount(vault(count))
    expect(() => act(() => flush(30))).not.toThrow()
    act(() => root.unmount())
  })

  it('handle methods work, and toggleSpin flips the sway off then on', () => {
    const { ref, root } = mount(vault(50))
    act(() => flush(5))
    const h = ref.current!
    expect(() => {
      h.fit()
      h.zoomBy(1.2)
      h.focusRegion('Research')
      h.focusSelected()
      act(() => flush(5))
    }).not.toThrow()
    expect(h.toggleSpin()).toBe(false)
    expect(h.toggleSpin()).toBe(true)
    act(() => root.unmount())
  })

  it('settles, reports it in dev, and places labels that never overlap', () => {
    const { root } = mount(vault(50), { selectedId: 'n7' })
    act(() => flush(120))
    const w = window as { __graphSettledAt?: number; __graphLabels?: { box: { x: number; y: number; w: number; h: number } }[] }
    expect(typeof w.__graphSettledAt).toBe('number')
    const boxes = (w.__graphLabels ?? []).map((l) => l.box)
    expect(boxes.length).toBeGreaterThan(0)
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j]
        expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).toBe(false)
      }
    act(() => root.unmount())
  })

  it('with reduced motion, stops asking for frames once settled and idle', () => {
    reduced = true
    const { root } = mount(vault(50))
    act(() => flush(60))
    expect(frames.size).toBe(0)
    act(() => root.unmount())
  })

  it('dragging a note keeps it under the pointer, nudges the rest gently, and lets go softly', () => {
    reduced = true // no sway or drift: screen positions move only with the drag and the layout
    const { root, host } = mount(vault(50))
    act(() => flush(200))
    const canvas = host.querySelector('canvas')!
    const pointer = (type: string, x: number, y: number) => {
      const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: type === 'pointermove' ? -1 : 0 })
      Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: 'mouse' } })
      act(() => {
        canvas.dispatchEvent(e)
        flush(1)
      })
    }
    type P = { id: string; x: number; y: number; r: number }
    const nodes = () => (window as { __graphNodes?: () => P[] }).__graphNodes!()
    const before = nodes()
    const t = before.filter((n) => n.x > 200 && n.x < 600 && n.y > 150 && n.y < 450).sort((a, b) => b.r - a.r)[0]
    const grab = { x: t.x + 4, y: t.y }
    pointer('pointerdown', grab.x, grab.y)
    for (let i = 1; i <= 10; i++) pointer('pointermove', grab.x + i * 10, grab.y + i * 5)
    const during = nodes()
    const dragged = during.find((n) => n.id === t.id)!
    // Where it was grabbed stays under the pointer: no jump of the centre onto the pointer.
    expect(Math.abs(dragged.x - (t.x + 100))).toBeLessThan(1.5)
    expect(Math.abs(dragged.y - (t.y + 50))).toBeLessThan(1.5)
    // The rest of the cloud follows gently instead of re-settling around the dragged note every frame.
    const moved = during.filter((n) => n.id !== t.id).map((n) => {
      const b = before.find((q) => q.id === n.id)!
      return Math.hypot(n.x - b.x, n.y - b.y)
    })
    expect(moved.sort((a, b) => a - b)[Math.floor(moved.length / 2)]).toBeLessThan(8)
    // Letting go: the note eases back into its group over many frames, it doesn't leap there in one.
    pointer('pointerup', grab.x + 100, grab.y + 50)
    const after = nodes().find((n) => n.id === t.id)!
    expect(Math.hypot(after.x - dragged.x, after.y - dragged.y)).toBeLessThan(12)
    act(() => root.unmount())
  })

  it('accepts the atlas view (renders the cloud until Atlas lands)', () => {
    const { root } = mount(vault(10), { view: 'atlas' })
    expect(() => act(() => flush(10))).not.toThrow()
    act(() => root.unmount())
  })

  it('Atlas: going back to the ring or into a region tells the app the selection is gone', () => {
    const onSelect = vi.fn()
    const { ref, root } = mount(vault(50), { view: 'atlas', selectedId: 'n7', onSelect })
    act(() => flush(10))
    act(() => ref.current!.focusRegion(''))
    expect(onSelect).toHaveBeenCalledWith(null)
    onSelect.mockClear()
    act(() => ref.current!.fit())
    expect(onSelect).toHaveBeenCalledWith(null)
    act(() => root.unmount())
  })
  it('Atlas: two fingers pinch-zoom around their midpoint instead of jumping between them', () => {
    const { root, host } = mount(vault(50), { view: 'atlas' })
    act(() => flush(40))
    const canvas = host.querySelector('canvas')!
    const touch = (type: string, id: number, x: number, y: number) => {
      const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: type === 'pointermove' ? -1 : 0 })
      Object.defineProperties(e, { pointerId: { value: id }, pointerType: { value: 'touch' } })
      act(() => {
        canvas.dispatchEvent(e)
        flush(1)
      })
    }
    const nodes = () => (window as { __graphNodes?: () => { x: number; y: number }[] }).__graphNodes!()
    const spread = () => {
      const xs = nodes().map((n) => n.x)
      return Math.max(...xs) - Math.min(...xs)
    }
    const centre = () => {
      const xs = nodes().map((n) => n.x)
      return (Math.max(...xs) + Math.min(...xs)) / 2
    }
    const before = spread()
    touch('pointerdown', 1, 360, 300)
    touch('pointerdown', 2, 440, 300)
    const centres = [centre()]
    for (let i = 1; i <= 8; i++) {
      touch('pointermove', 1, 360 - i * 10, 300)
      centres.push(centre())
      touch('pointermove', 2, 440 + i * 10, 300)
      centres.push(centre())
    }
    touch('pointerup', 1, 280, 300)
    touch('pointerup', 2, 520, 300)
    expect(spread()).toBeGreaterThan(before * 1.5)
    // The midpoint of the fingers never moves, so neither should the picture jump sideways between moves.
    const jumps = centres.slice(1).map((c, i) => Math.abs(c - centres[i]))
    expect(Math.max(...jumps)).toBeLessThan(25)
    act(() => root.unmount())
  })

  it('Atlas: with nothing selected, going back does not call onSelect', () => {
    const onSelect = vi.fn()
    const { ref, root } = mount(vault(50), { view: 'atlas', onSelect })
    act(() => flush(10))
    act(() => ref.current!.focusRegion(''))
    expect(onSelect).not.toHaveBeenCalled()
    act(() => root.unmount())
  })
})
