import { useRef, useState, type FormEvent } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { useMutation, useQuery } from "@tanstack/react-query"
import { ArrowUp, Check } from "lucide-react"
import { api } from "@/api/client"
import { cn } from "@/lib/utils"

/**
 * The Look chat's "Ask something else…" box: a free question answered by the AI from facts the app
 * controls, with an optional layout to confirm. Experimental: only where the API mounts its route
 * (staging builds of PR 1276 and local labs, VITE_STAGING_RENDER_DECISION / ADT_LAB), so every other
 * build shows the chat without it and never asks for the route.
 */
const ASK_BOX_ON = import.meta.env.VITE_STAGING_RENDER_DECISION === "1"

type Input = Parameters<typeof api.askLookLab>[0]
type Reply = Awaited<ReturnType<typeof api.askLookLab>>
type Turn = { question: string; position: number; response?: Reply }

const QUESTION_LIMIT = 4
export const WIZARD_TYPING_MS = 1700

export function WizardTyping() {
  return (
    <span role="status" className="flex w-fit items-center gap-1.5 py-1.5">
      <span className="sr-only"><Trans>Thinking…</Trans></span>
      <span aria-hidden className="size-1.5 rounded-full bg-muted-foreground motion-safe:animate-pulse" />
      <span aria-hidden className="size-1.5 rounded-full bg-muted-foreground motion-safe:animate-pulse [animation-delay:180ms]" />
      <span aria-hidden className="size-1.5 rounded-full bg-muted-foreground motion-safe:animate-pulse [animation-delay:360ms]" />
    </span>
  )
}

export function useLookChat(context: Omit<Input, "history" | "question" | "language">, position: number, wizardTyping: boolean) {
  const { i18n } = useLingui()
  const [draft, setDraft] = useState("")
  const [turns, setTurns] = useState<Turn[]>([])
  const availability = useQuery({
    queryKey: ["look-lab-chat-availability"],
    queryFn: api.getLookLabAvailability,
    enabled: ASK_BOX_ON && context.candidates.length > 0,
    retry: false,
  })
  const ask = useMutation({
    mutationFn: async (input: Input) => {
      const started = performance.now()
      const response = await api.askLookLab(input)
      const remaining = WIZARD_TYPING_MS - (performance.now() - started)
      if (remaining > 0) await new Promise<void>((resolve) => setTimeout(resolve, remaining))
      return response
    },
  })
  const limitReached = turns.length >= QUESTION_LIMIT
  const requestPending = useRef(false)

  function submit(question: string) {
    if (!question || wizardTyping || requestPending.current || limitReached) return
    requestPending.current = true
    const pending = { question, position }
    const language = new Intl.DisplayNames(["en"], { type: "language" }).of(i18n.locale) ?? i18n.locale
    setDraft("")
    setTurns((previous) => [...previous, pending])
    ask.mutate({
      ...context,
      question,
      language,
      history: turns.slice(-3).flatMap((turn) =>
        turn.response ? [{ question: turn.question, reply: turn.response.reply }] : []),
    }, {
      onSuccess: (response) => setTurns((previous) =>
        previous.map((turn) => turn === pending ? { ...pending, response } : turn)),
      onError: () => {
        setTurns((previous) => previous.filter((turn) => turn !== pending))
        setDraft((current) => current || question)
      },
      onSettled: () => { requestPending.current = false },
    })
  }

  function clearAfter(answerCount: number) {
    setTurns((previous) => previous.filter((turn) => turn.position <= answerCount))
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
  return chat.turns.map((turn, order) => {
    if (turn.position !== index) return null
    const suggestion = turn.response?.suggestion
    return (
      <div key={order} className="flex min-w-0 flex-col gap-3">
        <p className="ml-auto max-w-[85%] whitespace-pre-wrap break-words rounded-[18px] rounded-br-[6px] bg-[var(--lc-accent)] px-4 py-2 text-[15px] text-[var(--lc-accent-ink)]">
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
    <div className="sticky bottom-[calc(var(--gd-bar-h,96px)-8px)] z-10 mt-auto bg-[var(--lc-page,var(--background))] py-2">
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
