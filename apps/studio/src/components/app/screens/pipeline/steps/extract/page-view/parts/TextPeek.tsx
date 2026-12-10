import type { ReactNode, Ref } from "react"
import { useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { ChevronRight, FileText, Type } from "lucide-react"
import type { PageDetail } from "@/api/client"
import { FOCUS_RING_CLASSES } from "@/components/ui/segmented-control"
import { cn } from "@/lib/utils"
import { PageDetailSheet } from "@/components/app/screens/pipeline/steps/shared/page-inspector/PageDetailSheet"
import { READING_TEXT } from "../../page-detail/sections/TextSection"
import { PageFontList } from "../../page-detail/PageFontList"
import type { PageDetailData } from "../../page-detail/usePageDetailData"

export type TextSheetKind = "text" | "fonts"

export function textLines(page: PageDetail): string[] {
  return (page.text ?? "").split("\n").map((line) => line.trim()).filter(Boolean)
}

/** "Fonts · 1 — Noto Sans" (one font) or "Fonts · 3" (opens the sheet). */
export function FontsLine({ page, onOpen, className }: { page: PageDetail; onOpen: () => void; className?: string }) {
  const { t } = useLingui()
  const fonts = page.fonts ?? []
  const single = fonts.length === 1 ? fonts[0].family : fonts.length === 0 && page.fontProfile?.category ? (page.fontProfile.category === "sans" ? t`Sans-serif` : t`Serif`) : null
  if (fonts.length === 0 && !single) return null
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn("flex min-w-0 items-center gap-1 rounded-md px-1 text-[11.5px] text-muted-foreground transition-colors hover:text-foreground", FOCUS_RING_CLASSES, className)}
      title={fonts.map((font) => font.family).join(", ") || undefined}
    >
      <Type className="size-3 shrink-0" aria-hidden />
      <span className="truncate tabular-nums">{single && fonts.length <= 1 ? t`Fonts · 1 — ${single}` : t`Fonts · ${fonts.length}`}</span>
    </button>
  )
}

/** Text heading + the first lines, "See all n lines" opens the sheet. `fold` = one 44 px line that opens it. */
export function TextPeek({
  page,
  lines,
  fold = false,
  fill = false,
  hug = false,
  fonts,
  onOpen,
  moreRef,
}: {
  page: PageDetail
  lines: number
  fold?: boolean
  /** Take the rest of the column and show every line (it scrolls inside), so a tall column has no empty foot. */
  fill?: boolean
  /**
   * 1920+: the box is as tall as its text (it scrolls once the column runs out), so a short page leaves no blank inside
   * it (EP09); the fonts' details follow it in place of the one-line link.
   */
  hug?: boolean
  fonts?: ReactNode
  onOpen: (kind: TextSheetKind) => void
  moreRef?: Ref<HTMLButtonElement>
}) {
  const { t } = useLingui()
  const all = textLines(page)
  if (fold)
    return (
      <button
        type="button"
        ref={moreRef}
        onClick={() => onOpen("text")}
        className={cn("flex h-11 w-full shrink-0 items-center gap-2 rounded-[10px] border px-2.5 text-left text-[12.5px] font-semibold transition-colors hover:bg-muted", FOCUS_RING_CLASSES, "focus-visible:ring-offset-0")}
      >
        <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{all.length > 0 ? t`Text · ${plural(all.length, { one: "# line", other: "# lines" })}` : t`No text on this page`}</span>
        <span className="text-[11.5px] font-normal text-muted-foreground tabular-nums">{t`Fonts · ${page.fonts?.length ?? 0}`}</span>
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      </button>
    )
  const shown = all.slice(0, lines)
  if (fill && all.length > 0)
    return (
      <section className={cn("flex flex-col gap-1.5", hug ? "shrink-0" : "min-h-[120px] flex-1")} data-text-peek={hug ? "hug" : "fill"}>
        <header className="flex h-7 shrink-0 items-center gap-2">
          <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <h3 className="text-[13px] font-semibold">{t`Text`}</h3>
          {!(hug && fonts) && <FontsLine page={page} onOpen={() => onOpen("fonts")} className="ml-auto" />}
        </header>
        <div className={cn("min-h-0 overflow-y-auto overscroll-contain rounded-[10px] border px-3.5 py-2.5 text-[14px] leading-[22px] text-pretty text-foreground/85 [scrollbar-width:thin]", hug ? "max-h-[360px]" : "flex-1")}>
          {all.map((line, index) => (
            <p key={index}>{line}</p>
          ))}
        </div>
        {hug && fonts && (
          <div className="flex shrink-0 flex-col gap-1.5 pt-1.5">
            <header className="flex h-7 items-center gap-2">
              <Type className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <h3 className="text-[13px] font-semibold">{t`Fonts · ${page.fonts?.length ?? 0}`}</h3>
              <button type="button" onClick={() => onOpen("fonts")} className={cn("ml-auto rounded px-1 text-[12px] font-semibold text-[var(--chrome-hex)] hover:underline", FOCUS_RING_CLASSES)}>
                {t`Details`}
              </button>
            </header>
            {fonts}
          </div>
        )}
      </section>
    )
  return (
    <section className="flex shrink-0 flex-col gap-1.5">
      <header className="flex h-7 items-center gap-2">
        <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <h3 className="text-[13px] font-semibold">{t`Text`}</h3>
        <FontsLine page={page} onOpen={() => onOpen("fonts")} className="ml-auto" />
      </header>
      {all.length === 0 ? (
        <p className="rounded-[10px] border border-dashed px-3 py-2.5 text-[12px] text-muted-foreground">{t`No text was read from this page.`}</p>
      ) : (
        <div className="relative rounded-[10px] border px-3 py-1.5 text-[13px] leading-[19px] text-foreground/80" style={{ height: shown.length * 19 + 14 }}>
          {shown.map((line, index) => (
            <p key={index} className={cn("truncate", index === shown.length - 1 && all.length > shown.length && "pr-28")}>
              {line}
            </p>
          ))}
          {all.length > shown.length && (
            <button
              type="button"
              ref={moreRef}
              onClick={() => onOpen("text")}
              className={cn("absolute right-2 bottom-1.5 rounded bg-card pl-2 text-[12px] font-semibold text-[var(--chrome-hex)] hover:underline", FOCUS_RING_CLASSES)}
            >
              {t`See all ${all.length} lines`}
            </button>
          )}
        </div>
      )}
    </section>
  )
}

/** Today's page sheet, for the text and the fonts. */
export function TextSheet({ open, kind, page, data, onClose }: { open: boolean; kind: TextSheetKind; page: PageDetail; data: PageDetailData; onClose: () => void }) {
  const { t } = useLingui()
  return (
    <PageDetailSheet open={open} contentKey={kind} title={kind === "text" ? t`Text` : t`Fonts · ${page.fonts?.length ?? 0}`} pageSrc={data.pageSrc} pageNumber={page.pageNumber} onClose={onClose}>
      {kind === "text" ? (
        page.text ? (
          <p className={cn(READING_TEXT, "mx-auto text-[15px] leading-[1.7]")}>{page.text.trim()}</p>
        ) : (
          <p className="text-[12.5px] text-muted-foreground">{t`No text was read from this page.`}</p>
        )
      ) : (
        <PageFontList page={page} reflowableFont={data.reflowableFont} />
      )}
    </PageDetailSheet>
  )
}
