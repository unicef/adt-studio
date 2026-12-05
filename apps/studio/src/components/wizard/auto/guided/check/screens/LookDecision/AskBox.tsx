import { useEffect, useRef, useState, type FormEvent } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { useMutation, useQuery } from "@tanstack/react-query"
import { ArrowUp, Check } from "lucide-react"
import { api } from "@/api/client"
import { cn } from "@/lib/utils"
import type { Answers, LookTurn } from "../../../shared/useAnswers"
import { USER_BUBBLE, WIZARD_TYPING_MS, WizardTyping } from "./ChatParts"

/**
 * The Look chat's "Ask something else…" box: a free question answered by the AI (the API's
 * setup-recommendation chat) from facts the app controls, with an optional layout to confirm. It
 * shows whenever the assistant's model can answer. Its questions are kept with the chat's answers
 * (`chat.lookTurns`), so leaving Look neither loses them nor resets the limit; a question still
 * waiting when Look is left is cancelled.
 */
type Input = Parameters<typeof api.askSetupChat>[1]

/** At most this many free questions per reading. */
const QUESTION_LIMIT = 4

export function useLookChat(chat: Answers, recommendationId: string, context: Omit<Input, "history" | "question" | "language">, position: number, wizardTyping: boolean) {
  const { i18n } = useLingui()
  const [draft, setDraft] = useState("")
  const turns = chat.lookTurns
  const availability = useQuery({
    queryKey: ["setup-chat-availability", recommendationId],
    queryFn: () => api.getSetupChatAvailability(recommendationId),
    enabled: context.candidates.length > 0,
    retry: false,
  })
  const inFlight = useRef<AbortController | null>(null)
  // Leaving Look cancels a question still waiting; one cut short then is dropped on the way back.
  useEffect(() => {
    chat.updateLookTurns((list) => list.filter((turn) => turn.response))
    return () => inFlight.current?.abort()
    // Once per visit to Look.
  }, [])
  const ask = useMutation({
    mutationFn: async ({ input, signal }: { input: Input; signal: AbortSignal }) => {
      const started = performance.now()
      const response = await api.askSetupChat(recommendationId, input, signal)
      const remaining = WIZARD_TYPING_MS - (performance.now() - started)
      if (remaining > 0) await new Promise<void>((resolve) => setTimeout(resolve, remaining))
      return response
    },
  })
  const limitReached = chat.lookQuestionsAsked >= QUESTION_LIMIT
  const requestPending = useRef(false)

  function submit(question: string) {
    if (!question || wizardTyping || requestPending.current || limitReached) return
    requestPending.current = true
    const pending: LookTurn = { question, position }
    const language = new Intl.DisplayNames(["en"], { type: "language" }).of(i18n.locale) ?? i18n.locale
    const controller = new AbortController()
    inFlight.current = controller
    setDraft("")
    chat.updateLookTurns((list) => [...list, pending], { asked: 1 })
    ask.mutate(
      {
        input: { ...context, question, language, history: turns.slice(-3).flatMap((turn) => (turn.response ? [{ question: turn.question, reply: turn.response.reply }] : [])) },
        signal: controller.signal,
      },
      {
        onSuccess: (response) => chat.updateLookTurns((list) => list.map((turn) => (turn === pending ? { ...pending, response } : turn))),
        onError: () => {
          // A question that got no answer doesn't count.
          chat.updateLookTurns((list) => list.filter((turn) => turn !== pending), { asked: -1 })
          setDraft((current) => current || question)
        },
        onSettled: () => {
          requestPending.current = false
          if (inFlight.current === controller) inFlight.current = null
        },
      },
    )
  }

  function clearAfter(answerCount: number) {
    chat.updateLookTurns((list) => list.filter((turn) => turn.position <= answerCount))
    ask.reset()
  }

  return {
    available: !!availability.data?.available,
    busy: ask.isPending || wizardTyping,
    failed: ask.isError,
    limitReached,
    draft,
    setDraft,
    turns,
    submit,
    clearAfter,
  }
}

type LookChat = ReturnType<typeof useLookChat>

export function LookChatTurns({ index, chat, name, selected, onSelect, allowed, locked, assistant }: {
  index: number
  chat: LookChat
  name: (id: string) => string
  selected: string
  onSelect: (id: string) => void
  allowed: string[]
  locked: boolean
  assistant: (content: React.ReactNode) => React.ReactNode
}) {
  const { t } = useLingui()
  return chat.turns.map((turn, order) => {
    if (turn.position !== index) return null
    const suggestion = turn.response?.suggestion
    return (
      <div key={order} className="flex min-w-0 flex-col gap-3">
        <p className={cn(USER_BUBBLE, "whitespace-pre-wrap break-words")}>
          <span className="sr-only">{t`You asked:`} </span>
          {turn.question}
        </p>
        {assistant(turn.response ? (
          <>
            <p className="whitespace-pre-wrap break-words">{turn.response.reply}</p>
            {suggestion && allowed.includes(suggestion) && !locked && (
              <button type="button" aria-pressed={selected === suggestion} onClick={() => onSelect(suggestion)}
                className="mt-3 inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium hover:bg-muted aria-pressed:border-[var(--lc-accent)]">
                <Check aria-hidden className={cn("size-4 shrink-0", selected !== suggestion && "invisible")} />
                <span><Trans>Use {name(suggestion)}</Trans></span>
              </button>
            )}
            {!chat.limitReached && order === chat.turns.length - 1 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {turn.response.followUps.map((question, chip) => (
                  <button key={chip} type="button" disabled={chat.busy} onClick={() => chat.submit(question)}
                    className="rounded-full border px-3 py-1 text-sm hover:bg-muted disabled:opacity-60">
                    {question}
                  </button>
                ))}
              </div>
            )}
          </>
        ) : (
          <WizardTyping />
        ))}
      </div>
    )
  })
}

export function LookChatComposer({ chat, onSend }: { chat: LookChat; onSend: () => void }) {
  const { t } = useLingui()

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const message = chat.draft.trim()
    if (!message || chat.busy) return
    onSend()
    chat.submit(message)
  }

  if (!chat.available) return null

  return (
    <div className="sticky bottom-[calc(var(--gd-bar-h,96px)-8px)] z-10 mt-auto bg-[var(--lc-bg)] py-2">
      {chat.failed && (
        <p role="alert" className="mb-2 text-sm text-destructive"><Trans>Couldn’t answer. Check your AI provider and try again.</Trans></p>
      )}
      {chat.limitReached ? (
        <p className="text-sm text-muted-foreground"><Trans>You’ve reached the question limit for this chat.</Trans></p>
      ) : (
        <form onSubmit={submit} className="flex min-h-14 items-end gap-2 rounded-[26px] border border-border bg-background p-2 shadow-sm transition-colors focus-within:border-ring">
          <textarea aria-label={t`Ask something else…`} placeholder={t`Ask something else…`}
            value={chat.draft} onChange={(event) => chat.setDraft(event.target.value)} maxLength={500} rows={1}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return
              event.preventDefault()
              if (!chat.busy) event.currentTarget.form?.requestSubmit()
            }}
            className="max-h-36 min-w-0 flex-1 resize-none overflow-y-auto bg-transparent px-3 py-2 text-[15px] leading-6 outline-none [field-sizing:content]" />
          <button type="submit" aria-label={t`Ask`} disabled={chat.busy || !chat.draft.trim()}
            className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--lc-accent)] text-[var(--lc-accent-ink)] transition-opacity enabled:hover:opacity-85 disabled:opacity-35">
            <ArrowUp className="size-4" aria-hidden />
          </button>
        </form>
      )}
    </div>
  )
}
