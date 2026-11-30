/* eslint-disable lingui/no-unlocalized-strings -- dev-only design lab, never shipped */
import type { CSSProperties, ReactNode } from "react"
import { AlertTriangle, Check, KeyRound, Loader2, Scissors } from "lucide-react"
import { cn } from "@/lib/utils"
import { QUESTION } from "../../check/SurePick"
import { UNDER_REPLY, WizardReply } from "../../check/WizardReply"
import { CreateFailed } from "../../shared/Create"
import { WizardPose } from "../../shared/WizardPose"
import type { EndingProps } from "../LabContext"
import { busy, celebrates, Confetti, Cover, doneLine, endKind, headline, NextSteps, OpenButton, Settings, subLine, useBecameDone, Warning } from "./parts"

export const END_VARIANTS = [
  { value: "now", label: "Now" },
  { value: "card", label: "A · Book card" },
  { value: "celebrate", label: "B · Celebrate" },
  { value: "journey", label: "C · Journey" },
  { value: "bar", label: "D · Reply + bar" },
  { value: "cardbar", label: "E · Card + bar" },
] as const

export type Ending = { says: (p: EndingProps) => ReactNode; Panel: (p: EndingProps) => ReactNode }

/** Not set up: the shipped failure message (Try again / Choose a new name), whatever the variant. */
const failed = (p: EndingProps) => (p.run.status === "failed" ? <CreateFailed run={p.run} current onRetry={p.onRetry} onRename={p.onRename} /> : null)

function Eyebrow({ run }: { run: EndingProps["run"] }) {
  const k = endKind(run)
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.08em]", busy(k) ? "text-muted-foreground" : k === "warning" || k === "no-ai" ? "text-amber-700 dark:text-amber-300" : "text-emerald-700 dark:text-emerald-300")}>
      {busy(k) ? <Loader2 className="size-3.5 motion-safe:animate-spin" /> : <span className="size-2 rounded-full bg-current" />}
      {busy(k) ? "Setting up" : k === "warning" ? "Set up · pages not ready" : k === "no-ai" ? "Set up · needs an AI provider" : "Set up"}
    </span>
  )
}

const label = "text-[12px] font-semibold uppercase tracking-[0.08em] text-muted-foreground"

/** A · Book card + next steps: the assistant's "Done" in the bubble, then the book as a card with what happens next and one big Open. */
const card: Ending = {
  says: (p) => failed(p) ?? <p>{doneLine(p.run)}</p>,
  Panel: function CardEnding({ run, flow, values, onOpen }) {
    if (run.status === "failed") return null
    const done = run.status === "done"
    return (
      <div className="lc-surface relative flex gap-6 p-5 lg:gap-8 lg:p-6">
        <div className="relative shrink-0 self-start">
          <Confetti on={celebrates(run)} count={16} spread={130} />
          <Cover flow={flow} done={done} width={156} className="relative z-[1]" />
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <Eyebrow run={run} />
          <h3 className="mt-1 truncate text-[22px] font-semibold leading-tight tracking-[-0.01em]">{run.name}</h3>
          <p className="mt-0.5 truncate text-[13px] text-muted-foreground">
            {flow.file?.name} · {flow.pageCount} pages
          </p>
          <Settings values={values} run={run} className="mt-3" />
          <div className="my-4 h-px bg-border" />
          <p className={label}>What happens next</p>
          <NextSteps run={run} className="mt-3" />
          <Warning run={run} />
          <div className="mt-5">
            <OpenButton run={run} onOpen={onOpen} />
          </div>
        </div>
      </div>
    )
  },
}

/** B · Celebration moment: no bubble; the assistant cheers in the middle (a short confetti burst), the book as a small card, next steps as tiles, one big Open. */
const celebrate: Ending = {
  says: failed,
  Panel: function CelebrateEnding({ run, flow, values, onOpen }) {
    const became = useBecameDone(run)
    if (run.status === "failed") return null
    const done = run.status === "done"
    return (
      <div className="flex flex-col items-center text-center">
        <div className="relative grid place-items-center">
          <Confetti on={celebrates(run)} count={36} spread={280} />
          <WizardPose pose={celebrates(run) ? "celebrate" : "thinking"} size={124} className={cn("relative z-[1]", became && "lab-hop")} />
        </div>
        <h2 role="status" className="mt-1 text-[28px] font-semibold leading-tight tracking-[-0.02em] lg:text-[32px]">
          {headline(run)}
        </h2>
        <p className="mt-1.5 max-w-[600px] text-[16px] leading-normal text-foreground/75">{subLine(run)}</p>
        <div className="lc-surface mt-5 flex w-full max-w-[620px] items-center gap-4 p-3.5 text-left">
          <Cover flow={flow} done={done} width={60} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[16px] font-semibold">{run.name}</p>
            <Settings values={values} run={run} className="mt-1.5" />
          </div>
        </div>
        <NextSteps run={run} tiles className="mt-3 w-full max-w-[880px] text-left" />
        <Warning run={run} />
        <OpenButton run={run} onOpen={onOpen} size="xl" className="mt-6" />
      </div>
    )
  },
}

type Mark = "done" | "now" | "todo" | "warn" | "wait"

/** C · Journey: the book (a cover that lands with some depth) beside the road it took, each part ticking off; the last ones say what is still ahead. */
const journey: Ending = {
  says: (p) => failed(p) ?? <p>{doneLine(p.run)}</p>,
  Panel: function JourneyEnding({ run, flow, values, onOpen }) {
    const became = useBecameDone(run)
    if (run.status === "failed") return null
    const k = endKind(run)
    const done = run.status === "done"
    const four: { mark: Mark; title: string; text: string; icon?: ReactNode } =
      k === "started"
        ? { mark: "todo", title: "Start the conversion", text: "Open the book and start it from its page." }
        : k === "no-ai"
          ? { mark: "wait", title: "Convert the pages", text: "Needs an AI provider: set one up in Settings, then start it from the book page.", icon: <KeyRound className="size-3" /> }
          : k === "split"
            ? { mark: "wait", title: "Share the parts", text: "Each person converts their own pages; they merge back into this book.", icon: <Scissors className="size-3" /> }
            : k === "warning"
              ? { mark: "warn", title: "Pages not ready", text: "Get them ready from the book page.", icon: <AlertTriangle className="size-3" /> }
              : { mark: "todo", title: "Start the conversion", text: "Open the book and start it from its page." }
    const road: { mark: Mark; title: string; text: string; icon?: ReactNode }[] = [
      { mark: "done", title: "Read your PDF", text: `${flow.pageCount} pages.` },
      { mark: "done", title: "Picked the settings together", text: "Your answers are saved with the book." },
      { mark: done || k === "extracting" ? "done" : "now", title: "Set up the book", text: done || k === "extracting" ? "Saved in your library." : "Saving it now…" },
      four,
      { mark: "todo", title: "Review each page", text: "Check the pages in the editor and fix what you want." },
    ]
    return (
      <div className="lc-surface flex gap-8 p-6 lg:gap-10 lg:p-7">
        <div className="relative shrink-0 self-start pt-2" style={{ perspective: "900px" }}>
          <Confetti on={celebrates(run)} count={14} spread={120} />
          <Cover flow={flow} done={done} width={180} tilt className={cn("relative z-[1]", became && "lab-land")} />
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <Eyebrow run={run} />
          <h3 className="mt-1 truncate text-[24px] font-semibold leading-tight tracking-[-0.015em]">{run.name}</h3>
          <Settings values={values} run={run} className="mt-2.5" />
          <ol className="relative mt-5 flex flex-col gap-3.5">
            {road.map((r, i) => (
              <li key={r.title} className="relative flex gap-3" style={{ "--i": i } as CSSProperties}>
                {i < road.length - 1 && <span aria-hidden className={cn("absolute left-[11px] top-6 h-[calc(100%-4px)] w-0.5 rounded-full", r.mark === "done" ? "bg-emerald-400/70" : "bg-border")} />}
                <span className={cn("relative grid size-6 shrink-0 place-items-center rounded-full text-white", r.mark === "done" && "bg-emerald-500", r.mark === "now" && "bg-[var(--lc-accent)]", r.mark === "warn" && "bg-amber-500", r.mark === "wait" && "bg-[var(--lc-accent-soft)] text-[var(--lc-accent-text)] ring-1 ring-brand-200", r.mark === "todo" && "bg-[var(--lc-bubble)] ring-[1.5px] ring-border", became && r.mark === "done" && "lab-tick")}>
                  {r.mark === "done" ? <Check className="size-3.5 stroke-[3]" /> : r.mark === "now" ? <span className="size-2 rounded-full bg-white motion-safe:animate-pulse" /> : r.icon}
                </span>
                <span className="flex min-w-0 flex-col pt-0.5">
                  <span className={cn("text-[14.5px] font-semibold leading-tight", r.mark === "todo" && "text-muted-foreground")}>{r.title}</span>
                  <span className="text-[13px] leading-snug text-muted-foreground">{r.text}</span>
                </span>
              </li>
            ))}
          </ol>
          <Warning run={run} />
          <div className="mt-5">
            <OpenButton run={run} onOpen={onOpen} />
          </div>
        </div>
      </div>
    )
  },
}

/** D · Reply + bar: the ending reads like a Check screen: its title, the assistant's reply holding the book, next steps under it, and Open the book in the bottom bar, where Set up book just was. */
const bar: Ending = {
  says: failed,
  Panel: function BarEnding({ run, flow, values, onOpen }) {
    if (run.status === "failed") return null
    const done = run.status === "done"
    return (
      <section aria-labelledby="lab-end-title" className="flex flex-col gap-3 lg:gap-4">
        <h2 id="lab-end-title" className={QUESTION}>
          {done ? `“${run.name}” is set up` : "Setting up your book…"}
        </h2>
        <WizardReply says={doneLine(run)} className="mb-1">
          <div className="flex items-center gap-4 rounded-[16px] bg-[var(--lc-stage)]/70 p-3">
            <Cover flow={flow} done={done} width={68} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[16px] font-semibold">{run.name}</p>
              <p className="truncate text-[12.5px] text-muted-foreground">
                {flow.file?.name} · {flow.pageCount} pages
              </p>
              <Settings values={values} run={run} className="mt-2" />
            </div>
          </div>
        </WizardReply>
        <div className={cn(UNDER_REPLY, "flex flex-col gap-3")}>
          <p className={label}>What happens next</p>
          <NextSteps run={run} />
          <Warning run={run} />
        </div>
        <div aria-hidden className="h-[76px]" />
        <div className="gd-bar fixed inset-x-0 bottom-0 z-20 border-t border-border bg-[var(--lc-bg)]">
          <div className="mx-auto flex w-full max-w-[760px] items-center justify-between gap-6 px-4 py-4 sm:px-6 lg:max-w-[880px]">
            <div className="flex min-w-0 flex-col gap-1.5">
              <span className="text-[14px] font-semibold">{!done ? "Setting up" : run.warning ? "Set up · one thing left" : "All set"}</span>
              <span aria-hidden className="flex gap-1">
                {Array.from({ length: 6 }, (_, i) => (
                  <span key={i} className={cn("h-1 w-7 rounded-full transition-colors duration-500", done ? (run.warning ? "bg-amber-400" : "bg-emerald-500") : "bg-[var(--gd-step)]")} style={{ transitionDelay: `${i * 60}ms` }} />
                ))}
              </span>
            </div>
            <span className="relative">
              <Confetti on={celebrates(run)} count={18} spread={110} />
              <OpenButton run={run} onOpen={onOpen} className="relative z-[1] min-w-[168px]" />
            </span>
          </div>
        </div>
      </section>
    )
  },
}

/** The bottom bar of the ending: where it stands, and Open the book where Set up book just was. */
function EndBar({ run, onOpen }: Pick<EndingProps, "run" | "onOpen">) {
  const k = endKind(run)
  const done = run.status === "done"
  const tone = !done ? "bg-[var(--gd-step)]" : k === "warning" || k === "no-ai" ? "bg-amber-400" : "bg-emerald-500"
  return (
    <>
      <div aria-hidden className="h-[76px]" />
      <div className="gd-bar fixed inset-x-0 bottom-0 z-20 border-t border-border bg-[var(--lc-bg)]">
        <div className="mx-auto flex w-full max-w-[760px] items-center justify-between gap-6 px-4 py-4 sm:px-6 lg:max-w-[880px]">
          <div className="flex min-w-0 flex-col gap-1.5">
            <span className="text-[14px] font-semibold">{!done ? "Setting up" : k === "warning" ? "Set up · one thing left" : k === "no-ai" ? "Set up · needs an AI provider" : "Set up"}</span>
            <span aria-hidden className="flex gap-1">
              {Array.from({ length: 6 }, (_, i) => (
                <span key={i} className={cn("h-1 w-7 rounded-full transition-colors duration-500", tone)} style={{ transitionDelay: `${i * 60}ms` }} />
              ))}
            </span>
          </div>
          <span className="relative">
            <Confetti on={celebrates(run)} count={18} spread={110} />
            <OpenButton run={run} onOpen={onOpen} className="relative z-[1] min-w-[168px]" />
          </span>
        </div>
      </div>
    </>
  )
}

/** E · Card + bar: the cheering assistant (celebrate's picture) says Done in its bubble, the book card with what happens next under it, and Open the book in the bottom bar, where Set up book just was. */
const cardbar: Ending = {
  says: failed,
  Panel: function CardBarEnding({ run, flow, values, onOpen }) {
    const became = useBecameDone(run)
    if (run.status === "failed") return null
    const done = run.status === "done"
    return (
      <section aria-label="Your book" className="flex flex-col gap-4">
        <div className="flex items-end gap-3">
          <WizardPose pose={celebrates(run) ? "celebrate" : "thinking"} size={88} className={cn("-mb-1 shrink-0", became && "lab-hop")} />
          <div role="status" className="relative mb-3 min-w-0 flex-1 rounded-[20px] bg-[var(--lc-bubble)] px-5 py-4 text-[16px] leading-[1.5] shadow-[var(--lc-shadow-bubble)] before:absolute before:-left-[8px] before:bottom-[18px] before:size-[18px] before:rotate-45 before:rounded-[3px] before:bg-[var(--lc-bubble)] before:content-[''] lg:text-[17px]">
            <p className="relative">{doneLine(run)}</p>
          </div>
        </div>
        <div className="lc-surface relative flex gap-6 p-5 lg:gap-8 lg:p-6">
          <div className="relative shrink-0 self-start">
            <Cover flow={flow} done={endKind(run) === "started" || endKind(run) === "split"} width={156} className="relative z-[1]" />
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
            <Eyebrow run={run} />
            <h2 className="mt-1 truncate text-[22px] font-semibold leading-tight tracking-[-0.01em]">{run.name}</h2>
            <p className="mt-0.5 truncate text-[13px] text-muted-foreground">
              {flow.file?.name} · {flow.pageCount} pages
            </p>
            <Settings values={values} run={run} className="mt-3" />
            <div className="my-4 h-px bg-border" />
            <p className={label}>What happens next</p>
            <NextSteps run={run} className="mt-3" />
            <Warning run={run} />
          </div>
        </div>
        <EndBar run={run} onOpen={onOpen} />
      </section>
    )
  },
}

export const ENDINGS: Record<string, Ending> = { card, celebrate, journey, bar, cardbar }
