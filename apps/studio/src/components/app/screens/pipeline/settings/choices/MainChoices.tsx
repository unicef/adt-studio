import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react"
import { useLingui } from "@lingui/react/macro"
import { api } from "@/api/client"
import { useFloatingSave } from "@/components/pipeline/components/floating-save"
import { applyConfigPatch, ConfigDraftContext, readConfigPath, stageConfigPatch, type ConfigDraft } from "@/hooks/config-draft"
import { useBookConfig, useUpdateBookConfig } from "@/hooks/use-book-config"
import { useBook } from "@/hooks/use-books"
import { useActiveConfig } from "@/hooks/use-debug"
import { useRegisterDirtyTabs } from "@/hooks/use-settings-dirty-tabs"
import { useSettingsRemount } from "@/hooks/use-settings-remount"
import { useSourcePdfInfo } from "@/hooks/use-source-pdf-info"
import { isFixedLayoutConfig, normalizeDefaultRenderStrategy } from "@/lib/render-strategy"
import { readFigureExtractionMode } from "@/components/app/screens/pipeline/steps/extract/figureMode"
import { CaptionsLanding } from "@/components/app/screens/pipeline/steps/landing/CaptionsLanding"
import { ExtractLanding } from "@/components/app/screens/pipeline/steps/landing/ExtractLanding"
import { GlossaryLanding } from "@/components/app/screens/pipeline/steps/landing/GlossaryLanding"
import { LanguageLanding } from "@/components/app/screens/pipeline/steps/landing/LanguageLanding"
import { QuizzesLanding } from "@/components/app/screens/pipeline/steps/landing/QuizzesLanding"
import { SectioningLanding } from "@/components/app/screens/pipeline/steps/landing/SectioningLanding"
import { SpeechLanding } from "@/components/app/screens/pipeline/steps/landing/SpeechLanding"
import { StoryboardLanding } from "@/components/app/screens/pipeline/steps/landing/StoryboardLanding"
import { TocLanding } from "@/components/app/screens/pipeline/steps/landing/TocLanding"
import type { StepSettingsSlug } from "../slugs"
import { usePages } from "@/hooks/use-pages"
import { useSettingsDialog } from "../StepSettingsDialog/dialogContext"
import { CHOICE_DEFAULTS, CHOICES_TAB } from "./choiceKeys"
import { useStoryboardDraft } from "./storyboardDrafts"

/** Each step's start page; inside a settings draft it shows only its choices (`StepLandingShell`). */
const START_PAGES: Partial<Record<StepSettingsSlug, ComponentType<{ bookLabel: string }>>> = {
  extract: ExtractLanding,
  sectioning: SectioningLanding,
  storyboard: StoryboardLanding,
  captions: CaptionsLanding,
  quizzes: QuizzesLanding,
  glossary: GlossaryLanding,
  toc: TocLanding,
  translate: LanguageLanding,
  speech: SpeechLanding,
}

type Config = Record<string, unknown>
const NO_CHANGES: Config = {}

/** The value a start page shows for what is saved: some old or empty values read as another one. */
function savedChoice(path: string, book: Config, merged: Config, slug: StepSettingsSlug, pageCount: number): unknown {
  if (path === "figure_extraction_mode") return readFigureExtractionMode(book)
  if (path === "vector_text_grouping") return readFigureExtractionMode(book) !== "off"
  if (path === "default_render_strategy") {
    const saved = merged.default_render_strategy
    return normalizeDefaultRenderStrategy(typeof saved === "string" ? saved : "", (merged.render_strategies ?? {}) as Parameters<typeof normalizeDefaultRenderStrategy>[1])
  }
  const saved = readConfigPath(slug === "extract" ? book : merged, path)
  if (path === "page_sectioning.mode") return saved === "page" ? "page" : "dynamic"
  if (path === "end_page") return saved ?? pageCount
  return saved ?? CHOICE_DEFAULTS[path]
}

/**
 * The "Main choices" tab: the step's start page controls over a draft of the book's settings. It saves after the other
 * tab, and on top of the settings as they are then: that tab writes the whole config from the copy it opened with.
 */
export function MainChoices({ label, slug }: { label: string; slug: StepSettingsSlug }) {
  const { t } = useLingui()
  const { data: bookConfig } = useBookConfig(label)
  const { data: activeConfig } = useActiveConfig(label)
  const { data: pdf } = useSourcePdfInfo(slug === "extract" ? label : "")
  const { data: bookInfo } = useBook(label)
  const updateConfig = useUpdateBookConfig()
  const remount = useSettingsRemount()
  const [patch, setPatch] = useState<Config>(NO_CHANGES)
  const [saving, setSaving] = useState(false)
  const book = bookConfig?.config
  const merged = activeConfig?.merged
  const pageCount = pdf?.pageCount ?? bookInfo?.pageCount ?? 1

  const savedValue = useCallback((path: string) => savedChoice(path, book ?? {}, merged ?? {}, slug, pageCount), [book, merged, slug, pageCount])
  const savedRef = useRef(savedValue)
  savedRef.current = savedValue
  const bookRef = useRef(book)
  bookRef.current = book
  const stage = useCallback((incoming: Config) => setPatch((current) => stageConfigPatch(current, incoming, savedRef.current, bookRef.current)), [])
  const draft = useMemo<ConfigDraft>(() => ({ label, patch, stage, savedValue }), [label, patch, stage, savedValue])

  const setUnsavedLayout = useSettingsDialog()?.setUnsavedLayout
  const layout = typeof patch.default_render_strategy === "string" ? patch.default_render_strategy : null
  useEffect(() => {
    setUnsavedLayout?.(layout)
    return () => setUnsavedLayout?.(null)
  }, [setUnsavedLayout, layout])

  const dirty = Object.keys(patch).length > 0
  const save = async () => {
    const sent = patch
    setSaving(true)
    try {
      const { config } = await api.getBookConfig(label)
      await updateConfig.mutateAsync({ label, config: applyConfigPatch(config, sent) })
      acknowledge(sent)
    } finally {
      setSaving(false)
    }
  }

  const acknowledge = (sent: Config) => setPatch((current) => (current === sent ? NO_CHANGES : stageConfigPatch(NO_CHANGES, current, savedRef.current, bookRef.current)))
  useStoryboardDraft("choices", slug === "storyboard" ? { patch, acknowledge } : undefined)
  // Develop's rule: pages built for one layout can't stay under the other, so the two are saved and built together.
  const { data: pages } = usePages(slug === "storyboard" ? label : "")
  const switchesLayout = slug === "storyboard" && dirty && !!pages?.some((page) => page.hasRendering) && isFixedLayoutConfig(merged, patch) !== isFixedLayoutConfig(merged)

  useRegisterDirtyTabs(`choices:${slug}`, slug, dirty ? [CHOICES_TAB] : [])
  useFloatingSave({ id: `choices:${slug}`, dirty, saving, onSave: save, onSaveStay: save, onDiscard: remount, bar: false, last: true, saveNeedsRunReason: switchesLayout ? t`To change this book’s layout, use Save & Re-run.` : undefined })

  const StartPage = START_PAGES[slug]
  if (!StartPage || !bookConfig || !activeConfig) return null
  return (
    <ConfigDraftContext.Provider value={draft}>
      <StartPage bookLabel={label} />
    </ConfigDraftContext.Provider>
  )
}
