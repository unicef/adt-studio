import { useState, useEffect, useMemo } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { msg } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import { i18n } from "@lingui/core"
import { useBookConfig, useUpdateBookConfig } from "@/hooks/use-book-config"
import { useActiveConfig } from "@/hooks/use-debug"
import { savePromptDraft, toPromptDraft, type PromptDraft } from "@/components/pipeline/components/PromptViewer"
import { InstructionView } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/InstructionView"
import { useStageSettingsBar } from "@/hooks/use-stage-settings-bar"
import { useDirtyTabTracker } from "@/hooks/use-settings-dirty-tabs"
import { useStepConfig } from "@/hooks/use-step-config"
import { listSelectableRenderStrategies } from "@/lib/render-strategy"
import { SectioningOptions } from "./settings/SectioningOptions"
import { SectionTypesLevel } from "./settings/SectionTypesLevel"
import { TypeListLevel } from "./settings/TypeListLevel"

const PROMPT_TABS = ["sectioning-prompt", "refinement-prompt"]

const STRATEGY_LABEL_MSGS: Record<string, ReturnType<typeof msg>> = {
  llm: msg`AI Generated`,
  "llm-overlay": msg`AI Overlay`,
}

function titleCase(slug: string): string {
  return slug.split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ")
}

function strategyDisplayName(slug: string): string {
  const descriptor = STRATEGY_LABEL_MSGS[slug]
  if (descriptor) return i18n._(descriptor)
  return titleCase(slug.replace(/_/g, " "))
}

export function SectioningSettings({ bookLabel, tab = "general" }: { bookLabel: string; headerTarget?: HTMLDivElement | null; tab?: string }) {
  const { t } = useLingui()
  const { data: bookConfigData } = useBookConfig(bookLabel)
  const { data: activeConfigData } = useActiveConfig(bookLabel)
  const updateConfig = useUpdateBookConfig()
  const queryClient = useQueryClient()

  // Section Types state
  const [sectionTypes, setSectionTypes] = useState<Record<string, string>>({})
  const [prunedSectionTypes, setPrunedSectionTypes] = useState<Set<string>>(new Set())
  const [disabledSectionTypes, setDisabledSectionTypes] = useState<Set<string>>(new Set())
  const [sectionRenderStrategies, setSectionRenderStrategies] = useState<Record<string, string>>({})
  const [allStrategyNames, setAllStrategyNames] = useState<string[]>([])

  // Structure Types state
  const [structureTypes, setStructureTypes] = useState<Record<string, string>>({})
  // Text (role) Types state
  const [roleTypes, setRoleTypes] = useState<Record<string, string>>({})
  const [prunedRoleTypes, setPrunedRoleTypes] = useState<Set<string>>(new Set())

  // Activities on/off — a single flag honored by sectioning and web-rendering
  // (via the `activity_` prefix), so it never drifts from a per-type list.
  const [generateActivities, setGenerateActivities] = useState(true)

  // Sectioning state
  const [sectioningMode, setSectioningMode] = useState("dynamic")
  const [maxRefinements, setMaxRefinements] = useState("")
  const [sectioningPromptDraft, setSectioningPromptDraft] = useState<PromptDraft | null>(null)
  const [refinementPromptDraft, setRefinementPromptDraft] = useState<PromptDraft | null>(null)

  // Track dirty state
  const { markedTabs, markTab, resetMarkedTabs } = useDirtyTabTracker()
  const [dirty, setDirty] = useState<Record<string, boolean>>({})
  const markDirty = (field: string) => {
    setDirty((prev) => ({ ...prev, [field]: true }))
    markTab(tab)
  }

  const merged = activeConfigData?.merged as Record<string, unknown> | undefined
  const sectioning = useStepConfig(merged, "page_sectioning", markDirty)

  // Load from merged config
  useEffect(() => {
    if (!activeConfigData) return
    const m = activeConfigData.merged as Record<string, unknown>
    if (m.section_types && typeof m.section_types === "object") {
      setSectionTypes(m.section_types as Record<string, string>)
    }
    if (Array.isArray(m.pruned_section_types)) {
      setPrunedSectionTypes(new Set(m.pruned_section_types as string[]))
    }
    if (Array.isArray(m.disabled_section_types)) {
      setDisabledSectionTypes(new Set(m.disabled_section_types as string[]))
    }
    if (m.section_render_strategies && typeof m.section_render_strategies === "object") {
      setSectionRenderStrategies(m.section_render_strategies as Record<string, string>)
    }
    if (m.structure_types && typeof m.structure_types === "object") {
      setStructureTypes(m.structure_types as Record<string, string>)
    }
    if (m.role_types && typeof m.role_types === "object") {
      setRoleTypes(m.role_types as Record<string, string>)
    }
    if (Array.isArray(m.pruned_role_types)) {
      setPrunedRoleTypes(new Set(m.pruned_role_types as string[]))
    }
    const strategies = (
      m.render_strategies && typeof m.render_strategies === "object" ? m.render_strategies : {}
    ) as Record<string, { render_type?: string; config?: Record<string, unknown> }>
    setAllStrategyNames(listSelectableRenderStrategies(strategies))

    if (m.page_sectioning && typeof m.page_sectioning === "object") {
      const ps = m.page_sectioning as Record<string, unknown>
      if (ps.mode) setSectioningMode(String(ps.mode))
      setMaxRefinements(ps.max_refinements != null ? String(ps.max_refinements) : "")
    }
    setGenerateActivities(m.generate_activities !== false)
  }, [activeConfigData])

  // Section Types handlers
  const togglePruned = (key: string) => {
    markDirty("pruned_section_types")
    setPrunedSectionTypes((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const updateSectionDescription = (key: string, description: string) => {
    markDirty("section_types")
    setSectionTypes((prev) => ({ ...prev, [key]: description }))
  }

  const updateRenderOverride = (key: string, strategy: string) => {
    markDirty("section_render_strategies")
    setSectionRenderStrategies((prev) => {
      if (!strategy) {
        const next = { ...prev }
        delete next[key]
        return next
      }
      return { ...prev, [key]: strategy }
    })
  }

  const toggleDisabled = (key: string) => {
    markDirty("disabled_section_types")
    setDisabledSectionTypes((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const addSectionType = (key: string, description: string) => {
    if (!key || key in sectionTypes) return
    markDirty("section_types")
    setSectionTypes((prev) => ({ ...prev, [key]: description }))
  }

  // Structure (box) Types handlers
  const updateStructureDescription = (key: string, description: string) => {
    markDirty("structure_types")
    setStructureTypes((prev) => ({ ...prev, [key]: description }))
  }

  const removeStructureType = (key: string) => {
    markDirty("structure_types")
    setStructureTypes((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
  }

  const addStructureType = (key: string, description: string) => {
    if (!key || key in structureTypes) return
    markDirty("structure_types")
    setStructureTypes((prev) => ({ ...prev, [key]: description }))
  }

  // Text (role) Types handlers
  const updateRoleDescription = (key: string, description: string) => {
    markDirty("role_types")
    setRoleTypes((prev) => ({ ...prev, [key]: description }))
  }

  const togglePrunedRole = (key: string) => {
    markDirty("pruned_role_types")
    setPrunedRoleTypes((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const removeRoleType = (key: string) => {
    markDirty("role_types")
    setRoleTypes((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
  }

  const addRoleType = (key: string, description: string) => {
    if (!key || key in roleTypes) return
    markDirty("role_types")
    setRoleTypes((prev) => ({ ...prev, [key]: description }))
  }

  const shouldWrite = (field: string) =>
    dirty[field] || (bookConfigData?.config && field in bookConfigData.config)

  const buildOverrides = () => {
    const overrides: Record<string, unknown> = {}
    const m = (activeConfigData?.merged as Record<string, unknown> | undefined)

    if (bookConfigData?.config) {
      Object.assign(overrides, bookConfigData.config)
    }

    if (shouldWrite("section_types")) {
      const baseSectionTypes = (m?.section_types ?? {}) as Record<string, string>
      const withDeletions: Record<string, string | null> = { ...sectionTypes }
      for (const key of Object.keys(baseSectionTypes)) {
        if (!(key in sectionTypes)) withDeletions[key] = null
      }
      overrides.section_types = withDeletions
    }
    if (shouldWrite("pruned_section_types")) {
      overrides.pruned_section_types = Array.from(prunedSectionTypes)
    }
    if (shouldWrite("disabled_section_types")) {
      overrides.disabled_section_types = Array.from(disabledSectionTypes)
    }
    if (shouldWrite("generate_activities")) {
      overrides.generate_activities = generateActivities
    }
    if (shouldWrite("section_render_strategies")) {
      const baseStrategies = (m?.section_render_strategies ?? {}) as Record<string, string>
      const stratWithDeletions: Record<string, string | null> = { ...sectionRenderStrategies }
      for (const key of Object.keys(baseStrategies)) {
        if (!(key in sectionRenderStrategies)) stratWithDeletions[key] = null
      }
      overrides.section_render_strategies = Object.keys(stratWithDeletions).length > 0
        ? stratWithDeletions
        : undefined
    }
    if (shouldWrite("structure_types")) {
      const baseStructureTypes = (m?.structure_types ?? {}) as Record<string, string>
      const withDeletions: Record<string, string | null> = { ...structureTypes }
      for (const key of Object.keys(baseStructureTypes)) {
        if (!(key in structureTypes)) withDeletions[key] = null
      }
      overrides.structure_types = withDeletions
    }
    if (shouldWrite("role_types")) {
      const baseRoleTypes = (m?.role_types ?? {}) as Record<string, string>
      const withDeletions: Record<string, string | null> = { ...roleTypes }
      for (const key of Object.keys(baseRoleTypes)) {
        if (!(key in roleTypes)) withDeletions[key] = null
      }
      overrides.role_types = withDeletions
    }
    if (shouldWrite("pruned_role_types")) {
      overrides.pruned_role_types = Array.from(prunedRoleTypes)
    }
    if (shouldWrite("page_sectioning") || shouldWrite("max_refinements")) {
      const existing = (bookConfigData?.config?.page_sectioning ?? {}) as Record<string, unknown>
      const ps: Record<string, unknown> = { ...existing, ...sectioning.configOverrides, mode: sectioningMode }
      if (shouldWrite("max_refinements")) {
        ps.max_refinements = maxRefinements.trim() ? Number(maxRefinements) : undefined
      }
      overrides.page_sectioning = ps
    }

    return overrides
  }

  const save = async () => {
    if (sectioningPromptDraft != null) {
      await savePromptDraft(queryClient, "page_sectioning", bookLabel, sectioningPromptDraft)
    }
    if (refinementPromptDraft != null) {
      await savePromptDraft(queryClient, "page_sectioning_refinement", bookLabel, refinementPromptDraft)
    }

    await updateConfig.mutateAsync({ label: bookLabel, config: buildOverrides() })
    setDirty({})
    setSectioningPromptDraft(null)
    setRefinementPromptDraft(null)
    resetMarkedTabs()
  }

  const dirtyTabs = [
    ...markedTabs,
    ...(sectioningPromptDraft != null ? ["sectioning-prompt"] : []),
    ...(refinementPromptDraft != null ? ["refinement-prompt"] : []),
  ].filter((tabKey, i, all) => all.indexOf(tabKey) === i)

  useStageSettingsBar({
    stage: "sectioning",
    bookLabel,
    dirty: dirtyTabs.length > 0,
    dirtyTabs,
    saving: updateConfig.isPending,
    save,
    showSaveOnly: PROMPT_TABS.includes(tab),
  })

  const activityNames = useMemo(() => {
    const strategies = (merged?.render_strategies ?? {}) as Record<string, { render_type?: string }>
    const names = new Set<string>()
    for (const key of Object.keys(sectionTypes)) {
      if (key.startsWith("activity_")) names.add(key)
    }
    for (const [name, strat] of Object.entries(strategies)) {
      if (strat?.render_type === "activity") names.add(name)
    }
    return Array.from(names)
  }, [merged, sectionTypes])

  const hasActivityTypes = activityNames.length > 0

  const toggleAllActivities = (enabled: boolean) => {
    markDirty("generate_activities")
    setGenerateActivities(enabled)
  }

  if (tab === "sectioning-prompt") {
    return (
      <InstructionView
        name={t`Page sectioning`}
        promptName="page_sectioning"
        bookLabel={bookLabel}
        title={t`Page sectioning`}
        description={t`Splits each page into sections and labels each piece of text.`}
        draft={sectioningPromptDraft}
        model={sectioning.model}
        onModelChange={sectioning.onModelChange}
        maxRetries={sectioning.maxRetries}
        onMaxRetriesChange={sectioning.onMaxRetriesChange}
        onContentChange={(content, modelId) => setSectioningPromptDraft(toPromptDraft(content, modelId))}
      />
    )
  }

  if (tab === "refinement-prompt") {
    // The review pass runs on the sectioning model and retries: shown here, changed there.
    return (
      <InstructionView
        name={t`Sectioning review`}
        promptName="page_sectioning_refinement"
        bookLabel={bookLabel}
        title={t`Sectioning review`}
        description={t`Checks the sectioning again when review rounds are above 0.`}
        draft={refinementPromptDraft}
        model={sectioning.model}
        onModelChange={sectioning.onModelChange}
        maxRetries={sectioning.maxRetries}
        onMaxRetriesChange={sectioning.onMaxRetriesChange}
        modelReadOnly
        onContentChange={(content, modelId) => setRefinementPromptDraft(toPromptDraft(content, modelId))}
      />
    )
  }

  if (tab === "section-types") {
    return (
      <SectionTypesLevel
        sectionTypes={sectionTypes}
        pruned={prunedSectionTypes}
        disabled={disabledSectionTypes}
        generateActivities={generateActivities}
        renderOverrides={sectionRenderStrategies}
        strategyNames={allStrategyNames}
        strategyLabel={strategyDisplayName}
        onTogglePruned={togglePruned}
        onToggleDisabled={toggleDisabled}
        onDescriptionChange={updateSectionDescription}
        onRenderOverrideChange={updateRenderOverride}
        onAdd={addSectionType}
      />
    )
  }

  if (tab === "container-types") {
    return (
      <TypeListLevel
        title={t`Box types`}
        intro={t`Groups the AI can wrap text in, like a list or a table.`}
        types={structureTypes}
        onDescriptionChange={updateStructureDescription}
        onRemove={removeStructureType}
        onAdd={addStructureType}
      />
    )
  }

  if (tab === "text-types") {
    return (
      <TypeListLevel
        title={t`Text types`}
        intro={t`The role of each piece of text. Turn a type off to leave that text out of the book.`}
        types={roleTypes}
        pruned={prunedRoleTypes}
        onTogglePruned={togglePrunedRole}
        onDescriptionChange={updateRoleDescription}
        onRemove={removeRoleType}
        onAdd={addRoleType}
      />
    )
  }

  return (
    <SectioningOptions
      bookLabel={bookLabel}
      mode={sectioningMode}
      onModeChange={(mode) => {
        setSectioningMode(mode)
        markDirty("page_sectioning")
      }}
      generateActivities={generateActivities}
      onGenerateActivitiesChange={toggleAllActivities}
      hasActivityTypes={hasActivityTypes}
      maxRefinements={maxRefinements}
      onMaxRefinementsChange={(value) => {
        setMaxRefinements(value)
        markDirty("max_refinements")
      }}
      sectionTypeCount={Object.keys(sectionTypes).length}
      boxTypeCount={Object.keys(structureTypes).length}
      textTypeCount={Object.keys(roleTypes).length}
      textTypesLeftOut={Object.keys(roleTypes).filter((key) => prunedRoleTypes.has(key)).length}
      model={sectioning.model}
      sectioningDraft={sectioningPromptDraft}
      refinementDraft={refinementPromptDraft}
    />
  )
}
