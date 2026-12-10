import type { ReviewerValidationSection } from "@adt/types"

/** A checklist item while it is being edited. Off items are left out on save. */
export interface EditableCriterion {
  /** Stable React key: the id at load or creation (the id itself follows renames). */
  key: string
  id: string
  label: string
  guidance: string
  requires_comment_on_failure: boolean
  requires_suggested_modification_on_failure: boolean
  enabled: boolean
}

/** A checklist section while it is being edited. Off sections are left out on save. */
export interface EditableSection {
  /** Stable React key: the id at load or creation (the id itself follows renames). */
  key: string
  id: string
  label: string
  enabled: boolean
  criteria: EditableCriterion[]
}

export function slugify(value: string): string {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "custom-item"
  )
}

export function toEditableSections(sections: ReviewerValidationSection[]): EditableSection[] {
  return sections.map((section) => ({
    key: section.id,
    id: section.id,
    label: section.label,
    enabled: true,
    criteria: section.criteria.map((criterion) => ({ ...criterion, key: criterion.id, enabled: true })),
  }))
}

/** The checklist as the book config stores it: only sections and items that are on. */
export function serializeSections(sections: EditableSection[], defaultGuidance: string): ReviewerValidationSection[] {
  return sections
    .filter((section) => section.enabled)
    .map((section) => ({
      id: section.id,
      label: section.label.trim() || section.id,
      criteria: section.criteria
        .filter((criterion) => criterion.enabled)
        .map((criterion) => ({
          id: criterion.id,
          label: criterion.label.trim() || criterion.id,
          guidance: criterion.guidance.trim() || defaultGuidance,
          requires_comment_on_failure: criterion.requires_comment_on_failure,
          requires_suggested_modification_on_failure: criterion.requires_suggested_modification_on_failure,
        })),
    }))
    .filter((section) => section.criteria.length > 0)
}

/** Sections that are on, and the items that are on inside them. */
export function countActive(sections: EditableSection[]): { sections: number; items: number } {
  let items = 0
  let active = 0
  for (const section of sections) {
    if (!section.enabled) continue
    active += 1
    items += section.criteria.filter((criterion) => criterion.enabled).length
  }
  return { sections: active, items }
}

/** A rule list typed as "a, b, c" or one per line. */
export function parseList(value: string): string[] {
  return Array.from(
    new Set(
      value
        .split(/[\n,]/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  )
}

export function stringifyList(values: string[]): string {
  return values.join(", ")
}

/** Id of a new item: numbered after its section, as before. */
export function criterionIdFor(sectionId: string, position: number | ""): string {
  // eslint-disable-next-line lingui/no-unlocalized-strings -- id, not UI copy
  return `${sectionId}-criterion-${position}`
}
