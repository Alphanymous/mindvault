/**
 * Saving daily notes. A day's note is made the first time something is written to it (never just by looking at
 * the day), with the day's fixed id; a note deleted earlier comes back under the same id.
 */
import { DAILY_FOLDER, dailyId, dailyTemplate, findDaily } from '../core/daily'
import type { Item } from '../core/types'
import { createItem, getState, updateItem } from './store'

const pending = new Map<string, Promise<Item>>()

/** The day's note, made now if it doesn't exist. Two quick calls for the same day share one creation. */
export function ensureDaily(iso: string): Promise<Item> {
  const found = findDaily(getState().items, iso)
  if (found) return Promise.resolve(found)
  let p = pending.get(iso)
  if (!p) {
    p = make(iso).finally(() => pending.delete(iso))
    pending.set(iso, p)
  }
  return p
}

async function make(iso: string): Promise<Item> {
  const id = dailyId(iso)
  if (getState().items.some((i) => i.id === id)) {
    // deleted earlier: bring it back empty rather than making a second note for the day
    await updateItem(id, { deleted: false, type: 'note', title: iso, content: dailyTemplate(iso), folder: DAILY_FOLDER, tags: [], status: 'organized' })
  } else {
    await createItem({ id, title: iso, content: dailyTemplate(iso), organized: true, type: 'note', folder: DAILY_FOLDER, skipLlm: true })
  }
  const made = getState().items.find((i) => i.id === id)
  if (!made) throw new Error(`Could not create the note for ${iso}.`)
  return made
}

/** Change the day's note text, making the note first when needed. Reads the latest text, so edits never clash. */
export async function editDaily(iso: string, change: (content: string) => string): Promise<void> {
  const note = await ensureDaily(iso)
  const latest = getState().items.find((i) => i.id === note.id) ?? note
  const next = change(latest.content)
  if (next !== latest.content) await updateItem(note.id, { content: next })
}
