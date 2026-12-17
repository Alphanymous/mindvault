import { useSyncExternalStore } from 'react'

export interface Toast {
  id: number
  text: string
  kind: 'ok' | 'warn' | 'error'
  /** A link to follow, or something to run (Undo). */
  action?: { label: string; href: string; run?: never } | { label: string; run: () => void; href?: never }
}

let toasts: Toast[] = []
let nextId = 1
const listeners = new Set<() => void>()

export function toast(text: string, kind: Toast['kind'] = 'ok', action?: Toast['action']) {
  const t: Toast = { id: nextId++, text, kind, action }
  toasts = [...toasts, t].slice(-4)
  listeners.forEach((l) => l())
  // Something to run (Undo) needs time to be read and tapped.
  setTimeout(() => dismiss(t.id), action?.run ? 8000 : kind === 'ok' ? 3200 : 6000)
}

export function dismiss(id: number) {
  toasts = toasts.filter((t) => t.id !== id)
  listeners.forEach((l) => l())
}

export function useToasts(): Toast[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => toasts,
  )
}
