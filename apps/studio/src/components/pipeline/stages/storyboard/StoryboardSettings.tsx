import { useState, useEffect, useMemo, type ReactNode } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useLingui } from "@lingui/react/macro"
import { useBookConfig, useUpdateBookConfig } from "@/hooks/use-book-config"
import { useActiveConfig } from "@/hooks/use-debug"
import { useStyleguides, useTemplates } from "@/hooks/use-presets"
import { api } from "@/api/client"
import { savePromptDraft, toPromptDraft, type PromptDraft } from "@/components/pipeline/components/PromptViewer"
import { useStageSettingsBar } from "@/hooks/use-stage-settings-bar"
import { useDirtyTabTracker } from "@/hooks/use-settings-dirty-tabs"
import { InstructionView } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/InstructionView"
import { useLevelHeading, useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import {
  listDefaultRenderStrategies,
  normalizeDefaultRenderStrategy,
} from "@/lib/render-strategy"
import { FontSettings } from "./FontSettings"
import { TypographySettings } from "./TypographySettings"
import { strategyDisplayName, type ActivityStrategy } from "./settings/labels"
import { StoryboardOptions, type VisualReviewPrompt } from "./settings/StoryboardOptions"
import { LayoutTemplatesLevel } from "./settings/LayoutTemplatesLevel"
import { ActivityPromptsLevel } from "./settings/ActivityPromptsLevel"
import { PictureGenerationLevel, type PicturePart } from "./settings/PictureGenerationLevel"
import { GenerateStyleguideDialog, StyleguidePreviewDialog } from "./settings/StyleguideDialogs"

const PROMPT_TABS = [
  "rendering-prompt",
  "activity-prompts",
  "image-generation",
  "visual-review-prompt",
]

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
export function StoryboardSettings({ bookLabel, tab = "general" }: { bookLabel: string; headerTarget?: HTMLDivElement | null; tab?: string }) {
  const { t, i18n } = useLingui()
  const { data: bookConfigData } = useBookConfig(bookLabel)
  const { data: activeConfigData } = useActiveConfig(bookLabel)
  const updateConfig = useUpdateBookConfig()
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
  const [visualReviewPrompt, setVisualReviewPrompt] = useState<VisualReviewPrompt>("visual_review")
  const [visualReviewMaxIterations, setVisualReviewMaxIterations] = useState("")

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
    const entry = Object.values(strategies).find((strat) => strat.render_type === "llm" && strat.config?.prompt)
    return { prompt: entry?.config?.prompt ?? "", model: entry?.config?.model ?? "" }
  }, [activeConfigData])
  const pageDesign = renderingPromptName
    ? { promptName: renderingPromptName, model: renderingModel, own: true }
    : { promptName: aiLayout.prompt, model: aiLayout.model, own: false }

  const { data: styleguidesData } = useStyleguides(bookLabel)
  const { data: templatesData } = useTemplates()
  const availableTemplates = templatesData?.templates ?? []
  const availableStyleguides = styleguidesData?.styleguides ?? []

  // Styleguide generation and preview
  const [generateDialogOpen, setGenerateDialogOpen] = useState(false)
  const [styleguidePreviewOpen, setStyleguidePreviewOpen] = useState(false)
  const [previewName, setPreviewName] = useState<string | null>(null)

  const openStyleguidePreview = () => {
    if (!styleguide) return
    setPreviewName(styleguide)
    setStyleguidePreviewOpen(true)
  }

  const { markedTabs, markTab, resetMarkedTabs } = useDirtyTabTracker()
  const [dirty, setDirty] = useState<Record<string, boolean>>({})
  const markDirty = (field: string) => {
    setDirty((prev) => ({ ...prev, [field]: true }))
    markTab(tab)
  }

  useEffect(() => {
    if (!activeConfigData) return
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

    // Visual review prompt — top-level override; defaults to strict when unset
    const vrPrompt = typeof merged.visual_review_prompt === "string" ? merged.visual_review_prompt : ""
    setVisualReviewPrompt(vrPrompt === "visual_review_flexible" ? "visual_review_flexible" : "visual_review")
    setVisualReviewMaxIterations(
      typeof merged.visual_review_max_iterations === "number" ? String(merged.visual_review_max_iterations) : ""
    )
  }, [activeConfigData])

  // Helper: only write a field if the user changed it or the book config already had it
  const shouldWrite = (field: string) =>
    dirty[field] || (bookConfigData?.config && field in bookConfigData.config)

  const buildOverrides = () => {
    const overrides: Record<string, unknown> = {}
    const merged = (activeConfigData?.merged as Record<string, unknown> | undefined)

    // Preserve all existing book config keys we don't manage
    if (bookConfigData?.config) {
      Object.assign(overrides, bookConfigData.config)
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
    if (shouldWrite("visual_review_prompt")) {
      overrides.visual_review_prompt = visualReviewPrompt
    }
    if (shouldWrite("visual_review_max_iterations")) {
      overrides.visual_review_max_iterations = visualReviewMaxIterations.trim()
        ? Number(visualReviewMaxIterations)
        : undefined
    }
    // Write rendering temperature / retries into the default render strategy config
    if ((shouldWrite("rendering_temperature") || shouldWrite("rendering_retries")) && defaultRenderStrategy) {
      const existingStrategies = (overrides.render_strategies ?? merged?.render_strategies ?? {}) as Record<string, Record<string, unknown>>
      const stratCopy = JSON.parse(JSON.stringify(existingStrategies)) as Record<string, Record<string, unknown>>
      if (stratCopy[defaultRenderStrategy]) {
        const cfg = (stratCopy[defaultRenderStrategy].config ?? {}) as Record<string, unknown>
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

  const save = async () => {
    // Save any edited prompts/templates first
    const contentSaves: Promise<unknown>[] = []
    if (renderingPromptDraft != null) {
      contentSaves.push(savePromptDraft(queryClient, pageDesign.promptName, bookLabel, renderingPromptDraft))
    }
    if (renderingTemplateDraft != null) contentSaves.push(api.updateTemplate(renderingTemplateName, renderingTemplateDraft, bookLabel))
    if (templateTabDraft != null && templateTabName) contentSaves.push(api.updateTemplate(templateTabName, templateTabDraft, bookLabel))
    if (activityPromptDraft != null && selectedActivity?.prompt) {
      contentSaves.push(savePromptDraft(queryClient, selectedActivity.prompt, bookLabel, activityPromptDraft))
    }
    if (activityAnswerDraft != null && selectedActivity?.answer_prompt) {
      contentSaves.push(savePromptDraft(queryClient, selectedActivity.answer_prompt, bookLabel, activityAnswerDraft))
    }
    if (imageGenPromptDraft != null) {
      contentSaves.push(savePromptDraft(queryClient, "ai_image_generation", bookLabel, imageGenPromptDraft))
    }
    if (imageEditPromptDraft != null) {
      contentSaves.push(savePromptDraft(queryClient, "ai_image_edit", bookLabel, imageEditPromptDraft))
    }
    if (contentSaves.length > 0) await Promise.all(contentSaves)
    if (templateTabDraft != null && templateTabName) {
      await queryClient.invalidateQueries({ queryKey: ["templates", templateTabName, bookLabel] })
    }

    await updateConfig.mutateAsync({ label: bookLabel, config: buildOverrides() })
    setDirty({})
    setRenderingPromptDraft(null)
    setRenderingTemplateDraft(null)
    setTemplateTabDraft(null)
    setActivityPromptDraft(null)
    setActivityAnswerDraft(null)
    setImageGenPromptDraft(null)
    setImageEditPromptDraft(null)
    resetMarkedTabs()
  }

  const dirtyTabs = [
    ...markedTabs,
    ...(renderingPromptDraft != null ? ["rendering-prompt"] : []),
    ...(renderingTemplateDraft != null || templateTabDraft != null ? ["layout-templates"] : []),
    ...(activityPromptDraft != null || activityAnswerDraft != null ? ["activity-prompts"] : []),
    ...(imageGenPromptDraft != null || imageEditPromptDraft != null ? ["image-generation"] : []),
  ].filter((tabKey, i, all) => all.indexOf(tabKey) === i)

  useStageSettingsBar({
    stage: "storyboard",
    bookLabel,
    dirty: dirtyTabs.length > 0,
    dirtyTabs,
    saving: updateConfig.isPending,
    save,
    showSaveOnly: PROMPT_TABS.includes(tab),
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
      {tab === "general" && (
        <StoryboardOptions
          bookLabel={bookLabel}
          defaultLayout={defaultRenderStrategy}
          layouts={layoutOptions}
          onDefaultLayoutChange={changeDefaultLayout}
          templateCount={availableTemplates.length}
          styleguide={styleguide}
          styleguides={availableStyleguides}
          onStyleguideChange={(v) => {
            setStyleguide(v)
            markDirty("styleguide")
          }}
          onPreviewStyleguide={openStyleguidePreview}
          onGenerateStyleguide={() => setGenerateDialogOpen(true)}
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
          rendering={{ promptName: pageDesign.promptName, model: pageDesign.model, draft: renderingPromptDraft }}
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
        hasDraft={templateTabDraft != null}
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
        <InstructionView
          key={visualReviewPrompt}
          name={t`Page check`}
          promptName={visualReviewPrompt}
          bookLabel={bookLabel}
          title={t`Visual Review Prompt (read-only)`}
          description={t`This prompt instructs the LLM how to evaluate the rendered HTML against the original page. Selection above controls which template is used.`}
          hideModel
          readOnly
        />
      )}

      <StyleguidePreviewDialog
        bookLabel={bookLabel}
        name={previewName}
        open={styleguidePreviewOpen}
        onOpenChange={setStyleguidePreviewOpen}
      />
      <GenerateStyleguideDialog
        bookLabel={bookLabel}
        open={generateDialogOpen}
        onOpenChange={setGenerateDialogOpen}
        onGenerated={(name) => {
          setStyleguide(name)
          markDirty("styleguide")
        }}
      />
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
