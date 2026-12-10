import { useEffect, useMemo, useState } from "react"
import { useLingui } from "@lingui/react/macro"
import { useBookConfig, useUpdateBookConfig } from "@/hooks/use-book-config"
import { useAccessibilityAssessment } from "@/hooks/use-debug"
import { useReviewerValidationCatalog } from "@/hooks/use-reviewer-validation"
import {
  countActive,
  criterionIdFor,
  parseList,
  serializeSections,
  slugify,
  stringifyList,
  toEditableSections,
  type EditableCriterion,
  type EditableSection,
} from "./checklistModel"

type Config = Record<string, unknown>

function objectAt(config: Config, key: string): Config | null {
  const value = config[key]
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Config) : null
}

/**
 * Drafts for the Accessibility check settings: the automatic check's rule lists, the
 * reviewer checklist switch and the checklist itself. Everything is saved together in
 * one book config write (a new config version), so the dialog footer saves both levels.
 */
export function useValidationSettingsDraft(label: string) {
  const { t } = useLingui()
  const { data: assessmentData } = useAccessibilityAssessment(label)
  const { data: bookConfigData } = useBookConfig(label)
  const catalog = useReviewerValidationCatalog(label)
  const updateConfig = useUpdateBookConfig()

  // Automatic check
  const [runOnlyTags, setRunOnlyTagsState] = useState("")
  const [disabledRules, setDisabledRulesState] = useState("")
  const [automaticDirty, setAutomaticDirty] = useState(false)

  // Reviewer checklist
  const [enabledDraft, setEnabledDraft] = useState<boolean | null>(null)
  const [sections, setSections] = useState<EditableSection[]>([])
  const [sectionsDirty, setSectionsDirty] = useState(false)

  const bookConfig = useMemo(() => (bookConfigData?.config ?? {}) as Config, [bookConfigData?.config])
  const assessment = assessmentData?.assessment ?? null

  useEffect(() => {
    if (automaticDirty) return
    const existing = objectAt(bookConfig, "accessibility_assessment")
    const tags = Array.isArray(existing?.run_only_tags) ? (existing.run_only_tags as string[]) : assessment?.runOnlyTags
    const rules = Array.isArray(existing?.disabled_rules) ? (existing.disabled_rules as string[]) : assessment?.disabledRules
    setRunOnlyTagsState(stringifyList(tags ?? []))
    setDisabledRulesState(stringifyList(rules ?? []))
  }, [bookConfig, assessment, automaticDirty])

  useEffect(() => {
    if (!catalog.data || sectionsDirty) return
    setSections(toEditableSections(catalog.data.pageSections))
  }, [catalog.data, sectionsDirty])

  const savedEnabled = catalog.data?.enabled ?? false
  const reviewerEnabled = enabledDraft ?? savedEnabled
  const enabledDirty = enabledDraft != null && enabledDraft !== savedEnabled
  const reviewerConfig = objectAt(bookConfig, "reviewer_validation")
  const hasAutomaticOverride = objectAt(bookConfig, "accessibility_assessment") != null
  const hasChecklistOverride = Array.isArray(reviewerConfig?.sections)

  const optionsDirty = automaticDirty || enabledDirty
  const dirty = optionsDirty || sectionsDirty
  const active = useMemo(() => countActive(sections), [sections])

  const setRunOnlyTags = (value: string) => {
    setRunOnlyTagsState(value)
    setAutomaticDirty(true)
  }
  const setDisabledRules = (value: string) => {
    setDisabledRulesState(value)
    setAutomaticDirty(true)
  }

  const setSection = (sectionId: string, updater: (section: EditableSection) => EditableSection) => {
    setSections((current) => current.map((section) => (section.id === sectionId ? updater(section) : section)))
    setSectionsDirty(true)
  }

  const setCriterion = (
    sectionId: string,
    criterionId: string,
    updater: (criterion: EditableCriterion) => EditableCriterion,
  ) => {
    setSection(sectionId, (section) => ({
      ...section,
      criteria: section.criteria.map((criterion) => (criterion.id === criterionId ? updater(criterion) : criterion)),
    }))
  }

  const newCriterion = (id: string): EditableCriterion => ({
    key: `${id}-${Date.now()}`,
    id,
    label: t`New checklist item`,
    guidance: t`Describe what the reviewer should check.`,
    requires_comment_on_failure: true,
    requires_suggested_modification_on_failure: false,
    enabled: true,
  })

  /** Adds a section with one item and returns its React key. */
  const addSection = (): string => {
    const index = sections.length + 1
    const id = `custom-section-${index}`
    const key = `${id}-${Date.now()}`
    setSections((current) => [
      ...current,
      { key, id, label: t`Custom section ${index}`, enabled: true, criteria: [newCriterion(`custom-criterion-${index}-1`)] },
    ])
    setSectionsDirty(true)
    return key
  }

  const addCriterion = (sectionId: string) => {
    setSection(sectionId, (section) => ({
      ...section,
      criteria: [...section.criteria, newCriterion(criterionIdFor(section.id, section.criteria.length + 1))],
    }))
  }

  const removeSection = (sectionId: string) => {
    setSections((current) => current.filter((section) => section.id !== sectionId))
    setSectionsDirty(true)
  }

  const removeCriterion = (sectionId: string, criterionId: string) => {
    setSection(sectionId, (section) => ({
      ...section,
      criteria: section.criteria.filter((criterion) => criterion.id !== criterionId),
    }))
  }

  /** Renames a section; custom sections and their items take new ids from the name. */
  const renameSection = (sectionId: string, sectionIndex: number, nextLabel: string) => {
    setSection(sectionId, (current) => {
      const nextId = slugify(nextLabel || `custom-section-${sectionIndex + 1}`)
      return {
        ...current,
        label: nextLabel,
        id: current.id.startsWith("custom-section-") ? nextId : current.id,
        criteria: current.criteria.map((criterion, criterionIndex) => ({
          ...criterion,
          id: criterion.id.startsWith(criterionIdFor(current.id, "")) ? criterionIdFor(nextId, criterionIndex + 1) : criterion.id,
        })),
      }
    })
  }

  const save = async () => {
    const next: Config = { ...bookConfig }
    if (automaticDirty) {
      const tags = parseList(runOnlyTags)
      next.accessibility_assessment = {
        // An empty list falls back to the default standards (the config needs at least one tag).
        ...(tags.length > 0 ? { run_only_tags: tags } : {}),
        disabled_rules: parseList(disabledRules),
      }
    }
    if (enabledDirty || sectionsDirty) {
      const reviewerValidation: Config = { ...(reviewerConfig ?? {}) }
      if (enabledDirty) reviewerValidation.enabled = enabledDraft
      if (sectionsDirty) reviewerValidation.sections = serializeSections(sections, t`Add reviewer guidance.`)
      next.reviewer_validation = reviewerValidation
    }
    await updateConfig.mutateAsync({ label, config: next })
    setAutomaticDirty(false)
    setEnabledDraft(null)
    setSectionsDirty(false)
  }

  /** The checklist back to the inherited default (drops the book's own sections). */
  const restoreChecklist = async () => {
    const next: Config = { ...bookConfig }
    const reviewerValidation: Config = { ...(reviewerConfig ?? {}) }
    delete reviewerValidation.sections
    if (Object.keys(reviewerValidation).length > 0) next.reviewer_validation = reviewerValidation
    else delete next.reviewer_validation
    await updateConfig.mutateAsync({ label, config: next })
    setSectionsDirty(false)
  }

  /** The automatic check back to the package defaults. */
  const restoreAutomatic = async () => {
    const next: Config = { ...bookConfig }
    delete next.accessibility_assessment
    await updateConfig.mutateAsync({ label, config: next })
    setAutomaticDirty(false)
  }

  return {
    catalog,
    runOnlyTags,
    disabledRules,
    setRunOnlyTags,
    setDisabledRules,
    reviewerEnabled,
    setReviewerEnabled: setEnabledDraft,
    sections,
    active,
    setSection,
    setCriterion,
    addSection,
    addCriterion,
    removeSection,
    removeCriterion,
    renameSection,
    optionsDirty,
    sectionsDirty,
    dirty,
    saving: updateConfig.isPending,
    saveError: updateConfig.isError ? updateConfig.error : null,
    saved: updateConfig.isSuccess,
    hasAutomaticOverride,
    hasChecklistOverride,
    save,
    restoreChecklist,
    restoreAutomatic,
  }
}

export type ValidationSettingsDraft = ReturnType<typeof useValidationSettingsDraft>
