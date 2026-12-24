import type { CSSProperties, ReactNode } from "react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import type { StageName } from "@adt/types"
import { CascadeResetDialog } from "@/components/pipeline/components/CascadeResetDialog"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { STAGES } from "@/components/pipeline/stage-config"
import { readableFill } from "@/components/app/screens/pipeline/shared/readableFill"
import { useGlossary } from "@/hooks/use-glossary"
import { usePages } from "@/hooks/use-pages"
import { useQuizzes } from "@/hooks/use-quizzes"
import { useToc } from "@/hooks/use-toc"
import type { StageRerunWarning } from "@/components/app/screens/pipeline/runs/useStageRerun"
import { isCustomActivity } from "@/components/app/screens/pipeline/canvas/editing/sectioningDraft"
import type { StepSettingsSlug } from "../slugs"
import { FILLED } from "../filled"

/** The same fill as the run button of the window under the question, which can't pass it down: the question is drawn outside it. */
const fillOf = (slug: StepSettingsSlug) => ({ "--sd-fill": readableFill(STAGES.find((stage) => stage.slug === slug)?.hex ?? "#4b5563") }) as CSSProperties

interface RunFacts {
  /** What the run does, in one sentence. */
  does: string
  /** What it writes over, with how many there are now. */
  replaces?: { name: string; count: number }
  /** What stays. */
  keeps?: string
  /** What the run breaks: said in red, with the real number. */
  breaks?: { name: string; count: number; how: string }
}

/** What a run of this step does to the book as it is now. Read only while the question is open. */
function useRunFacts(label: string, slug: StepSettingsSlug, open: boolean): RunFacts {
  const { t } = useLingui()
  const of = (step: StepSettingsSlug) => (open && slug === step ? label : "")
  const { data: glossary } = useGlossary(of("glossary"))
  const { data: quizzes } = useQuizzes(of("quizzes"))
  const { data: toc } = useToc(of("toc"))
  const { data: pages } = usePages(label)

  switch (slug) {
    case "glossary": {
      const found = glossary?.items.filter((item) => item.source !== "manual" && !item.pruned).length
      const version = glossary?.version
      return {
        does: t`The AI finds the words again with your choices.`,
        replaces: found ? { name: t`Words the AI found, with their meanings`, count: found } : undefined,
        keeps: version
          ? t`Words you added, edited or removed stay as you left them. Today's list stays in the version list as v${version}.`
          : t`Words you added, edited or removed stay as you left them.`,
      }
    }
    case "storyboard": {
      const built = pages?.filter((page) => page.hasRendering).length
      // As the page rebuild, which refuses these: the sections don't hold a custom activity's script.
      const custom = (pages ?? []).filter((page) => page.hasRendering).flatMap((page) => page.sections).filter((section) => isCustomActivity(section.sectionType)).length
      return {
        does: t`Every page is built again from its sections with your choices.`,
        replaces: built ? { name: t`Built pages`, count: built } : undefined,
        keeps: t`This replaces changes made on the pages by hand. The versions you have now stay in each page's version list.`,
        breaks: custom
          ? { name: t`Custom activities`, count: custom, how: t`A new build removes their script. To keep one, go back to its page's earlier version after the run.` }
          : undefined,
      }
    }
    case "quizzes": {
      const written = quizzes?.quizzes?.quizzes.filter((quiz) => quiz.source === "ai").length
      return {
        does: t`The AI writes the quizzes again with your choices.`,
        replaces: written ? { name: t`Quizzes the AI wrote`, count: written } : undefined,
        keeps: t`Quizzes you wrote or edited stay as you left them.`,
      }
    }
    case "toc": {
      const entries = toc?.entries.length
      return {
        does: t`The table of contents is made again with your choices.`,
        replaces: entries ? { name: t`Entries in the list`, count: entries } : undefined,
        keeps: t`Today's list stays in the version list.`,
      }
    }
    case "sectioning": {
      const split = pages?.filter((page) => page.sectionCount > 0).length
      return {
        does: t`The pages are split into sections again with your choices.`,
        replaces: split ? { name: t`Pages with sections`, count: split } : undefined,
        keeps: t`The versions you have now stay in each page's version list.`,
      }
    }
    case "captions":
      return { does: t`The AI describes the pictures whose description is missing or out of date.`, keeps: t`Descriptions you wrote or edited stay as you left them.` }
    case "easy-read":
      return { does: t`The AI writes the simpler text that is missing or out of date.`, keeps: t`Texts you wrote or edited stay as you left them.` }
    case "translate":
      return { does: t`The AI translates the texts whose translation is missing or out of date.`, keeps: t`Translations you wrote or edited stay as you left them.` }
    case "speech":
      return { does: t`Audio is made for the texts whose clip is missing or out of date.`, keeps: t`Clips that match their text stay as they are.` }
    default:
      return { does: t`Review the affected stages after this change.` }
  }
}

/**
 * The one question before Settings runs a step again: what is replaced, what stays, which steps may need attention, and
 * anything the step warns about before a run.
 */
export function RerunQuestion({
  label,
  slug,
  open,
  saves,
  busy,
  error,
  downstream,
  warning,
  onConfirm,
  onCancel,
}: {
  label: string
  slug: StepSettingsSlug
  open: boolean
  /** There are changes, saved when the run is confirmed. */
  saves: boolean
  busy: boolean
  /** Why the changes weren't saved. */
  error: string | null
  downstream: StageName[]
  warning: StageRerunWarning | null
  onConfirm: () => void
  onCancel: () => void
}) {
  const { t } = useLingui()
  const name = getStageLabelI18n(slug)
  const facts = useRunFacts(label, slug, open)

  return (
    <CascadeResetDialog
      open={open}
      onOpenChange={(next) => !next && !busy && onCancel()}
      affectedStages={downstream}
      compactStages
      headerStageSlug={slug}
      title={<Trans>Re-run {name}?</Trans>}
      description={facts.does}
      confirmLabel={busy ? t`Saving…` : saves ? <Trans>Save &amp; Re-run</Trans> : <Trans>Re-run</Trans>}
      confirmColorClass={FILLED}
      confirmStyle={fillOf(slug)}
      confirmDisabledReason={busy ? t`Saving…` : undefined}
      onConfirm={onConfirm}
    >
      {(facts.replaces || facts.keeps) && (
        <div className="flex flex-col gap-2 text-[13px]">
          {facts.replaces && (
            <>
              <p className="font-semibold text-muted-foreground">
                <Trans>Will be replaced</Trans>
              </p>
              <p className="flex items-center gap-4 rounded-lg border bg-background px-3 py-2.5 text-foreground">
                <span className="min-w-0 flex-1">{facts.replaces.name}</span>
                <span className="font-semibold tabular-nums">{facts.replaces.count}</span>
              </p>
            </>
          )}
          {facts.keeps && <p className="leading-[18px] text-muted-foreground">{facts.keeps}</p>}
        </div>
      )}
      {facts.breaks && (
        <div className="flex flex-col gap-2 text-[13px]">
          <p className="font-semibold text-muted-foreground">
            <Trans>Will stop working</Trans>
          </p>
          <p className="flex items-center gap-4 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-foreground dark:border-destructive/50 dark:bg-destructive/15">
            <span className="min-w-0 flex-1">{facts.breaks.name}</span>
            <span className="font-semibold tabular-nums">{facts.breaks.count}</span>
          </p>
          <p className="leading-[18px] text-muted-foreground">{facts.breaks.how}</p>
        </div>
      )}
      {warning && (
        <div className="flex flex-col gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-[13px] leading-[18px] text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <p className="font-semibold">{warning.title}</p>
          <div>{warning.description}</div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-[13px] leading-[18px] text-destructive">
          {error}
        </p>
      )}
    </CascadeResetDialog>
  )
}

/** Nothing would change: said instead of starting a run. */
export function NothingToRun({ slug, open, saved, words, waiting, onClose }: { slug: StepSettingsSlug; open: boolean; saved: boolean; words: string; waiting: number; onClose: () => void }) {
  const { t } = useLingui()
  return (
    <CascadeResetDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      affectedStages={[]}
      headerStageSlug={slug}
      title={waiting > 0 ? <Trans>Only your answers are left</Trans> : <Trans>Already up to date</Trans>}
      description={
        waiting > 0
          ? t`${plural(waiting, { one: "# item waits for you: an edit of yours or older content.", other: "# items wait for you: your edits or older content." })} A run leaves them alone.`
          : words
      }
      confirmLabel={<Trans>OK</Trans>}
      confirmIcon={null}
      hideCancel
      confirmColorClass={FILLED}
      confirmStyle={fillOf(slug)}
      onConfirm={onClose}
    >
      {saved && (
        <p className="text-[13px] text-muted-foreground">
          <Trans>Your changes are saved.</Trans>
        </p>
      )}
    </CascadeResetDialog>
  )
}
