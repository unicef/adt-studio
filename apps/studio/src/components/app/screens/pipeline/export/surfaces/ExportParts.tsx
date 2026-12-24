import type { ReactNode } from "react"
import type { LucideIcon } from "lucide-react"
import { BookOpen, CircleAlert, FileDown, Loader2, RotateCw, TriangleAlert } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { cn } from "@/lib/utils"
import { useBook } from "@/hooks/use-books"
import { exportFileExtension } from "@/hooks/use-export-watcher"
import { usePages, usePageImage } from "@/hooks/use-pages"
import { useExportLanguages } from "@/components/pipeline/stages/export/ExportDialog"
import type { ExportFormat } from "@/components/pipeline/stages/export/export-formats"
import type { ExportFlow } from "./useExportFlow"

/** One colour for every format, in light and dark: marks, solid buttons, text on the page, and the wash behind a choice. */
export const EXPORT_LOOK = cn(
  "[--export:var(--color-violet-600)] [--export-solid:var(--color-violet-700)] [--export-ink:var(--color-violet-700)] [--export-wash:var(--color-violet-50)] [--export-line:var(--color-violet-200)]",
  "dark:[--export:var(--color-violet-500)] dark:[--export-ink:var(--color-violet-400)] dark:[--export-wash:color-mix(in_oklab,var(--color-violet-500)_18%,var(--card))] dark:[--export-line:color-mix(in_oklab,var(--color-violet-500)_45%,transparent)]",
)

export const EXPORT_FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-(--export)/60"

export const EXPORT_LINK = cn(
  "shrink-0 rounded-md text-[13px] font-semibold text-(--export-ink) transition-colors hover:underline",
  EXPORT_FOCUS,
)

export function useFormatMeta(flow: ExportFlow, format: ExportFormat) {
  const { t } = useLingui()
  const bestFor: Record<ExportFormat, string> = {
    project: flow.isPart ? t`Sending your part back to the coordinator` : t`Backing up or moving the project`,
    adt: t`Publishing on a website or reading offline`,
    scorm: t`Uploading to an LMS such as Moodle`,
    webpub: t`Readium-based reading servers`,
    epub: t`E-readers and reading apps`,
    pnld: t`Submitting to the FNDE VALIDE reader`,
  }
  const summary: Record<ExportFormat, string> = {
    project: flow.isPart
      ? t`A complete copy of your part to send back. Nothing to choose here.`
      : t`A complete copy of the project, to back it up or open it on another computer. Nothing to choose here.`,
    adt: t`Put it on any website, or open it on a computer without internet.`,
    scorm: t`A package for learning platforms such as Moodle, with progress tracking.`,
    webpub: t`A web publication for Readium-based reading servers.`,
    epub: t`An e-book file for reading apps. Quizzes and read aloud only work in apps that support them.`,
    pnld: t`The package the FNDE asks for, ready for the VALIDE reader.`,
  }
  return {
    ...flow.formats[format],
    ext: exportFileExtension(format),
    bestFor: bestFor[format],
    summary: summary[format],
  }
}

export function useExportBook(label: string) {
  const { data: book } = useBook(label)
  const { data: pages } = usePages(label)
  const coverNumber = book?.metadata?.cover_page_number ?? 1
  const coverPage = pages?.find((page) => page.pageNumber === coverNumber)
  const { data: cover } = usePageImage(label, coverPage?.pageId ?? "")
  const languages = useExportLanguages(label)
  return {
    title: book?.metadata?.title ?? book?.title ?? label,
    cover: cover ? `data:image/png;base64,${cover.imageBase64}` : null,
    pageCount: pages?.length ?? null,
    languages,
  }
}

export function BookThumb({ src, className }: { src: string | null; className?: string }) {
  return (
    <span className={cn("grid shrink-0 place-items-center overflow-hidden rounded-[4px] border bg-muted shadow-sm", className)}>
      {src ? <img src={src} alt="" className="size-full object-cover" /> : <BookOpen className="size-3.5 text-muted-foreground" />}
    </span>
  )
}

export function BookLine({ label, className }: { label: string; className?: string }) {
  const { t } = useLingui()
  const book = useExportBook(label)
  const parts = [
    book.pageCount != null ? t`${plural(book.pageCount, { one: "# page", other: "# pages" })}` : null,
    book.languages.length > 1 ? t`${book.languages.length} languages` : null,
  ].filter(Boolean)
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground", className)}>
      <span className="truncate">{book.title}</span>
      {parts.length > 0 && <span className="shrink-0 text-muted-foreground/70">· {parts.join(" · ")}</span>}
    </span>
  )
}

const NOTICE_TONES = {
  info: { box: "border-(--export-line) bg-(--export-wash) text-violet-900 dark:text-violet-300", icon: "text-(--export-ink)" },
  warning: { box: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200", icon: "text-amber-700 dark:text-amber-400" },
  error: { box: "border-red-300 bg-red-50 text-red-800 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-200", icon: "text-red-700 dark:text-red-400" },
} as const

export function ExportNotice({
  tone,
  icon,
  title,
  children,
  action,
  id,
  role,
}: {
  tone: keyof typeof NOTICE_TONES
  icon?: LucideIcon
  title?: ReactNode
  children?: ReactNode
  action?: ReactNode
  id?: string
  role?: "alert" | "status"
}) {
  const Icon = icon ?? (tone === "error" ? CircleAlert : TriangleAlert)
  return (
    <div id={id} role={role} className={cn("flex items-start gap-3 rounded-xl border px-3.5 py-2.5 text-[13px] leading-[18px]", NOTICE_TONES[tone].box)}>
      <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", NOTICE_TONES[tone].icon)} />
      <div className="min-w-0 flex-1 wrap-anywhere">
        {title && <p className="font-semibold">{title}</p>}
        {children && <p>{children}</p>}
      </div>
      {action && <div className="shrink-0 self-center">{action}</div>}
    </div>
  )
}

export function AccentButton({
  children,
  onClick,
  disabled,
  busy,
  className,
  icon,
}: {
  children: ReactNode
  onClick: () => void
  disabled?: boolean
  /** Working: it keeps the colour, lighter, and says so. */
  busy?: boolean
  className?: string
  icon?: ReactNode
}) {
  return (
    <button
      type="button"
      aria-busy={busy || undefined}
      disabled={disabled || busy}
      onClick={onClick}
      className={cn(
        "flex h-9 shrink-0 items-center justify-center gap-2 rounded-lg px-4 text-[13px] font-semibold transition-[background-color,scale] duration-200 ease-out active:scale-[0.98] motion-reduce:active:scale-100",
        EXPORT_FOCUS,
        "focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        busy
          ? "bg-violet-200 text-violet-800 dark:bg-(--export-wash) dark:text-violet-300"
          : disabled
            ? "bg-muted text-muted-foreground"
            : "bg-(--export-solid) text-white hover:brightness-110",
        className,
      )}
    >
      {busy ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : icon}
      {children}
    </button>
  )
}

export function ExportGoButton({ flow, onDone }: { flow: ExportFlow; onDone: () => void }) {
  const { ext } = useFormatMeta(flow, flow.format)
  const loading = !flow.ready && !flow.loadFailed
  const failed = flow.watcher.error?.format === flow.format
  const Icon = failed ? RotateCw : FileDown
  return (
    <AccentButton
      busy={flow.watcher.isPreparing || loading}
      disabled={!flow.ready}
      onClick={() => {
        flow.start()
        onDone()
      }}
      icon={<Icon aria-hidden className="size-4" />}
    >
      {flow.watcher.isPreparing ? <Trans>Preparing…</Trans> : loading ? <Trans>Loading export...</Trans> : failed ? <Trans>Try again</Trans> : <Trans>Export {ext}</Trans>}
    </AccentButton>
  )
}
