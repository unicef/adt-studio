import type { ReactNode } from "react"
import { Check, Lock, Play } from "lucide-react"
import type { ExportFormat } from "@/components/pipeline/stages/export/export-formats"
import { cn } from "@/lib/utils"
import { ArchiveMock } from "./ArchiveMock"
import { Cover } from "./MockCover"

const WINDOW = "overflow-hidden rounded-xl border bg-card shadow-[0_18px_40px_-18px_rgba(0,0,0,0.35)]"
const STRONG = "rounded-full bg-(--export)/40"
const LINE = "rounded-full bg-muted-foreground/20"

function TitleBar({ children }: { children?: ReactNode }) {
  return (
    <div className="flex h-7 items-center gap-1.5 border-b bg-muted px-2.5">
      <span className="size-2 rounded-full bg-muted-foreground/35" />
      <span className="size-2 rounded-full bg-muted-foreground/35" />
      <span className="size-2 rounded-full bg-muted-foreground/35" />
      {children}
    </div>
  )
}

function BrowserMock({ src }: { src: string | null }) {
  return (
    <div className={cn("w-[290px]", WINDOW)}>
      <TitleBar>
        <span className="ml-2 h-4 flex-1 rounded-full bg-background" />
      </TitleBar>
      <div className="flex gap-4 bg-background p-4">
        <Cover src={src} className="h-[176px] w-[126px] shrink-0 rounded-[4px]" />
        <div className="flex flex-1 flex-col gap-2 pt-1">
          <span className={cn("h-2.5 w-4/5", STRONG)} />
          <span className={cn("h-1.5 w-full", LINE)} />
          <span className={cn("h-1.5 w-full", LINE)} />
          <span className={cn("h-1.5 w-2/3", LINE)} />
          <span className="mt-2 h-5 w-14 rounded-md bg-(--export)/25" />
        </div>
      </div>
    </div>
  )
}

function ReaderMock({ src }: { src: string | null }) {
  return (
    <div className="rounded-[28px] bg-zinc-900 p-[13px] pb-8 shadow-[0_18px_40px_-16px_rgba(0,0,0,0.5)] dark:bg-zinc-800">
      <Cover src={src} className="h-[226px] w-[164px] rounded-[4px]" />
    </div>
  )
}

function DocumentMock({ src }: { src: string | null }) {
  return (
    <div className={cn("w-[210px]", WINDOW)}>
      <div className="h-6 bg-violet-500" />
      <div className="p-3.5">
        <Cover src={src} className="h-[220px] w-full rounded-[4px]" />
      </div>
    </div>
  )
}

function DesktopAppMock({ src }: { src: string | null }) {
  return (
    <div className={cn("w-[290px]", WINDOW)}>
      <TitleBar />
      <div className="flex h-[210px]">
        <div className="flex w-[52px] shrink-0 flex-col items-center gap-2 border-r bg-muted/40 py-2.5">
          <Cover src={src} className="h-10 w-[29px] rounded-[2px] ring-2 ring-(--export) ring-offset-1 ring-offset-muted" />
          <span className="h-10 w-[29px] rounded-[2px] bg-foreground/10" />
          <span className="h-10 w-[29px] rounded-[2px] bg-foreground/10" />
        </div>
        <div className="flex flex-1 flex-col gap-3 p-3">
          <div className="flex min-h-0 flex-1 gap-3">
            <Cover src={src} className="h-full w-1/2 rounded-[3px]" />
            <div className="flex flex-1 flex-col gap-2 pt-1">
              <span className={cn("h-2 w-4/5", STRONG)} />
              <span className={cn("h-1.5 w-full", LINE)} />
              <span className={cn("h-1.5 w-full", LINE)} />
              <span className={cn("h-1.5 w-3/4", LINE)} />
            </div>
          </div>
          <span className="h-1 overflow-hidden rounded-full bg-muted">
            <span className="block h-full w-1/3 rounded-full bg-(--export)" />
          </span>
        </div>
      </div>
    </div>
  )
}

function CourseMock({ src }: { src: string | null }) {
  const lessons = ["done", "done", "current", "locked"] as const
  const icons = { done: Check, current: Play, locked: Lock }
  return (
    <div className={cn("w-[290px]", WINDOW)}>
      <div className="flex gap-3.5 border-b bg-(--export-wash) p-3.5">
        <Cover src={src} className="h-[92px] w-[66px] shrink-0 rounded-[3px]" />
        <div className="flex flex-1 flex-col gap-2 pt-1.5">
          <span className={cn("h-2.5 w-4/5", STRONG)} />
          <span className={cn("h-1.5 w-1/2", LINE)} />
          <span className="mt-auto h-1.5 overflow-hidden rounded-full bg-background">
            <span className="block h-full w-1/2 rounded-full bg-(--export)" />
          </span>
        </div>
      </div>
      <div className="flex flex-col gap-1 p-2.5">
        {lessons.map((state, index) => {
          const Icon = icons[state]
          return (
            <div key={index} className={cn("flex h-[26px] items-center gap-2.5 rounded-md px-2", state === "current" && "bg-(--export-wash)")}>
              <Icon className={cn("size-3 shrink-0", state === "locked" ? "text-muted-foreground" : "text-(--export-ink)")} strokeWidth={3} />
              <span className={cn("h-1.5", LINE, state === "locked" ? "w-1/2" : "w-2/3")} />
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** What the chosen file opens as, with the book's own cover. */
export function BookMock({ format, src, fileName, className }: { format: ExportFormat; src: string | null; fileName: string; className?: string }) {
  return (
    <div key={format} className={cn("grid place-items-center animate-in fade-in zoom-in-95 duration-300 ease-out motion-reduce:animate-none", className)}>
      {format === "adt" && <BrowserMock src={src} />}
      {format === "webpub" && <DesktopAppMock src={src} />}
      {format === "epub" && <ReaderMock src={src} />}
      {format === "pnld" && <DocumentMock src={src} />}
      {format === "scorm" && <CourseMock src={src} />}
      {format === "project" && <ArchiveMock src={src} fileName={fileName} />}
    </div>
  )
}
