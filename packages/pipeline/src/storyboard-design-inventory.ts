import { STORYBOARD_DESIGN_LIMITS, type ContentNodeData, type PageSectioningOutput, type PageSectioningSection } from "@adt/types"
import { hasRenderableContent } from "./renderable-content.js"
import type { PlannedComponent } from "./storyboard-components.js"
export interface DesignPageInput {
  pageId: string
  pageNumber: number
  sectioning: PageSectioningOutput
}

export interface DesignSectionPattern {
  key: string
  sectionType: string
  roles: string[]
  structures: string[]
  count: number
  pageIds: string[]
}

export interface StoryboardDesignInventory {
  pages: Array<{ pageId: string; pageNumber: number; patternKeys: string[]; companionPageIds: string[] }>
  patterns: DesignSectionPattern[]
}

function collectShape(nodes: ContentNodeData[], roles: Set<string>, structures: Set<string>): void {
  for (const node of nodes) {
    if (node.isPruned) continue
    if (node.role) roles.add(node.role)
    if (node.structure) structures.add(node.structure)
    if (node.children) collectShape(node.children, roles, structures)
  }
}

function hasContentFromOutside(nodes: ContentNodeData[], sourcePageIds: string[]): boolean {
  return nodes.some((node) => {
    if (node.isPruned) return false
    if (node.role) return !sourcePageIds.some((pageId) => node.nodeId.startsWith(`${pageId}_`))
    return hasContentFromOutside(node.children ?? [], sourcePageIds)
  })
}

function evidencePageIds(pageId: string, section: PageSectioningSection, activePageIds: ReadonlySet<string>): string[] {
  const sources = [...new Set(section.sourcePageIds ?? [])].filter((id) => id !== pageId && activePageIds.has(id)).sort()
  return hasContentFromOutside(section.nodes, sources) ? [pageId, ...sources] : sources
}

export function buildStoryboardDesignInventory(
  pages: DesignPageInput[],
  includesSection: (sectionType: string) => boolean = () => true,
): StoryboardDesignInventory {
  const activePageIds = new Set(pages.map((page) => page.pageId))
  const patternKeys = new Map(pages.map((page) => [page.pageId, new Set<string>()]))
  const companions = new Map(pages.map((page) => [page.pageId, new Set<string>()]))
  const patterns = new Map<string, DesignSectionPattern>()
  for (const page of pages) {
    for (const section of page.sectioning.sections) {
      if (!hasRenderableContent(section) || !includesSection(section.sectionType)) continue
      const roles = new Set<string>()
      const structures = new Set<string>()
      collectShape(section.nodes, roles, structures)
      const sortedRoles = [...roles].sort()
      const sortedStructures = [...structures].sort()
      const key = `${section.sectionType}|${sortedRoles.join(",")}|${sortedStructures.join(",")}`
      const pattern = patterns.get(key) ?? { key, sectionType: section.sectionType, roles: sortedRoles, structures: sortedStructures, count: 0, pageIds: [] }
      patterns.set(key, pattern)
      pattern.count++
      const evidence = evidencePageIds(page.pageId, section, activePageIds)
      for (const id of evidence) {
        patternKeys.get(id)?.add(key)
        if (!pattern.pageIds.includes(id)) pattern.pageIds.push(id)
        for (const other of evidence) if (other !== id) companions.get(id)?.add(other)
      }
    }
  }
  return {
    pages: pages.map((page) => ({
      pageId: page.pageId,
      pageNumber: page.pageNumber,
      patternKeys: [...(patternKeys.get(page.pageId) ?? [])],
      companionPageIds: [...(companions.get(page.pageId) ?? [])].sort(),
    })),
    patterns: [...patterns.values()].sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
  }
}

export function inventorySectionCount(inventory: StoryboardDesignInventory): number {
  return inventory.patterns.reduce((total, pattern) => total + pattern.count, 0)
}

export function patternFrequencyBand(count: number): number {
  return 32 - Math.clz32(Math.max(0, Math.floor(count)))
}

export interface DesignPageSelection {
  pageIds: string[]
  coveredPatternKeys: string[]
  omittedPatternKeys: string[]
}

export function selectRepresentativePages(
  inventory: StoryboardDesignInventory,
  maxPages: number = STORYBOARD_DESIGN_LIMITS.maxSampledPages,
): DesignPageSelection {
  const weight = new Map(inventory.patterns.map((pattern) => [pattern.key, patternFrequencyBand(pattern.count)]))
  const candidates = inventory.pages.filter((page) => page.patternKeys.length > 0)
  const uncovered = new Set(inventory.patterns.map((pattern) => pattern.key))
  const selected = new Set<string>()
  const order = new Map(inventory.pages.map((page, index) => [page.pageId, index]))
  const pagesById = new Map(inventory.pages.map((page) => [page.pageId, page]))

  while (selected.size < maxPages && uncovered.size > 0) {
    let best: (typeof candidates)[number] | undefined
    let bestScore = 0
    for (const page of candidates) {
      if (selected.has(page.pageId)) continue
      let score = 0
      for (const key of page.patternKeys) if (uncovered.has(key)) score += weight.get(key) ?? 0
      if (score > bestScore) {
        best = page
        bestScore = score
      }
    }
    if (!best) break
    selected.add(best.pageId)
    for (const key of best.patternKeys) uncovered.delete(key)
  }

  const companions = [...selected].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0)).flatMap((pageId) => pagesById.get(pageId)?.companionPageIds ?? [])
  for (const pageId of companions) {
    if (selected.size >= maxPages) break
    selected.add(pageId)
  }

  const minimumSpread = Math.min(4, maxPages, candidates.length)
  for (let slot = 0; selected.size < minimumSpread && slot < minimumSpread; slot++) {
    const index = Math.round((slot * (candidates.length - 1)) / Math.max(1, minimumSpread - 1))
    selected.add(candidates[index].pageId)
  }
  for (const page of candidates) {
    if (selected.size >= minimumSpread) break
    selected.add(page.pageId)
  }

  const pageIds = [...selected].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))
  const covered = new Set(inventory.pages.filter((page) => selected.has(page.pageId)).flatMap((page) => page.patternKeys))
  return {
    pageIds,
    coveredPatternKeys: inventory.patterns.filter((pattern) => covered.has(pattern.key)).map((pattern) => pattern.key),
    omittedPatternKeys: inventory.patterns.filter((pattern) => !covered.has(pattern.key)).map((pattern) => pattern.key),
  }
}

export interface SampledDesignPage {
  pageId: string
  pageNumber: number
  imageBase64: string
}

export type PatternReference = Pick<PlannedComponent, "sectionTypes" | "roles">

function patternMatchStrength(component: PatternReference, pattern: DesignSectionPattern): number {
  if (component.sectionTypes.includes(pattern.sectionType)) return 2
  return pattern.roles.some((role) => component.roles.includes(role)) ? 1 : 0
}

export function componentUsageScore(inventory: StoryboardDesignInventory, component: PatternReference): number {
  return inventory.patterns.reduce((score, pattern) => score + pattern.count * patternMatchStrength(component, pattern), 0)
}

function ranksHigher(rank: number[], than: number[]): boolean {
  for (let level = 0; level < rank.length; level++) {
    if (rank[level] !== than[level]) return rank[level] > than[level]
  }
  return false
}

interface BatchPageInput {
  inventory: StoryboardDesignInventory
  sampledPages: SampledDesignPage[]
  loadPageImage?: (pageId: string) => string | undefined
}

export function selectBatchPages(
  input: BatchPageInput,
  components: PatternReference[],
  maxPages: number = STORYBOARD_DESIGN_LIMITS.maxPagesPerBatch,
): SampledDesignPage[] {
  const sampled = new Map(input.sampledPages.map((page) => [page.pageId, page]))
  const patterns = new Map(input.inventory.patterns.map((pattern) => [pattern.key, pattern]))
  const pool = input.inventory.pages
    .map((page, index) => {
      const pagePatterns = page.patternKeys.flatMap((key) => patterns.get(key) ?? [])
      const strengths = components.map((component) => Math.max(0, ...pagePatterns.map((pattern) => patternMatchStrength(component, pattern))))
      return { page, index, strengths, total: strengths.reduce((sum, strength) => sum + strength, 0) }
    })
    .filter((entry) => entry.total > 0)
  const covered = components.map(() => 0)
  const chosen: Array<{ index: number; page: SampledDesignPage }> = []

  while (chosen.length < maxPages && pool.length > 0) {
    let bestPosition = 0
    let bestRank: number[] | undefined
    pool.forEach((entry, position) => {
      const gain = entry.strengths.reduce((sum, strength, component) => sum + Math.max(0, strength - covered[component]), 0)
      const rank = [gain, entry.total, sampled.has(entry.page.pageId) ? 1 : 0, -entry.index]
      if (!bestRank || ranksHigher(rank, bestRank)) {
        bestRank = rank
        bestPosition = position
      }
    })
    const [entry] = pool.splice(bestPosition, 1)
    const imageBase64 = sampled.get(entry.page.pageId)?.imageBase64 ?? input.loadPageImage?.(entry.page.pageId)
    if (imageBase64 === undefined) continue
    chosen.push({ index: entry.index, page: { pageId: entry.page.pageId, pageNumber: entry.page.pageNumber, imageBase64 } })
    entry.strengths.forEach((strength, component) => {
      covered[component] = Math.max(covered[component], strength)
    })
  }

  if (chosen.length === 0) return input.sampledPages.slice(0, Math.min(2, maxPages))
  return chosen.sort((a, b) => a.index - b.index).map((entry) => entry.page)
}
