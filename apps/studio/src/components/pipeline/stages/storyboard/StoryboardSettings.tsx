import { useState, useEffect, useMemo, useRef, useLayoutEffect, type ReactNode } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useLingui } from "@lingui/react/macro"
import { useBookConfig, useUpdateBookConfig } from "@/hooks/use-book-config"
import { usePages } from "@/hooks/use-pages"
import { useActiveConfig } from "@/hooks/use-debug"
import { useTemplates } from "@/hooks/use-presets"
import { api } from "@/api/client"
import type { StoryboardSettingsDraft, StoryboardSettingsConfirmation, BookConfigSaveReceipt } from "@adt/types"
import { toPromptDraft, type PromptDraft } from "@/components/pipeline/components/PromptViewer"
import { useStageSettingsBar } from "@/hooks/use-stage-settings-bar"
import { useDirtyTabTracker } from "@/hooks/use-settings-dirty-tabs"
import { SelectRow, SettingsGroup } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { InstructionView } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/InstructionView"
import { useLevelHeading, useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import {
  listDefaultRenderStrategies,
  normalizeDefaultRenderStrategy,
  isFixedLayoutConfig,
} from "@/lib/render-strategy"
import { FontSettings } from "./FontSettings"
import { TypographySettings } from "./TypographySettings"
import { strategyDisplayName, type ActivityStrategy } from "./settings/labels"
import { StoryboardOptions } from "./settings/StoryboardOptions"
import { LayoutTemplatesLevel } from "./settings/LayoutTemplatesLevel"
import { ActivityPromptsLevel } from "./settings/ActivityPromptsLevel"
import { PictureGenerationLevel, type PicturePart } from "./settings/PictureGenerationLevel"

type StrategyConfig = {
  prompt?: string
  answer_prompt?: string
  model?: string
  template?: string
  temperature?: number
  max_retries?: number
}
type StrategyMap = Record<string, { render_type?: string; config?: StrategyConfig }>

function mergedStrategies(merged: Record<string, unknown> | undefined): StrategyMap {
  const strategies = merged?.render_strategies
  return (strategies && typeof strategies === "object" ? strategies : {}) as StrategyMap
}

/**
 * Storyboard settings, inside the step settings dialog. `tab` is the level on screen:
 * "general" (the options) or one level down (layout-templates, fonts, text-sizes, and
 * the AI instructions). The component stays mounted across levels, so drafts survive.
 */
export function StoryboardSettings(props: { bookLabel: string; headerTarget?: HTMLDivElement | null; tab?: string }) {
  return <StoryboardSettingsSession key={props.bookLabel} {...props} />
}

function StoryboardSettingsSession({ bookLabel, tab = "general" }: { bookLabel: string; headerTarget?: HTMLDivElement | null; tab?: string }) {
  const { t, i18n } = useLingui()
  const { data: bookConfigData } = useBookConfig(bookLabel)
  const { data: activeConfigData } = useActiveConfig(bookLabel)
  const updateConfig = useUpdateBookConfig({ withReceipt: true })
  const queryClient = useQueryClient()

  // Form state
  const [defaultRenderStrategy, setDefaultRenderStrategy] = useState("")
  const [renderStrategyNames, setRenderStrategyNames] = useState<string[]>([])
  const [activityModel, setActivityModel] = useState("")
  const [activityRetries, setActivityRetries] = useState("")
  const [renderingModel, setRenderingModel] = useState("")
  const [renderingRetries, setRenderingRetries] = useState("")
  const [renderingPromptName, setRenderingPromptName] = useState("web_generation_html")
  const [renderingRenderType, setRenderingRenderType] = useState<string>("llm")
  const [renderingTemplateName, setRenderingTemplateName] = useState("")
  const [renderingTemperature, setRenderingTemperature] = useState("")
  const [styleguide, setStyleguide] = useState("")
  const [applyBodyBackground, setApplyBodyBackground] = useState(true)
  const [renderingPromptDraft, setRenderingPromptDraft] = useState<PromptDraft | null>(null)
  const [renderingTemplateDraft, setRenderingTemplateDraft] = useState<string | null>(null)
  const [templateTabName, setTemplateTabName] = useState("")
  const [templateTabDraft, setTemplateTabDraft] = useState<string | null>(null)
  const [activityStrategyName, setActivityStrategyName] = useState("")
  const [activityPromptDraft, setActivityPromptDraft] = useState<PromptDraft | null>(null)
  const [activityAnswerDraft, setActivityAnswerDraft] = useState<PromptDraft | null>(null)
  const [imageGenPromptDraft, setImageGenPromptDraft] = useState<PromptDraft | null>(null)
  const [imageEditPromptDraft, setImageEditPromptDraft] = useState<PromptDraft | null>(null)
  const [imagePromptSubTab, setImagePromptSubTab] = useState<PicturePart>("generate")
  // The configured review prompt family as the review runs it (null until the
  // config loads). A custom name is kept as configured, not coerced to a built-in.
  const [visualReviewPrompt, setVisualReviewPrompt] = useState<string | null>(null)
  const [visualReviewMaxIterations, setVisualReviewMaxIterations] = useState("")
  // Unsaved review prompt edits, each bound to the prompt family it was made in
  // (and, inside the draft, the reviewer-model variant), so a family change
  // neither drops an edit nor moves it to another family.
  const [visualReviewPromptDrafts, setVisualReviewPromptDrafts] = useState<Record<string, PromptDraft>>({})
  // The review prompt family picked in the viewer (UI only: never saved).
  const [visualReviewStrategyFamily, setVisualReviewStrategyFamily] = useState<string | null>(null)

  // Derive activity strategies directly from merged config (synchronous)
  const activityStrategies = useMemo(() => {
    const activityMap: Record<string, ActivityStrategy> = {}
    if (!activeConfigData) return activityMap
    const strategies = mergedStrategies(activeConfigData.merged as Record<string, unknown>)
    for (const [name, strat] of Object.entries(strategies)) {
      if (strat.render_type === "activity" && strat.config?.prompt) {
        activityMap[name] = {
          prompt: strat.config.prompt,
          answer_prompt: strat.config.answer_prompt,
          model: strat.config.model,
          max_retries: strat.config.max_retries,
        }
      }
    }
    return activityMap
  }, [activeConfigData])
  const selectedActivity = activityStrategies[activityStrategyName]

  // Derive the template each template layout fills in (synchronous)
  const templateUsers = useMemo(() => {
    const users: Record<string, string[]> = {}
    if (!activeConfigData) return users
    const strategies = mergedStrategies(activeConfigData.merged as Record<string, unknown>)
    for (const [name, strat] of Object.entries(strategies)) {
      const template = strat.render_type === "template" ? strat.config?.template : undefined
      if (template) users[template] = [...(users[template] ?? []), name]
    }
    return users
  }, [activeConfigData])

  const layoutOptions = useMemo(
    () => renderStrategyNames.map((name) => ({ id: name, name: strategyDisplayName(name) })),
    // strategyDisplayName reads the active locale.
    [renderStrategyNames, i18n.locale],
  )

  // A template default layout has no AI instruction of its own; Page design then shows the
  // AI layout's instruction (the one sections mapped to an AI layout use), with its model.
  const aiLayout = useMemo(() => {
    const strategies = mergedStrategies(activeConfigData?.merged as Record<string, unknown> | undefined)
    const [name, entry] = Object.entries(strategies).find(([, strat]) => strat.render_type === "llm" && strat.config?.prompt) ?? []
    return { name, prompt: entry?.config?.prompt ?? "", model: entry?.config?.model ?? "" }
  }, [activeConfigData])
  const pageDesign = renderingPromptName
    ? { promptName: renderingPromptName, model: renderingModel, own: true, task: defaultRenderStrategy && (renderingRenderType === "llm" || renderingRenderType === "activity") ? `render_strategies.${defaultRenderStrategy}` as const : undefined }
    : { promptName: aiLayout.prompt, model: aiLayout.model, own: false, task: aiLayout.name ? `render_strategies.${aiLayout.name}` as const : undefined }

  const { data: templatesData } = useTemplates()
  const availableTemplates = templatesData?.templates ?? []

  const { markedTabs, markTab, resetMarkedTabs } = useDirtyTabTracker()
  const [dirty, setDirty] = useState<Record<string, boolean>>({})
  const markDirty = (field: string) => {
    setDirty((prev) => ({ ...prev, [field]: true }))
    markTab(tab)
  }

  const merged = activeConfigData?.merged as Record<string, unknown> | undefined

  // One layout picked on "Main choices" is saved together with this tab: its own settings here are for that one.
  const unsavedLayout = useSettingsDialog()?.unsavedLayout ?? null
  const layoutInUse = unsavedLayout ?? defaultRenderStrategy

  // With no top-level review prompt, each render strategy reviews with its own
  // `visual_refinement.prompt` (else the built-in). One entry per prompt family
  // a section type runs, as admission resolves it (its mapped strategy, else
  // the default; the API validates each read): the default context is `""`.
  // An unsaved default render strategy counts as Save writes it (normalized;
  // empty removes the book's own default) and is sent with each context read.
  const visualReviewDraftDefault = merged && (dirty.default_render_strategy || unsavedLayout !== null)
    ? normalizeDefaultRenderStrategy(layoutInUse, (merged.render_strategies ?? {}) as Parameters<typeof normalizeDefaultRenderStrategy>[1])
    : undefined
  const visualReviewStrategies = useMemo(() => {
    const prospective = visualReviewDraftDefault ? { default_render_strategy: visualReviewDraftDefault } : undefined
    // Relaxed effort runs no visual review (the resolver's `applyEffort`).
    if (!merged || isFixedLayoutConfig(merged, prospective) || merged.storyboard_effort === "relaxed") return []
    const strategies = (merged.render_strategies && typeof merged.render_strategies === "object" ? merged.render_strategies : {}) as
      Record<string, { render_type?: string; config?: { visual_refinement?: { enabled?: boolean; prompt?: string } } } | undefined>
    const rawMapping = (merged.section_render_strategies && typeof merged.section_render_strategies === "object" ? merged.section_render_strategies : {}) as Record<string, string>
    const mapping = Object.fromEntries(Object.entries(rawMapping).filter(([type]) => merged.generate_activities !== false || !type.startsWith("activity_")))
    const defaultName = visualReviewDraftDefault ?? (typeof merged.default_render_strategy === "string" ? merged.default_render_strategy : "")
    const families: Array<{ family: string; context: string; strategies: string[] }> = []
    for (const context of ["", ...Object.keys(rawMapping)]) {
      const mapped = context !== "" ? mapping[context] : undefined
      const name = mapped && strategies[mapped] ? mapped : defaultName
      const strategy = strategies[name]
      const review = strategy?.config?.visual_refinement
      if (!strategy || !["llm", "activity"].includes(strategy.render_type ?? "llm") || !review?.enabled) continue
      const family = review.prompt ?? "visual_review"
      const entry = families.find((candidate) => candidate.family === family)
      if (!entry) families.push({ family, context, strategies: [name] })
      else if (!entry.strategies.includes(name)) entry.strategies.push(name)
    }
    return families
  }, [merged, visualReviewDraftDefault])
  // A stored or chosen top-level prompt overrides every strategy, as at runtime
  // (nothing is read before the config loads).
  // Strategy contexts are read only when some strategy reviews with another
  // family than the top-level read; otherwise that read is what every strategy runs.
  const visualReviewContexts = visualReviewPrompt === null || typeof merged?.visual_review_prompt === "string" || dirty.visual_review_prompt
    || visualReviewStrategies.every((entry) => entry.family === visualReviewPrompt)
    ? []
    : visualReviewStrategies
  const visualReviewContext = visualReviewContexts.length === 0 ? null
    : visualReviewContexts.find((entry) => entry.family === visualReviewStrategyFamily)
      ?? (visualReviewContexts.length === 1 ? visualReviewContexts[0] : visualReviewContexts.find((entry) => entry.context === ""))
  // The review family the viewer shows (undefined: a strategy must be picked).
  const visualReviewFamily = visualReviewContext === null ? visualReviewPrompt : visualReviewContext?.family
  const visualReviewRead = {
    task: "visual_review" as const,
    reviewContext: visualReviewContext?.context,
    draftDefaultStrategy: visualReviewContext ? visualReviewDraftDefault : undefined,
    // Only a loaded, readable prompt name is requested.
    enabled: visualReviewFamily != null && /^[a-zA-Z0-9_]+$/.test(visualReviewFamily),
  }

  // Load render strategy, styleguide, and rendering config from active (merged) config
  useEffect(() => {
    if (!activeConfigData || Object.keys(dirty).length || renderingPromptDraft || renderingTemplateDraft !== null || templateTabDraft !== null || activityPromptDraft || activityAnswerDraft || imageGenPromptDraft || imageEditPromptDraft || Object.keys(visualReviewPromptDrafts).length) return
    const merged = activeConfigData.merged as Record<string, unknown>
    const strategies = mergedStrategies(merged)
    const normalizedDefaultRenderStrategy = normalizeDefaultRenderStrategy(
      typeof merged.default_render_strategy === "string"
        ? String(merged.default_render_strategy)
        : "",
      strategies
    )
    setDefaultRenderStrategy(normalizedDefaultRenderStrategy)

    setRenderStrategyNames(listDefaultRenderStrategies(strategies))

    setStyleguide(typeof merged.styleguide === "string" ? merged.styleguide : "")
    setApplyBodyBackground(merged.apply_body_background !== false)

    const defaultStrategy = normalizedDefaultRenderStrategy
      ? strategies[normalizedDefaultRenderStrategy]
      : undefined
    if (defaultStrategy?.render_type) setRenderingRenderType(defaultStrategy.render_type)
    else setRenderingRenderType("")
    if (defaultStrategy?.config?.model) setRenderingModel(String(defaultStrategy.config.model))
    else setRenderingModel("")
    if (defaultStrategy?.config?.prompt) setRenderingPromptName(String(defaultStrategy.config.prompt))
    else setRenderingPromptName("")
    if (defaultStrategy?.config?.template) {
      setRenderingTemplateName(String(defaultStrategy.config.template))
      setTemplateTabName(String(defaultStrategy.config.template))
    } else {
      setRenderingTemplateName("")
      setTemplateTabName("")
    }
    setRenderingTemperature(defaultStrategy?.config?.temperature != null ? String(defaultStrategy.config.temperature) : "")
    setRenderingRetries(defaultStrategy?.config?.max_retries != null ? String(defaultStrategy.config.max_retries) : "")

    // Visual review prompt — top-level override; defaults to strict when unset.
    // Any other configured name is kept, so the viewer reads and Save keeps it.
    setVisualReviewPrompt(typeof merged.visual_review_prompt === "string" ? merged.visual_review_prompt : "visual_review")
    setVisualReviewMaxIterations(
      typeof merged.visual_review_max_iterations === "number" ? String(merged.visual_review_max_iterations) : ""
    )
  }, [activeConfigData])

  // Creativity belongs to one layout.
  const typedTemperature = useRef(false)
  typedTemperature.current = !!dirty.rendering_temperature
  useEffect(() => {
    if (!activeConfigData || typedTemperature.current) return
    const saved = mergedStrategies(activeConfigData.merged as Record<string, unknown>)[layoutInUse]?.config?.temperature
    setRenderingTemperature(saved != null ? String(saved) : "")
  }, [activeConfigData, layoutInUse])

  // A Save may publish a normalized spelling of the saved overrides to the
  // cache before it is acknowledged. Until then the captured draft keeps the
  // exact baseline it was built from, so the normalization alone is not a user
  // edit; the authoritative cache is adopted once that Save settles.
  const savePin = useRef<{ captured: StoryboardSettingsDraft; config: Record<string, unknown> | undefined } | null>(null)
  const [, setSavePinReleases] = useState(0)
  const savedOverrides = savePin.current ? savePin.current.config : bookConfigData?.config
  const renderedOverrides = useRef(savedOverrides)
  renderedOverrides.current = savedOverrides
  const releaseSavePin = (captured: StoryboardSettingsDraft) => {
    if (savePin.current?.captured !== captured) return
    savePin.current = null
    setSavePinReleases(count => count + 1)
  }

  // Helper: only write a field if the user changed it or the book config already had it
  const shouldWrite = (field: string) =>
    dirty[field] || (savedOverrides && field in savedOverrides)

  const buildOverrides = () => {
    const overrides: Record<string, unknown> = {}
    const merged = (activeConfigData?.merged as Record<string, unknown> | undefined)

    // Preserve all existing book config keys we don't manage
    if (savedOverrides) {
      Object.assign(overrides, savedOverrides)
    }

    const normalizedDefaultRenderStrategy = normalizeDefaultRenderStrategy(
      defaultRenderStrategy,
      mergedStrategies(merged)
    )
    if (shouldWrite("default_render_strategy")) {
      overrides.default_render_strategy = normalizedDefaultRenderStrategy || undefined
    }
    if (shouldWrite("styleguide")) {
      overrides.styleguide = styleguide || undefined
    }
    if (shouldWrite("apply_body_background")) {
      overrides.apply_body_background = applyBodyBackground
    }
    if (shouldWrite("visual_review_prompt") && visualReviewPrompt !== null) {
      overrides.visual_review_prompt = visualReviewPrompt
    }
    if (shouldWrite("visual_review_max_iterations")) {
      overrides.visual_review_max_iterations = visualReviewMaxIterations.trim()
        ? Number(visualReviewMaxIterations)
        : undefined
    }
    // Write rendering model / temperature / retries into the config of their layout
    if ((shouldWrite("rendering_model") || shouldWrite("rendering_temperature") || shouldWrite("rendering_retries")) && layoutInUse) {
      const existingStrategies = (overrides.render_strategies ?? merged?.render_strategies ?? {}) as Record<string, Record<string, unknown>>
      const stratCopy = JSON.parse(JSON.stringify(existingStrategies)) as Record<string, Record<string, unknown>>
      // A book may keep only some layouts of its own; the others come from the defaults.
      const fromDefaults = mergedStrategies(merged)[layoutInUse]
      if (!stratCopy[layoutInUse] && fromDefaults) stratCopy[layoutInUse] = structuredClone(fromDefaults)
      if (stratCopy[layoutInUse]) {
        const cfg = (stratCopy[layoutInUse].config ?? {}) as Record<string, unknown>
        if (shouldWrite("rendering_model")) cfg.model = renderingModel.trim() || undefined
        if (shouldWrite("rendering_temperature")) cfg.temperature = renderingTemperature.trim() ? Number(renderingTemperature) : undefined
        if (shouldWrite("rendering_retries")) cfg.max_retries = renderingRetries.trim() ? Number(renderingRetries) : undefined
        stratCopy[layoutInUse].config = cfg
        overrides.render_strategies = stratCopy
      }
    }
    // Write activity model / retries into the activity render strategy config
    if ((shouldWrite("activity_model") || shouldWrite("activity_retries")) && activityStrategyName) {
      if (!overrides.render_strategies) {
        overrides.render_strategies = JSON.parse(JSON.stringify(merged?.render_strategies ?? {}))
      }
      const stratCopy = overrides.render_strategies as Record<string, Record<string, unknown>>
      if (stratCopy[activityStrategyName]) {
        const cfg = (stratCopy[activityStrategyName].config ?? {}) as Record<string, unknown>
        if (shouldWrite("activity_model")) cfg.model = activityModel.trim() || undefined
        if (shouldWrite("activity_retries")) cfg.max_retries = activityRetries.trim() ? Number(activityRetries) : undefined
        stratCopy[activityStrategyName].config = cfg
      }
    }

    return overrides
  }

  const draft: StoryboardSettingsDraft = {
    config: buildOverrides(),
    prompts: [
      ...(renderingPromptDraft ? [{ name: pageDesign.promptName, ...renderingPromptDraft }] : []),
      ...(activityPromptDraft && selectedActivity?.prompt ? [{ name: selectedActivity.prompt, ...activityPromptDraft }] : []),
      ...(activityAnswerDraft && selectedActivity?.answer_prompt ? [{ name: selectedActivity.answer_prompt, ...activityAnswerDraft }] : []),
      ...(imageGenPromptDraft ? [{ name: "ai_image_generation", ...imageGenPromptDraft }] : []),
      ...(imageEditPromptDraft ? [{ name: "ai_image_edit", ...imageEditPromptDraft }] : []),
      ...Object.entries(visualReviewPromptDrafts).map(([name, promptDraft]) => ({ name, ...promptDraft })),
    ],
    templates: [
      ...(renderingTemplateDraft !== null ? [{ name: renderingTemplateName, content: renderingTemplateDraft }] : []),
      ...(templateTabDraft !== null && templateTabName ? [{ name: templateTabName, content: templateTabDraft }] : []),
    ],
  }
  const liveDraft = useRef(draft)
  // Some existing selectors choose an editor namespace without adding a
  // persisted config field. They still supersede an earlier Save/Run intent.
  const signature = JSON.stringify({ draft, dirty, renderingModel, activityStrategyName, templateTabName, renderingPromptName, renderingTemplateName })
  const ownership = useRef({ signature, revision: 0 })
  if (ownership.current.signature !== signature) ownership.current = { signature, revision: ownership.current.revision + 1 }
  const revision = ownership.current.revision
  liveDraft.current = draft
  const alive = useRef(true)
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const isCapturedCurrent = (captured: StoryboardSettingsDraft) => alive.current && revision === ownership.current.revision && JSON.stringify(liveDraft.current) === JSON.stringify(captured)
  const acknowledge = (captured: StoryboardSettingsDraft) => {
    const current = isCapturedCurrent(captured)
    releaseSavePin(captured)
    if (!current) return
    setDirty({})
    setRenderingPromptDraft(null)
    setRenderingTemplateDraft(null)
    setTemplateTabDraft(null)
    setActivityPromptDraft(null)
    setActivityAnswerDraft(null)
    setImageGenPromptDraft(null)
    setImageEditPromptDraft(null)
    setVisualReviewPromptDrafts({})
    resetMarkedTabs()
  }
  /** `sent`: the draft with the window's other tab on top, saved together with this one. */
  const saveCaptured = async (captured: StoryboardSettingsDraft, confirmation?: StoryboardSettingsConfirmation, sent: StoryboardSettingsDraft = captured): Promise<BookConfigSaveReceipt> => {
    if (!isCapturedCurrent(captured)) throw new Error(t`Saved content could not be verified. Try again.`)
    // An unacknowledged Save keeps the draft together with the exact baseline it
    // was edited from, so a verified cache seeded before the error cannot look
    // like a successor edit. Only a matching acknowledge, or a discard or
    // remount, releases it.
    savePin.current = { captured, config: renderedOverrides.current }
    try {
      const receipt = await updateConfig.mutateAsync({ label: bookLabel, config: sent.config, storyboardSettingsDraft: sent, storyboardSettingsConfirmation: confirmation })
      // withReceipt is selected above; ordinary config responses never authorize
      // a prospective Settings follow-up.
      if (!("activeConfig" in receipt) && !("savedState" in receipt)) throw new Error(t`Saved content could not be verified. Try again.`)
      return receipt
    } finally {
      // Content writes may partially complete before config fails. Invalidate
      // only submitted destinations; never seed invented writer responses.
      await Promise.all([
        ...captured.prompts.flatMap(prompt => [
          queryClient.invalidateQueries({ queryKey: ["prompts", prompt.name, bookLabel, prompt.modelId] }),
          queryClient.invalidateQueries({ queryKey: ["prompt-versions", prompt.name, prompt.modelId, bookLabel] }),
        ]),
        ...captured.templates.map(template => queryClient.invalidateQueries({ queryKey: ["templates", template.name, bookLabel] })),
      ])
    }
  }
  const save = async () => {
    const captured = structuredClone(liveDraft.current)
    await saveCaptured(captured)
    acknowledge(captured)
  }

  const dirtyTabs = [
    ...markedTabs,
    ...(renderingPromptDraft != null ? ["rendering-prompt"] : []),
    ...(renderingTemplateDraft != null || templateTabDraft != null ? ["layout-templates"] : []),
    ...(activityPromptDraft != null || activityAnswerDraft != null ? ["activity-prompts"] : []),
    ...(imageGenPromptDraft != null || imageEditPromptDraft != null ? ["image-generation"] : []),
    ...(Object.keys(visualReviewPromptDrafts).length > 0 ? ["visual-review-prompt"] : []),
  ].filter((tabKey, i, all) => all.indexOf(tabKey) === i)

  const { data: pages } = usePages(bookLabel)
  const settingsBar = useStageSettingsBar({
    stage: "storyboard",
    bookLabel,
    dirty: dirtyTabs.length > 0,
    dirtyTabs,
    saving: updateConfig.isPending,
    save,
    showSaveOnly: true,
    storyboardSettings: {
      draftKey: `${revision}:${signature}`,
      changesLayout: isFixedLayoutConfig(merged, draft.config) !== isFixedLayoutConfig(merged),
      built: !!pages?.some((page) => page.hasRendering),
      requiresProvider: !isFixedLayoutConfig(merged, draft.config),
      draft, isCurrent: isCapturedCurrent, save: saveCaptured, acknowledge,
      preview: (captured, confirmation, signal) => api.previewStoryboardSettingsDraft(bookLabel, captured, confirmation, signal),
    },
  })

  const changeDefaultLayout = (v: string) => {
    setDefaultRenderStrategy(v)
    markDirty("default_render_strategy")
    // Update rendering config to match the newly selected strategy
    const strat = mergedStrategies(activeConfigData?.merged as Record<string, unknown> | undefined)[v]
    if (strat) {
      if (strat.render_type) setRenderingRenderType(strat.render_type)
      // A template or fixed layout has no prompt: Page design then has nothing to edit.
      setRenderingPromptName(strat.config?.prompt ?? "")
      if (strat.config?.model) setRenderingModel(strat.config.model)
      if (strat.config?.template) {
        setRenderingTemplateName(strat.config.template)
        setTemplateTabName(strat.config.template)
        setTemplateTabDraft(null)
      }
    } else {
      // Strategy not in render_strategies — clear stale rendering config
      setRenderingRenderType("")
      setRenderingModel("")
      setRenderingPromptName("")
      setRenderingTemplateName("")
      setTemplateTabName("")
      setTemplateTabDraft(null)
    }
  }

  const selectActivity = (name: string) => {
    if (name === activityStrategyName) return
    setActivityStrategyName(name)
    setActivityPromptDraft(null)
    setActivityAnswerDraft(null)
    setActivityModel(name ? (activityStrategies[name]?.model ?? "") : "")
    setActivityRetries(name && activityStrategies[name]?.max_retries != null ? String(activityStrategies[name].max_retries) : "")
  }

  const openTemplate = (name: string) => {
    if (name === templateTabName) return
    setTemplateTabName(name)
    setTemplateTabDraft(null)
  }

  return (
    <div className="h-full">
      {settingsBar.content}
      {tab === "general" && (
        <StoryboardOptions
          bookLabel={bookLabel}
          defaultLayout={defaultRenderStrategy}
          layouts={layoutOptions}
          onDefaultLayoutChange={changeDefaultLayout}
          templateCount={availableTemplates.length}
          styleguide={styleguide}
          onStyleguideChange={(v) => {
            setStyleguide(v)
            markDirty("styleguide")
          }}
          temperature={renderingTemperature}
          onTemperatureChange={(v) => {
            setRenderingTemperature(v)
            markDirty("rendering_temperature")
          }}
          applyBodyBackground={applyBodyBackground}
          onApplyBodyBackgroundChange={(v) => {
            setApplyBodyBackground(v)
            markDirty("apply_body_background")
          }}
          visualReviewPrompt={visualReviewPrompt}
          onVisualReviewPromptChange={(v) => {
            setVisualReviewPrompt(v)
            markDirty("visual_review_prompt")
          }}
          maxIterations={visualReviewMaxIterations}
          onMaxIterationsChange={(v) => {
            setVisualReviewMaxIterations(v)
            markDirty("visual_review_max_iterations")
          }}
          rendering={{ promptName: pageDesign.promptName, model: pageDesign.model, task: pageDesign.task, draft: renderingPromptDraft }}
          pageCheck={{ promptName: visualReviewFamily ?? "", drafts: Object.values(visualReviewPromptDrafts), ...visualReviewRead }}
          activityCount={Object.keys(activityStrategies).length}
          activityDrafts={[activityPromptDraft, activityAnswerDraft]}
          imageDrafts={[imageGenPromptDraft, imageEditPromptDraft]}
        />
      )}

      <LayoutTemplatesLevel
        bookLabel={bookLabel}
        active={tab === "layout-templates"}
        templates={availableTemplates}
        usedBy={templateUsers}
        inUse={renderingRenderType === "template" ? renderingTemplateName : ""}
        open={templateTabName}
        onOpen={openTemplate}
        draft={templateTabDraft}
        onDraftChange={setTemplateTabDraft}
      />

      {tab === "fonts" && <FontSettings bookLabel={bookLabel} />}

      {/* Stays mounted on every level so unsaved text sizes survive moving between levels. */}
      <TypographySettings key={bookLabel} bookLabel={bookLabel} active={tab === "text-sizes"} />

      {tab === "rendering-prompt" &&
        (pageDesign.promptName ? (
          <InstructionView
            key={pageDesign.promptName}
            name={t`Page design`}
            promptName={pageDesign.promptName}
            bookLabel={bookLabel}
            title={t`Rendering Prompt`}
            description={t`The prompt template used to generate HTML for each section. This is a Liquid template processed with section context.`}
            draft={renderingPromptDraft}
            // The API resolves the model this layout runs with (its own, else the
            // default), so the preview and the Save target are what the stage executes.
            task={pageDesign.task}
            model={pageDesign.model}
            onModelChange={(v) => { setRenderingModel(v); markDirty("rendering_model") }}
            modelReadOnly={!pageDesign.own}
            maxRetries={pageDesign.own ? renderingRetries : undefined}
            onMaxRetriesChange={pageDesign.own ? (v) => { setRenderingRetries(v); markDirty("rendering_retries") } : undefined}
            onContentChange={(content, modelId) => setRenderingPromptDraft(toPromptDraft(content, modelId))}
          />
        ) : (
          <NoPageDesign />
        ))}

      {tab === "activity-prompts" && (
        <ActivityPromptsLevel
          bookLabel={bookLabel}
          activities={activityStrategies}
          selected={activityStrategyName}
          onSelect={selectActivity}
          model={activityModel}
          onModelChange={(v) => { setActivityModel(v); markDirty("activity_model") }}
          retries={activityRetries}
          onRetriesChange={(v) => { setActivityRetries(v); markDirty("activity_retries") }}
          promptDraft={activityPromptDraft}
          answerDraft={activityAnswerDraft}
          onPromptDraftChange={setActivityPromptDraft}
          onAnswerDraftChange={setActivityAnswerDraft}
        />
      )}

      {tab === "image-generation" && (
        <PictureGenerationLevel
          bookLabel={bookLabel}
          part={imagePromptSubTab}
          onPartChange={setImagePromptSubTab}
          generateDraft={imageGenPromptDraft}
          editDraft={imageEditPromptDraft}
          onGenerateDraftChange={setImageGenPromptDraft}
          onEditDraftChange={setImageEditPromptDraft}
        />
      )}

      {tab === "visual-review-prompt" && (
        <div className="flex h-full min-h-0 flex-col gap-6">
          {visualReviewContexts.length > 1 && (
            <div className="shrink-0">
              <SettingsGroup title={t`Layout`}>
                <SelectRow
                  label={t`Checked with`}
                  help={t`Each layout has its own instruction for this check.`}
                  value={visualReviewContext?.family ?? ""}
                  options={visualReviewContexts.map((entry) => ({ value: entry.family, label: entry.strategies.map(strategyDisplayName).join(", ") }))}
                  onValueChange={setVisualReviewStrategyFamily}
                  placeholder={t`Pick a layout`}
                />
              </SettingsGroup>
            </div>
          )}
          {visualReviewFamily !== undefined && (
            <div className="min-h-0 flex-1">
              <InstructionView
                key={`${visualReviewFamily ?? ""}:${visualReviewContext?.context ?? ""}`}
                name={t`Page check`}
                promptName={visualReviewFamily ?? ""}
                bookLabel={bookLabel}
                title={t`Visual Review Prompt`}
                description={t`This prompt instructs the LLM how to evaluate the rendered HTML against the original page. Selection above controls which template is used.`}
                // The reviewer's own model, else the default: the variant the review
                // is sent. No model field here, so the persisted reviewer model is read.
                {...visualReviewRead}
                hideModel
                draft={visualReviewFamily === null ? null : visualReviewPromptDrafts[visualReviewFamily] ?? null}
                onContentChange={(content, modelId) => {
                  const family = visualReviewFamily
                  if (family === null) return
                  setVisualReviewPromptDrafts((current) => {
                    const next = toPromptDraft(content, modelId)
                    if (next) return { ...current, [family]: next }
                    const { [family]: _cleared, ...rest } = current
                    return rest
                  })
                }}
              />
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** Page design when no layout uses the AI: there is no instruction to edit. */
function NoPageDesign() {
  const { t } = useLingui()
  const dialog = useSettingsDialog()
  useLevelHeading(t`Page design`, t`${dialog?.stepName ?? ""} · AI instruction`)
  return (
    <Notice>
      {t`No layout in this book uses the AI to design pages, so there is no instruction to edit.`}
    </Notice>
  )
}

function Notice({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border px-5 py-6 text-center text-[13px] text-muted-foreground">{children}</p>
}
