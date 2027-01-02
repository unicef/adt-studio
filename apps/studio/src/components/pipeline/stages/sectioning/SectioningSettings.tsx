import { useState, useEffect, useMemo, useRef, type ReactNode } from "react"
import { useSectioningModeConfirmation } from "@/hooks/use-sectioning-mode-confirmation"
import type { SectioningModeState } from "@adt/types"
import { useQueryClient } from "@tanstack/react-query"
import { taskPromptQueryKey } from "@/hooks/task-prompt-query"
import { api } from "@/api/client"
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

/** Carry only local key edits over refreshed settings, including explicit
 * removals. Keeping the whole stale map would delete independent additions. */
function retainMapEdits<T>(previous: Record<string, T>, draft: Record<string, T>, current: Record<string, T>): Record<string, T> {
  const result = { ...current }
  for (const key of new Set([...Object.keys(previous), ...Object.keys(draft)])) {
    if (Object.hasOwn(previous, key) === Object.hasOwn(draft, key) && previous[key] === draft[key]) continue
    if (Object.hasOwn(draft, key)) result[key] = draft[key]
    else delete result[key]
  }
  return result
}

function retainSetEdits(previous: unknown, draft: Set<string>, current: string[]): Set<string> {
  const asMap = (values: Iterable<string>) => Object.fromEntries(Array.from(values, value => [value, true]))
  return new Set(Object.keys(retainMapEdits(asMap(Array.isArray(previous) ? previous : []), asMap(draft), asMap(current))))
}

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
  return <SectioningSettingsSession key={bookLabel} bookLabel={bookLabel} tab={tab} />
}

function SectioningSettingsSession({ bookLabel, tab }: { bookLabel: string; tab: string }) {
  const { t } = useLingui()
  const { data: bookConfigData } = useBookConfig(bookLabel)
  const { data: activeConfigData } = useActiveConfig(bookLabel)
  const updateConfig = useUpdateBookConfig({ withReceipt: true })
  const modeConfirmation = useSectioningModeConfirmation(bookLabel, updateConfig.isPending || !bookConfigData || !activeConfigData)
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
  // Unsaved main prompt drafts by the prompt they were typed for, so a draft
  // stays with its prompt when the configured main prompt changes.
  const [sectioningPromptDrafts, setSectioningPromptDrafts] = useState<Record<string, PromptDraft>>({})
  const [refinementPromptDraft, setRefinementPromptDraft] = useState<PromptDraft | null>(null)

  // Track dirty state
  const { markedTabs, markTab, resetMarkedTabs } = useDirtyTabTracker()
  const [dirty, setDirty] = useState<Record<string, boolean>>({})
  const markDirty = (field: string) => {
    setDirty((prev) => ({ ...prev, [field]: true }))
    markTab(tab)
  }

  const merged = activeConfigData?.merged as Record<string, unknown> | undefined
  const previousConfig = useRef<Record<string, unknown>>({})
  const sectioning = useStepConfig(merged, "page_sectioning", markDirty, !!dirty.page_sectioning)
  // SPEC-0011 C2/C3: both prompts read what the Sectioning stage executes with
  // its model, once the model field has loaded. The main prompt is the one the
  // stage runs (`page_sectioning.prompt`, else the built-in; see
  // buildPageSectioningConfig). A configured name the prompt routes reject
  // (their `[a-zA-Z0-9_]+` name rule) is not requested: the editor shows that
  // no such prompt exists, as for any prompt that cannot be read.
  const configuredPrompt = (merged?.page_sectioning as { prompt?: unknown } | undefined)?.prompt
  const mainPromptName = configuredPrompt == null ? "page_sectioning" : String(configuredPrompt)
  const mainPromptReadable = /^[a-zA-Z0-9_]+$/.test(mainPromptName)

  // Load from merged config
  useEffect(() => {
    if (!activeConfigData) return
    const m = activeConfigData.merged as Record<string, unknown>
    const previous = previousConfig.current
    const mergeMap = (key: string, draft: Record<string, string>) => dirty[key]
      ? retainMapEdits((previous[key] ?? {}) as Record<string, string>, draft, m[key] as Record<string, string>)
      : m[key] as Record<string, string>
    if (m.section_types && typeof m.section_types === "object") {
      setSectionTypes(draft => mergeMap("section_types", draft))
    }
    if (Array.isArray(m.pruned_section_types)) {
      setPrunedSectionTypes(draft => dirty.pruned_section_types ? retainSetEdits(previous.pruned_section_types, draft, m.pruned_section_types as string[]) : new Set(m.pruned_section_types as string[]))
    }
    if (Array.isArray(m.disabled_section_types)) {
      setDisabledSectionTypes(draft => dirty.disabled_section_types ? retainSetEdits(previous.disabled_section_types, draft, m.disabled_section_types as string[]) : new Set(m.disabled_section_types as string[]))
    }
    if (m.section_render_strategies && typeof m.section_render_strategies === "object") {
      setSectionRenderStrategies(draft => mergeMap("section_render_strategies", draft))
    }
    if (m.structure_types && typeof m.structure_types === "object") {
      setStructureTypes(draft => mergeMap("structure_types", draft))
    }
    if (m.role_types && typeof m.role_types === "object") {
      setRoleTypes(draft => mergeMap("role_types", draft))
    }
    if (Array.isArray(m.pruned_role_types)) {
      setPrunedRoleTypes(draft => dirty.pruned_role_types ? retainSetEdits(previous.pruned_role_types, draft, m.pruned_role_types as string[]) : new Set(m.pruned_role_types as string[]))
    }
    const strategies = (
      m.render_strategies && typeof m.render_strategies === "object" ? m.render_strategies : {}
    ) as Record<string, { render_type?: string; config?: Record<string, unknown> }>
    setAllStrategyNames(listSelectableRenderStrategies(strategies))

    {
      const ps = m.page_sectioning && typeof m.page_sectioning === "object" ? m.page_sectioning as Record<string, unknown> : {}
      if (!dirty.sectioning_mode) setSectioningMode(ps.mode === "page" ? "page" : "dynamic")
      if (!dirty.max_refinements) setMaxRefinements(ps.max_refinements != null ? String(ps.max_refinements) : "")
    }
    if (!dirty.generate_activities) setGenerateActivities(m.generate_activities !== false)
    previousConfig.current = m
  }, [activeConfigData, dirty])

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
      // Effective config omits deleted keys. Include stored overrides so a
      // later unrelated Save cannot drop the nulls that keep them deleted.
      const baseSectionTypes = { ...bookConfigData?.config?.section_types as object, ...m?.section_types as object }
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
      const baseStrategies = { ...bookConfigData?.config?.section_render_strategies as object, ...m?.section_render_strategies as object }
      const stratWithDeletions: Record<string, string | null> = { ...sectionRenderStrategies }
      for (const key of Object.keys(baseStrategies)) {
        if (!(key in sectionRenderStrategies)) stratWithDeletions[key] = null
      }
      overrides.section_render_strategies = Object.keys(stratWithDeletions).length > 0
        ? stratWithDeletions
        : undefined
    }
    if (shouldWrite("structure_types")) {
      const baseStructureTypes = { ...bookConfigData?.config?.structure_types as object, ...m?.structure_types as object }
      const withDeletions: Record<string, string | null> = { ...structureTypes }
      for (const key of Object.keys(baseStructureTypes)) {
        if (!(key in structureTypes)) withDeletions[key] = null
      }
      overrides.structure_types = withDeletions
    }
    if (shouldWrite("role_types")) {
      const baseRoleTypes = { ...bookConfigData?.config?.role_types as object, ...m?.role_types as object }
      const withDeletions: Record<string, string | null> = { ...roleTypes }
      for (const key of Object.keys(baseRoleTypes)) {
        if (!(key in roleTypes)) withDeletions[key] = null
      }
      overrides.role_types = withDeletions
    }
    if (shouldWrite("pruned_role_types")) {
      overrides.pruned_role_types = Array.from(prunedRoleTypes)
    }
    if (shouldWrite("page_sectioning") || shouldWrite("sectioning_mode") || shouldWrite("max_refinements")) {
      const existing = (bookConfigData?.config?.page_sectioning ?? {}) as Record<string, unknown>
      const ps: Record<string, unknown> = { ...existing, ...sectioning.configOverrides, mode: sectioningMode }
      if (shouldWrite("max_refinements")) {
        ps.max_refinements = maxRefinements.trim() ? Number(maxRefinements) : undefined
      }
      overrides.page_sectioning = ps
    }

    return overrides
  }

  const [saving, setSaving] = useState(false)
  const save = async () => {
    setSaving(true)
    try {
      // Each main draft saves to the prompt it was typed for. Only a draft still
      // unchanged since this Save started is cleared, so later typing survives.
      for (const [promptName, draft] of Object.entries(sectioningPromptDrafts)) {
        await savePromptDraft(queryClient, promptName, bookLabel, draft)
        setSectioningPromptDrafts((current) => {
          if (current[promptName] !== draft) return current
          const { [promptName]: _saved, ...rest } = current
          return rest
        })
      }
      if (refinementPromptDraft != null) {
        // The reviewer runs with the Sectioning model: a draft typed before a
        // model change (its viewer may be unmounted) saves to the variant the
        // model being saved requests, as resolved by the reviewer's task read.
        const draftModel = sectioning.model.trim()
        const target = await queryClient.fetchQuery({
          queryKey: taskPromptQueryKey("page_sectioning_refinement", bookLabel, "page_sectioning", draftModel),
          queryFn: () => api.getTaskPrompt("page_sectioning_refinement", bookLabel, "page_sectioning", draftModel),
        })
        await savePromptDraft(queryClient, "page_sectioning_refinement", bookLabel, { ...refinementPromptDraft, modelId: target.input ? target.input.model.promptModelId : refinementPromptDraft.modelId })
      }

      await updateConfig.mutateAsync({ label: bookLabel, config: buildOverrides() })
      setDirty({})
      setRefinementPromptDraft(null)
      resetMarkedTabs()
    } catch (error) {
      const persisted = queryClient.getQueryData<SectioningModeState>(["books", bookLabel, "sectioning-mode-state"])
      setSectioningMode(persisted?.effectiveMode ?? modeConfirmation.state?.effectiveMode ?? "dynamic")
      throw error
    } finally { setSaving(false) }
  }

  const dirtyTabs = [
    ...markedTabs,
    ...(Object.keys(sectioningPromptDrafts).length > 0 ? ["sectioning-prompt"] : []),
    ...(refinementPromptDraft != null ? ["refinement-prompt"] : []),
  ].filter((tabKey, i, all) => all.indexOf(tabKey) === i)

  const runConfirmation = useStageSettingsBar({
    stage: "sectioning",
    bookLabel,
    dirty: dirtyTabs.length > 0,
    dirtyTabs,
    saving: saving || updateConfig.isPending,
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

  // Every level shares the mode-change and run-consent dialogs, and is locked
  // while a run confirmation is in flight.
  const shell = (node: ReactNode) => (
    <>
      {modeConfirmation.dialog}
      {runConfirmation.content}
      <fieldset disabled={runConfirmation.busy} inert={runConfirmation.busy || undefined} className="contents">
        {node}
      </fieldset>
    </>
  )

  if (tab === "sectioning-prompt") {
    return shell(
      <InstructionView
        // A fresh viewer per configured prompt: its local draft never
        // carries over to another prompt, even one whose cached text and
        // model are identical. Drafts persist in the map above.
        key={mainPromptName}
        name={t`Page sectioning`}
        promptName={mainPromptName}
        bookLabel={bookLabel}
        task="page_sectioning"
        enabled={merged != null && mainPromptReadable}
        title={t`Page sectioning`}
        description={t`Splits each page into sections and labels each piece of text.`}
        draft={sectioningPromptDrafts[mainPromptName] ?? null}
        model={sectioning.model}
        onModelChange={sectioning.onModelChange}
        maxRetries={sectioning.maxRetries}
        onMaxRetriesChange={sectioning.onMaxRetriesChange}
        readOnly={runConfirmation.busy}
        onContentChange={(content, modelId) => setSectioningPromptDrafts((current) => {
          const { [mainPromptName]: _previous, ...rest } = current
          const draft = toPromptDraft(content, modelId)
          return draft ? { ...rest, [mainPromptName]: draft } : rest
        })}
      />
    )
  }

  if (tab === "refinement-prompt") {
    // The review pass runs on the sectioning model and retries: shown here, changed there.
    return shell(
      <InstructionView
        name={t`Sectioning review`}
        promptName="page_sectioning_refinement"
        bookLabel={bookLabel}
        task="page_sectioning"
        enabled={merged != null}
        title={t`Sectioning review`}
        description={t`Checks the sectioning again when review rounds are above 0.`}
        draft={refinementPromptDraft}
        model={sectioning.model}
        onModelChange={sectioning.onModelChange}
        maxRetries={sectioning.maxRetries}
        onMaxRetriesChange={sectioning.onMaxRetriesChange}
        modelReadOnly
        readOnly={runConfirmation.busy}
        onContentChange={(content, modelId) => setRefinementPromptDraft(toPromptDraft(content, modelId))}
      />
    )
  }

  if (tab === "section-types") {
    return shell(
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
    return shell(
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
    return shell(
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

  return shell(
    <SectioningOptions
      bookLabel={bookLabel}
      mode={sectioningMode}
      onModeChange={(mode) => modeConfirmation.request(mode, () => {
        setSectioningMode(mode)
        markDirty("sectioning_mode")
      })}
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
      mainPrompt={{ name: mainPromptName, enabled: merged != null && mainPromptReadable }}
      sectioningDraft={Object.values(sectioningPromptDrafts)[0]}
      refinementDraft={refinementPromptDraft}
    />
  )
}
