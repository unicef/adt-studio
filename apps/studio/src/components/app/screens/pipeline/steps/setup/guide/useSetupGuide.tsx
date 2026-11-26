import { useCallback, useMemo, type ReactNode } from "react"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { useBookConfig } from "@/hooks/use-book-config"
import { useSourcePdfInfo } from "@/hooks/use-source-pdf-info"
import { useVariant } from "@/components/app/lab/variants"
import { useSectioningRun } from "@/components/app/screens/pipeline/runs/useSectioningRun"
import { usePipelineNavigation } from "@/components/app/screens/pipeline/shared/usePipelineNavigation"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import type { SetupChecks } from "../buildSetupChecks"
import { SETUP_QUIET, SetupStatusRow } from "../SetupStatusRow"
import { HowToSplitStep } from "./HowToSplitStep"
import { StepsRail, type GuideStepState } from "./StepsRail"
import { SummaryStep } from "./SummaryStep"
import { GUIDE_STEPS, defaultStep, isGuideStep, type GuideStepKey } from "./steps"

export interface SetupGuide {
  /** Lab `setupux` is "b" on this screen. */
  active: boolean
  step: GuideStepKey
  /** The lens of concept A this step shows (`null` for How to split and the summary). */
  lens: string | null
  title: string
  /** "2 of 7 steps done", for the header's count slot. */
  progress: ReactNode
  sideRail: ReactNode
  statusLine: ReactNode
  /** The 40 px question row (toolbar left); `sub` is the step's facts, `action` its one action (toolbar right). */
  question: (sub?: ReactNode) => ReactNode
  /** Replaces list and pane on steps 5 and 7. */
  body: ReactNode | undefined
  go: (key: GuideStepKey) => void
}

/**
 * The Setup guide of lab `setupux` b (extract-sectioning design §4): Extract and Sectioning as one job of seven
 * steps, one question at a time. The step lives in `?step=`; steps 1–4 are on `/extract`, 5–7 on `/sectioning`.
 * Concept A's lists and decisions are reused for steps 1–4 and 6 (each stage's setup screen picks the lens from
 * `lens`); this hook adds the steps rail, the guide status row (Back · Skip for now · Next), the question row and
 * the bodies of steps 5 and 7. `Next` never waits for the checks.
 */
export function useSetupGuide({
  label,
  slug,
  hex,
  pages,
  checks,
  sectioned,
  storyboardBuilt,
}: {
  label: string
  slug: "extract" | "sectioning"
  hex: string
  pages: readonly PipelinePage[]
  checks: SetupChecks | null
  sectioned: boolean
  storyboardBuilt: boolean
}): SetupGuide {
  const { t, i18n } = useLingui()
  const active = useVariant("setupux") === "b"
  const search = useSearch({ strict: false }) as { step?: unknown }
  const navigate = useNavigate()
  const nav = usePipelineNavigation(label)
  const run = useSectioningRun(label)
  const { data: pdf } = useSourcePdfInfo(label)
  const { data: bookConfig } = useBookConfig(label)
  const requested = isGuideStep(search.step) ? search.step : null
  const owner = requested ? GUIDE_STEPS.find((entry) => entry.key === requested)?.slug : null
  const step: GuideStepKey = requested && owner === slug ? requested : defaultStep(slug, sectioned)
  const def = GUIDE_STEPS.find((entry) => entry.key === step) ?? GUIDE_STEPS[0]
  const index = GUIDE_STEPS.indexOf(def)

  const go = useCallback(
    (key: GuideStepKey) => {
      const target = GUIDE_STEPS.find((entry) => entry.key === key)
      if (!target) return
      void navigate({ to: "/pipeline/$label/$step", params: { label, step: target.slug }, search: { step: key }, replace: target.slug === slug })
    },
    [navigate, label, slug],
  )

  const config = (bookConfig?.config ?? {}) as Record<string, unknown>
  const pdfPages = pdf?.pageCount ?? 0
  const start = config.start_page != null ? Number(config.start_page) : 1
  const end = Math.min(pdfPages || Number.MAX_SAFE_INTEGER, config.end_page != null ? Number(config.end_page) : pdfPages)
  const parts = pages.reduce((sum, page) => sum + page.sectionCount, 0)
  const splitMode = ((config.page_sectioning ?? {}) as Record<string, unknown>).mode === "page" ? "page" : "dynamic"

  const steps = useMemo<GuideStepState[]>(() => {
    const lens = (key: "spreads" | "pictures" | "text" | "parts") => checks?.byLens[key] ?? { open: 0, total: 0 }
    const checkStep = (key: "spreads" | "pictures" | "text", none: string): GuideStepState => {
      if (key === "pictures" && checks?.picturesPending) return { key, status: "todo", fact: t`Checking…` }
      const { open, total } = lens(key)
      if (open > 0) return { key, status: "open", fact: t`${plural(open, { one: "# to check", other: "# to check" })}` }
      return { key, status: "done", fact: total > 0 ? t`Checked` : none }
    }
    const partsLens = lens("parts")
    return [
      { key: "pages", status: "done", fact: pdfPages > 0 ? t`PDF pages ${start}–${end} of ${pdfPages}` : t`${plural(pages.length, { one: "# page", other: "# pages" })}` },
      checkStep("spreads", t`None found`),
      checkStep("pictures", t`None to check`),
      checkStep("text", t`Every page has text`),
      { key: "split", status: sectioned ? "done" : "todo", fact: sectioned ? (splitMode === "page" ? t`One part per page` : t`AI split busy pages`) : t`Not done yet` },
      !sectioned
        ? { key: "parts", status: "todo", fact: t`Not done yet` }
        : partsLens.open > 0
          ? { key: "parts", status: "open", fact: t`${plural(partsLens.open, { one: "# to check", other: "# to check" })}` }
          : { key: "parts", status: "done", fact: t`${plural(parts, { one: "# part", other: "# parts" })}` },
      { key: "summary", status: storyboardBuilt ? "done" : "todo", fact: storyboardBuilt ? t`Storyboard built` : t`Not done yet` },
    ]
  }, [checks, pdfPages, start, end, pages.length, sectioned, splitMode, parts, storyboardBuilt, t])

  const doneCount = steps.filter((entry) => entry.status === "done").length
  const nextDef = GUIDE_STEPS[index + 1]
  const prevDef = GUIDE_STEPS[index - 1]
  const lensCounts = def.lens && def.lens !== "pages" ? checks?.byLens[def.lens] : null
  const decided = lensCounts && lensCounts.total > 0 ? t`${lensCounts.total - lensCounts.open} of ${lensCounts.total} decided` : null
  const stepName = i18n._(def.name)
  const nextLabels = GUIDE_STEPS.slice(1).map((entry) => t`Next: ${i18n._(entry.name)}`)
  const labels = [...nextLabels, t`Split into parts`, t`Next: Storyboard`]
  const primary =
    step === "split"
      ? { label: t`Split into parts`, onClick: run.run, disabled: !run.canRun || run.isRunning, labels }
      : step === "summary"
        ? { label: t`Next: Storyboard`, onClick: nav.openWorkspace, labels }
        : nextDef
          ? { label: t`Next: ${i18n._(nextDef.name)}`, onClick: () => go(nextDef.key), labels }
          : null
  const status = steps[index]

  const statusLine = (
    <SetupStatusRow
      tone={status.status === "open" ? "amber" : "done"}
      hex={hex}
      badge={
        <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full font-mono text-[11.5px] font-bold text-white" style={{ background: hex }}>
          {index + 1}
        </span>
      }
      fact={
        <>
          {t`Step ${index + 1} of ${GUIDE_STEPS.length}`} · {stepName}
          {decided ? ` · ${decided}` : ""}
        </>
      }
      quiet={
        <>
          <button type="button" className={SETUP_QUIET} disabled={!prevDef} onClick={() => prevDef && go(prevDef.key)}>
            {t`Back`}
          </button>
          {status.status === "open" && nextDef && (
            <button type="button" className={SETUP_QUIET} onClick={() => go(nextDef.key)}>
              {t`Skip for now`}
            </button>
          )}
        </>
      }
      primary={primary}
    />
  )

  const questions: Record<GuideStepKey, string> = {
    pages: t`Are these the right pages?`,
    spreads: t`Does a picture run across two pages?`,
    pictures:
      (checks?.byLens.pictures.open ?? 0) > 0
        ? t`${plural(checks?.byLens.pictures.open ?? 0, { one: "Should this picture be in the book?", other: "Should these # pictures be in the book?" })}`
        : t`Are the left-out pictures right to leave out?`,
    text: t`Is the text of these pages right?`,
    split: t`How should the book be split into parts?`,
    parts: t`Should these pages be in the book?`,
    summary: t`The book is ready to lay out.`,
  }
  const question = (sub?: ReactNode) => (
    <p className="flex min-w-0 items-baseline gap-2 truncate">
      <span className="shrink-0 text-[14px] font-semibold text-foreground">{questions[step]}</span>
      {sub && <span className="min-w-0 truncate text-[12.5px] text-muted-foreground">{sub}</span>}
    </p>
  )

  const body =
    step === "split" ? (
      <HowToSplitStep label={label} pages={pages} hex={hex} locked={run.isRunning} />
    ) : step === "summary" ? (
      <SummaryStep steps={steps} onOpen={go} />
    ) : undefined

  return {
    active,
    step,
    lens: def.lens,
    title: t`Set up the book`,
    progress: t`${doneCount} of ${GUIDE_STEPS.length} steps done`,
    sideRail: <StepsRail steps={steps} current={step} onOpen={go} hex={hex} />,
    statusLine,
    question,
    body,
    go,
  }
}
