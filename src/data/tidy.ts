/** Carries out a Tidy up plan (core/tidy) on the store. Changes sync to other devices like any edit. */
import type { TidyPlan } from '../core/tidy'
import type { Item } from '../core/types'
import { deleteItems, updateItems } from './store'

export interface TidyChoice {
  duplicates: boolean
  tags: boolean
  format: boolean
  refile: boolean
}

/** Returns how many items changed. Two writes in all, so a large vault doesn't redraw once per item. */
export async function applyTidy(plan: TidyPlan, choice: TidyChoice): Promise<number> {
  const patches = new Map<string, Partial<Item>>()
  const patch = (id: string, p: Partial<Item>) => patches.set(id, { ...patches.get(id), ...p })
  if (choice.tags) for (const [id, tags] of plan.tags) patch(id, { tags })
  if (choice.format) for (const [id, content] of plan.formatted) patch(id, { content })
  if (choice.refile) for (const [id, folder] of plan.refile) patch(id, { folder })
  const removed = choice.duplicates ? plan.duplicates.flatMap((g) => g.remove.map((i) => i.id)) : []
  for (const id of removed) patches.delete(id)
  await deleteItems(removed)
  await updateItems(patches)
  return removed.length + patches.size
}
