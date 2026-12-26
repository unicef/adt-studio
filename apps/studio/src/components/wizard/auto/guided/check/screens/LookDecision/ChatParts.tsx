import type { ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Pencil } from "lucide-react"
import { cn } from "@/lib/utils"
import { usePageThumb } from "@/components/wizard/core/pdf/usePageThumb"
import { Assistant, useAssistantName } from "../../../shared/Assistant"
import { SpeechBubble } from "../../../shared/SpeechBubble"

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

export function Says({ children, replyReady }: { children: ReactNode; replyReady?: boolean }) {
  const { t } = useLingui()
  const name = useAssistantName()
  return (
    <SpeechBubble
      avatar={
        <span className="mt-1 flex w-10 shrink-0">
          <Assistant mood="idle" size={40} replyReady={replyReady} />
        </span>
      }
      className="animate-in fade-in slide-in-from-bottom-2 duration-300 motion-reduce:animate-none"
      bubbleClassName="px-4 py-3.5 leading-[1.55] sm:px-5 before:-left-1 before:top-[18px] before:size-3 before:rounded-[2px]"
    >
      <span className="sr-only">{t`${name} says:`}</span>
      {children}
    </SpeechBubble>
  )
}

export const USER_BUBBLE = "ml-auto max-w-[85%] rounded-[18px] rounded-br-[6px] bg-[var(--lc-accent)] px-4 py-2 text-[15px] text-[var(--lc-accent-ink)]"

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
