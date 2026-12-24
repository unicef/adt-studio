import { DraftConflict } from "@/components/pipeline/components/DraftConflict"
import { SourceGenerationNotice } from "@/components/pipeline/components/SourceGenerationNotice"
import { useCallback, useMemo, useState } from "react"
import { Plus, RefreshCw } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import type { QuizzesResponse } from "@/api/client"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { PageLightbox } from "@/components/pipeline/components/PageLightbox"
import { AddQuizDialog } from "@/components/pipeline/stages/quizzes/AddQuizDialog"
import type { StepProps } from "../../shared/types"
import type { StageSurface } from "../../shared/useStageSurface"
import { NoMatches } from "../../shared/list/NoMatches"
import { PageByPageScreen } from "../../shared/pagebypage/PageByPageScreen"
import { type PageListEntry } from "../../shared/pagebypage/PageList"
import { PageThumb } from "../../shared/pagebypage/PageThumb"
import { HeaderButton } from "../../shared/pagebypage/headerFold"
import type { FilterChip } from "../../shared/pagebypage/FilterChips"
import { ResultsStatusRow } from "../../shared/results/ResultsStatusRow"
import { StepVersionPicker } from "../../shared/StepVersionPicker"
import { PAGE_PICKER } from "../../shared/pagebypage/PageGroup"
import { quizzesVersionDiff } from "../../shared/versionDiffs"
import type { QuizRowContext } from "../QuizRowItem"
import type { QuizEdits } from "../useQuizEdits"
import type { ListedQuiz } from "../useQuizList"
import { QuizCard, RemovedQuizRow } from "./QuizCard"
import { QuizCardsSkeleton } from "./QuizCardsSkeleton"
import { WriteAgainDialog } from "./WriteAgainDialog"
import { visibleQuizzes } from "./visibleQuizzes"

type Chip = "edited"

/**
 * Quizzes · Idea 3 (Design source 10926:11533; user, 11 Dec: "lets do the idea 3"): one header row, "Quizzes by
 * page" on the left (one row per quiz, a pencil on edited ones, follows the scroll) and one card per quiz with its
 * answers side by side. Same features as today: edit in the card, remove with Undo until Save, the Save / Discard
 * bar, Add quiz, versions, Write again (it asks first and names what it writes again).
 */
export function QuizzesByPage({
  stepProps,
  surface,
  loading,
  edits,
  rows,
  data,
  ctx,
  hasProvider,
}: {
  stepProps: StepProps
  surface: StageSurface
  loading: boolean
  edits: QuizEdits
  rows: readonly ListedQuiz[]
  data: QuizzesResponse | undefined
  ctx: QuizRowContext
  hasProvider: boolean
}) {
  const { label, plugin } = stepProps
  const { t } = useLingui()
  const [search, setSearch] = useState("")
  const [chip, setChip] = useState<Chip | null>(null)
  const [showAdd, setShowAdd] = useState(false)
  const [askAgain, setAskAgain] = useState(false)
  const [lightbox, setLightbox] = useState<string | null>(null)
  const cardCtx = useMemo<QuizRowContext>(() => ({ ...ctx, onOpenThumb: setLightbox }), [ctx])

  const live = rows.filter((row) => !row.removed)
  const total = live.length
  // A re-run keeps every quiz that is not AI-written (edited manually, or older and protected), as develop's server does.
  const keptCount = live.filter((row) => row.quiz.source !== "ai").length
  const isEdited = useCallback((row: ListedQuiz) => ctx.isEdited(row.quiz), [ctx])
  const editedCount = live.filter(isEdited).length
  const edited = chip === "edited"
  const shown = useMemo(() => visibleQuizzes(rows, { edited, search, isEdited }), [rows, edited, search, isEdited])
  const every = data?.quizzes?.pagesPerQuiz ?? 1

  const entries = useMemo<PageListEntry[] | null>(
    () =>
      loading
        ? null
        : shown
            .filter((row) => !row.removed)
            .map(({ quiz, position }) => {
              const after = ctx.pageNumbers.get(quiz.afterPageId) ?? "?"
              return {
                key: quiz.quizId,
                title: <Trans>After page {after}</Trans>,
                sub: t`Q${position}`,
                thumb: <PageThumb label={label} pageId={quiz.afterPageId} hasPicture />,
                short: t`Q${position}`,
                goLabel: t`Go to question ${position}, after page ${after}`,
                edited: ctx.isEdited(quiz),
              }
            }),
    [loading, shown, ctx, label, t],
  )

  const addDisabledReason = ctx.locked
    ? t`Wait for the quizzes to finish generating.`
    : edits.dirty
      ? t`Save or discard your edits first.`
      : !hasProvider
        ? t`Set up AI access in Book settings to add a quiz.`
        : undefined
  const againDisabled = !surface.retry.canRun || edits.dirty

  const chips: FilterChip<Chip>[] = [{ value: "edited", label: t`Edited by you`, count: loading ? undefined : editedCount }]
  const versionDiff = useMemo(() => quizzesVersionDiff(t), [t])
  const version = data?.version ?? null
  const historyVersion = data?.historyVersion ?? null

  let body
  if (loading) body = <QuizCardsSkeleton />
  else if (shown.length === 0)
    body = (
      <NoMatches
        query={search}
        noun={t`questions`}
        total={total}
        filtered={edited}
        reason={edited ? t`You haven't changed any question yet.` : undefined}
        onClear={() => {
          setSearch("")
          setChip(null)
        }}
      />
    )
  else
    body = shown.map((row) =>
      row.removed ? (
        <RemovedQuizRow key={row.quiz.quizId} quiz={row.quiz} position={row.position} locked={ctx.locked} onUndo={() => ctx.onUndo(row.quiz.quizId)} />
      ) : (
        <QuizCard key={row.quiz.quizId} quiz={row.quiz} position={row.position} ctx={cardCtx} />
      ),
    )

  return (
    <PageByPageScreen
      stepProps={stepProps}
      def={{
        // The list is of quizzes, not pages, and where a page link should land is not decided: it is only dropped.
        pageLinks: false,
        title: getStageLabelI18n("quizzes"),
        count: loading ? undefined : t`${plural(total, { one: "# question", other: "# questions" })} · ${plural(every, { one: "one after every page", other: "one every # pages" })}`,
        help: {
          title: t`How quizzes work`,
          body: t`AI wrote these questions from the pages under each one. Edit any question, answer or feedback, change the correct answer, or remove a question. Save makes a new version, so you can always go back.`,
        },
        search: {
          value: search,
          onChange: setSearch,
          placeholder: t`Search questions and answers`,
          matches: search.trim() ? { shown: shown.length, total } : undefined,
        },
        chips: { options: chips, value: chip, onChange: setChip, ariaLabel: t`Show questions` },
        actions: (
          <HeaderButton icon={Plus} tip={addDisabledReason ?? t`Add quiz`} onClick={() => setShowAdd(true)} disabled={!!addDisabledReason}>
            <Trans>Add quiz</Trans>
          </HeaderButton>
        ),
        rerun: (
          <HeaderButton
            icon={RefreshCw}
            tip={edits.dirty ? t`Save or discard your edits first.` : t`Write again`}
            onClick={() => setAskAgain(true)}
            disabled={againDisabled}
          >
            <Trans>Write again</Trans>
          </HeaderButton>
        ),
        after: (
          <StepVersionPicker
            label={label}
            step="quiz-generation"
            currentVersion={version}
            historyVersion={historyVersion}
            currentVersionInactive={version == null && historyVersion != null}
            isSaving={edits.saving}
            dirty={edits.dirty}
            onRestored={edits.discard}
            diff={versionDiff}
            triggerClassName={PAGE_PICKER}
            pending={loading}
          />
        ),
        notice: (
          <>
          {edits.conflict && <DraftConflict error={edits.saveError?.message ?? null} paths={edits.conflict.paths} onResolve={edits.conflict.resolve} />}
          {/* E3 (board card 12): develop's "Generated before your latest edits" with Re-run / Keep existing content. */}
          <SourceGenerationNotice bookLabel={label} stage="quizzes" follow={false} look="band" />
          <ResultsStatusRow
            look="notice"
            loading={loading}
            label={label}
            slug={plugin.slug}
            hex={plugin.hex}
            streams={data?.live === true}
            outcome={{ pages: stepProps.pages, retry: surface.retry, onOpenPage: () => {} }}
          />
          </>
        ),
        flashOnGo: true,
        entries,
        listTitle: <Trans>Quizzes by page</Trans>,
        listCount: loading ? undefined : total,
        listLabel: t`Quizzes by page`,
        children: body,
        extra: (
          <>
            {surface.dialogs}
            <PageLightbox
              bookLabel={label}
              pageId={lightbox}
              open={lightbox != null}
              onOpenChange={(open) => {
                if (!open) setLightbox(null)
              }}
            />
            <AddQuizDialog open={showAdd} onOpenChange={setShowAdd} bookLabel={label} onCreated={() => setShowAdd(false)} />
            <WriteAgainDialog open={askAgain} onOpenChange={setAskAgain} count={total - keptCount} kept={keptCount} every={every} onConfirm={surface.retry.run} />
          </>
        ),
      }}
    />
  )
}
