import { useId, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Palette } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { msg } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"

import { api, type QuizDesignItem, type QuizDesignsResponse } from "@/api/client"
import { Switch } from "@/components/ui/switch"
import { Button } from "@/components/ui/button"

/** Why a quiz's imported design can't be kept, in the reader's language. */
const REFUSAL_REASONS: Record<string, MessageDescriptor> = {
  "no-quiz-section": msg`The imported book has no page for this quiz.`,
  "markup-changed": msg`The quiz's elements were changed, so only Studio's structure can be used.`,
  "attribute-added": msg`The quiz's elements have attributes Studio doesn't write.`,
  "text-outside-slots": msg`The quiz page has text outside the question and answers.`,
  "answers-differ": msg`The answers don't all look the same.`,
  "css-unparsable": msg`The quiz's CSS can't be read.`,
  "css-outside-quiz": msg`The quiz's CSS styles things outside the quiz.`,
  "css-selector-not-allowed": msg`The quiz's CSS uses a selector Studio can't keep.`,
  "css-at-rule-not-allowed": msg`The quiz's CSS uses an at-rule Studio can't keep.`,
  "css-value-not-allowed": msg`The quiz's CSS shows text or loads a file.`,
  "inline-style-not-allowed": msg`An inline style shows text or loads a file.`,
  "nothing-to-keep": msg`The imported page uses Studio's own design.`,
}

/** The kept CSS and each element's kept classes, as code (not UI text). */
function keptDesignSource(design: QuizDesignItem["design"]): string {
  const css = design?.styles ?? []
  const slots = Object.entries(design?.slots ?? {})
    .filter(([, slot]) => slot.classes.length > 0 || slot.style)
    .map(([name, slot]) => ["/*", name, "*/", slot.classes.join(" "), slot.style ?? ""].join(" ").trim())
  return [...css, ...slots].join("\n\n")
}

/**
 * Keep an imported book's own quiz design (SPEC-0030). Shown only for an
 * imported book whose quizzes have a design to keep, or already kept one.
 */
export function QuizDesignPanel({ bookLabel }: { bookLabel: string }) {
  const { t, i18n } = useLingui()
  const queryClient = useQueryClient()
  const switchId = useId()
  const [showCss, setShowCss] = useState(false)
  const queryKey = ["books", bookLabel, "quiz-presentations"]
  const { data } = useQuery({
    queryKey,
    queryFn: () => api.getQuizDesigns(bookLabel),
    enabled: !!bookLabel,
  })
  const onDone = (next: QuizDesignsResponse) => {
    queryClient.setQueryData(queryKey, next)
    void queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "adt-preview"] })
  }
  const setKeep = useMutation({
    mutationFn: (args: { keep: boolean; quizIds?: string[] }) => api.setQuizDesigns(bookLabel, args.keep, args.quizIds),
    onSuccess: onDone,
  })
  const apply = useMutation({
    mutationFn: (args: { quizId: string; fromQuizId: string }) => api.applyQuizDesign(bookLabel, args.quizId, args.fromQuizId),
    onSuccess: onDone,
  })

  if (!data?.available) return null
  const quizzes = data.quizzes
  const relevant = quizzes.filter((quiz) => quiz.keepable || quiz.state !== "none" || quiz.replacedDesignOf)
  if (relevant.length === 0) return null
  const kept = quizzes.filter((quiz) => quiz.state === "kept")
  const keepable = quizzes.filter((quiz) => quiz.keepable)
  const notKept = quizzes.filter((quiz) => !quiz.keepable && quiz.state !== "kept" && quiz.reason && quiz.reason !== "nothing-to-keep")
  const replaced = quizzes.filter((quiz) => quiz.replacedDesignOf)
  const busy = setKeep.isPending || apply.isPending
  const error = setKeep.error ?? apply.error

  const stateLabel = (quiz: QuizDesignItem) =>
    quiz.state === "kept" ? t`Imported design` : t`Studio's design`

  return (
    <section
      aria-labelledby={`${switchId}-title`}
      className="mx-4 mt-3 rounded-lg border border-border/70 bg-background px-4 py-3"
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-orange-100 text-orange-700">
          <Palette className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex items-center justify-between gap-3">
            <h2 id={`${switchId}-title`} className="text-[13px] font-semibold text-foreground">
              <Trans>Imported quiz design</Trans>
            </h2>
            <div className="flex items-center gap-2">
              <label htmlFor={switchId} className="text-[12px] text-foreground">
                <Trans>Keep the imported quiz design</Trans>
              </label>
              <Switch
                id={switchId}
                checked={kept.length > 0}
                disabled={busy || (keepable.length === 0 && kept.length === 0)}
                onCheckedChange={(checked) => setKeep.mutate({ keep: checked })}
              />
            </div>
          </div>
          <p className="text-[12px] leading-relaxed text-muted-foreground">
            <Trans>
              This book was imported with its own quiz design. When it's kept, exported quizzes
              use that design, with the questions, answers and answer key from Studio. Each change
              is saved as a new version.
            </Trans>
          </p>
          <ul className="mt-1 flex flex-col gap-1 text-[12px]">
            {relevant.map((quiz) => (
              <li key={quiz.quizId} className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[11px] text-muted-foreground">{quiz.quizId}</span>
                <span className="text-foreground">{stateLabel(quiz)}</span>
                {quiz.state === "kept" && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    disabled={busy}
                    onClick={() => setKeep.mutate({ keep: false, quizIds: [quiz.quizId] })}
                  >
                    <Trans>Use Studio's design</Trans>
                  </Button>
                )}
                {quiz.state !== "kept" && quiz.keepable && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    disabled={busy}
                    onClick={() => setKeep.mutate({ keep: true, quizIds: [quiz.quizId] })}
                  >
                    <Trans>Use the imported design</Trans>
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {replaced.map((quiz) => (
            <div key={quiz.quizId} role="status" className="mt-1 flex flex-wrap items-center gap-2 rounded-md bg-amber-50 px-3 py-2 text-[12px] text-amber-900">
              <span>
                {t`${quiz.quizId} was regenerated and replaced ${quiz.replacedDesignOf ?? ""}, which had the imported design. It uses Studio's design now.`}
              </span>
              <Button
                variant="outline"
                size="sm"
                className="h-6 px-2 text-[11px]"
                disabled={busy}
                onClick={() => apply.mutate({ quizId: quiz.quizId, fromQuizId: quiz.replacedDesignOf! })}
              >
                <Trans>Apply the imported design</Trans>
              </Button>
            </div>
          ))}
          {notKept.length > 0 && (
            <div className="mt-1 text-[12px]">
              <p className="font-medium text-foreground"><Trans>Not kept</Trans></p>
              <ul className="list-disc pl-5 text-muted-foreground">
                {notKept.map((quiz) => (
                  <li key={quiz.quizId}>
                    {quiz.quizId}: {quiz.reason && REFUSAL_REASONS[quiz.reason] ? i18n._(REFUSAL_REASONS[quiz.reason]) : quiz.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {kept.length > 0 && (
            <div className="mt-1">
              <button
                type="button"
                aria-expanded={showCss}
                onClick={() => setShowCss((value) => !value)}
                className="text-[12px] font-medium text-orange-700 hover:underline"
              >
                {showCss ? t`Hide the kept design` : t`Show the kept design`}
              </button>
              {showCss && kept.map((quiz) => (
                <div key={quiz.quizId} className="mt-2">
                  <p className="font-mono text-[11px] text-muted-foreground">{quiz.quizId}</p>
                  <pre
                    tabIndex={0}
                    aria-label={t`Kept design of ${quiz.quizId}, read-only`}
                    className="max-h-64 overflow-auto rounded-md border border-border/60 bg-muted/40 p-2 font-mono text-[11px] leading-snug text-foreground"
                  >
                    {keptDesignSource(quiz.design)}
                  </pre>
                </div>
              ))}
            </div>
          )}
          {error && (
            <p role="alert" className="text-[12px] text-destructive">
              {error instanceof Error ? error.message : t`The quiz design couldn't be changed.`}
            </p>
          )}
        </div>
      </div>
    </section>
  )
}
