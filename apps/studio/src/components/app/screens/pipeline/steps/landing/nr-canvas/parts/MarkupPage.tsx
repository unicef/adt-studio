import { useCallback, useState, type CSSProperties } from "react"
import { ImageOff } from "lucide-react"
import { cn } from "@/lib/utils"

export interface MarkupBox {
  x: number
  y: number
  w: number
  h: number
}

/** One mark on the page and its note in the margin. */
export interface Mark {
  /** Which of the shown pages (0 or 1 for a spread). */
  page: number
  box: MarkupBox
  /** Several boxes under one note (the text blocks of a page): drawn each, joined to the note once. */
  group?: readonly MarkupBox[]
  /** "muted": something the step leaves alone (a page number). */
  tone?: "main" | "muted"
  title: string
  detail?: string
}

export interface MarkupSheet {
  src: string | undefined
  /** Width / height. */
  ratio: number
}

const FONT = 13
const LINE_H = Math.round(FONT * 1.3)
const NOTE_GAP = 10
const NOTES_MIN = 120
const NOTES_MAX = 240
/** A notes column never takes more than this share of the stage width. */
const NOTES_SHARE = 0.24
const BADGE = 18
const BADGE_GAP = 8
/** Room around a box, so its outline never runs through the letters it marks. */
const BOX_PAD = 4
const LEAD = 40

let measurer: CanvasRenderingContext2D | null | undefined
/** A text's width at the notes' size: measured with the page's own font, estimated where there is no canvas. */
function textWidth(text: string, weight: 400 | 600): number {
  if (measurer === undefined) {
    try {
      measurer = document.createElement("canvas").getContext("2d")
    } catch {
      measurer = null
    }
  }
  if (!measurer) return text.length * FONT * 0.56
  measurer.font = `${weight} ${FONT}px ${getComputedStyle(document.body).fontFamily}`
  return measurer.measureText(text).width
}

/** Lines a text takes in a column, at most two (the rest is clamped). */
function lineCount(text: string | undefined, weight: 400 | 600, width: number): number {
  if (!text) return 0
  return Math.min(2, Math.max(1, Math.ceil(textWidth(text, weight) / Math.max(1, width))))
}

/** Notes stacked next to their marks: each as close to its mark's middle as it can be without overlap. */
export function placeNotes(targets: readonly number[], heights: readonly number[], height: number): number[] {
  const order = targets.map((y, index) => ({ y, index })).sort((a, b) => a.y - b.y)
  const placed = new Array<number>(targets.length)
  let next = 0
  for (const { y, index } of order) {
    const top = Math.max(next, y - heights[index] / 2)
    placed[index] = top
    next = top + heights[index] + NOTE_GAP
  }
  // Pushed past the bottom: shift the whole column up as needed, never above the top.
  const overflow = next - NOTE_GAP - height
  if (overflow > 0) for (let i = 0; i < placed.length; i++) placed[i] = Math.max(0, placed[i] - overflow)
  return placed
}

/**
 * A real page with what the step will do drawn on it, like an editor's proof marks (showcase art,
 * mark-up kind): numbered boxes on the page, a note for each in the margin joined by a thin line.
 * Dashed while the step has not run; solid once it has (`done`). The marks wait for the page picture,
 * so boxes are never drawn on a blank sheet.
 */
export function MarkupPage({
  width,
  height,
  sheets,
  marks,
  done,
  notesLabel,
}: {
  width: number
  height: number
  sheets: readonly MarkupSheet[]
  marks: readonly Mark[]
  done: boolean
  /** The notes list's name for screen readers ("What Extract does on this page"). */
  notesLabel: string
}) {
  const [settled, setSettled] = useState<ReadonlySet<string>>(() => new Set())
  const onSettled = useCallback((src: string) => setSettled((previous) => (previous.has(src) ? previous : new Set(previous).add(src))), [])
  const ready = sheets.length > 0 && sheets.every((sheet) => !!sheet.src && settled.has(sheet.src))

  // A spread puts the left page's notes in the left margin, so no line crosses a page.
  const twoSided = sheets.length === 2
  const onLeft = (mark: Mark) => twoSided && mark.page === 0
  const sideWidth = (left: boolean) => {
    const notes = marks.filter((mark) => onLeft(mark) === left)
    if (notes.length === 0) return 0
    // Titles on one line where they can; details may wrap to a second line.
    const natural = Math.max(...notes.map((mark) => Math.max(textWidth(mark.title, 600), mark.detail ? textWidth(mark.detail, 400) * 0.6 : 0))) + BADGE + BADGE_GAP + 2
    return Math.round(Math.min(NOTES_MAX, width * NOTES_SHARE, Math.max(NOTES_MIN, natural)))
  }
  const leftW = sideWidth(true)
  const rightW = sideWidth(false)
  const leftLead = leftW ? LEAD : 0
  const rightLead = rightW ? LEAD : 0
  const pageRoomW = Math.max(0, width - leftW - leftLead - rightW - rightLead)
  const totalRatio = sheets.reduce((sum, sheet) => sum + sheet.ratio, 0) || 0.8
  const pageH = Math.max(0, Math.min(height * 0.94, pageRoomW / totalRatio))
  const pagesW = pageH * totalRatio
  // The page and its notes as one group, centred: no column keeps room it does not use.
  const left = (width - (leftW + leftLead + pagesW + rightLead + rightW)) / 2 + leftW + leftLead
  const top = (height - pageH) / 2
  const sheetLeft = (index: number) => left + sheets.slice(0, index).reduce((sum, sheet) => sum + sheet.ratio * pageH, 0)

  // Each mark's outline in px (padded), and the outline of its whole group.
  const rect = (mark: Mark, box: MarkupBox) => {
    const sheetW = sheets[mark.page].ratio * pageH
    return {
      x: sheetLeft(mark.page) + box.x * sheetW - BOX_PAD,
      y: top + box.y * pageH - BOX_PAD,
      w: Math.max(6, box.w * sheetW) + BOX_PAD * 2,
      h: Math.max(6, box.h * pageH) + BOX_PAD * 2,
    }
  }
  const outlines = marks.map((mark) => (mark.group ?? [mark.box]).map((box) => rect(mark, box)))
  const unions = outlines.map((boxes) => {
    const x = Math.min(...boxes.map((box) => box.x))
    const y = Math.min(...boxes.map((box) => box.y))
    return { x, y, w: Math.max(...boxes.map((box) => box.x + box.w)) - x, h: Math.max(...boxes.map((box) => box.y + box.h)) - y }
  })
  const centers = unions.map((union) => union.y + union.h / 2)
  const noteW = (mark: Mark) => (onLeft(mark) ? leftW : rightW)
  const noteHeights = marks.map((mark) => {
    const textW = noteW(mark) - BADGE - BADGE_GAP
    return Math.max(BADGE, (lineCount(mark.title, 600, textW) + lineCount(mark.detail, 400, textW)) * LINE_H)
  })
  const noteTops = new Array<number>(marks.length)
  for (const side of [true, false]) {
    const indexes = marks.flatMap((mark, index) => (onLeft(mark) === side ? [index] : []))
    placeNotes(
      indexes.map((index) => centers[index]),
      indexes.map((index) => noteHeights[index]),
      height,
    ).forEach((y, k) => (noteTops[indexes[k]] = y))
  }
  const rightNotesX = left + pagesW + rightLead
  const leftNotesX = left - leftLead - leftW
  // The line starts at the box's edge; the number is in the note only, so nothing covers what a box marks.
  const lineStart = (index: number) => (onLeft(marks[index]) ? unions[index].x : unions[index].x + unions[index].w)
  // A page-sized box gets no tint, so a picture shows in its own colours.
  const tinted = (mark: Mark, box: MarkupBox) => mark.tone !== "muted" && box.w * box.h < 0.25

  return (
    <div className="absolute inset-0" style={{ fontSize: FONT }}>
      {sheets.map((sheet, index) => (
        <Sheet key={index} sheet={sheet} onSettled={onSettled} style={{ left: sheetLeft(index), top, width: sheet.ratio * pageH, height: pageH }} />
      ))}
      {ready && (
        <>
          <svg aria-hidden className="pointer-events-none absolute inset-0 size-full overflow-visible">
            {marks.map((mark, index) => {
              const fromLeft = onLeft(mark)
              const x1 = lineStart(index)
              const x2 = fromLeft ? leftNotesX + leftW + 4 : rightNotesX - 4
              const bend = (fromLeft ? -1 : 1) * Math.min(24, Math.abs(x2 - x1) * 0.5)
              const y1 = centers[index]
              const y2 = noteTops[index] + noteHeights[index] / 2
              return (
                <path
                  key={index}
                  d={`M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`}
                  fill="none"
                  strokeWidth={1.25}
                  strokeDasharray={done ? undefined : "3 3"}
                  className={mark.tone === "muted" ? "stroke-muted-foreground/50" : "stroke-[color:var(--nr-hex)]"}
                />
              )
            })}
          </svg>
          {marks.map((mark, index) => {
            const muted = mark.tone === "muted"
            return (
              <div key={index} aria-hidden>
                {outlines[index].map((box, k) => (
                  <div
                    key={k}
                    className={cn(
                      "absolute rounded-[3px] border-[1.5px] transition-colors duration-200",
                      done ? "border-solid" : "border-dashed",
                      muted ? "border-muted-foreground/60" : "border-[color:var(--nr-hex)]",
                      tinted(mark, (mark.group ?? [mark.box])[k]) && "bg-[color:color-mix(in_oklab,var(--nr-hex)_7%,transparent)]",
                    )}
                    style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
                  />
                ))}
              </div>
            )
          })}
          <ol aria-label={notesLabel} className="absolute inset-0">
            {marks.map((mark, index) => {
              const fromLeft = onLeft(mark)
              return (
                <li
                  key={index}
                  className={cn("absolute flex items-center gap-[8px]", fromLeft && "flex-row-reverse text-right")}
                  style={{ left: fromLeft ? leftNotesX : rightNotesX, top: noteTops[index], width: noteW(mark), height: noteHeights[index] }}
                >
                  <Badge n={index + 1} muted={mark.tone === "muted"} done={done} />
                  <span className="min-w-0 leading-[1.3]">
                    <span className={cn("line-clamp-2 block font-semibold", mark.tone === "muted" ? "text-muted-foreground" : "text-foreground")}>{mark.title}</span>
                    {mark.detail && <span className="line-clamp-2 block text-muted-foreground">{mark.detail}</span>}
                  </span>
                </li>
              )
            })}
          </ol>
        </>
      )}
    </div>
  )
}

function Badge({ n, muted, done }: { n: number; muted?: boolean; done: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-[18px] shrink-0 place-items-center rounded-full text-[10.5px] font-bold tabular-nums",
        muted ? "bg-muted text-muted-foreground ring-1 ring-muted-foreground/40" : done ? "bg-[color:var(--nr-hex)] text-white" : "bg-background text-[color:var(--nr-hex)] ring-[1.5px] ring-[color:var(--nr-hex)]",
      )}
    >
      {n}
    </span>
  )
}

/** One page: a placeholder until its picture has loaded (or failed), then the picture. */
function Sheet({ sheet, style, onSettled }: { sheet: MarkupSheet; style: CSSProperties; onSettled: (src: string) => void }) {
  const [loaded, setLoaded] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const src = sheet.src
  const settle = (ok: boolean) => {
    if (!src) return
    if (ok) setLoaded(src)
    else setFailed(src)
    onSettled(src)
  }
  return (
    <div className="absolute overflow-hidden bg-white shadow-[0_14px_34px_-18px_rgba(15,23,42,0.45)] ring-1 ring-black/10" style={style}>
      {src && failed !== src ? (
        <img
          ref={(img) => {
            // A cached picture can finish before React listens: settle it here too.
            if (img?.complete && img.naturalWidth > 0 && loaded !== src) settle(true)
          }}
          src={src}
          alt=""
          decoding="async"
          onLoad={() => settle(true)}
          onError={() => settle(false)}
          className="size-full object-fill"
        />
      ) : src ? (
        <span className="grid size-full place-items-center text-muted-foreground">
          <ImageOff aria-hidden className="size-6" />
        </span>
      ) : null}
      {loaded !== src && failed !== src && <span aria-hidden className="absolute inset-0 bg-foreground/[0.06] motion-safe:animate-pulse" />}
    </div>
  )
}

/**
 * The mark-up stage while its page is unknown: a page-shaped block with note bars beside it, in the
 * place and shape the real page takes. Visible without the pulse (reduced motion).
 */
export function MarkupSkeleton({ width, height, ratio }: { width: number; height: number; ratio: number }) {
  const notesW = Math.round(Math.min(NOTES_MAX, width * NOTES_SHARE, NOTES_MIN + 40))
  const pageH = Math.max(0, Math.min(height * 0.94, (width - notesW - LEAD) / ratio))
  const pageW = pageH * ratio
  const left = (width - (pageW + LEAD + notesW)) / 2
  const top = (height - pageH) / 2
  return (
    <div aria-hidden className="absolute inset-0 motion-safe:animate-pulse">
      <div className="absolute rounded-[2px] bg-foreground/[0.07] ring-1 ring-foreground/5" style={{ left, top, width: pageW, height: pageH }} />
      {[0.22, 0.48, 0.74].map((at) => (
        <div key={at} className="absolute flex flex-col gap-[6px]" style={{ left: left + pageW + LEAD, top: top + pageH * at - 14, width: notesW }}>
          <span className="h-[11px] w-[70%] rounded-full bg-foreground/[0.08]" />
          <span className="h-[9px] w-[50%] rounded-full bg-foreground/[0.06]" />
        </div>
      ))}
    </div>
  )
}
