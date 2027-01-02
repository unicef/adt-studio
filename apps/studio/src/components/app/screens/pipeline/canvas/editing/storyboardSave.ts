import { collectPrunedLeafIds } from "@adt/types"
import type { PageDetail } from "@/api/client"
import { backPropagateTextChanges } from "@/components/pipeline/stages/storyboard/lib/back-propagate-text"
import type { ActivityAnswers } from "@/components/pipeline/stages/storyboard/lib/activity-edits"
import type { SectioningData } from "@/components/pipeline/stages/storyboard/lib/section-element-edits"
import { planRerender, withoutElements, type SectioningTree } from "./sectioningDraft"

/** What was changed on a page and not saved yet: the edited HTML by section, and the page's section tree. */
export interface PendingChanges {
  drafts: Record<number, string>
  sectioning: SectioningTree | null
  /** The answer key of an activity, by section. */
  answers?: Record<number, ActivityAnswers>
}

/** The page's versions when its first pending change was made: the save's edit guard. */
export interface SaveVersions {
  sectioning: number
  rendering: number
}

export interface StoryboardSave {
  body: {
    baseVersion: number
    renderingBaseVersion: number
    sectioning?: SectioningTree
    renderingInSync?: boolean
    rendering?: NonNullable<PageDetail["rendering"]>
  }
  /** Sections put back in the page that have no HTML yet: built after the save. */
  rerender: number[]
}

export function hasChanges({ drafts, sectioning, answers }: PendingChanges): boolean {
  return Object.keys(drafts).length > 0 || sectioning !== null || Object.keys(answers ?? {}).length > 0
}

export function stripTransientIds(html: string): string {
  return html.replace(/\s+data-id="_el\d+"/g, "")
}

/**
 * The one request that saves a page's pending changes. Knows nothing of the canvas: any editor that can say what
 * changed (HTML by section, section tree) saves through it.
 *
 * Text typed on the page goes into its sections too (develop's back-propagation), or the next rebuild, which works
 * from the sections, would bring the old text back. Pieces hidden in the sections leave the page (develop's prune).
 */
export function buildStoryboardSave(
  page: Pick<PageDetail, "sectioningTree" | "rendering" | "renderTree">,
  pending: PendingChanges,
  versions: SaveVersions,
  canRender: boolean,
): StoryboardSave {
  // A page drawn from the PDF has nothing to do with its sections: its text never goes into them (develop's #1206).
  const saved = page.renderTree ? null : page.sectioningTree
  const rendering = page.rendering
  const edited = rendering
    ? rendering.sections.flatMap((section) => {
        const draft = pending.drafts[section.sectionIndex]
        return draft === undefined ? [] : [{ sectionIndex: section.sectionIndex, html: stripTransientIds(draft), savedHtml: section.html }]
      })
    : []

  const before = pending.sectioning ?? saved
  const tree = before && edited.reduce((base, { sectionIndex, html, savedHtml }) => backPropagateTextChanges(base, sectionIndex, html, savedHtml), before as SectioningData) as SectioningTree
  const sectioning = pending.sectioning || tree !== before ? tree : null
  const plan = planRerender(saved, pending.sectioning, rendering?.sections, canRender)
  const htmlOf = new Map(edited.map((section) => [section.sectionIndex, section.html]))
  for (const { sectionIndex, html } of rendering?.sections ?? []) {
    const nodes = (pending.sectioning as SectioningData | null)?.sections[sectionIndex]?.nodes
    if (!nodes) continue
    const shown = htmlOf.get(sectionIndex) ?? html
    const next = withoutElements(shown, collectPrunedLeafIds(nodes))
    if (next !== shown) htmlOf.set(sectionIndex, next)
  }

  const answers = pending.answers ?? {}
  const touched = (index: number) => htmlOf.has(index) || answers[index] !== undefined

  return {
    body: {
      baseVersion: versions.sectioning,
      renderingBaseVersion: versions.rendering,
      ...(sectioning ? { sectioning, renderingInSync: plan.renderingInSync } : {}),
      ...(rendering?.sections.some((section) => touched(section.sectionIndex))
        ? { rendering: { ...rendering, sections: rendering.sections.map((section) =>
              touched(section.sectionIndex)
                ? { ...section, html: htmlOf.get(section.sectionIndex) ?? section.html, ...(answers[section.sectionIndex] ? { activityAnswers: answers[section.sectionIndex] } : {}) }
                : section,
            ) as typeof rendering.sections } }
        : {}),
    },
    rerender: plan.rerender,
  }
}

/**
 * Whether the book has a newer version of what this save would write. The server's own check: each half is refused only
 * when the save writes it, so a section hidden while its page was drawn again still saves.
 */
export function saveIsOutrun(page: Pick<PageDetail, "sectioningTree" | "rendering" | "renderTree" | "versions">, pending: PendingChanges, base: SaveVersions, canRender: boolean): boolean {
  const newSectioning = base.sectioning !== (page.versions.sectioning ?? 0)
  const newRendering = base.rendering !== (page.versions.rendering ?? 0)
  if (!newSectioning && !newRendering) return false
  const { body } = buildStoryboardSave(page, pending, base, canRender)
  return (newSectioning && !!body.sectioning) || (newRendering && !!body.rendering)
}
