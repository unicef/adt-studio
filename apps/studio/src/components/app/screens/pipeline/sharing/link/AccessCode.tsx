import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Check, Copy, KeyRound, Loader2, LockOpen, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useCopyLink } from "@/hooks/use-copy-link"
import { cn } from "@/lib/utils"
import { generateAccessCode } from "@/components/pipeline/stages/publish/access-code"
import type { DashLink } from "@/components/pipeline/stages/publish/dashboard/dashboard-data"
import { PRIMARY, QUIET, Small } from "./parts"

type Asking = "rotate" | "remove" | null

/**
 * The code readers type, and the ways to change it. Both changes ask first: a new code locks out everyone on the old
 * one, and no code opens the book to anyone with the link. `full` adds the ways out of having a code (Link settings).
 */
export function AccessCode({ link, full = false }: { link: DashLink; full?: boolean }) {
  const { t } = useLingui()
  const [asking, setAsking] = useState<Asking>(null)
  /** The code was changed here: what to do next is said until something else happens. */
  const [changed, setChanged] = useState<"new" | "none" | null>(null)
  const askId = useId()
  const copy = useCopyLink(link.accessCode ?? "")
  const locked = !link.workerReachable || link.isUpdating || link.accessBusy
  const rotate = useRef<HTMLButtonElement>(null)
  const remove = useRef<HTMLButtonElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  /** Where the keyboard goes when the question leaves: its own button, or after a change the next thing to do. */
  const back = useRef<"rotate" | "remove" | "next" | null>(null)
  useEffect(() => {
    if (asking !== null || link.accessBusy || !back.current) return
    const to = { rotate, remove, next }[back.current].current
    back.current = null
    const at = document.activeElement
    if (!at || at === document.body || at.getAttribute("role") === "dialog") to?.focus()
  }, [asking, link.accessBusy])

  const change = (code: string | null) => {
    link.clearFailures()
    setChanged(null)
    link.setAccessCode(code, () => setChanged(code === null ? "none" : "new"))
    back.current = "next"
    setAsking(null)
  }
  const ask = (what: Asking) => {
    link.clearFailures()
    setChanged(null)
    setAsking(what)
  }

  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-[13px] text-muted-foreground">
            <Trans>Access code</Trans>
          </span>
          {link.hasAccessCode && link.accessCode ? (
            <span data-testid="sharing-code" className="min-w-0 truncate text-[32px] leading-10 font-semibold tracking-[0.12em] text-foreground">
              {link.accessCode}
            </span>
          ) : link.hasAccessCode ? (
            <span className="text-[14px] leading-5 text-foreground">
              <Trans>A code is required, but it was set on another computer. Make a new one to see it here.</Trans>
            </span>
          ) : (
            <span className="text-[15px] leading-6 font-medium text-foreground">
              <Trans>None — anyone with the link can open it.</Trans>
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {link.hasAccessCode && link.accessCode && (
            <Button ref={next} variant="ghost" size="sm" className={QUIET} onClick={() => void copy.copy()}>
              {copy.copied ? <Check aria-hidden /> : <Copy aria-hidden />}
              {copy.copied ? <Trans>Copied</Trans> : full ? <Trans>Copy code</Trans> : <Trans>Copy</Trans>}
            </Button>
          )}
          <span role="status" className="sr-only">
            {copy.copied ? t`Code copied` : ""}
          </span>
          {!full && link.hasAccessCode && asking === null && (
            <Button ref={rotate} variant="ghost" size="sm" className={QUIET} disabled={locked} onClick={() => ask("rotate")}>
              {link.accessBusy && <Loader2 aria-hidden className="motion-safe:animate-spin" />}
              <Trans>New code</Trans>
            </Button>
          )}
          {!link.hasAccessCode && (
            <Button ref={next} variant="outline" size="sm" className={QUIET} disabled={locked} onClick={() => change(generateAccessCode())}>
              {link.accessBusy ? <Loader2 aria-hidden className="motion-safe:animate-spin" /> : <KeyRound aria-hidden />}
              <Trans>Add a code</Trans>
            </Button>
          )}
        </div>
      </div>
      {full && link.hasAccessCode && asking === null && (
        <div className="-ml-2.5 flex flex-wrap items-center gap-1">
          <Button ref={rotate} variant="ghost" size="sm" className={QUIET} disabled={locked} onClick={() => ask("rotate")}>
            {link.accessBusy ? <Loader2 aria-hidden className="motion-safe:animate-spin" /> : <RefreshCw aria-hidden />}
            <Trans>Generate new code</Trans>
          </Button>
          <Button ref={remove} variant="ghost" size="sm" className={QUIET} disabled={locked} onClick={() => ask("remove")}>
            <LockOpen aria-hidden />
            <Trans>Remove code</Trans>
          </Button>
        </div>
      )}
      {asking !== null && (
        <Ask
          id={askId}
          title={asking === "rotate" ? <Trans>Make a new code?</Trans> : <Trans>Remove the code?</Trans>}
          body={
            asking === "rotate" ? (
              <Trans>Everyone using the current code is locked out until you send them the new one.</Trans>
            ) : (
              <Trans>Anyone with the link will be able to open the book — no code needed.</Trans>
            )
          }
          confirm={asking === "rotate" ? <Trans>Generate new code</Trans> : <Trans>Remove the code</Trans>}
          keep={<Trans>Keep this one</Trans>}
          disabled={locked}
          onConfirm={() => change(asking === "rotate" ? generateAccessCode() : null)}
          onKeep={() => {
            back.current = asking
            setAsking(null)
          }}
        />
      )}
      <div role="status">
        {changed && !link.accessBusy && (
          <Small className="text-emerald-700 dark:text-emerald-300">
            {changed === "new" ? <Trans>That's the new code. Send it to your readers — the old one no longer works.</Trans> : <Trans>The code is gone. Anyone with the link can open the book now.</Trans>}
          </Small>
        )}
      </div>
    </div>
  )
}

/**
 * A question in place, with the keyboard on the safe answer; Escape is the safe answer too (`data-ask`: a dialog
 * around it stays open).
 */
export function Ask({
  id,
  title,
  body,
  confirm,
  keep,
  disabled,
  onConfirm,
  onKeep,
}: {
  id: string
  title: ReactNode
  body: ReactNode
  confirm: ReactNode
  keep: ReactNode
  disabled?: boolean
  onConfirm: () => void
  onKeep: () => void
}) {
  return (
    <div
      role="group"
      data-ask=""
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-body`}
      onKeyDown={(event) => {
        if (event.key === "Escape") onKeep()
      }}
      className="flex flex-col gap-1 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-3 dark:border-amber-500/40 dark:bg-amber-500/10"
    >
      <p id={`${id}-title`} className="text-[14px] font-semibold text-foreground">
        {title}
      </p>
      <p id={`${id}-body`} className="text-[13px] leading-5 text-foreground/75">
        {body}
      </p>
      <div className="flex flex-wrap items-center gap-2 pt-1.5">
        <Button size="sm" className={cn(PRIMARY, "h-8 px-3 text-[13px]")} disabled={disabled} onClick={onConfirm}>
          {confirm}
        </Button>
        <Button autoFocus size="sm" variant="ghost" className={QUIET} onClick={onKeep}>
          {keep}
        </Button>
      </div>
    </div>
  )
}
