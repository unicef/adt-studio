import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { useMutation, useQuery } from "@tanstack/react-query"
import { ArrowUp, Check } from "lucide-react"
import { SETUP_CHAT_HISTORY_LIMIT, SETUP_CHAT_QUESTION_LIMIT, SETUP_CHAT_QUESTION_MAX, SETUP_CHAT_REPLY_MAX } from "@adt/types"
import { api, ApiError } from "@/api/client"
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

/** Questions kept to a sane height (no wall of blank lines) and within the API's limit. */
const tidy = (question: string) => question.replace(/\n{3,}/g, "\n\n").slice(0, SETUP_CHAT_QUESTION_MAX)

export function useLookChat(chat: Answers, recommendationId: string, context: Omit<Input, "history" | "question" | "locale">, position: number, wizardTyping: boolean) {
  const { i18n } = useLingui()
  const [draft, setDraft] = useState("")
  // What the server said stops the chat: its question limit, or a reading it no longer holds.
  const [stopped, setStopped] = useState<"limit" | "expired" | null>(null)
  // Why the last question failed: the question itself (too long, rejected) or the AI provider.
  const [failedOn, setFailedOn] = useState<"question" | "provider">("provider")
  const turns = chat.lookTurns
  const availability = useQuery({
    queryKey: ["setup-chat-availability", recommendationId],
    queryFn: () => api.getSetupChatAvailability(recommendationId),
    enabled: context.candidates.length > 0,
    retry: false,
  })
  const inFlight = useRef<AbortController | null>(null)
  // Once per visit, even when React runs the effect twice (StrictMode): the give-back below must not repeat.
  const gaveBack = useRef(false)
  // Leaving Look cancels a question still waiting. On the way back it's dropped, doesn't count (the
  // server only counts answered ones), and its words come back in the box.
  useEffect(() => {
    const cut = chat.lookTurns.filter((turn) => !turn.response)
    if (cut.length && !gaveBack.current) {
      gaveBack.current = true
      chat.updateLookTurns((list) => list.filter((turn) => turn.response), { asked: -cut.length })
      setDraft((current) => current || cut[cut.length - 1]!.question)
    }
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
  const limitReached = chat.lookQuestionsAsked >= SETUP_CHAT_QUESTION_LIMIT || stopped === "limit"
  const requestPending = useRef(false)

  function submit(asked: string) {
    const question = tidy(asked)
    if (!question.trim() || wizardTyping || requestPending.current || limitReached || stopped) return
    requestPending.current = true
    const pending: LookTurn = { question, position }
    const controller = new AbortController()
    inFlight.current = controller
    setDraft("")
    chat.updateLookTurns((list) => [...list, pending], { asked: 1 })
    ask.mutate(
      {
        input: { ...context, question, locale: i18n.locale, history: turns.slice(-SETUP_CHAT_HISTORY_LIMIT).flatMap((turn) => (turn.response ? [{ question: tidy(turn.question), reply: turn.response.reply.slice(0, SETUP_CHAT_REPLY_MAX) }] : [])) },
        signal: controller.signal,
      },
      {
        onSuccess: (response) => chat.updateLookTurns((list) => list.map((turn) => (turn === pending ? { ...pending, response } : turn))),
        onError: (error) => {
          // A question that got no answer doesn't count.
          chat.updateLookTurns((list) => list.filter((turn) => turn !== pending), { asked: -1 })
          const code = error instanceof ApiError ? error.code : null
          if (code === "limit" || code === "expired") setStopped(code)
          else {
            setFailedOn(error instanceof ApiError && (error.status === 400 || error.status === 413) ? "question" : "provider")
            setDraft((current) => current || question)
          }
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
    failed: ask.isError && !stopped,
    failedOn,
    expired: stopped === "expired",
    left: Math.max(0, SETUP_CHAT_QUESTION_LIMIT - chat.lookQuestionsAsked),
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
        <p dir="auto" className={cn(USER_BUBBLE, "whitespace-pre-wrap break-words")}>
          <span className="sr-only">{t`You asked:`} </span>
          {turn.question}
        </p>
        {assistant(turn.response ? (
          <>
            <p dir="auto" className="whitespace-pre-wrap break-words">{turn.response.reply}</p>
            {/* One "Use …" per layout: on the latest reply that suggests it. */}
            {suggestion && allowed.includes(suggestion) && !locked && !chat.turns.slice(order + 1).some((later) => later.response?.suggestion === suggestion) && (
              <button type="button" aria-pressed={selected === suggestion} onClick={() => onSelect(suggestion)}
                className="mt-3 inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium hover:bg-muted aria-pressed:border-[var(--lc-accent)]">
                {selected === suggestion && <Check aria-hidden className="size-4 shrink-0" />}
                <span><Trans comment="{0} is a page layout's name, as the screen shows it">Use {name(suggestion)}</Trans></span>
              </button>
            )}
            {!chat.limitReached && order === chat.turns.length - 1 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {turn.response.followUps.map((question, chip) => (
                  <button key={chip} type="button" dir="auto" disabled={chat.busy} onClick={() => chat.submit(question)}
                    className="max-w-full break-words rounded-full border px-3 py-1 text-left text-sm hover:bg-muted disabled:opacity-60">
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
  // Whether the box had focus: when it's replaced by the limit or expired note, focus moves to that note.
  const boxFocused = useRef(false)
  const left = plural(chat.left, { one: "# question left", other: "# questions left" })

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
        <p role="alert" className="mb-2 text-sm text-destructive">
          {chat.failedOn === "question" ? <Trans>Couldn’t take that question. Shorten it and try again.</Trans> : <Trans>Couldn’t answer. Check your AI provider and try again.</Trans>}
        </p>
      )}
      {chat.expired ? (
        <ChatNote focus={boxFocused.current}><Trans>This reading of the PDF has expired, so I can’t answer more questions. Upload the PDF again to ask more.</Trans></ChatNote>
      ) : chat.limitReached ? (
        <ChatNote focus={boxFocused.current}><Trans>You’ve reached the question limit for this chat.</Trans></ChatNote>
      ) : (
        <form onSubmit={submit} onFocus={() => (boxFocused.current = true)} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) boxFocused.current = false }} className="flex min-h-14 items-end gap-2 rounded-[26px] border border-border bg-background p-2 shadow-sm transition-colors focus-within:border-ring">
          <textarea dir="auto" aria-label={t`Ask something else…`} aria-describedby="gd-questions-left" placeholder={t`Ask something else… (${left})`}
            value={chat.draft} onChange={(event) => chat.setDraft(event.target.value)} maxLength={SETUP_CHAT_QUESTION_MAX} rows={1}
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
          <span id="gd-questions-left" className="sr-only">{left}</span>
        </form>
      )}
    </div>
  )
}

/** The note that replaces the box: announced, and given focus when the box had it (so focus isn't lost). */
function ChatNote({ focus, children }: { focus: boolean; children: ReactNode }) {
  const ref = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (focus) ref.current?.focus()
    // Only when it appears.
  }, [])
  return (
    <p ref={ref} role="status" tabIndex={-1} className="-mx-2 rounded-md px-2 py-1 text-sm text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {children}
    </p>
  )
}
