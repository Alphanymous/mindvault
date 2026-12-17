import { useMemo } from 'react'
import { applyCollection, isEmptyQuery, newCollectionId, type CollectionQuery } from '../core/collections'
import { excerpt } from '../core/markdown'
import type { Item, ItemType } from '../core/types'
import { createItem, useAppState } from '../data/store'
import { allCollections, deleteCollection, saveCollection, useUsage } from '../data/usage'
import { Icon } from './Icon'
import { go, href, type Route } from './router'
import { toast } from './toast'
import { TYPE_META, hostOf, timeAgo } from './util'

type LibraryRoute = Extract<Route, { name: 'library' }>

const MAX_TAG_CHIPS = 8
/** Items shown per topic in the grouped Library view before "See all". */
const ITEMS_PER_TOPIC = 6

interface TopicGroup {
  name: string
  items: Item[]
  subfolders: Map<string, number>
}

/** Group items by top-level folder (topic), biggest topic first; pinned items get their own group on top. */
export function groupByTopic(items: Item[]): TopicGroup[] {
  const groups = new Map<string, TopicGroup>()
  for (const it of items) {
    const [top, sub] = it.folder.split('/')
    const name = top || 'Unfiled'
    const g = groups.get(name) ?? { name, items: [], subfolders: new Map<string, number>() }
    g.items.push(it)
    if (sub) g.subfolders.set(sub, (g.subfolders.get(sub) ?? 0) + 1)
    groups.set(name, g)
  }
  return [...groups.values()].sort((a, b) => Number(a.name === 'Unfiled') - Number(b.name === 'Unfiled') || b.items.length - a.items.length)
}

function TopicSections({ items }: { items: Item[] }) {
  const pinned = items.filter((i) => i.pinned)
  const groups = groupByTopic(items)
  return (
    <div className="topic-sections">
      {pinned.length > 0 && (
        <section className="topic-section">
          <header className="section-head">
            <h2><Icon name="sparkle" size={16} /> Pinned <small className="muted">{pinned.length}</small></h2>
            {pinned.length > ITEMS_PER_TOPIC && <a className="see-all" href={href({ name: 'library', c: 'pinned' })}>See all</a>}
          </header>
          <ul className="grid">{pinned.slice(0, ITEMS_PER_TOPIC).map((it) => <LibraryCard key={it.id} item={it} />)}</ul>
        </section>
      )}
      {groups.map((g) => {
        const folderLink = g.name === 'Unfiled' ? undefined : href({ name: 'library', folder: g.name })
        return (
          <section key={g.name} className="topic-section">
            <header className="section-head">
              <h2><Icon name="folder" size={16} /> {g.name} <small className="muted">{g.items.length}</small></h2>
              {folderLink && g.items.length > ITEMS_PER_TOPIC && <a className="see-all" href={folderLink}>See all</a>}
            </header>
            {/* A single subfolder holding the whole topic would only repeat the heading. */}
            {g.subfolders.size > 0 && !(g.subfolders.size === 1 && [...g.subfolders.values()][0] === g.items.length) && (
              <div className="filters lib-filters subfolders">
                {[...g.subfolders.entries()].sort((a, b) => b[1] - a[1]).map(([sub, n]) => (
                  <a key={sub} className="chip" href={href({ name: 'library', folder: `${g.name}/${sub}` })}>{sub} <small>{n}</small></a>
                ))}
              </div>
            )}
            {/* Unfiled has no folder page to link to, so it lists everything. */}
            <ul className="grid">{(folderLink ? g.items.slice(0, ITEMS_PER_TOPIC) : g.items).map((it) => <LibraryCard key={it.id} item={it} />)}</ul>
          </section>
        )
      })}
    </div>
  )
}

export function Library({ route }: { route: LibraryRoute }) {
  const { items, tags } = useAppState()
  const usage = useUsage()
  const collection = route.c ? allCollections(usage).find((c) => c.id === route.c) : undefined

  const query: CollectionQuery = useMemo(
    () => ({
      ...(collection?.query ?? {}),
      ...(route.folder ? { folder: route.folder } : {}),
      ...(route.type ? { types: [route.type as ItemType] } : {}),
      ...(route.tag ? { tags: [...(collection?.query.tags ?? []), route.tag] } : {}),
    }),
    [collection, route.folder, route.type, route.tag],
  )

  const filtered = useMemo(() => {
    const list = applyCollection(items, query, { seen: new Set(usage.seen), now: Date.now() })
    return list.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned))
  }, [items, query, usage.seen])

  // Only tags that tie several items together; one-off tags are noise in a filter row.
  const topTags = [...tags.entries()].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, MAX_TAG_CHIPS)
  const unfiltered = isEmptyQuery(query) && !collection
  // topics = top-level folders; they replace the old folder tree
  const topics = useMemo(() => {
    const counts = new Map<string, number>()
    for (const i of items) {
      const top = i.deleted ? '' : i.folder.split('/')[0]
      if (top) counts.set(top, (counts.get(top) ?? 0) + 1)
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])
  }, [items])
  const title = collection
    ? collection.name
    : route.folder
      ? route.folder.split('/').pop()!
      : route.type
        ? (TYPE_META[route.type as ItemType]?.plural ?? 'Library')
        : route.tag
          ? `#${route.tag}`
          : 'Library'
  const canSave = !isEmptyQuery(query) && !collection?.builtin

  const newNote = async () => {
    const it = await createItem({ title: 'Untitled note', content: '', organized: true, type: 'note', folder: route.folder ?? '' })
    go({ name: 'item', id: it.id })
  }

  const saveAsCollection = () => {
    const name = prompt('Name this collection', title === 'Library' ? '' : title)?.trim()
    if (!name) return
    const c = { id: newCollectionId(name), name, icon: query.types?.length === 1 ? TYPE_META[query.types[0]].icon : 'tag', query }
    saveCollection(c)
    toast(`Saved collection “${name}”`)
    go({ name: 'library', c: c.id })
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          {route.folder && (
            <div className="crumbs">
              {route.folder.split('/').map((p, i, a) => (
                <a key={i} href={href({ name: 'library', folder: a.slice(0, i + 1).join('/') })}>{p}</a>
              ))}
            </div>
          )}
          <h1>{title}</h1>
          <p className="sub">{filtered.length} item{filtered.length === 1 ? '' : 's'}{collection ? ' · updates automatically' : ''}</p>
        </div>
        <div className="row">
          {canSave && (
            <button className="btn" onClick={saveAsCollection}><Icon name="tag" size={16} /> Save as collection</button>
          )}
          {collection && !collection.builtin && (
            <button
              className="btn ghost danger"
              onClick={() => {
                if (confirm(`Delete the collection “${collection.name}”? Your items stay.`)) {
                  deleteCollection(collection.id)
                  go({ name: 'library' })
                }
              }}
            >
              <Icon name="trash" size={16} />
            </button>
          )}
          <button className="btn primary" onClick={newNote}><Icon name="plus" size={16} /> New note</button>
        </div>
      </header>

      <div className="filters lib-filters">
        <a className={`pill ${!route.type ? 'on' : ''}`} href={href({ ...route, type: undefined })}>All</a>
        {(Object.keys(TYPE_META) as ItemType[]).map((t) => (
          <a key={t} className={`pill ${route.type === t ? 'on' : ''}`} href={href({ ...route, type: t })}>
            <Icon name={TYPE_META[t].icon} size={14} /> {TYPE_META[t].plural}
          </a>
        ))}
      </div>
      {topics.length > 1 && (
        <div className="filters lib-filters topic-row" aria-label="Topics">
          {topics.map(([t, n]) => {
            const on = route.folder === t || !!route.folder?.startsWith(t + '/')
            return (
              <a key={t} className={`chip topic ${on ? 'on' : ''}`} href={href({ ...route, folder: on ? undefined : t })}>
                <Icon name="folder" size={12} /> {t} <small>{n}</small>
              </a>
            )
          })}
        </div>
      )}
      {topTags.length > 0 && (
        <div className="filters lib-filters tagrow">
          {route.tag && <a className="chip on" href={href({ ...route, tag: undefined })}>#{route.tag} ✕</a>}
          {topTags.filter(([t]) => t !== route.tag).map(([t, n]) => (
            <a key={t} className="chip" href={href({ ...route, tag: t })}>#{t} <small>{n}</small></a>
          ))}
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="empty">
          <h2>Nothing here yet</h2>
          <p>{collection ? 'Nothing matches this collection right now.' : 'Everything you capture is filed here automatically.'}</p>
        </div>
      ) : unfiltered ? (
        <TopicSections items={filtered} />
      ) : (
        <ul className="grid">
          {filtered.map((it) => <LibraryCard key={it.id} item={it} />)}
        </ul>
      )}
    </div>
  )
}

export function LibraryCard({ item }: { item: Item }) {
  const meta = TYPE_META[item.type]
  return (
    <li className="card tile" data-type={item.type}>
      <a href={href({ name: 'item', id: item.id })} className="tile-link">
        <div className="tile-top">
          <span className="type-dot"><Icon name={meta.icon} size={16} /></span>
          <span className="muted small">{item.folder || 'Unfiled'}</span>
        </div>
        <h3 className="clamp2">{item.title}</h3>
        <p className="muted clamp3">{excerpt(item.content, 160, item.title)}</p>
        <div className="meta">
          <span>{item.url ? hostOf(item.url) : meta.label}</span>
          <span>{timeAgo(item.updatedAt)}</span>
        </div>
      </a>
    </li>
  )
}
