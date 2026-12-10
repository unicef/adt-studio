import { useCallback, useMemo, useState } from "react"
import { Check, MoreHorizontal, Plus, Trash2 } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { getPageThumbnailUrl, type QuizzesResponse } from "@/api/client"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { AddQuizDialog } from "@/components/pipeline/stages/quizzes/AddQuizDialog"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { cn } from "@/lib/utils"
import { DraftField } from "../../shared/list/DraftField"
import { NoMatches } from "../../shared/list/NoMatches"
import type { PageScopedItems } from "../../shared/list/scopeItemsToPages"
import { StepFilterTabs } from "../../shared/StepFilterTabs"
import { StepVersionPicker } from "../../shared/StepVersionPicker"
import type { StepProps } from "../../shared/types"
import { usePageParam } from "../../shared/usePageParam"
import type { StageSurface } from "../../shared/useStageSurface"
import { quizzesVersionDiff } from "../../shared/versionDiffs"
import { useBoxSelection } from "../../shared/page-inspector/useBoxSelection"
import { RowItem, StateDot } from "../../shared/results/ItemCard"
import { ResultsScreen } from "../../shared/results/ResultsScreen"
import { PageInspector } from "../../shared/results/inspector/PageInspector"
import { PageText } from "../../shared/results/inspector/PageText"
import { useResultsView } from "../../shared/results/useResultsView"
import type { InspectorNav, StageResultsDef } from "../../shared/results/types"
import { useStableMembership } from "../../glossary/results/useStableMembership"
import { QuizEditor } from "../QuizEditor"
import type { QuizRowContext } from "../QuizRowItem"
import { optionLetter, quizMatches, type QuizRow } from "../quizRows"
import type { QuizEdits } from "../useQuizEdits"
import { useQuizPageData } from "../page/useQuizPageData"

type QuizFilter = "all" | "edited"

// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
const PICKER = "h-8 gap-1 rounded-lg border bg-card px-2 text-[12px]! font-semibold! text-foreground hover:bg-muted"
const ICON_BUTTON =
  "grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40"

interface Listed {
  quiz: QuizRow
  position: number
}

/** Remove one question at once; the tick offers Undo (no confirm, results design §2.4). */
function RemoveButton({ position, locked, onRemove }: { position: number; locked: boolean; onRemove: () => void }) {
  const { t } = useLingui()
  return (
    <button
      type="button"
      disabled={locked}
      aria-label={t`Remove question ${position}`}
      title={t`Remove question ${position}`}
      onClick={(event) => {
        event.stopPropagation()
        onRemove()
      }}
      className={ICON_BUTTON}
    >
      <Trash2 aria-hidden className="size-3.5" />
    </button>
  )
}

/** A's pane for the selected question: question, answers (radio = correct) and feedback; the page in a tab. */
function QuestionPane({ item, ctx, onOpenPage }: { item: Listed; ctx: QuizRowContext; onOpenPage: (pageId: string) => void }) {
  const { t } = useLingui()
  const [tab, setTab] = useState<"question" | "page">("question")
  const { quiz, position } = item
  const after = ctx.pageNumbers.get(quiz.afterPageId)
  return (
    <section aria-label={t`Question ${position}`} className="@container/qpane flex size-full min-h-0 flex-col overflow-hidden rounded-xl border bg-card">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
        <h2 className="font-mono text-[13px] font-semibold text-foreground tabular-nums">{t`Q${position}`}</h2>
        <button
          type="button"
          onClick={() => onOpenPage(quiz.afterPageId)}
          className="inline-flex h-6 items-center rounded-full border px-2 font-mono text-[11px] text-muted-foreground tabular-nums hover:bg-muted hover:text-foreground"
        >
          {t`after p.${after ?? "?"}`}
        </button>
        <span className="flex-1" />
        {/* RV02: a wide pane shows the question and its page side by side; the tabs are for narrow panes. */}
        <div role="tablist" className="flex items-center gap-1 @min-[960px]/qpane:hidden">
          {(["question", "page"] as const).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={cn("h-7 rounded-md px-2 text-[12px] font-medium", tab === key ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground")}
            >
              {key === "question" ? <Trans>Question</Trans> : <Trans>Page</Trans>}
            </button>
          ))}
        </div>
        <RemoveButton position={position} locked={ctx.locked} onRemove={() => ctx.onRemove(quiz.quizId)} />
      </header>
      <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto overscroll-contain p-4 [scrollbar-width:thin] @min-[960px]/qpane:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] @min-[960px]/qpane:overflow-hidden">
        <div className={cn("min-h-0 @min-[960px]/qpane:overflow-y-auto @min-[960px]/qpane:[scrollbar-width:thin]", tab !== "question" && "hidden @min-[960px]/qpane:block")}>
          <QuizEditor
            key={quiz.quizId}
            label={ctx.label}
            quiz={quiz}
            hex={ctx.hex}
            locked={ctx.locked}
            pageNumbers={ctx.pageNumbers}
            ratio={ctx.ratio}
            range={ctx.rangeOf(quiz)}
            onQuiz={(patch) => ctx.onQuiz(quiz.quizId, patch)}
            onOption={(index, patch) => ctx.onOption(quiz.quizId, index, patch)}
            onOpenThumb={onOpenPage}
          />
        </div>
        <div className={cn("min-h-0", tab !== "page" && "hidden @min-[960px]/qpane:block")}>
          <div className="flex h-full min-h-[240px] flex-col items-center gap-3">
            {/* RV06: the page box has its final size before the picture arrives; the picture only fills it. */}
            <div className="relative min-h-0 w-full flex-1">
              <img src={getPageThumbnailUrl(ctx.label, quiz.afterPageId, 800)} alt="" className="absolute inset-0 size-full rounded-md object-contain" />
            </div>
            <button type="button" onClick={() => onOpenPage(quiz.afterPageId)} className="h-8 rounded-lg border px-3 text-[12.5px] font-semibold text-foreground hover:bg-muted">
              <Trans>Open page {after ?? "?"}</Trans>
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}

/** B: an open question card — the question and the answers with the correct one marked; More = feedback. */
function QuestionCard({ item, ctx }: { item: Listed; ctx: QuizRowContext }) {
  const { t } = useLingui()
  const { quiz, position } = item
  const after = ctx.pageNumbers.get(quiz.afterPageId)
  return (
    <article className="flex size-full flex-col gap-2 overflow-hidden rounded-xl border bg-card p-3">
      <header className="flex items-center gap-1.5">
        <span className="font-mono text-[0.85em] font-semibold text-foreground tabular-nums">{t`Q${position}`}</span>
        <span className="rounded-full border px-1.5 font-mono text-[0.75em] text-muted-foreground tabular-nums">{t`after p.${after ?? "?"}`}</span>
        <StateDot dot={ctx.isEdited(quiz) ? "edited" : null} />
        <span className="flex-1" />
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground">
              <MoreHorizontal aria-hidden className="size-3.5" />
              <Trans>More</Trans>
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="max-h-[60vh] w-[min(620px,calc(100vw-32px))] overflow-y-auto p-4">
            <QuizEditor
              label={ctx.label}
              quiz={quiz}
              hex={ctx.hex}
              locked={ctx.locked}
              pageNumbers={ctx.pageNumbers}
              ratio={ctx.ratio}
              range={ctx.rangeOf(quiz)}
              onQuiz={(patch) => ctx.onQuiz(quiz.quizId, patch)}
              onOption={(index, patch) => ctx.onOption(quiz.quizId, index, patch)}
              onOpenThumb={ctx.onOpenPage}
            />
          </PopoverContent>
        </Popover>
        <RemoveButton position={position} locked={ctx.locked} onRemove={() => ctx.onRemove(quiz.quizId)} />
      </header>
      <DraftField multiline value={quiz.question} disabled={ctx.locked} ariaLabel={t`Question ${position}`} onCommit={(question) => ctx.onQuiz(quiz.quizId, { question })} />
      <ul role="radiogroup" aria-label={t`Correct answer`} className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
        {quiz.options.map((option, index) => {
          const correct = index === quiz.answerIndex
          return (
            <li key={index} className="flex items-center gap-1.5">
              <button
                type="button"
                role="radio"
                aria-checked={correct}
                aria-label={t`${optionLetter(index)}: ${option.text}`}
                disabled={ctx.locked}
                onClick={() => ctx.onQuiz(quiz.quizId, { answerIndex: index })}
                className={cn("grid size-6 shrink-0 place-items-center rounded-full border text-[11px] font-semibold", correct ? "text-white" : "text-foreground hover:bg-muted")}
                style={correct ? { background: ctx.hex, borderColor: ctx.hex } : undefined}
              >
                {correct ? <Check aria-hidden className="size-3.5" /> : optionLetter(index)}
              </button>
              <DraftField value={option.text} disabled={ctx.locked} ariaLabel={t`Answer ${optionLetter(index)}`} onCommit={(text) => ctx.onOption(quiz.quizId, index, { text })} />
            </li>
          )
        })}
      </ul>
    </article>
  )
}

/** The page view of a quiz page: the page and the questions shown after it or made from it. */
function QuizPageInspector({ label, pageId, size, nav, items, ctx }: { label: string; pageId: string; size: "peek" | "full"; nav: InspectorNav; items: Listed[]; ctx: QuizRowContext }) {
  const { t } = useLingui()
  const data = useQuizPageData(label, pageId)
  const selection = useBoxSelection()
  const page = data.page
  const status = data.query.isError && !page ? "error" : !page ? "loading" : "ready"
  return (
    <PageInspector
      size={size}
      pageId={pageId}
      pageNumber={page?.pageNumber ?? ctx.pageNumbers.get(pageId) ?? 0}
      status={status}
      refreshFailed={!!page && data.query.isRefetchError}
      onRetry={() => void data.query.refetch()}
      errorDetails={data.query.error?.message ?? null}
      preview={{ src: data.pageSrc, lowSrc: data.lowSrc, size: data.pageSize, boxes: [], selection }}
      skeletonCount={items.length}
      countChip={t`${plural(items.length, { one: "# question", other: "# questions" })}`}
      onPrev={nav.onPrev}
      onNext={nav.onNext}
      nothingHere={page && items.length === 0 ? { title: <Trans>No questions on this page</Trans>, body: <Trans>No question is shown after this page or made from it.</Trans> } : null}
      sections={
        page
          ? [
              {
                key: "questions",
                title: <Trans>Questions after this page</Trans>,
                count: items.length,
                content: (
                  <div className="flex flex-col gap-3">
                    {items.map(({ quiz, position }) => (
                      <div key={quiz.quizId} className="flex flex-col gap-2 rounded-xl border p-3">
                        <span className="font-mono text-[12px] font-semibold text-foreground tabular-nums">{t`Q${position}`}</span>
                        <QuizEditor
                          label={label}
                          quiz={quiz}
                          hex={ctx.hex}
                          locked={ctx.locked}
                          pageNumbers={ctx.pageNumbers}
                          ratio={ctx.ratio}
                          range={ctx.rangeOf(quiz)}
                          onQuiz={(patch) => ctx.onQuiz(quiz.quizId, patch)}
                          onOption={(index, patch) => ctx.onOption(quiz.quizId, index, patch)}
                          onOpenThumb={nav.goTo}
                        />
                      </div>
                    ))}
                  </div>
                ),
              },
              { key: "text", title: <Trans>Page text</Trans>, content: <PageText page={page} /> },
            ]
          : []
      }
    />
  )
}

/**
 * Quizzes in lab `resultsview` a (rows + the question pane) or b (open question cards): one status row,
 * auto-save with the header tick, remove at once with Undo in the tick.
 */
export function QuizzesResults({
  stepProps,
  surface,
  loading,
  edits,
  data,
  ctx,
  scoped,
  hasProvider,
}: {
  stepProps: StepProps
  surface: StageSurface
  loading: boolean
  edits: QuizEdits
  data: QuizzesResponse | undefined
  ctx: QuizRowContext
  scoped: PageScopedItems<{ pageId: string; pageNumber: number }, QuizRow>
  hasProvider: boolean
}) {
  const { label, plugin } = stepProps
  const { t } = useLingui()
  const view = useResultsView()
  const { openPage } = usePageParam(label, plugin.slug)
  const [search, setSearch] = useState("")
  const [filter, setFilter] = useState<QuizFilter>("all")
  const [scope, setScope] = useState<string | null>(null)
  const [showAdd, setShowAdd] = useState(false)
  // "Edited by you": the questions changed in this session (the quiz data has no per-question source).
  const [edited, setEdited] = useState<ReadonlySet<string>>(() => new Set())
  const mark = useCallback((key: string) => setEdited((current) => (current.has(key) ? current : new Set(current).add(key))), [])
  const deskCtx = useMemo<QuizRowContext>(
    () => ({
      ...ctx,
      onOpenPage: openPage,
      isEdited: (quiz) => ctx.isEdited(quiz) || edited.has(quiz.quizId),
      onQuiz: (key, patch) => {
        mark(key)
        ctx.onQuiz(key, patch)
      },
      onOption: (key, index, patch) => {
        mark(key)
        ctx.onOption(key, index, patch)
      },
      onRemove: edits.remove,
    }),
    [ctx, openPage, edited, mark, edits.remove],
  )

  const listed = useMemo<Listed[]>(() => edits.items.map((quiz, index) => ({ quiz, position: index + 1 })), [edits.items])
  const scopedKeys = useMemo(() => (scope ? new Set(scoped.itemsOn(scope).map((quiz) => quiz.quizId)) : null), [scope, scoped])
  const matches = useCallback(
    (item: Listed) => (filter === "all" || edited.has(item.quiz.quizId)) && (!scopedKeys || scopedKeys.has(item.quiz.quizId)) && quizMatches(item.quiz, search),
    [filter, edited, scopedKeys, search],
  )
  const keyOf = useCallback((item: Listed) => item.quiz.quizId, [])
  const shown = useStableMembership(listed, keyOf, matches, `${filter}|${scope}|${search.trim()}`)
  const total = listed.length
  const filtering = filter !== "all" || !!search.trim() || !!scope
  const scopePage = scope ? scoped.navPages.find((page) => page.pageId === scope) : null
  const versionDiff = useMemo(() => quizzesVersionDiff(t), [t])
  const version = data?.version ?? null
  const historyVersion = data?.historyVersion ?? null
  // Gap 6: with auto-save nothing stays dirty; adding waits only for a save in flight.
  const addDisabledReason = ctx.locked
    ? t`Wait for the quizzes to finish generating.`
    : edits.saving
      ? t`Wait for the save to finish.`
      : !hasProvider
        ? t`Set up AI access in Book settings to add a quiz.`
        : undefined

  const def: StageResultsDef<Listed> = {
    slug: plugin.slug,
    hex: plugin.hex,
    layout: view === "b" ? "tiles" : "rows",
    title: getStageLabelI18n("quizzes"),
    count: filtering ? t`${shown.length} of ${plural(total, { one: "# question", other: "# questions" })}` : t`${plural(total, { one: "# question", other: "# questions" })}`,
    help: {
      title: t`How quizzes work`,
      body: t`AI wrote these questions from the pages listed under each one. Edit any question, answer or feedback, change the correct answer, or remove a question. Every change saves on its own as a new version.`,
    },
    search: { value: search, onChange: setSearch, placeholder: t`Search questions and answers…`, matches: search.trim() ? { shown: shown.length, total } : undefined },
    actions: (
      <button
        type="button"
        onClick={() => setShowAdd(true)}
        disabled={!!addDisabledReason}
        title={addDisabledReason}
        className="flex h-9 shrink-0 items-center gap-1.5 rounded-[10px] border bg-card px-3 text-[12.5px] font-semibold text-foreground shadow-sm transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-50"
      >
        <Plus aria-hidden className="size-3.5" />
        <Trans>Add quiz</Trans>
      </button>
    ),
    status: {
      streams: data?.live === true,
      finished: {
        fact: t`${plural(total, { one: "# question written", other: "# questions written" })}`,
        hint: t`Check the correct answer of each one.`,
        again: { label: <Trans>Write again</Trans>, run: surface.retry.run, disabled: !surface.retry.canRun },
      },
      outcome: { retry: surface.retry, onOpenPage: openPage },
    },
    toolbarLeft: (
      <StepFilterTabs
        options={[
          { value: "all" as const, label: t`All`, count: total },
          { value: "edited" as const, label: t`Edited by you`, count: edited.size },
        ]}
        value={filter}
        onChange={setFilter}
        ariaLabel={t`Show questions`}
        accent={plugin.hex}
      />
    ),
    toolbarRight: (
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
        triggerClassName={PICKER}
      />
    ),
    goToPage: {
      pages: scoped.navPages,
      onJump: (page) => setScope(page.pageId),
      scope: scopePage ? { pageNumber: scopePage.pageNumber } : null,
      onClearScope: () => setScope(null),
    },
    items: loading ? null : shown,
    skeletonCount: Math.max(6, total || 8),
    total,
    keyOf,
    pageOf: (item) => item.quiz.afterPageId,
    ariaLabel: t`Questions`,
    rowEm: 3.7,
    renderItem: ({ quiz, position }, { selected }) => {
      const after = ctx.pageNumbers.get(quiz.afterPageId)
      return (
        <RowItem
          selected={selected}
          dot={deskCtx.isEdited(quiz) ? "edited" : null}
          lead={<span className="font-mono tabular-nums">{t`Q${position}`}</span>}
          text={<span className="text-foreground">{quiz.question}</span>}
          meta={
            <>
              <span className="inline-flex items-center gap-0.5 rounded-full border px-1.5 font-semibold text-foreground">
                {optionLetter(quiz.answerIndex)}
                <Check aria-hidden className="size-3 text-emerald-600 dark:text-emerald-400" />
              </span>
              <span className="rounded-full border px-1.5 font-mono tabular-nums">{t`after p.${after ?? "?"}`}</span>
            </>
          }
          action={<RemoveButton position={position} locked={ctx.locked} onRemove={() => edits.remove(quiz.quizId)} />}
        />
      )
    },
    renderSkeleton: () => <RowItem skeleton />,
    cardGrid: { min: 280, max: 560, heightOf: (_width, fontSize) => Math.round(22 * fontSize) },
    renderCard: (item) => <QuestionCard item={item} ctx={deskCtx} />,
    renderCardSkeleton: () => <div aria-hidden className="size-full rounded-xl border bg-card motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]" />,
    renderPane: (item) => <QuestionPane item={item} ctx={deskCtx} onOpenPage={openPage} />,
    inspector: (pageId, size, nav) => (
      <QuizPageInspector
        label={label}
        pageId={pageId}
        size={size}
        nav={nav}
        items={listed.filter((item) => item.quiz.afterPageId === pageId || item.quiz.pageIds.includes(pageId))}
        ctx={deskCtx}
      />
    ),
    railPages: scoped.navPages,
    railThumb: (pageId) => getPageThumbnailUrl(label, pageId, 120),
    onRemove: (key) => {
      if (!ctx.locked) edits.remove(key)
    },
    noMatches: (
      <NoMatches
        query={search}
        noun={t`questions`}
        total={total}
        filtered={filter !== "all" || !!scope}
        reason={filter === "edited" ? t`You haven't changed any question yet.` : undefined}
        onClear={() => {
          setSearch("")
          setFilter("all")
          setScope(null)
        }}
      />
    ),
    endLine:
      !loading && shown.length > 0 ? (
        <span>
          {t`${plural(total, { one: "# question", other: "# questions" })}`}
          {!addDisabledReason && (
            <>
              {" · "}
              <button type="button" onClick={() => setShowAdd(true)} className="font-semibold text-foreground underline-offset-2 hover:underline">
                <Trans>Add quiz</Trans>
              </button>
            </>
          )}
        </span>
      ) : undefined,
    save: { saving: edits.saving, saveError: edits.saveError, lastChange: edits.lastChange, retry: () => void edits.save() },
    extra: surface.dialogs,
  }

  return (
    <>
      <ResultsScreen stepProps={stepProps} def={def} />
      <AddQuizDialog open={showAdd} onOpenChange={setShowAdd} bookLabel={label} onCreated={() => setShowAdd(false)} />
    </>
  )
}
