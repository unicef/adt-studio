import { useState, useEffect } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useBookConfig, useUpdateBookConfig } from "@/hooks/use-book-config"
import { useActiveConfig } from "@/hooks/use-debug"
import { savePromptDraft, toPromptDraft, type PromptDraft } from "@/components/pipeline/components/PromptViewer"
import type { PromptViewerProps } from "@/components/pipeline/components/PromptViewer/types"
import { InstructionPill, InstructionView } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/InstructionView"
import { useStageSettingsBar } from "@/hooks/use-stage-settings-bar"
import { useDirtyTabTracker } from "@/hooks/use-settings-dirty-tabs"
import { useStepConfig } from "@/hooks/use-step-config"
import { normalizeLocale } from "@/lib/languages"
import { useLingui } from "@lingui/react/macro"
import { ExtractOptions, type ExtractOptionValues } from "./settings/ExtractOptions"
import { useExtractRerun } from "./use-extract-rerun"

const PROMPT_TABS = [
  "metadata-prompt",
  "meaningfulness-prompt",
  "cropping-prompt",
  "segmentation-prompt",
]

interface ExtractInstruction {
  tab: string
  promptName: string
  label: string
  help: string
  draft: PromptDraft | null
  setDraft: (draft: PromptDraft | null) => void
  step: ReturnType<typeof useStepConfig>
  /** Set while this part of Extract runs: the instruction is read as it requests it. */
  task: PromptViewerProps["task"]
}

export function ExtractSettings({ bookLabel, tab = "general" }: { bookLabel: string; headerTarget?: HTMLDivElement | null; tab?: string }) {
  const { t } = useLingui()
  const { data: bookConfigData } = useBookConfig(bookLabel)
  const { data: activeConfigData } = useActiveConfig(bookLabel)
  const updateConfig = useUpdateBookConfig()
  const queryClient = useQueryClient()

  // Form state
  const [editingLanguage, setEditingLanguage] = useState("")
  const [minSide, setMinSide] = useState("")
  const [maxSide, setMaxSide] = useState("")
  const [minStddev, setMinStddev] = useState("")
  const [meaningfulness, setMeaningfulness] = useState(true)
  const [cropping, setCropping] = useState(false)
  const [segmentation, setSegmentation] = useState(false)
  const [segmentationMinSide, setSegmentationMinSide] = useState("")
  const [metadataPromptDraft, setMetadataPromptDraft] = useState<PromptDraft | null>(null)
  const [meaningfulnessPromptDraft, setMeaningfulnessPromptDraft] = useState<PromptDraft | null>(null)
  const [croppingPromptDraft, setCroppingPromptDraft] = useState<PromptDraft | null>(null)
  const [segmentationPromptDraft, setSegmentationPromptDraft] = useState<PromptDraft | null>(null)

  // Track which field groups the user has actually touched
  const { markedTabs, markTab, resetMarkedTabs } = useDirtyTabTracker()
  const [dirty, setDirty] = useState<Record<string, boolean>>({})
  const markDirty = (field: string) => {
    setDirty((prev) => ({ ...prev, [field]: true }))
    markTab(tab)
  }

  const merged = activeConfigData?.merged as Record<string, unknown> | undefined
  const metadata = useStepConfig(merged, "metadata", markDirty)
  // Metadata always runs (buildMetadataConfig), so its prompt is read as the
  // step requests it once the model field holds the book's saved model. The
  // fields adopt the loaded config in useStepConfig's effects, one render after
  // the config arrives; this effect runs in the same commit, so both land in
  // the same render. Until then the viewer keeps its model-field read.
  // Segmentation's read waits for the same render.
  const [stepFieldsLoaded, setStepFieldsLoaded] = useState(false)
  useEffect(() => { if (merged !== undefined) setStepFieldsLoaded(true) }, [merged])
  const imageMeaningfulness = useStepConfig(merged, "image_meaningfulness", markDirty)
  // Meaningfulness runs unless the saved config turns it off
  // (buildMeaningfulnessConfig). Until that config has loaded, and when it is
  // off, the viewer keeps its model-field read and Save.
  const meaningfulnessRuns = merged !== undefined && (merged.image_filters as { meaningfulness?: unknown } | undefined)?.meaningfulness !== false
  const imageCropping = useStepConfig(merged, "image_cropping", markDirty)
  // Cropping runs only when the saved config enables it (buildCroppingConfig).
  // Then its prompt is read as the step requests it, at its effective model;
  // otherwise nothing runs and the viewer keeps its model-field read and Save.
  const croppingRuns = (merged?.image_filters as { cropping?: unknown } | undefined)?.cropping === true
  const imageSegmentation = useStepConfig(merged, "image_segmentation", markDirty)
  // Segmentation runs only when the saved config enables it
  // (buildSegmentationConfig). Then, once its model field holds the saved
  // model, its prompt is read as the step requests it; otherwise nothing runs
  // and the viewer keeps its model-field read and Save.
  const segmentationRuns = stepFieldsLoaded && (merged?.image_filters as { segmentation?: unknown } | undefined)?.segmentation === true

  // Load config into form state
  useEffect(() => {
    if (!bookConfigData) return
    const c = bookConfigData.config
    if (c.editing_language) setEditingLanguage(normalizeLocale(String(c.editing_language)))
  }, [bookConfigData])

  // Load image filters, and segmentation min_side from active (merged) config
  useEffect(() => {
    if (!activeConfigData) return
    const m = activeConfigData.merged as Record<string, unknown>
    if (m.image_filters && typeof m.image_filters === "object") {
      const filters = m.image_filters as Record<string, unknown>
      if (filters.min_side != null) setMinSide(String(filters.min_side))
      if (filters.max_side != null) setMaxSide(String(filters.max_side))
      if (filters.min_stddev != null) setMinStddev(String(filters.min_stddev))
      if (filters.meaningfulness != null) setMeaningfulness(filters.meaningfulness !== false)
      if (filters.cropping != null) setCropping(filters.cropping === true)
      if (filters.segmentation != null) setSegmentation(filters.segmentation === true)
    }
    if (m.image_segmentation && typeof m.image_segmentation === "object") {
      const is = m.image_segmentation as Record<string, unknown>
      if (is.min_side != null) setSegmentationMinSide(String(is.min_side))
    }
  }, [activeConfigData])

  // Helper: only write a field if the user changed it or the book config already had it
  const shouldWrite = (field: string) =>
    dirty[field] || (bookConfigData?.config && field in bookConfigData.config)

  const buildOverrides = () => {
    const overrides: Record<string, unknown> = {}

    // Preserve all existing book config keys we don't manage
    if (bookConfigData?.config) {
      Object.assign(overrides, bookConfigData.config)
    }

    // Only write managed fields if touched or already in book config
    if (shouldWrite("editing_language") || editingLanguage.trim()) {
      const normalized = normalizeLocale(editingLanguage.trim())
      overrides.editing_language = normalized || undefined
    }
    if (shouldWrite("image_filters")) {
      const filters: Record<string, unknown> = {}
      if (minSide) filters.min_side = Number(minSide)
      if (maxSide) filters.max_side = Number(maxSide)
      if (minStddev) filters.min_stddev = Number(minStddev)
      filters.meaningfulness = meaningfulness
      filters.cropping = cropping
      filters.segmentation = segmentation
      overrides.image_filters = filters
    }
    if (shouldWrite("metadata")) {
      const existing = (bookConfigData?.config?.metadata ?? {}) as Record<string, unknown>
      overrides.metadata = { ...existing, ...metadata.configOverrides }
    }
    if (shouldWrite("image_meaningfulness")) {
      const existing = (bookConfigData?.config?.image_meaningfulness ?? {}) as Record<string, unknown>
      overrides.image_meaningfulness = { ...existing, ...imageMeaningfulness.configOverrides }
    }
    if (shouldWrite("image_cropping")) {
      const existing = (bookConfigData?.config?.image_cropping ?? {}) as Record<string, unknown>
      overrides.image_cropping = { ...existing, ...imageCropping.configOverrides }
    }
    if (shouldWrite("image_segmentation")) {
      const existing = (bookConfigData?.config?.image_segmentation ?? {}) as Record<string, unknown>
      overrides.image_segmentation = {
        ...existing,
        ...imageSegmentation.configOverrides,
        min_side: segmentationMinSide.trim() ? Number(segmentationMinSide) : undefined,
      }
    }

    return overrides
  }

  const save = async () => {
    // Save any edited prompts first
    const promptSaves: Promise<unknown>[] = []
    if (metadataPromptDraft != null) {
      promptSaves.push(savePromptDraft(queryClient, "metadata_extraction", bookLabel, metadataPromptDraft))
    }
    if (meaningfulnessPromptDraft != null) {
      promptSaves.push(savePromptDraft(queryClient, "image_meaningfulness", bookLabel, meaningfulnessPromptDraft))
    }
    if (croppingPromptDraft != null) {
      promptSaves.push(savePromptDraft(queryClient, "image_cropping", bookLabel, croppingPromptDraft))
    }
    if (segmentationPromptDraft != null) {
      promptSaves.push(savePromptDraft(queryClient, "image_segmentation", bookLabel, segmentationPromptDraft))
    }
    if (promptSaves.length > 0) await Promise.all(promptSaves)

    await updateConfig.mutateAsync({ label: bookLabel, config: buildOverrides() })
    setDirty({})
    setMetadataPromptDraft(null)
    setMeaningfulnessPromptDraft(null)
    setCroppingPromptDraft(null)
    setSegmentationPromptDraft(null)
    resetMarkedTabs()
  }

  const dirtyTabs = [
    ...markedTabs,
    ...(metadataPromptDraft != null ? ["metadata-prompt"] : []),
    ...(meaningfulnessPromptDraft != null ? ["meaningfulness-prompt"] : []),
    ...(croppingPromptDraft != null ? ["cropping-prompt"] : []),
    ...(segmentationPromptDraft != null ? ["segmentation-prompt"] : []),
  ].filter((tabKey, i, all) => all.indexOf(tabKey) === i)

  // A book that already has an extraction runs Extract again only as
  // step-status offers (SPEC-0003 RAC-21–24). Save always works on its own, so
  // settings can be saved on a book that cannot, or should not, re-run now.
  const extractRerun = useExtractRerun(bookLabel)
  useStageSettingsBar({
    stage: "extract",
    bookLabel,
    dirty: dirtyTabs.length > 0,
    dirtyTabs,
    saving: updateConfig.isPending,
    save,
    showSaveOnly: tab === "general" || PROMPT_TABS.includes(tab),
    rerun: extractRerun.action || extractRerun.blocked
      ? { start: extractRerun.startSaved, admit: extractRerun.admit, disabledReason: extractRerun.blockedReason, manual: extractRerun.saveAction === "replace", label: extractRerun.saveLabel }
      : undefined,
  })

  const values: ExtractOptionValues = {
    minSide,
    maxSide,
    minStddev,
    meaningfulness,
    cropping,
    segmentation,
    segmentationMinSide,
    editingLanguage,
  }

  const setOption = (patch: Partial<ExtractOptionValues>) => {
    if (patch.editingLanguage !== undefined) {
      setEditingLanguage(patch.editingLanguage)
      markDirty("editing_language")
    }
    if (patch.segmentationMinSide !== undefined) {
      setSegmentationMinSide(patch.segmentationMinSide)
      markDirty("image_segmentation")
    }
    let filters = false
    if (patch.minSide !== undefined) { setMinSide(patch.minSide); filters = true }
    if (patch.maxSide !== undefined) { setMaxSide(patch.maxSide); filters = true }
    if (patch.minStddev !== undefined) { setMinStddev(patch.minStddev); filters = true }
    if (patch.meaningfulness !== undefined) { setMeaningfulness(patch.meaningfulness); filters = true }
    if (patch.cropping !== undefined) { setCropping(patch.cropping); filters = true }
    if (patch.segmentation !== undefined) { setSegmentation(patch.segmentation); filters = true }
    if (filters) markDirty("image_filters")
  }

  const instructions: ExtractInstruction[] = [
    {
      tab: "metadata-prompt",
      promptName: "metadata_extraction",
      label: t`Book details`,
      help: t`Reads the title, authors, publisher and language.`,
      draft: metadataPromptDraft,
      setDraft: setMetadataPromptDraft,
      step: metadata,
      task: stepFieldsLoaded ? "metadata" : undefined,
    },
    {
      tab: "meaningfulness-prompt",
      promptName: "image_meaningfulness",
      label: t`Decorative pictures`,
      help: t`Decides which pictures teach something.`,
      draft: meaningfulnessPromptDraft,
      setDraft: setMeaningfulnessPromptDraft,
      step: imageMeaningfulness,
      task: meaningfulnessRuns ? "image_meaningfulness" : undefined,
    },
    {
      tab: "cropping-prompt",
      promptName: "image_cropping",
      label: t`Picture trimming`,
      help: t`Finds the edges to crop around each picture.`,
      draft: croppingPromptDraft,
      setDraft: setCroppingPromptDraft,
      step: imageCropping,
      task: croppingRuns ? "image_cropping" : undefined,
    },
    {
      tab: "segmentation-prompt",
      promptName: "image_segmentation",
      label: t`Picture splitting`,
      help: t`Finds images that hold more than one picture.`,
      draft: segmentationPromptDraft,
      setDraft: setSegmentationPromptDraft,
      step: imageSegmentation,
      task: segmentationRuns ? "image_segmentation" : undefined,
    },
  ]

  const instruction = instructions.find((entry) => entry.tab === tab)
  if (instruction) {
    return (
      <>
      {extractRerun.dialog}
      <InstructionView
        key={instruction.tab}
        name={instruction.label}
        promptName={instruction.promptName}
        bookLabel={bookLabel}
        title={instruction.label}
        description={instruction.help}
        draft={instruction.draft}
        task={instruction.task}
        model={instruction.step.model}
        onModelChange={instruction.step.onModelChange}
        maxRetries={instruction.step.maxRetries}
        onMaxRetriesChange={instruction.step.onMaxRetriesChange}
        onContentChange={(content, modelId) => instruction.setDraft(toPromptDraft(content, modelId))}
      />
      </>
    )
  }

  return (
    <>
    {extractRerun.dialog}
    <ExtractOptions
      values={values}
      onChange={setOption}
      instructions={instructions.map((entry) => ({
        tab: entry.tab,
        label: entry.label,
        help: entry.help,
        pill: (
          <InstructionPill
            promptName={entry.promptName}
            bookLabel={bookLabel}
            model={entry.step.model}
            draft={entry.draft}
            task={entry.task}
          />
        ),
      }))}
    />
    </>
  )
}
