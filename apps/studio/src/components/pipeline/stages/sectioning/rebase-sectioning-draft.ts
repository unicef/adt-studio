import type { ContentNodeData, NodePlacement, PageSectioningOutput, PageSectioningSection } from "@adt/types"
import { rebaseDraft } from "@/lib/rebase-draft"

type Page = PageSectioningOutput
type Occurrences = Map<string, string[]>
type Choice = "draft" | "latest"
const ROOT = ""

function* walk(nodes: ContentNodeData[]): Generator<ContentNodeData> {
  for (const node of nodes) {
    yield node
    if (node.children) yield* walk(node.children)
  }
}

function occurrences(page: Page): Occurrences {
  const result: Occurrences = new Map()
  for (const section of page.sections) {
    for (const { nodeId } of walk(section.nodes)) {
      const owners = result.get(nodeId)
      if (owners) owners.push(section.sectionId)
      else result.set(nodeId, [section.sectionId])
    }
  }
  return result
}

// Every parent of a node ID. Historical pages can repeat an ID in another
// section, so a single parent per ID would hide a move of one copy.
function parents(page: Page) {
  const result = new Map<string, Set<string>>()
  const add = (nodes: ContentNodeData[], parent: string) => {
    for (const { nodeId } of nodes) result.set(nodeId, (result.get(nodeId) ?? new Set()).add(parent))
  }
  for (const section of page.sections) {
    add(section.nodes, section.sectionId)
    for (const { nodeId, children } of walk(section.nodes)) if (children) add(children, nodeId)
  }
  return result
}

// Location is one field per identity. Sibling order is merged separately,
// once each node has a parent. A three-way merge of nested arrays alone
// interprets A→B and A→C as two independent insertions.
interface Entry {
  location: string
  node?: ContentNodeData
  section?: PageSectioningSection
  inheritedViewport?: PageSectioningSection["viewport"]
  placement?: NodePlacement
  sourcePages?: string[]
}

function indexPage(page: Page, scoped: Map<string, Set<string>>, originalSections: Map<string, PageSectioningSection>, oldOwners: Occurrences) {
  const entries = new Map<string, Entry>()
  const orders = new Map<string, string[]>()
  const sourcePageOrder = new Map<string, string[]>()
  function add(id: string, entry: Entry) {
    entries.set(id, entry)
    const siblings = orders.get(entry.location)
    if (siblings) siblings.push(id)
    else orders.set(entry.location, [id])
  }
  for (const section of page.sections) {
    const sectionKey = JSON.stringify([section.sectionId])
    const metadata = { ...section, nodes: [] }
    const placements = { ...section.placement }
    const claimedPages = new Set<string>()
    const counts = new Map<string, number>()
    function visit(nodes: ContentNodeData[], parent: string) {
      for (const node of nodes) {
        const { nodeId, children } = node
        const ordinal = counts.get(nodeId) ?? 0
        counts.set(nodeId, ordinal + 1)
        const key = scoped.get(nodeId)?.has(section.sectionId)
          ? JSON.stringify([section.sectionId, nodeId, ordinal])
          : JSON.stringify([null, nodeId])
        const entry: Entry = { location: parent, node: children ? { ...node, children: [] } : node }
        if (section.placement && Object.hasOwn(section.placement, nodeId)) {
          // Moving placed content can supply a previously absent viewport.
          // Keep that inherited viewport with the placement during resolution.
          const original = originalSections.get(section.sectionId)
          if (section.viewport && original && !original.viewport && oldOwners.get(nodeId)?.some(owner =>
            owner !== section.sectionId && JSON.stringify(originalSections.get(owner)?.viewport) === JSON.stringify(section.viewport)
          )) {
            entry.inheritedViewport = section.viewport
            delete metadata.viewport
          }
          entry.placement = section.placement[nodeId]
          delete placements[nodeId]
        }
        const pages = section.sourcePageIds?.filter(id => nodeId.startsWith(id + "_"))
        if (pages?.length) {
          entry.sourcePages = pages
          for (const id of pages) claimedPages.add(id)
        }
        add(key, entry)
        if (children) visit(children, key)
      }
    }
    visit(section.nodes, sectionKey)
    if (section.placement) {
      // A sidecar created by the losing move disappears with its last entry.
      if (Object.keys(placements).length || originalSections.get(section.sectionId)?.placement) metadata.placement = placements
      else delete metadata.placement
    }
    if (section.sourcePageIds) sourcePageOrder.set(sectionKey, section.sourcePageIds)
    if (claimedPages.size) {
      metadata.sourcePageIds = section.sourcePageIds?.filter(id => !claimedPages.has(id))
      if (!metadata.sourcePageIds?.length) delete metadata.sourcePageIds
    }
    add(sectionKey, { location: ROOT, section: metadata })
  }
  return { entries, orders, sourcePageOrder }
}

type PageIndex = ReturnType<typeof indexPage>

// A changed index alone can mean a sibling was inserted. Only a reversal
// relative to a surviving sibling competes with moving this node elsewhere.
function reordered(id: string, before: string[], after: string[]) {
  const originalIndex = before.indexOf(id)
  const nextIndex = after.indexOf(id)
  const preceding = new Set(before.slice(0, originalIndex))
  const siblings = new Set(before)
  return after.some((other, i) => siblings.has(other) && preceding.has(other) !== (i < nextIndex))
}

function resolveDependencies(
  entries: Map<string, Entry>,
  baseIndex: PageIndex,
  draftIndex: PageIndex,
  latestIndex: PageIndex,
  chosen: PageIndex,
  conflicts: Set<string>
) {
  // Some individually valid edits cannot coexist, e.g. each editor nested
  // one group under the other, or one removed the other's drop target.
  function restoreMissing(id: string) {
    if (entries.has(id)) return
    entries.set(id, chosen.entries.get(id)!)
    for (const child of chosen.orders.get(id) ?? []) restoreMissing(child)
  }
  function choosePath(key: string) {
    const preferred = chosen.entries.get(key)
    if (!preferred) {
      entries.delete(key)
      return
    }
    // If the other editor deleted this whole group, choosing to restore it
    // also restores the children removed by that same deletion.
    restoreMissing(key)
    const current = { ...entries.get(key)! }
    if (preferred.node && current.node && !!preferred.node.role !== !!current.node.role) {
      current.node = preferred.node
      for (const child of chosen.orders.get(key) ?? []) restoreMissing(child)
    }
    entries.set(key, { ...current, location: preferred.location })
    if (preferred.location !== ROOT) choosePath(preferred.location)
  }
  function lostDropTarget(id: string, entry: Entry | undefined, other: PageIndex) {
    return entry && entry.location !== baseIndex.entries.get(id)?.location &&
      baseIndex.entries.has(entry.location) && (!other.entries.has(entry.location) || !!other.entries.get(entry.location)?.node?.role)
  }
  for (const key of new Set([...baseIndex.entries.keys(), ...draftIndex.entries.keys(), ...latestIndex.entries.keys()])) {
    if (lostDropTarget(key, draftIndex.entries.get(key), latestIndex) || lostDropTarget(key, latestIndex.entries.get(key), draftIndex)) {
      conflicts.add("/nodes/" + key + "/location")
      choosePath(key)
    }
  }
  for (const key of entries.keys()) {
    const seen = new Set<string>()
    let ancestor = key
    while (ancestor !== ROOT) {
      const parent = entries.get(ancestor)?.location
      if (parent === undefined || seen.has(ancestor)) {
        conflicts.add("/nodes/" + key + "/location")
        // Restore the conflicting edges using a coherent input tree.
        const path = [...seen]
        const affected = parent === undefined ? path.slice(-1) : path.slice(path.indexOf(ancestor))
        for (const member of affected) choosePath(member)
        break
      }
      seen.add(ancestor)
      ancestor = parent
    }
  }
}

export function rebaseSectioningDraft(base: Page, draft: Page, latest: Page, prefer: Choice = "draft") {
  if (draft === base || latest === base || draft === latest) return rebaseDraft(base, draft, latest, prefer)
  const [oldOwners, localOwners, savedOwners] = [base, draft, latest].map(occurrences)
  const [baseParents, draftParents, latestParents] = [base, draft, latest].map(parents)
  let hasMove = false
  let movedInSection = false
  let repeatedInSection = false
  const ambiguousMoves = new Set<string>()
  const scoped = new Map<string, Set<string>>()
  for (const id of new Set([...oldOwners.keys(), ...localOwners.keys(), ...savedOwners.keys()])) {
    const [old, local, saved] = [oldOwners, localOwners, savedOwners].map(index => index.get(id) ?? [])
    if (old.length && [...local, ...saved].some(section => !old.includes(section))) hasMove = true
    const oldParents = baseParents.get(id)
    if (oldParents && [draftParents, latestParents].some(index =>
      [...index.get(id) ?? []].some(parent => !oldParents.has(parent)))) movedInSection = true
    if ([old, local, saved].some(owners => new Set(owners).size < owners.length)) repeatedInSection = true
    if ([old, local, saved].some(owners => owners.length > 1)) {
      // Historical pages can reuse an image ID. Keep unchanged occurrences
      // section-local and match the remaining unique moving occurrence by ID.
      const stable = new Set(old.filter(s => local.includes(s) && saved.includes(s)))
      const ambiguous = [old, local, saved].some(owners => owners.filter(s => !stable.has(s)).length > 1)
      if (ambiguous) {
        const membership = (owners: string[]) => JSON.stringify([...owners].sort())
        if (membership(old) !== membership(local) && membership(old) !== membership(saved)
          && membership(local) !== membership(saved)) ambiguousMoves.add(id)
      }
      scoped.set(id, ambiguous ? new Set([...old, ...local, ...saved]) : stable)
    }
  }
  // Copies of an ID inside one section are only told apart by their order, which
  // a move changes. rebaseDraft tells them apart by parent.
  if (!hasMove && (!movedInSection || repeatedInSection)) return rebaseDraft(base, draft, latest, prefer)

  const originalSections = new Map(base.sections.map(section => [section.sectionId, section]))
  const [baseIndex, draftIndex, latestIndex] = [base, draft, latest].map(page => indexPage(page, scoped, originalSections, oldOwners))
  const chosen = prefer === "draft" ? draftIndex : latestIndex
  const entries = new Map<string, Entry>()
  const conflicts = new Set<string>()
  const keys = new Set([...baseIndex.entries.keys(), ...draftIndex.entries.keys(), ...latestIndex.entries.keys()])
  function merge<T>(before: T, mine: T, saved: T, path: string) {
    const result = rebaseDraft(before, mine, saved, prefer)
    for (const suffix of result.conflicts) conflicts.add(path + suffix)
    return result.value
  }
  for (const key of keys) {
    const old = baseIndex.entries.get(key)
    const local = draftIndex.entries.get(key)
    const saved = latestIndex.entries.get(key)
    const node = old?.node ?? local?.node ?? saved?.node
    if (node && ambiguousMoves.has(node.nodeId)) {
      conflicts.add("/nodes/" + node.nodeId + "/location")
      const selected = chosen.entries.get(key)
      if (selected) entries.set(key, selected)
      continue
    }
    const entry = merge(old, local, saved, "/nodes/" + (old?.node?.nodeId ?? key))
    if (!entry) continue
    const atOriginal = old && local && saved && local.location !== saved.location
      ? local.location === old.location ? draftIndex : saved.location === old.location ? latestIndex : undefined
      : undefined
    if (old && atOriginal && reordered(key, baseIndex.orders.get(old.location)!, atOriginal.orders.get(old.location)!)) {
      conflicts.add("/nodes/" + (node?.nodeId ?? key) + "/location")
      entries.set(key, { ...entry, location: chosen.entries.get(key)!.location })
    } else {
      entries.set(key, entry)
    }
  }

  resolveDependencies(entries, baseIndex, draftIndex, latestIndex, chosen, conflicts)

  const byParent = new Map<string, string[]>()
  for (const [id, { location }] of entries) {
    const siblings = byParent.get(location)
    if (siblings) siblings.push(id)
    else byParent.set(location, [id])
  }
  function mergeOrder(members: string[], order: (snapshot: PageIndex) => string[], path: string) {
    const local = order(draftIndex)
    const saved = order(latestIndex)
    const savedIds = new Set(saved)
    const shared = new Set(local.filter(id => savedIds.has(id)))
    const anchors = (ids: string[]) => ids.filter(id => shared.has(id)).map(id => ({ id }))
    const spine = merge(anchors(order(baseIndex)), anchors(local), anchors(saved), path)
    // Each one-sided insertion follows its own editor's reading order up
    // to the next common sibling, even if the other editor also inserted.
    const before = new Map<string, string[]>()
    for (const ids of [saved, local]) {
      let pending: string[] = []
      for (const id of [...ids, ROOT]) {
        if (id !== ROOT && !shared.has(id)) pending.push(id)
        else if (pending.length) {
          before.set(id, [...(before.get(id) ?? []), ...pending])
          pending = []
        }
      }
    }
    const orderedIds = spine.flatMap(({ id }) => [...(before.get(id) ?? []), id])
    return [...new Set([...orderedIds, ...(before.get(ROOT) ?? []), ...members])]
  }
  function ordered(parent: string) {
    const members = byParent.get(parent) ?? []
    if (members.length < 2) return members
    return mergeOrder(members, snapshot =>
      (snapshot.orders.get(parent) ?? []).filter(id => entries.get(id)?.location === parent), "/order/" + parent)
  }
  const sections = ordered(ROOT).map(key => {
    const section = { ...entries.get(key)!.section! }
    const placements = { ...section.placement }
    const pages = new Set(section.sourcePageIds)
    function children(parent: string): ContentNodeData[] {
      return ordered(parent).map(id => {
        const entry = entries.get(id)!
        const node = entry.node!
        if (entry.placement) placements[node.nodeId] = entry.placement
        if (entry.inheritedViewport) section.viewport ??= entry.inheritedViewport
        for (const pageId of entry.sourcePages ?? []) pages.add(pageId)
        const nested = children(id)
        return nested.length || node.children ? { ...node, children: nested } : node
      })
    }
    section.nodes = children(key)
    if (Object.keys(placements).length) section.placement = placements
    if (pages.size) {
      section.sourcePageIds = mergeOrder([...pages], snapshot =>
        (snapshot.sourcePageOrder.get(key) ?? []).filter(id => pages.has(id)), "/sourcePageIds/" + key)
    }
    return section
  })
  const header = (page: Page) => ({ ...page, sections: [] })
  return { value: { ...merge(header(base), header(draft), header(latest), ""), sections }, conflicts: [...conflicts] }
}
