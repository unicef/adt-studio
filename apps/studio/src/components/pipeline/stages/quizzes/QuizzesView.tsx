import { AuthorshipBadge } from "../../components/AuthorshipBadge"
import { useGuardedDraft } from "@/hooks/use-guarded-draft"
import { DraftConflict } from "../../components/DraftConflict"
import { HistoryRecoveryLink } from "../../components/HistoryRecoveryLink"
import { needsHistoryRecovery } from "@/lib/sectioning-error"
import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { EditorBusyBoundary, useVersionRestoreBusy } from "../../components/version-restore"
import {
  CheckCircle2,
  HelpCircle,
  Loader2,
  ImageOff,
  Trash2,
  Search,
  X,
  Plus,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import type { QuizGenerationOutput } from "@/api/client";
import { useQuizzes } from "@/hooks/use-quizzes";
import { usePageImage, usePages } from "@/hooks/use-pages";
import { formatPageNumbers } from "./lib/format-page-numbers";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useStepHeader } from "../../components/StepViewRouter";
import { StageContentGuard } from "../../components/StageContentGuard";
import { StageEmptyState } from "../../components/StageEmptyState";
import { VersionPicker } from "../../components/VersionPicker";
import { InlineDiff } from "../../components/InlineDiff";
import { usePendingChanges } from "../../components/change-summary";
import {
  getRequestedPageId,
  getQuizImageRenderState,
} from "./lib/quizzes-image-state";
import { QuizzesHintBanner } from "./components/QuizzesHintBanner";
import { QuizJumper, type QuizJumperEntry } from "./components/QuizJumper";
import { PageLightbox } from "../../components/PageLightbox";
import { AddQuizDialog } from "./AddQuizDialog";
import { useBookStructuredTextAvailability } from "@/hooks/use-api-key";
import { useStageStatus } from "@/hooks/use-stage-status";
import { useLingui } from "@lingui/react/macro";

type QuizData = QuizGenerationOutput;

function PageThumb({
  bookLabel,
  pageId,
  onClick,
}: {
  bookLabel: string;
  pageId: string;
  onClick: () => void;
}) {
  const { t } = useLingui();
  const [requestImage, setRequestImage] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (requestImage) return;
    if (typeof IntersectionObserver === "undefined") {
      setRequestImage(true);
      return;
    }
    const element = ref.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setRequestImage(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [requestImage]);

  const {
    data: imageData,
    isLoading,
    isError,
  } = usePageImage(bookLabel, getRequestedPageId(pageId, requestImage));
  const imageState = getQuizImageRenderState({
    isRequested: requestImage,
    isLoading,
    isError,
    hasImage: !!imageData,
  });

  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      onMouseEnter={() => setRequestImage(true)}
      onFocus={() => setRequestImage(true)}
      aria-label={t`Open page preview for ${pageId}`}
      className="shrink-0 rounded border border-border bg-muted/40 overflow-hidden hover:ring-2 hover:ring-ring transition-shadow cursor-pointer"
    >
      {imageState === "ready" ? (
        <img
          src={`data:image/png;base64,${imageData!.imageBase64}`}
          alt={t`Page ${pageId}`}
          loading="lazy"
          className="h-44 w-auto block"
        />
      ) : imageState === "error" ? (
        <div className="h-44 w-32 flex flex-col items-center justify-center gap-1 text-[10px] text-muted-foreground">
          <ImageOff className="h-4 w-4" />
          <span>{t`No image`}</span>
        </div>
      ) : (
        <div className="h-44 w-32 flex items-center justify-center px-2 text-[10px] text-muted-foreground">
          {t`Page ${pageId}`}
        </div>
      )}
    </button>
  );
}

export function QuizzesView({
  bookLabel,
  selectedPageId,
  onSelectPage,
}: {
  bookLabel: string;
  selectedPageId?: string;
  onSelectPage?: (pageId: string | null) => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuizzes(bookLabel);
  const { data: pages } = usePages(bookLabel);
  const { setExtra } = useStepHeader();
  const hasStructuredTextProvider = useBookStructuredTextAvailability(bookLabel);
  const quizzesStatus = useStageStatus("quizzes");
  const [activeQuizId, setActiveQuizId] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  const pageNumberById = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of pages ?? []) m.set(p.pageId, p.pageNumber);
    return m;
  }, [pages]);

  const { restoring, restoringRef, onRestoringChange, isCurrent } = useVersionRestoreBusy(bookLabel)
  const draft = useGuardedDraft<QuizData>(data?.quizzes, data?.version, async () => {
    const latest = await api.getQuizzes(bookLabel)
    if (!latest?.quizzes) throw new Error(t`Saved content is unavailable; your draft is retained`)
    queryClient.setQueryData(["books", bookLabel, "quizzes"], latest)
    return { value: latest.quizzes, version: latest.version ?? 0 }
  })
  const { pending } = draft
  const setPending = useCallback((next: QuizData | null) => { if (!restoringRef.current) draft.setPending(next) }, [draft.setPending])
  const [saving, setSaving] = useState(false);
  const mutationRef = useRef(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [lightboxPageId, setLightboxPageId] = useState<string | null>(null);
  const [confirmDeleteIdx, setConfirmDeleteIdx] = useState<number | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Scope changes reset the draft; refreshes during restore must preserve it.
  useEffect(() => {
    setPending(null);
    mutationRef.current = false;
    setSaving(false);
    setDeleting(false);
    setSaveError(null);
  }, [bookLabel]);

  const effective = pending ?? data?.quizzes;
  const quizzes = effective?.quizzes ?? [];

  const {
    label: pendingLabel,
    labelKey: pendingLabelKey,
    hasChanges: dirty,
  } = usePendingChanges({
    prev: data?.quizzes?.quizzes ?? [],
    next: pending?.quizzes,
    // quizId is stable across add/delete; quizIndex is renumbered, so it would
    // report an unrelated quiz as edited after a single removal.
    keyOf: (q) => q.quizId ?? String(q.quizIndex),
    isEqual: (a, b) =>
      a.question === b.question &&
      a.answerIndex === b.answerIndex &&
      JSON.stringify(a.options) === JSON.stringify(b.options),
    noun: "quiz",
  });

  const displayQuizzes = selectedPageId
    ? quizzes.filter((q) => q.pageIds.includes(selectedPageId))
    : quizzes;

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredQuizzes = normalizedQuery
    ? displayQuizzes.filter((q) => {
        const haystack = [
          q.question,
          ...q.options.flatMap((o) => [o.text, o.explanation]),
        ]
          .join(" ")
          .toLowerCase();
        return haystack.includes(normalizedQuery);
      })
    : displayQuizzes;

  const visibleQuizKey = filteredQuizzes
    .map((q) => quizzes.indexOf(q))
    .join(",");

  useEffect(() => {
    const container = listRef.current;
    if (!container) return;
    const cards = Array.from(
      container.querySelectorAll<HTMLElement>("[data-quiz-id]"),
    );
    if (cards.length === 0) return;
    const tops = new Map<string, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.quizId;
          if (!id) continue;
          if (entry.isIntersecting) tops.set(id, entry.boundingClientRect.top);
          else tops.delete(id);
        }
        let bestId: string | null = null;
        let bestTop = Infinity;
        for (const [id, top] of tops) {
          if (top < bestTop) {
            bestTop = top;
            bestId = id;
          }
        }
        if (bestId) setActiveQuizId(bestId);
      },
      { rootMargin: "-50% 0px -50% 0px", threshold: 0 },
    );
    cards.forEach((card) => observer.observe(card));
    return () => observer.disconnect();
  }, [visibleQuizKey, setActiveQuizId]);

  const scrollToQuiz = useCallback((id: string) => {
    setSearchQuery("");
    setActiveQuizId(id);
    requestAnimationFrame(() => {
      listRef.current
        ?.querySelector<HTMLElement>(`[data-quiz-id="${id}"]`)
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }, []);

  const jumperEntries: QuizJumperEntry[] = useMemo(
    () =>
      displayQuizzes.map((quiz) => {
        const originalIndex = quizzes.indexOf(quiz);
        const pageNumbers = quiz.pageIds
          .map((id) => pageNumberById.get(id))
          .filter((n): n is number => n != null);
        return {
          id: String(originalIndex),
          index: originalIndex,
          question: quiz.question,
          pagesLabel: formatPageNumbers(pageNumbers),
        };
      }),
    [displayQuizzes, quizzes, pageNumberById],
  );

  const saveQuizzes = useCallback(async () => {
    if (mutationRef.current || restoringRef.current) throw new Error(t`Please wait for the current operation to finish`);
    if (draft.conflict) throw new Error(t`Resolve conflicting edits before saving`)
    if (!pending) return;
    mutationRef.current = true;
    setSaving(true);
    setSaveError(null);
    const minDelay = new Promise((r) => setTimeout(r, 400));
    try {
      await api.updateQuizzes(bookLabel, { ...pending, baseVersion: draft.baseVersion });
      if (isCurrent()) setPending(null);
      void queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "outputs"] });
      await queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "quizzes"] });
    } catch (error) {
      if (isCurrent()) setSaveError(error instanceof Error ? error.message : t`Save failed`);
      if (isCurrent()) await draft.handleError(error);
      throw error;
    } finally {
      await minDelay;
      if (isCurrent()) { mutationRef.current = false; setSaving(false); }
    }
  }, [pending, bookLabel, queryClient, isCurrent, t, draft]);

  const saveRef = useRef(saveQuizzes);
  saveRef.current = saveQuizzes;

  // Remove a quiz from the book. Operates on the currently visible list (so any
  // unsaved edits are preserved), renumbers quizIndex, and persists immediately.
  // A removed quiz can still be recovered from version history.
  //
  // The spread must carry `quizId` through untouched: only quizIndex is
  // positional. Rebuilding these objects field-by-field would drop the ids and
  // let the server re-derive them from the post-delete positions, handing each
  // survivor the previous quiz's translations and generated audio.
  //
  // An unresolved conflict blocks Delete exactly as it blocks Save: the draft
  // already carries "my side" over a newer base version, so a PUT now would
  // overwrite the other writer without a choice (#1040). The editor fieldset
  // only disables controls while a mutation is in flight, never for a
  // conflict, and the confirm dialog is portalled outside it anyway, so this
  // explicit conflict guard is required independently of the fieldset.
  const deleteQuiz = useCallback(
    async (idx: number) => {
      if (mutationRef.current || restoringRef.current || draft.conflict) return;
      const base = pending ?? data?.quizzes;
      if (!base) return;
      mutationRef.current = true;
      setDeleting(true);
      setSaveError(null);
      const next: QuizData = {
        ...base,
        quizzes: base.quizzes
          .filter((_, i) => i !== idx)
          .map((q, i) => ({ ...q, quizIndex: i })),
      };
      try {
        await api.updateQuizzes(bookLabel, { ...next, baseVersion: draft.baseVersion });
        if (isCurrent()) { setPending(null); setConfirmDeleteIdx(null); }
        void queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "outputs"] });
        await queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "quizzes"] });
      } catch (error) {
        const message = error instanceof Error ? error.message : t`Save failed`;
        if (isCurrent()) setSaveError(message);
        // Rebase the pre-delete draft, never `next`: a failed Delete must not
        // become part of the draft that a later Save would commit. Once rebased,
        // the positional target may name a different quiz, so close the dialog
        // and require an explicit retry. The rebase answers this attempt's error
        // (the draft notice keeps reporting it), so drop it from the dialog: a
        // reopened dialog must not show it before anything new is submitted.
        // Only this attempt's message is cleared; a failed reload or a non-409
        // failure never rebases, so its error stays beside the retry.
        if (isCurrent()) await draft.handleError(error, draft.getPending(), () => {
          setConfirmDeleteIdx(null);
          setSaveError((current) => (current === message ? null : current));
        });
      } finally {
        if (isCurrent()) { mutationRef.current = false; setDeleting(false); }
      }
    },
    [pending, data?.quizzes, bookLabel, queryClient, isCurrent, t, draft],
  );

  useEffect(() => {
    if (!data || (data.historyVersion ?? data.version) == null) return;
    setExtra(
      <div className="flex items-center gap-1.5 ml-auto">
        <VersionPicker
          step="quiz-generation"
          itemId="book"
          currentVersion={data.historyVersion ?? data.version}
          currentVersionInactive={data.quizzes === null}
          saving={saving || deleting || restoring}
          dirty={dirty}
          bookLabel={bookLabel}
          pendingLabel={pendingLabel}
          pendingLabelKey={pendingLabelKey}
          onRestoringChange={onRestoringChange}
          onRestored={() => setPending(null)}
          onSave={() => saveRef.current().catch(() => {})}
          onSaveStay={() => saveRef.current()}
          onDiscard={() => setPending(null)}
          diff={{
            unifiedList: true,
            items: (d) => (d as QuizData | null)?.quizzes ?? [],
            // VersionPicker requests IDs resolved within each historical array,
            // so legacy and stamped versions use the same comparison keys.
            keyOf: (q) => (q as QuizData["quizzes"][number]).quizId!,
            isEqual: (a, b) => {
              const x = a as QuizData["quizzes"][number]
              const y = b as QuizData["quizzes"][number]
              return (
                x.question === y.question &&
                x.answerIndex === y.answerIndex &&
                JSON.stringify(x.options) === JSON.stringify(y.options)
              )
            },
            searchText: (q) => {
              const x = q as QuizData["quizzes"][number]
              return `${x.question} ${x.options
                ?.flatMap((o) => [o.text, o.explanation])
                .join(" ") ?? ""}`
            },
            searchPlaceholder: t`Search questions, answers, or explanations…`,
            renderItem: (it, ctx) => {
              const q = it as QuizData["quizzes"][number]
              const prev = ctx?.before as QuizData["quizzes"][number] | undefined
              const questionChanged = prev != null && prev.question !== q.question
              const answerMoved = prev != null && prev.answerIndex !== q.answerIndex
              const changeTag = (label: string, cls: string) => (
                <span
                  className={`ml-1 shrink-0 rounded px-1 py-px text-[8px] font-semibold uppercase tracking-wide ring-1 ${cls}`}
                >
                  {label}
                </span>
              )
              return (
                <span className="flex flex-col gap-1.5">
                  <span className="flex flex-col">
                    {questionChanged && prev ? (
                      <span className="text-[11px] text-muted-foreground line-through decoration-rose-400/70">
                        {prev.question}
                      </span>
                    ) : null}
                    <span className="font-medium text-foreground">{q.question}</span>
                  </span>
                  <span className="flex flex-col gap-1">
                    {q.options?.map((o, i) => {
                      const correct = i === q.answerIndex
                      const prevOpt = prev?.options?.[i]
                      const textChanged = prevOpt != null && prevOpt.text !== o.text
                      const explanationChanged =
                        prevOpt != null && prevOpt.explanation !== o.explanation
                      const becameCorrect = answerMoved && correct
                      const wasCorrect = answerMoved && prev != null && i === prev.answerIndex
                      return (
                        <span
                          key={i}
                          className={`flex items-start gap-1.5 rounded px-1.5 py-1 text-[11px] ${
                            correct
                              ? "bg-emerald-50 text-emerald-900 ring-1 ring-emerald-200"
                              : wasCorrect
                                ? "text-muted-foreground ring-1 ring-amber-200"
                                : "text-muted-foreground"
                          }`}
                        >
                          {correct ? (
                            <CheckCircle2 className="mt-px h-3 w-3 shrink-0 text-emerald-600" aria-hidden />
                          ) : (
                            <span className="mt-0.5 h-3 w-3 shrink-0 rounded-full border border-muted-foreground/40" />
                          )}
                          <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                            <span className="font-medium text-foreground/90">
                              {textChanged && prevOpt ? (
                                <InlineDiff before={prevOpt.text} after={o.text} />
                              ) : (
                                o.text
                              )}
                            </span>
                            {(o.explanation || prevOpt?.explanation) && (
                              <span className="border-t border-border/60 pt-1.5 text-[10px] leading-relaxed text-muted-foreground">
                                {explanationChanged && prevOpt ? (
                                  <InlineDiff
                                    before={prevOpt.explanation}
                                    after={o.explanation}
                                  />
                                ) : (
                                  o.explanation
                                )}
                              </span>
                            )}
                          </span>
                          {becameCorrect
                            ? changeTag(t`now correct`, "bg-emerald-100 text-emerald-700 ring-emerald-300")
                            : wasCorrect
                              ? changeTag(t`was correct`, "bg-amber-100 text-amber-700 ring-amber-300")
                              : textChanged || explanationChanged
                                ? changeTag(t`edited`, "bg-amber-100 text-amber-700 ring-amber-300")
                                : null}
                        </span>
                      )
                    })}
                  </span>
                </span>
              )
            },
          }}
        />
      </div>,
    );
    return () => setExtra(null);
  }, [
    data,
    displayQuizzes.length,
    saving,
    restoring,
    deleting,
    onRestoringChange,
    dirty,
    bookLabel,
    selectedPageId,
    pendingLabel,
    pendingLabelKey,
    setExtra,
  ]);

  const updateQuestion = (idx: number, question: string) => {
    if (mutationRef.current || restoringRef.current) return;
    const base = pending ?? data?.quizzes;
    if (!base) return;
    setPending({
      ...base,
      quizzes: base.quizzes.map((q, i) => (i === idx ? { ...q, question } : q)),
    });
  };

  const updateOptionText = (quizIdx: number, optIdx: number, text: string) => {
    if (mutationRef.current || restoringRef.current) return;
    const base = pending ?? data?.quizzes;
    if (!base) return;
    setPending({
      ...base,
      quizzes: base.quizzes.map((q, i) =>
        i === quizIdx
          ? {
              ...q,
              options: q.options.map((o, j) =>
                j === optIdx ? { ...o, text } : o,
              ),
            }
          : q,
      ),
    });
  };

  const updateOptionExplanation = (
    quizIdx: number,
    optIdx: number,
    explanation: string,
  ) => {
    if (mutationRef.current || restoringRef.current) return;
    const base = pending ?? data?.quizzes;
    if (!base) return;
    setPending({
      ...base,
      quizzes: base.quizzes.map((q, i) =>
        i === quizIdx
          ? {
              ...q,
              options: q.options.map((o, j) =>
                j === optIdx ? { ...o, explanation } : o,
              ),
            }
          : q,
      ),
    });
  };

  const showPerPageEmpty =
    selectedPageId && displayQuizzes.length === 0 && quizzes.length > 0;
  const showAllButton = selectedPageId && onSelectPage ? (
    <button
      type="button"
      onClick={() => onSelectPage(null)}
      className="text-xs font-medium text-orange-600 hover:text-orange-700 hover:underline transition-colors"
    >
      {t`Show all quizzes`}
    </button>
  ) : null;

  return (
    <EditorBusyBoundary busy={restoring || saving || deleting}>
    {saveError && !draft.error && <p role="alert" className="p-3 text-xs text-destructive">{saveError} <HistoryRecoveryLink bookLabel={bookLabel} error={saveError} /></p>}
    <StageContentGuard
      stageSlug="quizzes"
      isLoading={isLoading && !effective}
      loadingLabel={t`Loading quizzes...`}
      showRunCard={false}
      runCard={null}
    >
      <DraftConflict error={draft.error} paths={draft.conflict?.paths} onResolve={draft.resolve} />
      {/* A refused Save or Delete keeps its error in the draft notice (HISTORY_REPAIR_REQUIRED is a 409, so
          the draft rebases); link it to History recovery unless conflict choices replace the message. */}
      {!draft.conflict && needsHistoryRecovery(draft.error) && (
        <p className="-mt-2 mb-4 px-4 text-xs sm:pl-20"><HistoryRecoveryLink bookLabel={bookLabel} error={draft.error} /></p>
      )}

      {showPerPageEmpty ? (
        <StageEmptyState
          icon={HelpCircle}
          color="orange"
          title={t`No quizzes for this page`}
          subtitle={t`Quizzes are linked to other pages in this book`}
          cta={showAllButton}
        />
      ) : (
        <fieldset disabled={saving || restoring || deleting} className="flex min-w-0 flex-1 flex-col border-0 p-0">
          <QuizzesHintBanner />
          <div className="sticky top-0 z-20 flex items-center gap-3 border-b border-border/60 bg-background/95 px-4 py-3 backdrop-blur-md">
            <div className="relative max-w-md flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground/70" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t`Search questions or options…`}
                className="h-8 w-full rounded-md border border-border/70 bg-background pl-8 pr-8 text-[12px] placeholder:text-muted-foreground/60 transition-colors focus:border-orange-400 focus:outline-none focus:ring-2 focus:ring-orange-200"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label={t`Clear search`}
                  className="absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
            <div className="ml-auto flex items-center gap-2">
              {showAllButton}
              <span className="text-[11px] font-medium tabular-nums text-muted-foreground">
                {normalizedQuery
                  ? t`${String(filteredQuizzes.length)} of ${String(displayQuizzes.length)}`
                  : t`${String(displayQuizzes.length)} questions`}
              </span>
              <QuizJumper
                quizzes={jumperEntries}
                activeId={activeQuizId}
                onJump={scrollToQuiz}
              />
              <Button
                size="sm"
                className="h-8 gap-1.5 bg-orange-600 text-xs text-white hover:bg-orange-700"
                disabled={!hasStructuredTextProvider || quizzesStatus.isRunning}
                title={
                  !hasStructuredTextProvider
                    ? t`Connect an AI provider to add a quiz.`
                    : quizzesStatus.isRunning
                      ? t`Quizzes are generating. Wait for the run to finish before adding a quiz.`
                      : undefined
                }
                onClick={() => setShowAdd(true)}
              >
                <Plus className="h-3.5 w-3.5" />
                {t`Add quiz`}
              </Button>
            </div>
          </div>
          <div ref={listRef} className="space-y-2 p-4">
            {filteredQuizzes.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-center text-muted-foreground">
                <Search className="mb-2 h-5 w-5 opacity-40" />
                <p className="text-sm font-medium">{t`No quizzes match your search`}</p>
              </div>
            ) : (
              filteredQuizzes.map((quiz) => {
            const idx = quizzes.indexOf(quiz);
            const fromLabel = formatPageNumbers(
              quiz.pageIds
                .map((id) => pageNumberById.get(id))
                .filter((n): n is number => n != null),
            );
            const afterNumber = pageNumberById.get(quiz.afterPageId);
            return (
              <div
                key={idx}
                data-quiz-id={String(idx)}
                className="relative scroll-mt-24 rounded-md border bg-card overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setConfirmDeleteIdx(idx)}
                  aria-label={t`Delete this quiz`}
                  title={t`Delete this quiz`}
                  className="absolute right-2 top-2 z-10 flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
                <div className="flex flex-col gap-1.5 px-4 py-2 pr-12 bg-muted/20 border-b">
                  {quiz.pageIds.length > 0 ? (
                    <>
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                        {fromLabel ? t`Generated from pages ${fromLabel}` : t`Generated from these pages`}
                      </span>
                      <div className="flex flex-wrap items-end gap-2">
                        {quiz.pageIds.map((pageId) => {
                          const pageNumber = pageNumberById.get(pageId);
                          return (
                            <div
                              key={pageId}
                              className="flex flex-col items-center gap-1"
                            >
                              <PageThumb
                                bookLabel={bookLabel}
                                pageId={pageId}
                                onClick={() => setLightboxPageId(pageId)}
                              />
                              <span className="text-[10px] font-medium text-muted-foreground">
                                {pageNumber != null
                                  ? t`Page ${String(pageNumber)}`
                                  : pageId}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      {afterNumber != null ? t`After page ${afterNumber}` : t`After ${quiz.afterPageId}`}
                    </span>
                  )}
                </div>
                <div className="px-4 py-3">
                  <AuthorshipBadge source={quiz.source} />
                  <textarea
                    value={quiz.question}
                    onChange={(e) => updateQuestion(idx, e.target.value)}
                    className="w-full text-sm font-medium leading-relaxed resize-none rounded border border-transparent bg-transparent p-1.5 -ml-1.5 hover:border-border hover:bg-muted/30 focus:border-ring focus:bg-white focus:outline-none focus:ring-1 focus:ring-ring transition-colors"
                    rows={1}
                  />
                  <span className="text-[10px] text-muted-foreground mt-1 inline-block">
                    {afterNumber != null ? t`Shown after page ${afterNumber}` : t`After ${quiz.afterPageId}`}
                  </span>
                </div>
                <div className="px-4 pb-3 space-y-1.5">
                  {quiz.options.map((option, i) => {
                    const isCorrect = i === quiz.answerIndex;
                    return (
                      <div
                        key={i}
                        className={`flex items-start gap-3 rounded-md border bg-card px-3 py-2.5 transition-colors ${
                          isCorrect ? "border-l-2 border-l-emerald-500" : ""
                        }`}
                      >
                        <CheckCircle2
                          className={`w-4 h-4 shrink-0 mt-1.5 ${
                            isCorrect
                              ? "text-emerald-600"
                              : "text-muted-foreground/25"
                          }`}
                          aria-label={isCorrect ? t`Correct answer` : undefined}
                        />
                        <div className="flex-1 min-w-0">
                          <textarea
                            value={option.text}
                            onChange={(e) =>
                              updateOptionText(idx, i, e.target.value)
                            }
                            className="w-full text-sm leading-relaxed resize-none rounded border border-transparent bg-transparent p-1.5 -ml-1.5 hover:border-border hover:bg-muted/30 focus:border-ring focus:bg-white focus:outline-none focus:ring-1 focus:ring-ring transition-colors"
                            rows={1}
                          />
                          <textarea
                            value={option.explanation}
                            onChange={(e) =>
                              updateOptionExplanation(idx, i, e.target.value)
                            }
                            className="w-full text-xs leading-relaxed text-muted-foreground resize-none rounded border border-transparent bg-transparent p-1.5 -ml-1.5 mt-0.5 hover:border-border hover:bg-muted/30 focus:border-ring focus:bg-white focus:text-foreground focus:outline-none focus:ring-1 focus:ring-ring transition-colors"
                            rows={1}
                          />
                        </div>
                      </div>
                    );
                  })}
                  {quiz.reasoning && (
                    <p className="text-xs italic text-muted-foreground px-1 pt-1">
                      {quiz.reasoning}
                    </p>
                  )}
                </div>
              </div>
            );
              })
            )}
          <AddQuizDialog
            open={showAdd}
            onOpenChange={setShowAdd}
            bookLabel={bookLabel}
          />
          <PageLightbox
            bookLabel={bookLabel}
            pageId={lightboxPageId}
            open={lightboxPageId != null}
            onOpenChange={(open) => {
              if (!open) setLightboxPageId(null);
            }}
          />
          <Dialog
            open={confirmDeleteIdx != null}
            onOpenChange={(open) => {
              if (!open && !deleting) setConfirmDeleteIdx(null);
            }}
          >
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle>{t`Delete this quiz?`}</DialogTitle>
                <DialogDescription>
                  {t`This quiz will be removed from the book. You can still restore it from the version history.`}
                </DialogDescription>
              </DialogHeader>
              {draft.conflict ? (
                <p role="alert" className="text-xs text-destructive">{t`Resolve conflicting edits before deleting`}</p>
              ) : saveError && <p role="alert" className="text-xs text-destructive">{saveError} <HistoryRecoveryLink bookLabel={bookLabel} error={saveError} /></p>}
              <DialogFooter>
                <Button
                  variant="outline"
                  onClick={() => setConfirmDeleteIdx(null)}
                  disabled={deleting}
                >
                  {t`Cancel`}
                </Button>
                <Button
                  variant="destructive"
                  onClick={() =>
                    confirmDeleteIdx != null && deleteQuiz(confirmDeleteIdx)
                  }
                  disabled={deleting || !!draft.conflict}
                >
                  {deleting ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      {t`Deleting…`}
                    </>
                  ) : (
                    t`Delete quiz`
                  )}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          </div>
        </fieldset>
      )}
    </StageContentGuard>
    </EditorBusyBoundary>
  );
}
