import { useState, useEffect, useMemo, useRef, useLayoutEffect } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Eye, Wand2, Loader2, Check } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { useBookConfig, useUpdateBookConfig } from "@/hooks/use-book-config"
import { useActiveConfig } from "@/hooks/use-debug"
import { useApiKey, useBookStructuredTextAvailability } from "@/hooks/use-api-key"
import { useStyleguides, useStyleguidePreview, useTemplates, useGenerateStyleguide } from "@/hooks/use-presets"
import { usePages, usePageImage } from "@/hooks/use-pages"
import { api } from "@/api/client"
import type { StoryboardSettingsDraft, StoryboardSettingsConfirmation, BookConfigSaveReceipt } from "@adt/types"
import { PromptViewer, toPromptDraft, type PromptDraft } from "@/components/pipeline/components/PromptViewer"
import { TemplateViewer } from "@/components/pipeline/components/TemplateViewer"
import { useStageSettingsBar } from "@/hooks/use-stage-settings-bar"
import { useDirtyTabTracker } from "@/hooks/use-settings-dirty-tabs"
import { Trans } from "@lingui/react/macro"
import { msg } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import { i18n } from "@lingui/core"
import {
  listDefaultRenderStrategies,
  normalizeDefaultRenderStrategy,
  isFixedLayoutConfig,
} from "@/lib/render-strategy"
import { getSectionTypeLabel } from "@/lib/section-constants"
import { FontSettings } from "./FontSettings"

/** "two_column_story" → "Two Column Story" */
function titleCase(slug: string): string {
  return slug.split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ")
}

const STRATEGY_LABEL_MSGS: Record<string, ReturnType<typeof msg>> = {
  llm: msg`AI Generated`,
  "llm-overlay": msg`AI Overlay`,
  fixed_layout: msg`Fixed Layout`,
}

function strategyDisplayName(slug: string): string {
  const descriptor = STRATEGY_LABEL_MSGS[slug]
  if (descriptor) return i18n._(descriptor)
  return titleCase(slug.replace(/_/g, " "))
}

const STRATEGY_DESCRIPTION_MSGS: Record<string, ReturnType<typeof msg>> = {
  llm: msg`LLM generates HTML from section content`,
  "llm-overlay": msg`LLM positions text over background images`,
  two_column: msg`Fixed two-column template layout`,
  two_column_story: msg`Two-column template for story content`,
  fixed_layout: msg`Preserves the source PDF's exact page layout`,
}

function strategyDescription(name: string): string {
  const descriptor = STRATEGY_DESCRIPTION_MSGS[name]
  if (!descriptor) return ""
  return i18n._(descriptor)
}

function getActivityLabel(name: string): string {
  const label = getSectionTypeLabel(name)
  return label || titleCase(name.replace(/^activity_/, ""))
}

function PageThumb({
  bookLabel,
  page,
  selected,
  disabled,
  onClick,
}: {
  bookLabel: string
  page: { pageId: string; pageNumber: number }
  selected: boolean
  disabled: boolean
  onClick: () => void
}) {
  const { t } = useLingui()
  const { data: imageData } = usePageImage(bookLabel, page.pageId)

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`relative flex flex-col rounded-md border overflow-hidden transition-colors text-left ${
        selected
          ? "border-blue-500 ring-2 ring-blue-500/30"
          : disabled
            ? "opacity-40 cursor-not-allowed border-border"
            : "hover:border-blue-300 cursor-pointer border-border"
      }`}
    >
      <div className="w-full bg-muted/30">
        {imageData ? (
          <img
            src={`data:image/png;base64,${imageData.imageBase64}`}
            alt={t`Page ${String(page.pageNumber)}`}
            className="w-full h-auto block"
          />
        ) : (
          <div className="flex aspect-[3/4] items-center justify-center text-[10px] text-muted-foreground">
            ...
          </div>
        )}
      </div>
      <div className="px-1.5 py-1 border-t text-center">
        <span className="text-[10px] font-medium">{t`Page ${String(page.pageNumber)}`}</span>
      </div>
      {selected && (
        <div className="absolute top-1 right-1 w-5 h-5 rounded-full bg-blue-500 flex items-center justify-center">
          <Check className="h-3 w-3 text-white" />
        </div>
      )}
    </button>
  )
}

export function StoryboardSettings(props: { bookLabel: string; headerTarget?: HTMLDivElement | null; tab?: string }) {
  return <StoryboardSettingsSession key={props.bookLabel} {...props} />
}

function StoryboardSettingsSession({ bookLabel, tab = "general" }: { bookLabel: string; headerTarget?: HTMLDivElement | null; tab?: string }) {
  const { t } = useLingui()
  const { data: bookConfigData } = useBookConfig(bookLabel)
  const { data: activeConfigData } = useActiveConfig(bookLabel)
  const updateConfig = useUpdateBookConfig({ withReceipt: true })
  const queryClient = useQueryClient()
  const { apiKey } = useApiKey()
  const hasStructuredTextProvider = useBookStructuredTextAvailability(bookLabel)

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
  const [imagePromptSubTab, setImagePromptSubTab] = useState<"generate" | "edit">("generate")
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
    if (!activeConfigData) return {} as Record<string, { prompt: string; answer_prompt?: string; model?: string; max_retries?: number }>
    const merged = activeConfigData.merged as Record<string, unknown>
    const strategies = merged.render_strategies as Record<string, { render_type?: string; config?: { prompt?: string; answer_prompt?: string; model?: string; max_retries?: number } }> | undefined
    if (!strategies || typeof strategies !== "object") return {} as Record<string, { prompt: string; answer_prompt?: string; model?: string; max_retries?: number }>
    const activityMap: Record<string, { prompt: string; answer_prompt?: string; model?: string; max_retries?: number }> = {}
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

  // Derive render types from merged config (synchronous)
  const strategyRenderTypes = useMemo(() => {
    if (!activeConfigData) return {} as Record<string, string>
    const merged = activeConfigData.merged as Record<string, unknown>
    const strategies = merged.render_strategies as Record<string, { render_type?: string }> | undefined
    if (!strategies || typeof strategies !== "object") return {} as Record<string, string>
    const typeMap: Record<string, string> = {}
    for (const [name, strat] of Object.entries(strategies)) {
      typeMap[name] = strat.render_type ?? "llm"
    }
    return typeMap
  }, [activeConfigData])

  const { data: styleguidesData } = useStyleguides(bookLabel)
  const { data: templatesData } = useTemplates()
  const availableTemplates = templatesData?.templates ?? []
  const availableStyleguides = styleguidesData?.styleguides ?? []

  // Styleguide generation
  const { data: pagesData } = usePages(bookLabel)
  const generateStyleguideMutation = useGenerateStyleguide()
  const [generateDialogOpen, setGenerateDialogOpen] = useState(false)
  const [selectedPageIds, setSelectedPageIds] = useState<Set<string>>(new Set())

  const togglePageSelection = (pageId: string) => {
    setSelectedPageIds((prev) => {
      const next = new Set(prev)
      if (next.has(pageId)) {
        next.delete(pageId)
      } else if (next.size < 5) {
        next.add(pageId)
      }
      return next
    })
  }

  const handleGenerate = () => {
    if (selectedPageIds.size === 0 || !hasStructuredTextProvider) return
    generateStyleguideMutation.mutate(
      { label: bookLabel, pageIds: Array.from(selectedPageIds), apiKey },
      {
        onSuccess: (data) => {
          setStyleguide(data.name)
          markDirty("styleguide")
          setGenerateDialogOpen(false)
          setSelectedPageIds(new Set())
        },
      }
    )
  }

  // Styleguide preview
  const [styleguidePreviewOpen, setStyleguidePreviewOpen] = useState(false)
  const [previewName, setPreviewName] = useState<string | null>(null)
  const { data: previewData, isLoading: styleguidePreviewLoading } = useStyleguidePreview(
    previewName,
    bookLabel,
  )

  const openStyleguidePreview = () => {
    if (!styleguide) return
    setPreviewName(styleguide)
    setStyleguidePreviewOpen(true)
  }

  // Track which field groups the user has actually touched
  const { markedTabs, markTab, resetMarkedTabs } = useDirtyTabTracker()
  const [dirty, setDirty] = useState<Record<string, boolean>>({})
  const markDirty = (field: string) => {
    setDirty((prev) => ({ ...prev, [field]: true }))
    markTab(tab)
  }

  const merged = activeConfigData?.merged as Record<string, unknown> | undefined

  // With no top-level review prompt, each render strategy reviews with its own
  // `visual_refinement.prompt` (else the built-in). One entry per prompt family
  // a section type runs, as admission resolves it (its mapped strategy, else
  // the default; the API validates each read): the default context is `""`.
  // An unsaved default render strategy counts as Save writes it (normalized;
  // empty removes the book's own default) and is sent with each context read.
  const visualReviewDraftDefault = merged && dirty.default_render_strategy
    ? normalizeDefaultRenderStrategy(defaultRenderStrategy, (merged.render_strategies ?? {}) as Parameters<typeof normalizeDefaultRenderStrategy>[1])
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

  // Load render strategy, styleguide, and rendering config from active (merged) config
  useEffect(() => {
    if (!activeConfigData || Object.keys(dirty).length || renderingPromptDraft || renderingTemplateDraft !== null || templateTabDraft !== null || activityPromptDraft || activityAnswerDraft || imageGenPromptDraft || imageEditPromptDraft || Object.keys(visualReviewPromptDrafts).length) return
    const merged = activeConfigData.merged as Record<string, unknown>
    const strategies = (
      merged.render_strategies && typeof merged.render_strategies === "object"
        ? merged.render_strategies
        : {}
    ) as Record<string, { render_type?: string; config?: { prompt?: string; answer_prompt?: string; model?: string; template?: string; temperature?: number; max_retries?: number } }>
    const normalizedDefaultRenderStrategy = normalizeDefaultRenderStrategy(
      typeof merged.default_render_strategy === "string"
        ? String(merged.default_render_strategy)
        : "",
      strategies
    )
    setDefaultRenderStrategy(normalizedDefaultRenderStrategy)

    setRenderStrategyNames(listDefaultRenderStrategies(strategies))

    // Styleguide
    setStyleguide(typeof merged.styleguide === "string" ? merged.styleguide : "")
    // Body background
    setApplyBodyBackground(merged.apply_body_background !== false)
    // Rendering config comes from the default render strategy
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

    const mergedStrategies = (merged?.render_strategies ?? {}) as Record<
      string,
      { render_type?: string }
    >
    const normalizedDefaultRenderStrategy = normalizeDefaultRenderStrategy(
      defaultRenderStrategy,
      mergedStrategies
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
    // Write rendering model / temperature / retries into the default render strategy config
    if ((shouldWrite("rendering_model") || shouldWrite("rendering_temperature") || shouldWrite("rendering_retries")) && defaultRenderStrategy) {
      const existingStrategies = (overrides.render_strategies ?? merged?.render_strategies ?? {}) as Record<string, Record<string, unknown>>
      const stratCopy = JSON.parse(JSON.stringify(existingStrategies)) as Record<string, Record<string, unknown>>
      if (stratCopy[defaultRenderStrategy]) {
        const cfg = (stratCopy[defaultRenderStrategy].config ?? {}) as Record<string, unknown>
        if (shouldWrite("rendering_model")) cfg.model = renderingModel.trim() || undefined
        if (shouldWrite("rendering_temperature")) cfg.temperature = renderingTemperature.trim() ? Number(renderingTemperature) : undefined
        if (shouldWrite("rendering_retries")) cfg.max_retries = renderingRetries.trim() ? Number(renderingRetries) : undefined
        stratCopy[defaultRenderStrategy].config = cfg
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
      ...(renderingPromptDraft ? [{ name: renderingPromptName, ...renderingPromptDraft }] : []),
      ...(activityPromptDraft && selectedActivity?.prompt ? [{ name: selectedActivity.prompt, ...activityPromptDraft }] : []),
      ...(activityAnswerDraft && selectedActivity?.answer_prompt ? [{ name: selectedActivity.answer_prompt, ...activityAnswerDraft }] : []),
      ...(imageGenPromptDraft ? [{ name: "ai_image_generation", ...imageGenPromptDraft }] : []),
      ...(imageEditPromptDraft ? [{ name: "ai_image_edit", ...imageEditPromptDraft }] : []),
      ...Object.entries(visualReviewPromptDrafts).map(([name, promptDraft]) => ({ name, ...promptDraft })),
    ],
    templates: [
      ...(renderingTemplateDraft !== null ? [{ name: renderingTemplateName, content: renderingTemplateDraft }] : []),
      ...(templateTabDraft !== null ? [{ name: templateTabName, content: templateTabDraft }] : []),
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
  const saveCaptured = async (captured: StoryboardSettingsDraft, confirmation?: StoryboardSettingsConfirmation): Promise<BookConfigSaveReceipt> => {
    if (!isCapturedCurrent(captured)) throw new Error(t`Saved content could not be verified. Try again.`)
    // An unacknowledged Save keeps the draft together with the exact baseline it
    // was edited from, so a verified cache seeded before the error cannot look
    // like a successor edit. Only a matching acknowledge, or a discard or
    // remount, releases it.
    savePin.current = { captured, config: renderedOverrides.current }
    try {
      const receipt = await updateConfig.mutateAsync({ label: bookLabel, config: captured.config, storyboardSettingsDraft: captured, storyboardSettingsConfirmation: confirmation })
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
    ...(renderingTemplateDraft != null || templateTabDraft != null ? ["rendering-template"] : []),
    ...(activityPromptDraft != null || activityAnswerDraft != null ? ["activity-prompts"] : []),
    ...(imageGenPromptDraft != null || imageEditPromptDraft != null ? ["image-generation"] : []),
    ...(Object.keys(visualReviewPromptDrafts).length > 0 ? ["visual-review-prompt"] : []),
  ].filter((tabKey, i, all) => all.indexOf(tabKey) === i)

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
      requiresProvider: !isFixedLayoutConfig(merged, draft.config),
      draft, isCurrent: isCapturedCurrent, save: saveCaptured, acknowledge,
      preview: (captured, confirmation, signal) => api.previewStoryboardSettingsDraft(bookLabel, captured, confirmation, signal),
    },
  })

  return (
    <div className={tab === "rendering-prompt" || tab === "rendering-template" || tab === "activity-prompts" || tab === "image-generation" || tab === "visual-review-prompt" ? "h-full" : "p-4 space-y-6"}>
      {settingsBar.content}
      {tab === "general" && (
        <div>
          <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-3">
            {<Trans>Default Render Strategy</Trans>}
          </h3>
          <Select
            value={defaultRenderStrategy}
            onValueChange={(v) => {
              setDefaultRenderStrategy(v)
              markDirty("default_render_strategy")
              // Update rendering config to match the newly selected strategy
              const merged = activeConfigData?.merged as Record<string, unknown> | undefined
              const strategies = (merged?.render_strategies ?? {}) as Record<string, { render_type?: string; config?: { model?: string; prompt?: string; template?: string } }>
              const strat = strategies[v]
              if (strat) {
                if (strat.render_type) setRenderingRenderType(strat.render_type)
                if (strat.config?.prompt) setRenderingPromptName(strat.config.prompt)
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
            }}
          >
            <SelectTrigger className="w-72">
              <SelectValue placeholder={t`Select strategy...`}>
                {defaultRenderStrategy && (
                  <>
                    {strategyDisplayName(defaultRenderStrategy)}
                    {strategyRenderTypes[defaultRenderStrategy] === "template" && (
                      <span className="text-muted-foreground ml-1">{<Trans>(template)</Trans>}</span>
                    )}
                  </>
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectContent align="start">
              {renderStrategyNames.map((name) => {
                const isTemplate = strategyRenderTypes[name] === "template"
                return (
                  <SelectItem key={name} value={name}>
                    <div className="flex flex-col items-start">
                      <span>
                        {strategyDisplayName(name)}
                        {isTemplate && <span className="text-muted-foreground ml-1">{<Trans>(template)</Trans>}</span>}
                      </span>
                      {strategyDescription(name) && (
                        <span className="text-xs text-muted-foreground">
                          {strategyDescription(name)}
                        </span>
                      )}
                    </div>
                  </SelectItem>
                )
              })}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground mt-1.5">
            {<Trans>The rendering strategy used for sections without an explicit mapping.</Trans>}
          </p>
        </div>
      )}

      {tab === "fonts" && <FontSettings bookLabel={bookLabel} />}

      {tab === "rendering-prompt" && (
        <div className="flex flex-col h-full">
          {/* Styleguide + Temperature settings */}
          <div className="shrink-0 p-4 pb-0 space-y-4">
            <div>
              <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">
                {<Trans>Styleguide</Trans>}
              </h3>
              <div className="flex items-center gap-2">
                <Select
                  value={styleguide || "__none__"}
                  onValueChange={(v) => {
                    setStyleguide(v === "__none__" ? "" : v)
                    markDirty("styleguide")
                  }}
                >
                  <SelectTrigger className="w-72">
                    <SelectValue placeholder={t`Select styleguide...`}>
                      {styleguide ? titleCase(styleguide) : <Trans>None</Trans>}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent align="start">
                    <SelectItem value="__none__">
                      <span className="text-muted-foreground">{<Trans>None</Trans>}</span>
                    </SelectItem>
                    {availableStyleguides.map((sg) => (
                      <SelectItem key={sg} value={sg}>
                        {titleCase(sg)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {styleguide && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-9 px-2.5 shrink-0"
                    onClick={openStyleguidePreview}
                  >
                    <Eye className="h-3.5 w-3.5 mr-1" />
                    {<Trans>Preview</Trans>}
                  </Button>
                )}
                {pagesData && pagesData.length > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-9 px-2.5 shrink-0"
                    onClick={() => {
                      setSelectedPageIds(new Set())
                      setGenerateDialogOpen(true)
                    }}
                    disabled={generateStyleguideMutation.isPending}
                  >
                    <Wand2 className="h-3.5 w-3.5 mr-1" />
                    {<Trans>Generate from pages</Trans>}
                  </Button>
                )}
              </div>
              <p className="text-xs text-muted-foreground mt-1.5">
                {<Trans>Provides consistent HTML/CSS patterns for LLM-generated pages.</Trans>}
              </p>
            </div>

            <div>
              <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">
                {<Trans>Temperature</Trans>}
              </h3>
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min={0}
                  max={2}
                  step={0.1}
                  value={renderingTemperature}
                  onChange={(e) => {
                    setRenderingTemperature(e.target.value)
                    markDirty("rendering_temperature")
                  }}
                  placeholder="0.3"
                  className="h-9 w-24 text-sm"
                />
                <Label className="text-xs text-muted-foreground">
                  {<Trans>0 = deterministic, 2 = max creativity</Trans>}
                </Label>
              </div>
              <p className="text-xs text-muted-foreground mt-1.5">
                {<Trans>Lower values produce more consistent styling across pages.</Trans>}
              </p>
            </div>

            <div>
              <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">
                {<Trans>Display</Trans>}
              </h3>
              <div className="flex items-center gap-3">
                <Switch
                  id="apply-body-background"
                  checked={applyBodyBackground}
                  onCheckedChange={(v) => { setApplyBodyBackground(v); markDirty("apply_body_background") }}
                />
                <Label htmlFor="apply-body-background" className="text-sm font-normal">
                  {<Trans>Apply page background colors</Trans>}
                </Label>
              </div>
              <p className="text-xs text-muted-foreground mt-1.5">
                {<Trans>When enabled, background colors from the styleguide are applied to the full page body.</Trans>}
              </p>
            </div>
          </div>

          {/* Prompt editor */}
          <div className="flex-1 min-h-0">
            <PromptViewer
              promptName={renderingPromptName}
              bookLabel={bookLabel}
              title={t`Rendering Prompt`}
              description={t`The prompt template used to generate HTML for each section. This is a Liquid template processed with section context.`}
              draft={renderingPromptDraft}
              model={renderingModel}
              // The API resolves the model the default strategy runs with (its
              // own, else the default), so the preview and the Save target are
              // what the stage executes.
              task={defaultRenderStrategy && (renderingRenderType === "llm" || renderingRenderType === "activity") ? `render_strategies.${defaultRenderStrategy}` : undefined}
              onModelChange={(v) => { setRenderingModel(v); markDirty("rendering_model") }}
              maxRetries={renderingRetries}
              onMaxRetriesChange={(v) => { setRenderingRetries(v); markDirty("rendering_retries") }}
              onContentChange={(content, modelId) => setRenderingPromptDraft(toPromptDraft(content, modelId))}
            />
          </div>
        </div>
      )}

      {tab === "rendering-template" && (
        <div className="flex flex-col h-full p-4 gap-4">
          <div className="shrink-0">
            <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">
              {<Trans>Template Rendering</Trans>}
            </h3>
            <p className="text-xs text-muted-foreground mb-3">
              {<Trans>Browse and edit Liquid templates used for template-based rendering strategies.</Trans>}
            </p>
            <Select
              value={templateTabName || "__none__"}
              onValueChange={(v) => {
                setTemplateTabName(v === "__none__" ? "" : v)
                setTemplateTabDraft(null)
              }}
            >
              <SelectTrigger className="w-72">
                <SelectValue placeholder={t`Select template...`}>
                  {templateTabName ? (
                    <>
                      {titleCase(templateTabName)}
                      {renderingRenderType === "template" && templateTabName === renderingTemplateName && (
                        <span className="text-emerald-600 ml-1">{<Trans>(active)</Trans>}</span>
                      )}
                    </>
                  ) : t`Select template...`}
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="start">
                {availableTemplates.map((name) => {
                  const isActive = renderingRenderType === "template" && name === renderingTemplateName
                  return (
                    <SelectItem key={name} value={name}>
                      {titleCase(name)}
                      {isActive && <span className="text-emerald-600 ml-1">{<Trans>(active)</Trans>}</span>}
                    </SelectItem>
                  )
                })}
              </SelectContent>
            </Select>
          </div>
          {templateTabName && (
            <div className="flex-1 min-h-0">
              <TemplateViewer
                templateName={templateTabName}
                bookLabel={bookLabel}
                title={titleCase(templateTabName)}
                description={t`Edit the Liquid/HTML template below. Changes are saved when you click Save.`}
                contentDraft={templateTabDraft}
                onContentChange={setTemplateTabDraft}
              />
            </div>
          )}
        </div>
      )}

      {tab === "activity-prompts" && (
        <div className="flex flex-col h-full">
          <div className="shrink-0 p-4 pb-2">
            <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">
              {<Trans>Edit Prompts</Trans>}
            </h3>
            <Select
              value={activityStrategyName || "__none__"}
              onValueChange={(v) => {
                const name = v === "__none__" ? "" : v
                setActivityStrategyName(name)
                setActivityPromptDraft(null)
                setActivityAnswerDraft(null)
                setActivityModel(name ? (activityStrategies[name]?.model ?? "") : "")
                setActivityRetries(name && activityStrategies[name]?.max_retries != null ? String(activityStrategies[name].max_retries) : "")
              }}
            >
              <SelectTrigger className="w-72">
                <SelectValue placeholder={t`Select activity type...`}>
                  {activityStrategyName ? getActivityLabel(activityStrategyName) : t`Select activity type...`}
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="start">
                {Object.keys(activityStrategies).map((name) => (
                  <SelectItem key={name} value={name}>
                    {getActivityLabel(name)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {selectedActivity && (
            <div className="flex-1 min-h-0 overflow-y-auto">
              <div className="min-h-[400px] h-[50vh]">
                <PromptViewer
                  key={`${activityStrategyName}-gen`}
                  promptName={selectedActivity.prompt}
                  bookLabel={bookLabel}
                  title={t`Generation Prompt`}
                  description={t`Generates the interactive HTML for this activity type.`}
                  draft={activityPromptDraft}
                  model={activityModel}
                  onModelChange={(v) => { setActivityModel(v); markDirty("activity_model") }}
                  maxRetries={activityRetries}
                  onMaxRetriesChange={(v) => { setActivityRetries(v); markDirty("activity_retries") }}
                  onContentChange={(content, modelId) => setActivityPromptDraft(toPromptDraft(content, modelId))}
                />
              </div>
              {selectedActivity.answer_prompt && (
                <div className="min-h-[400px] h-[50vh] border-t">
                  <PromptViewer
                    key={`${activityStrategyName}-ans`}
                    promptName={selectedActivity.answer_prompt}
                    bookLabel={bookLabel}
                  title={t`Answer Prompt`}
                  description={t`Extracts the correct answer key from the generated activity HTML.`}
                    draft={activityAnswerDraft}
                    model={activityModel}
                    onModelChange={(v) => { setActivityModel(v); markDirty("activity_model") }}
                    maxRetries={activityRetries}
                    onMaxRetriesChange={(v) => { setActivityRetries(v); markDirty("activity_retries") }}
                    onContentChange={(content, modelId) => setActivityAnswerDraft(toPromptDraft(content, modelId))}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {tab === "image-generation" && (
        <div className="h-full flex flex-col">
          {/* Sub-tabs for Generate vs Edit prompt */}
          <div className="flex items-center gap-1 px-4 pt-3 pb-0 shrink-0">
            <button
              type="button"
              onClick={() => setImagePromptSubTab("generate")}
              className={`text-xs font-medium px-3 py-1.5 rounded-t border border-b-0 cursor-pointer transition-colors ${
                imagePromptSubTab === "generate"
                  ? "bg-background border-border"
                  : "bg-muted/50 border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {<Trans>Generate Prompt</Trans>}
            </button>
            <button
              type="button"
              onClick={() => setImagePromptSubTab("edit")}
              className={`text-xs font-medium px-3 py-1.5 rounded-t border border-b-0 cursor-pointer transition-colors ${
                imagePromptSubTab === "edit"
                  ? "bg-background border-border"
                  : "bg-muted/50 border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {<Trans>Edit Prompt</Trans>}
            </button>
          </div>
          <div className="flex-1 min-h-0">
            {imagePromptSubTab === "generate" ? (
              <PromptViewer
                key="ai_image_generation"
                promptName="ai_image_generation"
                bookLabel={bookLabel}
                title={t`Image Generation Prompt`}
                description={t`Wraps 'Generate new' requests. Supports user_prompt, style, and image_type variables. Uses Liquid syntax for conditionals.`}
                draft={imageGenPromptDraft}
                hideModel
                onContentChange={(content, modelId) => setImageGenPromptDraft(toPromptDraft(content, modelId))}
              />
            ) : (
              <PromptViewer
                key="ai_image_edit"
                promptName="ai_image_edit"
                bookLabel={bookLabel}
                title={t`Image Edit Prompt`}
                description={t`Wraps 'Edit this image' requests. The AI receives the original image alongside this prompt. Supports user_prompt and style variables.`}
                draft={imageEditPromptDraft}
                hideModel
                onContentChange={(content, modelId) => setImageEditPromptDraft(toPromptDraft(content, modelId))}
              />
            )}
          </div>
        </div>
      )}

      {tab === "visual-review-prompt" && (
        <div className="flex flex-col h-full">
          <div className="shrink-0 p-4 pb-0 space-y-4">
            <div>
              <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">
                {<Trans>Match Design</Trans>}
              </h3>
              <p className="text-xs text-muted-foreground mb-3">
                {<Trans>How closely should the visual review match the original page? The reviewer rejects renderings that don't pass — stricter settings cause more rejections and rerenders.</Trans>}
              </p>
              <RadioGroup
                // Existing presentation: Flexible only for that prompt, else Strict.
                value={visualReviewPrompt === "visual_review_flexible" ? "visual_review_flexible" : "visual_review"}
                onValueChange={(v) => {
                  setVisualReviewPrompt(v)
                  markDirty("visual_review_prompt")
                }}
                className="gap-3"
              >
                <div className="flex items-start gap-2">
                  <RadioGroupItem value="visual_review_flexible" id="vr-flexible" className="mt-0.5" />
                  <Label htmlFor="vr-flexible" className="cursor-pointer font-normal">
                    <span className="text-sm font-medium">{<Trans>Flexible</Trans>}</span>
                    <span className="block text-xs text-muted-foreground mt-0.5">
                      {<Trans>Accept reasonable web redesigns. Reject only for functional defects (visible placeholder tokens, missing content, overlap, overflow). Fewest rejections.</Trans>}
                    </span>
                  </Label>
                </div>
                <div className="flex items-start gap-2">
                  <RadioGroupItem value="visual_review" id="vr-strict" className="mt-0.5" />
                  <Label htmlFor="vr-strict" className="cursor-pointer font-normal">
                    <span className="text-sm font-medium">{<Trans>Strict</Trans>}</span>
                    <span className="block text-xs text-muted-foreground mt-0.5">
                      {<Trans>Reject renderings that diverge stylistically from the original. More rejections and rerenders, closer match to the source.</Trans>}
                    </span>
                  </Label>
                </div>
              </RadioGroup>
            </div>
            <div>
              <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">
                {<Trans>Max Iterations</Trans>}
              </h3>
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min={1}
                  max={50}
                  step={1}
                  value={visualReviewMaxIterations}
                  onChange={(e) => {
                    setVisualReviewMaxIterations(e.target.value)
                    markDirty("visual_review_max_iterations")
                  }}
                  placeholder="3"
                  className="h-9 w-24 text-sm"
                />
                <Label className="text-xs text-muted-foreground">
                  {<Trans>Max review/revise rounds per section before accepting the current rendering</Trans>}
                </Label>
              </div>
              <p className="text-xs text-muted-foreground mt-1.5">
                {<Trans>Each iteration is one LLM call. Lower values are faster and cheaper; higher values give the reviewer more chances to fix problems.</Trans>}
              </p>
            </div>
          </div>
          {visualReviewContexts.length > 1 && (
            <div className="shrink-0 px-4 pt-4">
              <Label htmlFor="vr-strategy" className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                {<Trans>Render Strategy</Trans>}
              </Label>
              <Select value={visualReviewContext?.family ?? ""} onValueChange={setVisualReviewStrategyFamily}>
                <SelectTrigger id="vr-strategy" aria-label={t`Render Strategy`} className="w-72 mt-2">
                  <SelectValue placeholder={t`Select strategy...`} />
                </SelectTrigger>
                <SelectContent align="start">
                  {visualReviewContexts.map((entry) => (
                    <SelectItem key={entry.family} value={entry.family}>
                      {entry.strategies.map(strategyDisplayName).join(", ")}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {visualReviewFamily !== undefined && <div className="flex-1 min-h-0 mt-2">
            <PromptViewer
              key={`${visualReviewFamily ?? ""}:${visualReviewContext?.context ?? ""}`}
              promptName={visualReviewFamily ?? ""}
              bookLabel={bookLabel}
              title={t`Visual Review Prompt`}
              description={t`This prompt instructs the LLM how to evaluate the rendered HTML against the original page. Selection above controls which template is used.`}
              // The reviewer's own model, else the default: the variant the review
              // is sent. No model field here, so the persisted reviewer model is read.
              task="visual_review"
              reviewContext={visualReviewContext?.context}
              draftDefaultStrategy={visualReviewContext ? visualReviewDraftDefault : undefined}
              // Only a loaded, readable prompt name is requested.
              enabled={visualReviewFamily !== null && /^[a-zA-Z0-9_]+$/.test(visualReviewFamily)}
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
          </div>}
        </div>
      )}

      <Dialog open={styleguidePreviewOpen} onOpenChange={setStyleguidePreviewOpen}>
        <DialogContent className="max-w-4xl h-[80vh] flex flex-col p-0">
          <DialogHeader className="px-6 pt-6 pb-0">
            <DialogTitle>{t`Styleguide Preview — ${styleguide}`}</DialogTitle>
            <DialogDescription>
              {<Trans>Preview of the HTML/CSS patterns used for LLM-generated pages.</Trans>}
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 min-h-0 px-6 pb-6">
            {styleguidePreviewLoading ? (
              <div className="flex items-center justify-center h-full text-sm text-muted-foreground">
                {<Trans>Loading preview...</Trans>}
              </div>
            ) : (
              <iframe
                srcDoc={previewData?.html ?? ""}
                className="w-full h-full rounded-md border"
                sandbox="allow-scripts"
                title={t`Styleguide Preview`}
              />
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={generateDialogOpen} onOpenChange={(open) => {
        if (!generateStyleguideMutation.isPending) {
          setGenerateDialogOpen(open)
        }
      }}>
        <DialogContent className="max-w-3xl max-h-[80vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>{<Trans>Generate Styleguide from Pages</Trans>}</DialogTitle>
            <DialogDescription>
              {<Trans>Select up to 5 pages to use as visual references. The LLM will analyze them and generate a styleguide.</Trans>}
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 min-h-0 overflow-y-auto">
            <div className="grid grid-cols-4 sm:grid-cols-5 gap-2 p-1">
              {(pagesData ?? []).map((page) => {
                const isSelected = selectedPageIds.has(page.pageId)
                const isDisabled = !isSelected && selectedPageIds.size >= 5
                return (
                  <PageThumb
                    key={page.pageId}
                    bookLabel={bookLabel}
                    page={page}
                    selected={isSelected}
                    disabled={isDisabled}
                    onClick={() => togglePageSelection(page.pageId)}
                  />
                )
              })}
            </div>
          </div>
          <DialogFooter className="flex items-center justify-between sm:justify-between">
            <div className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">
                {t`${String(selectedPageIds.size)}/5 pages selected`}
              </span>
              {generateStyleguideMutation.isError && (
                <span className="text-xs text-red-500">
                  {generateStyleguideMutation.error instanceof Error
                    ? generateStyleguideMutation.error.message
                    : <Trans>Generation failed. Please try again.</Trans>}
                </span>
              )}
            </div>
            <div className="flex gap-2">
              <Button
                variant="outline"
                onClick={() => setGenerateDialogOpen(false)}
                disabled={generateStyleguideMutation.isPending}
              >
                {<Trans>Cancel</Trans>}
              </Button>
              <Button
                onClick={handleGenerate}
                disabled={selectedPageIds.size === 0 || !hasStructuredTextProvider || generateStyleguideMutation.isPending}
              >
                {generateStyleguideMutation.isPending ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                    {<Trans>Generating...</Trans>}
                  </>
                ) : (
                  <>
                    <Wand2 className="h-4 w-4 mr-1.5" />
                    {<Trans>Generate</Trans>}
                  </>
                )}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  )
}
