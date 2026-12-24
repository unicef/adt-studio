import { DraftConflict } from "@/components/pipeline/components/DraftConflict"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Plus, RefreshCw } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import type { QuizzesResponse } from "@/api/client"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { PageLightbox } from "@/components/pipeline/components/PageLightbox"
import { AddQuizDialog } from "@/components/pipeline/stages/quizzes/AddQuizDialog"
import { useDockMinimized } from "@/components/app/screens/pipeline/shared/workspacePrefs"
import { cn } from "@/lib/utils"
import { Announcer } from "../../shared/bookpage/announce"
import { bookPageVars, STEP_INK_VARS } from "../../shared/bookpage/columns"
import { StepLine, type StepLineCopy } from "../../shared/bookpage/StepLine"
import { useKeepFocus } from "../../shared/bookpage/useKeepFocus"
import { useUnfinished } from "../../shared/bookpage/useUnfinished"
import type { StepProps } from "../../shared/types"
import type { StageSurface } from "../../shared/useStageSurface"
import { NoMatches } from "../../shared/list/NoMatches"
import { OneRowShell } from "../../shared/pagebypage/OneRowShell"
import { usePageLink } from "../../shared/pagebypage/pageLink"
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
import { QuizNav } from "./QuizNav"
import { QuizPage } from "./QuizPage"
import { QUIZ_COLUMNS, QuizCardsSkeleton, QuizListSkeleton, QuizPageSkeleton } from "./QuizzesLayout"
import { useQuizReading } from "./useQuizReading"
import { WriteAgainDialog } from "./WriteAgainDialog"
import { useMadeFromQuizzes } from "./useMadeFromQuizzes"
import { visibleQuizzes } from "./visibleQuizzes"

type Chip = "edited"
const NO_ROWS: readonly string[] = []
const NO_NEEDS: ReadonlySet<string> = new Set()
/** The page waits this long while the quizzes scroll by. */
const FOLLOW_MS = 120

/** `value` once it has stopped changing. */
function useSettledKey(value: string | null): string | null {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    if (settled === null) return setSettled(value)
    const timer = window.setTimeout(() => setSettled(value), FOLLOW_MS)
    return () => window.clearTimeout(timer)
  }, [value, settled])
  return settled
}

/**
 * Quizzes around the book page (24d-14, 23 Dec): the quizzes in the page list's place, every quiz in one scrolling
 * column (B2), and between them the page the quiz being read is shown after. Edits wait for Save, a removed quiz
 * keeps its place with Undo until then, and Write again keeps what the person edited. The server only knows that the
 * whole set is older than the book, so that is one line under the page.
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
  const { label, plugin, pages } = stepProps
  const { t } = useLingui()
  const [dockMinimized] = useDockMinimized()
  const unfinished = useUnfinished(stepProps)
  // The page shown follows the quiz: a page link is only dropped.
  usePageLink(null, null, false)
  const [search, setSearch] = useState("")
  const [chip, setChip] = useState<Chip | null>(null)
  const [showAdd, setShowAdd] = useState(false)
  const [askAgain, setAskAgain] = useState(false)
  const [lightbox, setLightbox] = useState<string | null>(null)
  // Remove and Undo take their own button away: the keyboard goes to what comes in its place.
  const lastTouched = useRef<string | null>(null)
  // Edited: in this session, or before and saved.
  const isEditedQuiz = ctx.isEdited
  const removeQuiz = ctx.onRemove
  const undoQuiz = ctx.onUndo
  const cardCtx = useMemo<QuizRowContext>(
    () => ({
      ...ctx,
      onOpenThumb: setLightbox,
      isEdited: (quiz) => quiz.source === "manual" || isEditedQuiz(quiz),
      onRemove: (key) => {
        lastTouched.current = key
        removeQuiz(key)
      },
      onUndo: (key) => {
        lastTouched.current = key
        undoQuiz(key)
      },
    }),
    [ctx, isEditedQuiz, removeQuiz, undoQuiz],
  )

  const live = rows.filter((row) => !row.removed)
  const total = live.length
  // A re-run keeps every quiz that is not AI-written (edited manually, or older and protected), as develop's server does.
  const keptCount = live.filter((row) => row.quiz.source !== "ai").length
  const isEdited = useCallback((row: ListedQuiz) => cardCtx.isEdited(row.quiz), [cardCtx])
  const editedCount = live.filter(isEdited).length
  const edited = chip === "edited"
  const shown = useMemo(() => visibleQuizzes(rows, { edited, search, isEdited }), [rows, edited, search, isEdited])
  const every = data?.quizzes?.pagesPerQuiz ?? 1

  const listed = useMemo(() => shown.filter((row) => !row.removed), [shown])
  const keys = useMemo(() => listed.map((row) => row.quiz.quizId), [listed])
  const screen = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  useKeepFocus(screen, NO_ROWS, NO_NEEDS)
  const reading = useQuizReading(scroller, keys)
  const pageKey = useSettledKey(reading.active)
  const at = Math.max(0, listed.findIndex((row) => row.quiz.quizId === pageKey))
  const read = listed[at]
  const before = listed[at - 1]?.quiz.afterPageId
  const next = listed[at + 1]?.quiz.afterPageId
  const neighbours = useMemo(() => [next, before].filter((pageId) => pageId !== undefined), [next, before])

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

  const count = total - keptCount
  const streaming = data?.live === true
  const allMine = live.every((row) => row.quiz.source !== undefined)
  const copy: StepLineCopy = {
    title: t`The book changed after these quizzes were written`,
    note: t`Writing again keeps the quizzes you edited. Keep as is accepts these for the book as it is now.`,
    again: t`Write again`,
    running: streaming ? t`Writing the quizzes…` : t`Writing the quizzes again…`,
    runningNote: streaming
      ? t`New quizzes show up here as they are written. Editing is paused until it finishes.`
      : keptCount > 0
        ? t`These quizzes stay here until the new ones are saved. Yours are left alone. Editing is paused until it finishes.`
        : t`These quizzes stay here until the new ones are saved. Editing is paused until it finishes.`,
  }
  const kept = allMine
    ? t`${plural(keptCount, { one: "Yours stays as it is, and no new quiz is written for its pages.", other: "Your # quizzes stay as they are, and no new quiz is written for their pages." })}`
    : t`${plural(keptCount, { one: "# quiz, yours or from an older version, stays as it is, and no new quiz is written for its pages.", other: "# quizzes, yours or from an older version, stay as they are, and no new quiz is written for their pages." })}`
  const madeFrom = useMadeFromQuizzes(label, live)
  const question =
    keptCount > 0 || madeFrom !== null
      ? {
          title: t`Write the quizzes again?`,
          body: [count > 0 && t`${plural(count, { one: "The AI writes # new quiz.", other: "The AI writes # new quizzes." })}`, keptCount > 0 && kept, madeFrom].filter(Boolean).join(" "),
          confirm: count > 0 ? t`Write ${count} again` : t`Write again`,
        }
      : null

  const noMatches = (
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

  return (
    <Announcer>
      <OneRowShell
        stepProps={stepProps}
        header={{
          title: getStageLabelI18n("quizzes"),
          count: null,
          quiet: true,
          help: {
            title: t`How quizzes work`,
            body: t`AI wrote these questions from the pages named beside each one. Edit any question, answer or feedback, change the correct answer, or remove a question. Save makes a new version, so you can always go back.`,
          },
          search: {
            value: search,
            onChange: setSearch,
            placeholder: t`Search questions and answers`,
            matches: search.trim() ? { shown: listed.length, total } : undefined,
          },
          searchWidth: 230,
          chips: { options: chips, value: chip, onChange: setChip, ariaLabel: t`Show questions` },
          actions: (
            <HeaderButton icon={Plus} tip={addDisabledReason ?? t`Add quiz`} onClick={() => setShowAdd(true)} disabled={!!addDisabledReason}>
              <Trans>Add quiz</Trans>
            </HeaderButton>
          ),
          rerun: (
            <HeaderButton icon={RefreshCw} tip={edits.dirty ? t`Save or discard your edits first.` : t`Write again`} onClick={() => setAskAgain(true)} disabled={againDisabled}>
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
        }}
        notice={
          <>
            {edits.conflict && <DraftConflict error={edits.saveError?.message ?? null} paths={edits.conflict.paths} onResolve={edits.conflict.resolve} />}
            <ResultsStatusRow
              look="notice"
              loading={loading}
              label={label}
              slug={plugin.slug}
              hex={plugin.hex}
              streams={streaming}
              outcome={{ pages, retry: surface.retry, onOpenPage: setLightbox }}
            />
          </>
        }
        extra={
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
            <WriteAgainDialog open={askAgain} onOpenChange={setAskAgain} count={count} kept={keptCount} every={every} madeFrom={madeFrom} onConfirm={surface.retry.run} />
          </>
        }
      >
        <div ref={screen} data-book-page-screen="" style={bookPageVars(dockMinimized)} className={cn(STEP_INK_VARS, QUIZ_COLUMNS)}>
          {loading ? <QuizListSkeleton /> : <QuizNav rows={listed} activeKey={reading.active} onGo={reading.go} every={every} ctx={cardCtx} />}
          <div className="flex min-h-0 min-w-0 flex-col pb-[var(--dock-room)]">
            {loading ? (
              <QuizPageSkeleton />
            ) : (
              <>
                {read && <QuizPage quiz={read.quiz} position={read.position} pages={pages} ctx={cardCtx} neighbours={neighbours} />}
                <StepLine label={label} stage="quizzes" running={ctx.locked} unfinished={unfinished} copy={copy} question={question} />
              </>
            )}
          </div>
          <div ref={scroller} className="[container-type:size] min-h-0 min-w-0 overflow-y-auto overscroll-contain pr-1 [scrollbar-width:thin]">
            {loading ? (
              <QuizCardsSkeleton />
            ) : shown.length === 0 ? (
              noMatches
            ) : (
              <div className="flex flex-col gap-2">
                {shown.map((row, index) => (
                  // The last one has room under it, so it too can come to the top and show its page.
                  <div key={row.quiz.quizId} className={cn(index === shown.length - 1 && "min-h-[100cqh] pb-[calc(var(--dock-room)+16px)]")}>
                    {row.removed ? (
                      <RemovedQuizRow quiz={row.quiz} position={row.position} locked={ctx.locked} justRemoved={lastTouched.current === row.quiz.quizId} onUndo={() => cardCtx.onUndo(row.quiz.quizId)} />
                    ) : (
                      <QuizCard quiz={row.quiz} position={row.position} ctx={cardCtx} active={row.quiz.quizId === reading.active} justRestored={lastTouched.current === row.quiz.quizId} onPick={reading.pick} />
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </OneRowShell>
    </Announcer>
  )
}
