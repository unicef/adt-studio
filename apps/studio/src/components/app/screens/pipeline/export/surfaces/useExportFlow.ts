import { useEffect, useState } from "react"
import { useLingui } from "@lingui/react/macro"
import { createPersistentStore } from "@/hooks/create-persistent-store"
import { useExportWatcher, type ExportWatcherValue } from "@/hooks/use-export-watcher"
import { useAllProjectFeatures, type ExportFeatureToggles } from "@/hooks/use-export-features"
import { useCapturedPreviewSettings } from "@/hooks/use-preview-settings-listener"
import { useBook } from "@/hooks/use-books"
import { useBookConfig } from "@/hooks/use-book-config"
import { usePartInfo } from "@/hooks/use-parts"
import { useExportLanguages } from "@/components/pipeline/stages/export/ExportDialog"
import {
  buildExportFormatConfig,
  type ExportFormat,
  type FormatConfig,
} from "@/components/pipeline/stages/export/export-formats"
import { useExportRule, type ExportBlock } from "../useExportRule"

interface LastExport {
  format: ExportFormat
  toggles: ExportFeatureToggles
  languageOrder: string[] | null
  /** The languages the book had when the order was chosen. */
  knownLanguages?: string[]
}

const DEFAULT_TOGGLES: ExportFeatureToggles = {
  glossary: true,
  readAloud: true,
  quizzes: true,
  signLanguage: true,
}

const lastExports = createPersistentStore<Record<string, LastExport>>(
  "adt.export.last",
  {},
  (value): value is Record<string, LastExport> => typeof value === "object" && value !== null && !Array.isArray(value),
)

export interface ExportFlow {
  isPart: boolean
  /** Why only the project archive can be made now. */
  block: ExportBlock | null
  formats: Record<ExportFormat, FormatConfig>
  format: ExportFormat
  setFormat: (format: ExportFormat) => void
  toggles: ExportFeatureToggles
  setToggle: (feature: keyof ExportFeatureToggles, value: boolean) => void
  languageOrder: string[] | null
  setLanguageOrder: (order: string[] | null) => void
  /** Languages the book didn't have at the last export. */
  newLanguages: readonly string[]
  /** False while it isn't known what the book has: exporting then would leave it out without a word. */
  ready: boolean
  loadFailed: boolean
  retryLoad: () => void
  start: (format?: ExportFormat) => void
  watcher: ExportWatcherValue
}

export function useExportFlow(label: string): ExportFlow {
  const { t } = useLingui()
  const watcher = useExportWatcher()
  const { data: partInfo } = usePartInfo(label)
  const isPart = !!partInfo
  const project = useAllProjectFeatures(label)
  const available = project.toggleable
  const book = useBook(label)
  const config = useBookConfig(label)
  const languages = useExportLanguages(label)
  const capturedSettings = useCapturedPreviewSettings(label)
  const [saved, setSaved] = lastExports.use()
  const last = saved[label] ?? null

  const rule = useExportRule(label)
  const [picked, setFormat] = useState<ExportFormat>(last?.format ?? "adt")
  const format = rule.block ? "project" : picked
  const [toggles, setToggles] = useState<ExportFeatureToggles>(last?.toggles ?? DEFAULT_TOGGLES)
  const [chosen, setChosen] = useState<{ order: string[]; known: readonly string[] } | null>(
    last?.languageOrder ? { order: last.languageOrder, known: last.knownLanguages ?? last.languageOrder } : null,
  )
  // A language the book got after the choice was made was never left out by anyone.
  const order = chosen && [...chosen.order, ...languages.filter((lang) => !chosen.known.includes(lang))].filter((lang, index, all) => languages.includes(lang) && all.indexOf(lang) === index)
  const languageOrder = order?.length ? order : null
  const setLanguageOrder = (order: string[] | null) => setChosen(order && { order, known: languages })
  // The project archive is the whole book: nothing is chosen, so nothing has to be known first.
  const needed = [book, config, rule]
  const ready = format === "project" || (project.isReady && needed.every((query) => !query.isPending && !query.isError))
  const loadFailed = !ready && (project.failed || needed.some((query) => query.isError))

  useEffect(() => {
    if (isPart && !last) setFormat("project")
  }, [isPart, last])

  const start = (chosenFormat: ExportFormat = format) => {
    if (!ready || (rule.block && chosenFormat !== "project")) return
    const features =
      chosenFormat === "project"
        ? undefined
        : {
            glossary: toggles.glossary && available.glossary,
            readAloud: toggles.readAloud && available.readAloud,
            quizzes: toggles.quizzes && available.quizzes,
            signLanguage: toggles.signLanguage && available.signLanguage,
            languages: languageOrder ?? undefined,
          }
    watcher.startExport(chosenFormat, features, chosenFormat === "project" ? undefined : capturedSettings)
    setFormat(chosenFormat)
    // The archive has no languages to choose, and may be made before they are known: it keeps what was remembered.
    const remembered = chosenFormat === "project"
      ? { languageOrder: chosen?.order ?? null, knownLanguages: chosen ? [...chosen.known] : last?.knownLanguages }
      : { languageOrder, knownLanguages: languages }
    setSaved((current) => ({ ...current, [label]: { format: chosenFormat, toggles, ...remembered } }))
  }

  return {
    isPart,
    block: rule.block,
    formats: buildExportFormatConfig(t, { isPart }),
    format,
    setFormat,
    toggles,
    setToggle: (feature, value) => setToggles((current) => ({ ...current, [feature]: value })),
    languageOrder,
    setLanguageOrder,
    newLanguages: last?.knownLanguages ? languages.filter((lang) => !last.knownLanguages?.includes(lang)) : [],
    ready,
    loadFailed,
    retryLoad: () => {
      project.retry()
      for (const query of needed) if (query.isError) void query.refetch()
    },
    start,
    watcher,
  }
}
