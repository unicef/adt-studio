import type { OutputDisclosureOptions } from "@adt/types"
import { useAllProjectFeatures, type ExportFeatureToggles } from "@/hooks/use-export-features"
import { useExportLanguages } from "@/components/pipeline/stages/export/ExportDialog"
import type { ExportFlow } from "../useExportFlow"

export type FeatureKey = keyof Omit<ExportFeatureToggles, "languages">

export interface FeatureOption {
  key: FeatureKey
  slug: "glossary" | "speech" | "quizzes" | "sign-language"
  on: boolean
  large: boolean
}

export interface ReadinessItem {
  slug: "captions" | "toc" | "easy-read" | "sign-language"
  done: boolean
}

export interface ExportOptions {
  isProject: boolean
  features: FeatureOption[]
  languages: {
    all: string[]
    included: string[]
    excluded: string[]
    opensIn: string | null
    bookLanguage: string | null
    customized: boolean
  }
  readiness: ReadinessItem[]
  /** Everything the steps can make, and whether they have. `known` once it is loaded. */
  generated: { items: { slug: FeatureOption["slug"] | ReadinessItem["slug"]; done: boolean }[]; known: boolean; failed: boolean }
  /** What this export would ask for, as the server reads it to say what is out of date in it. */
  disclosure: OutputDisclosureOptions
  setFeature: (key: FeatureKey, on: boolean) => void
  includeLanguage: (lang: string, include: boolean) => void
  moveLanguage: (lang: string, to: number) => void
  resetLanguages: () => void
}

const ARCHIVE_ORDER: ReadinessItem["slug"][] = ["sign-language", "captions", "toc", "easy-read"]

export function useExportOptions(flow: ExportFlow, label: string): ExportOptions {
  const project = useAllProjectFeatures(label)
  const all = useExportLanguages(label)
  const included = (flow.languageOrder ?? all).filter((lang) => all.includes(lang))
  const excluded = all.filter((lang) => !included.includes(lang))
  const bookLanguage = all[0] ?? null
  const opensIn = bookLanguage && included.includes(bookLanguage) ? bookLanguage : (included[0] ?? null)
  const customized = included.length !== all.length || included.some((lang, index) => lang !== all[index])

  const features: FeatureOption[] = (
    [
      { key: "glossary", slug: "glossary", large: false },
      { key: "readAloud", slug: "speech", large: true },
      { key: "quizzes", slug: "quizzes", large: false },
      { key: "signLanguage", slug: "sign-language", large: true },
    ] as const
  )
    .filter((feature) => project.toggleable[feature.key])
    .map((feature) => ({ ...feature, on: flow.toggles[feature.key] }))

  const readiness: ReadinessItem[] = [
    { slug: "captions", done: project.present.captions },
    { slug: "toc", done: project.present.toc },
    { slug: "easy-read", done: project.present.easyRead },
    { slug: "sign-language", done: project.toggleable.signLanguage },
  ]

  const setOrder = (next: string[]) => {
    const same = next.length === all.length && next.every((lang, index) => lang === all[index])
    flow.setLanguageOrder(same ? null : next)
  }

  return {
    isProject: flow.format === "project",
    features,
    languages: { all, included, excluded, opensIn, bookLanguage, customized },
    readiness,
    generated: {
      items: [
        { slug: "glossary", done: project.toggleable.glossary },
        { slug: "speech", done: project.toggleable.readAloud },
        { slug: "quizzes", done: project.toggleable.quizzes },
        ...[...readiness].sort((a, b) => ARCHIVE_ORDER.indexOf(a.slug) - ARCHIVE_ORDER.indexOf(b.slug)),
      ],
      known: project.isReady,
      failed: project.failed,
    },
    disclosure: {
      glossary: flow.toggles.glossary && project.toggleable.glossary,
      quizzes: flow.toggles.quizzes && project.toggleable.quizzes,
      readAloud: flow.toggles.readAloud && project.toggleable.readAloud,
      languages: flow.languageOrder ?? undefined,
    },
    setFeature: (key, on) => flow.setToggle(key, on),
    includeLanguage: (lang, include) => {
      if (include) setOrder([...included, lang])
      else if (included.length > 1) setOrder(included.filter((item) => item !== lang))
    },
    moveLanguage: (lang, to) => {
      const from = included.indexOf(lang)
      if (from < 0) return
      const target = Math.max(0, Math.min(included.length - 1, to))
      if (target === from) return
      const next = [...included]
      next.splice(from, 1)
      next.splice(target, 0, lang)
      setOrder(next)
    },
    resetLanguages: () => flow.setLanguageOrder(null),
  }
}
