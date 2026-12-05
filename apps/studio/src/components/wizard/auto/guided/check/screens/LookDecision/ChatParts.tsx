import type { ReactNode, Ref } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Pencil } from "lucide-react"
import { cn } from "@/lib/utils"
import { usePageThumb } from "@/components/wizard/core/pdf/usePageThumb"
import { Assistant, useAssistantName } from "../../../shared/Assistant"

/** The pieces of the Look chat: the assistant's turns, the person's replies, answer chips, a page of the book, and the typing dots. */

/** How long the assistant "types" before its next turn. */
export const WIZARD_TYPING_MS = 1700

export function WizardTyping() {
  return (
    <span role="status" className="flex w-fit items-center gap-1.5 py-1.5">
      <span className="sr-only">
        <Trans>Thinking…</Trans>
      </span>
      <span aria-hidden className="size-1.5 rounded-full bg-muted-foreground motion-safe:animate-pulse" />
      <span aria-hidden className="size-1.5 rounded-full bg-muted-foreground motion-safe:animate-pulse [animation-delay:180ms]" />
      <span aria-hidden className="size-1.5 rounded-full bg-muted-foreground motion-safe:animate-pulse [animation-delay:360ms]" />
    </span>
  )
}

/** One turn of the assistant: its avatar and bubble, sliding in when it arrives. */
export function Says({ children }: { children: ReactNode }) {
  const { t } = useLingui()
  const name = useAssistantName()
  return (
    <div className="flex items-start gap-3 animate-in fade-in slide-in-from-bottom-2 duration-300 motion-reduce:animate-none">
      <span className="mt-1 flex w-10 shrink-0">
        <Assistant mood="idle" size={40} />
      </span>
      <div className="relative min-w-0 flex-1 rounded-[20px] bg-[var(--lc-bubble)] px-4 py-3.5 text-[16px] leading-[1.55] shadow-[var(--lc-shadow-bubble)] before:absolute before:-left-1 before:top-[18px] before:size-3 before:rotate-45 before:rounded-[2px] before:bg-[var(--lc-bubble)] before:content-[''] sm:px-5 lg:text-[17px]">
        {/* Who is speaking, for screen readers (the avatar is a picture). */}
        <span className="sr-only">{t`${name} says:`}</span>
        {children}
      </div>
    </div>
  )
}

/** The person's side of the chat, on the right. */
export const USER_BUBBLE = "ml-auto max-w-[85%] rounded-[18px] rounded-br-[6px] bg-[var(--lc-accent)] px-4 py-2 text-[15px] text-[var(--lc-accent-ink)]"

/** The person's answer; pressing it asks that question again. `label` is the answer in words, for its accessible name. */
export function Reply({ children, onEdit, disabled, label }: { children: ReactNode; onEdit: () => void; disabled: boolean; label: string }) {
  const { t } = useLingui()
  return (
    <div className="flex justify-end animate-in fade-in slide-in-from-bottom-1 duration-200 motion-reduce:animate-none">
      <button type="button" onClick={onEdit} disabled={disabled} title={t`Change this answer`} aria-label={t`You said: ${label}. Change your answer`} className={cn(USER_BUBBLE, "group ml-0 inline-flex items-center gap-2 font-medium disabled:opacity-60")}>
        {children}
        <Pencil aria-hidden className="size-3.5 opacity-70 group-hover:opacity-100" />
      </button>
    </div>
  )
}

/** One answer to pick. The first of the current question carries `data-look-next`, where "Pick the layout" sends focus. */
export function Chip({ onClick, children, disabled, next, ref }: { onClick: () => void; children: ReactNode; disabled: boolean; next?: boolean; ref?: Ref<HTMLButtonElement> }) {
  return (
    <button ref={ref} type="button" data-look-next={next || undefined} onClick={onClick} disabled={disabled} className="rounded-full border bg-background px-3 py-1.5 text-sm font-medium transition-colors hover:border-[var(--lc-accent)] disabled:opacity-60">
      {children}
    </button>
  )
}

/** A page of the person's PDF, with its number. */
export function Thumb({ file, page, className }: { file: File | null | undefined; page: number; className?: string }) {
  const src = usePageThumb(file, page, 320)
  return (
    <span className={cn("relative block shrink-0 overflow-hidden rounded-[10px] bg-[var(--lc-stage,var(--muted))] ring-1 ring-black/5", className)}>
      {src ? <img src={src} alt="" className="block h-full w-full object-contain" /> : <span className="block h-full w-full animate-pulse" />}
      <span className="absolute left-1 top-1 rounded-full bg-black/60 px-1.5 text-[10px] font-semibold leading-4 text-white">
        <Trans>p. {page}</Trans>
      </span>
    </span>
  )
}
