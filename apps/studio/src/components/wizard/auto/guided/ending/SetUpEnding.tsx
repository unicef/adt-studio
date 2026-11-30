import { useEffect, useRef } from "react"
import { Plural, Trans, useLingui } from "@lingui/react/macro"
import { ArrowLeft, ArrowRight, Loader2 } from "lucide-react"
import { cn } from "@/lib/utils"
import { ErrorDetails } from "../../errors/ErrorState"
import type { UploadFlow } from "../../../start/upload/useUploadFlow"
import type { ScreenId } from "../check/screens"
import { CreateSays } from "../CreatePanel"
import { WizardPose } from "../shared/WizardPose"
import type { CreateRun } from "../shared/useCreateRun"
import { Confetti, Cover, endKind, NextSteps, useBecameDone, useEndStatus } from "./parts"
import "./ending.css"

type Props = { run: CreateRun; flow: UploadFlow; values: Record<ScreenId, string> | null; onOpen: () => void; onBack: () => void; onRetry: () => void; onRename: () => void }

/**
 * Set up, the last step: the assistant (cheering once the book is set up) says so in its bubble,
 * the book as a card (its cover, name and settings) with what happens next, and the bottom bar,
 * like Check's: Back to the summary on the left, and Open the book where Set up book just was.
 * Setting up converts nothing: the conversion is started from the book page.
 * Not set up (failed): the assistant's bubble says why (CreateSays) and there's nothing under it.
 */
export function SetUpEnding({ run, flow, values, onOpen, onBack, onRetry, onRename }: Props) {
  const { t } = useLingui()
  const became = useBecameDone(run)
  const status = useEndStatus(run)
  const k = endKind(run)
  const done = run.status === "done"
  const cheer = done && !run.warning
  const tags = values ? [values.kind, values.language, run.split ? t`Split into parts` : values.pages, values.look].filter(Boolean) : []
  if (run.status === "failed") return null
  return (
    <section aria-labelledby="gd-end-title" className="flex flex-col gap-4">
      <div className="flex items-end gap-3">
        <WizardPose pose={cheer ? "celebrate" : "thinking"} size={88} className={cn("-mb-1 shrink-0", became && "gd-end-hop")} />
        {/* Read out when it changes: setting up, then set up (or what is left). */}
        <div role="status" className="relative mb-3 min-w-0 flex-1 rounded-[20px] bg-[var(--lc-bubble)] px-5 py-4 text-[16px] leading-[1.5] shadow-[var(--lc-shadow-bubble)] before:absolute before:-left-[8px] before:bottom-[18px] before:size-[18px] before:rotate-45 before:rounded-[3px] before:bg-[var(--lc-bubble)] before:content-[''] lg:text-[17px]">
          <div className="relative">
            <CreateSays run={run} onRetry={onRetry} onRename={onRename} />
          </div>
        </div>
      </div>
      <div className="lc-surface flex gap-6 p-5 lg:gap-8 lg:p-6">
        <Cover src={flow.cover} done={k === "started" || k === "split"} width={156} className="self-start" />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className={cn("inline-flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.08em]", status.tone === "busy" ? "text-muted-foreground" : status.tone === "warn" ? "text-amber-800 dark:text-amber-300" : "text-emerald-800 dark:text-emerald-300")}>
            {status.tone === "busy" ? <Loader2 aria-hidden className="size-3.5 motion-safe:animate-spin" /> : <span aria-hidden className="size-2 rounded-full bg-current" />}
            {status.text}
          </span>
          <h2 id="gd-end-title" className="mt-1 break-words text-[22px] font-semibold leading-tight tracking-[-0.01em]">
            {run.name}
          </h2>
          <p className="mt-0.5 truncate text-[13px] text-foreground/70">
            {flow.file?.name} · <Plural value={flow.pageCount} one="# page" other="# pages" />
          </p>
          {tags.length > 0 && (
            <ul aria-label={t`Settings`} className="mt-3 flex flex-wrap gap-1.5">
              {tags.map((tag) => (
                <li key={tag} className="rounded-full bg-[var(--lc-stage)] px-2.5 py-1 text-[12.5px] font-medium text-foreground/80">
                  {tag}
                </li>
              ))}
            </ul>
          )}
          <div className="my-4 h-px bg-border" />
          <h3 className="text-[12px] font-semibold uppercase tracking-[0.08em] text-foreground/70">
            <Trans>What happens next</Trans>
          </h3>
          <NextSteps run={run} className="mt-3" />
          {done && run.warning && <ErrorDetails detail={run.warning} className="mt-3 items-start [&>button]:-ml-2" />}
        </div>
      </div>
      <EndBar run={run} status={status} onOpen={onOpen} onBack={onBack} cheer={cheer} />
    </section>
  )
}

/** The bottom bar, as on Check: Back, where the book stands, and Open the book where Set up book was. */
function EndBar({ run, status, onOpen, onBack, cheer }: { run: CreateRun; status: { text: string; tone: "busy" | "ok" | "warn" }; onOpen: () => void; onBack: () => void; cheer: boolean }) {
  const done = run.status === "done"
  const open = useRef<HTMLButtonElement>(null)
  // Set up: the button takes focus if nothing else has it, so Enter opens the book.
  useEffect(() => {
    if (!done) return
    const active = document.activeElement
    if (!active || active === document.body || !active.isConnected) open.current?.focus({ preventScroll: true })
  }, [done])
  const seg = status.tone === "busy" ? "bg-[var(--gd-step)]" : status.tone === "warn" ? "bg-amber-400" : "bg-emerald-500"
  return (
    <>
      <div aria-hidden className="h-[76px]" />
      <div className="gd-bar fixed inset-x-0 bottom-0 z-20 border-t border-border bg-[var(--lc-bg)]">
        <div className="mx-auto flex w-full max-w-[760px] items-center justify-between gap-6 px-4 py-4 sm:px-6 lg:max-w-[880px]">
          <div className="flex min-w-0 flex-col gap-1.5">
            <span className="text-[14px] font-semibold">{status.text}</span>
            <span aria-hidden className="flex gap-1">
              {Array.from({ length: 6 }, (_, i) => (
                <span key={i} className={cn("h-1 w-7 rounded-full transition-colors duration-500", seg)} style={{ transitionDelay: `${i * 60}ms` }} />
              ))}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {done && (
              <button type="button" onClick={onBack} className="inline-flex min-h-11 items-center gap-1.5 rounded-[12px] px-3.5 text-[14.5px] font-medium ring-1 ring-border transition-colors hover:bg-[var(--lc-bubble)]">
                <ArrowLeft aria-hidden className="size-4" />
                <Trans>Back</Trans>
              </button>
            )}
            <span className="relative">
              <Confetti on={cheer} />
              <button
                ref={open}
                type="button"
                onClick={done ? onOpen : undefined}
                aria-disabled={!done || undefined}
                className={cn(
                  "group relative z-[1] inline-flex h-12 min-w-[168px] items-center justify-center gap-2 whitespace-nowrap rounded-[14px] px-7 text-[15.5px] font-semibold transition-[background-color,transform,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-brand-500",
                  done ? "bg-[var(--lc-accent)] text-[var(--lc-accent-ink)] shadow-[0_10px_26px_-10px_rgba(43,127,255,0.7)] hover:bg-[var(--lc-accent-hover)] active:scale-[0.97]" : "cursor-default bg-[var(--lc-stage)] text-foreground/70",
                )}
              >
                {done ? (
                  <>
                    <Trans>Open the book</Trans>
                    <ArrowRight aria-hidden className="size-4 transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none" />
                  </>
                ) : (
                  <>
                    <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" />
                    {run.status === "extracting" ? <Trans>Almost done…</Trans> : <Trans>Saving your book…</Trans>}
                  </>
                )}
              </button>
            </span>
          </div>
        </div>
      </div>
    </>
  )
}
