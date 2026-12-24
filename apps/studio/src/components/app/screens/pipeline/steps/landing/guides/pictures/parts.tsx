/* eslint-disable lingui/no-unlocalized-strings -- CSS values and SVG paths: the few words drawn here come in as props */
import type { CSSProperties, ReactNode } from "react"
import { cn } from "@/lib/utils"

/**
 * The objects every guide picture is drawn with (Figma "22d", the illustrated samples): white paper, tablets, blue
 * frames, one landscape. A picture is 290 × 186 px with a tinted panel behind it, and everything in it is placed by
 * numbers from the drawing. The stage's colour comes in as `--c` (solid), `--b` (light) and `--d` (dark). The paper
 * and the screens stay light in both app themes, as readers see them.
 */
export const INK = "#2b2f3b"
export const AMBER = "#fdb022"

const MOVES =
  "[transition:transform_.46s_cubic-bezier(.32,1.18,.5,1),left_.46s_cubic-bezier(.32,1.18,.5,1),top_.46s_cubic-bezier(.32,1.18,.5,1),width_.46s_cubic-bezier(.32,1.18,.5,1),height_.46s_cubic-bezier(.32,1.18,.5,1),border-radius_.3s,background-color_.2s,box-shadow_.2s,filter_.25s,opacity_.22s] motion-reduce:transition-none"

const PAPER = "linear-gradient(160deg,#fff,#f1f2f8)"
const PAPER_SHADOW = "var(--paper),var(--drop)"
const FRAME_SHADOW = "var(--lit),var(--drop)"

interface PlacedProps {
  x?: number
  y?: number
  scale?: number
  turn?: number
  w?: number
  h?: number
  /** False fades it out where it stands. */
  shown?: boolean
  /** The point it scales and turns around: its corner, or its middle. */
  from?: "corner" | "middle"
  delay?: number
  className?: string
  style?: CSSProperties
  children?: ReactNode
}

/** One object of a picture, at its place. A change of place, size or strength moves instead of jumping. */
export function Placed({ x = 0, y = 0, scale = 1, turn = 0, w, h, shown = true, from = "middle", delay, className, style, children }: PlacedProps) {
  return (
    <div
      className={cn("absolute top-0 left-0", MOVES, className)}
      style={{
        transform: `translate(${x}px, ${y}px) scale(${scale}) rotate(${turn}deg)`,
        transformOrigin: from === "corner" ? "0 0" : "50% 50%",
        width: w,
        height: h,
        opacity: shown ? undefined : 0,
        transitionDelay: delay ? `${delay}ms` : undefined,
        ...style,
      }}
    >
      {children}
    </div>
  )
}

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** A grey line of text. */
export function Line({ x, y, w, shown = true }: { x: number; y: number; w: number; shown?: boolean }) {
  return (
    <i
      className={cn("absolute block h-[5px] rounded-[3px] bg-[linear-gradient(#a3a8b8,#b4b8c6)]", MOVES)}
      style={{ left: x, top: y, width: w, opacity: shown ? undefined : 0 }}
    />
  )
}

export function Lines({ at }: { at: readonly (readonly [x: number, y: number, w: number])[] }) {
  return at.map(([x, y, w], index) => <Line key={index} x={x} y={y} w={w} />)
}

/** A darker, thicker line: a heading. */
export function Heading({ x, y, w, h = 9, shown = true }: { x: number; y: number; w: number; h?: number; shown?: boolean }) {
  return (
    <i
      className={cn("absolute block rounded-[4px] bg-[linear-gradient(#757b8c,#8a90a0)] shadow-[inset_0_-1px_1px_#0000001c]", MOVES)}
      style={{ left: x, top: y, width: w, height: h, opacity: shown ? undefined : 0 }}
    />
  )
}

const BUSH = "M0 26V8Q6 0 15 4Q21 6 22 12Q30 9 34 15Q43 15 44 26Z"

/** The one landscape: hills stay at the bottom and the sun at the top, whatever the box. `sun` is the sun's size. */
export function Landscape({ x, y, w, h, sun = 13, radius = 6, shown = true, grey = false }: Box & { sun?: number; radius?: number; shown?: boolean; grey?: boolean }) {
  return (
    <div
      className={cn("absolute overflow-hidden shadow-[0_1px_2px_#2a2f4f30]", MOVES)}
      style={{
        left: x,
        top: y,
        width: w,
        height: h,
        borderRadius: radius,
        background: "linear-gradient(color-mix(in srgb,var(--b) 78%,var(--c)),var(--b))",
        opacity: shown ? (grey ? 0.5 : undefined) : 0,
        filter: grey ? "grayscale(1)" : undefined,
      }}
    >
      <i
        className={cn("absolute top-[12%] left-[13%] block aspect-square rounded-full bg-[linear-gradient(145deg,#ffc647,#f79f1b)] shadow-[inset_-1px_-1.5px_1.5px_#c96a0040,0_1.5px_2px_#2a2f4f33]", MOVES)}
        style={{ width: sun }}
      />
      <svg className="absolute top-[9%] right-[10%] block max-w-none" style={{ width: sun * 1.55, filter: "drop-shadow(0 1px 1px #2a2f4f26)" }} viewBox="0 0 30 18">
        <path d="M6 18Q0 18 0 12.5T7 7.5Q9 0 16 0T24 7.5Q30 8 30 13T24 18Z" fill="url(#guide-cloud)" />
      </svg>
      <svg className="absolute bottom-0 left-0 block size-full max-w-none" viewBox="0 0 100 70" preserveAspectRatio="xMidYMax slice">
        <path d="M-30 74C0 34 14 34 24 40S44 60 52 74Z" fill="var(--c)" opacity=".45" />
        <path d="M4 74C30 58 42 30 54 30S84 58 130 74Z" fill="url(#guide-hill)" />
      </svg>
      <svg className="absolute -bottom-px left-[-5%] block max-w-none" style={{ width: "max(38%,25px)" }} viewBox="0 0 44 26">
        <path d={BUSH} fill="url(#guide-bush)" />
      </svg>
      <svg className="absolute right-[-5%] -bottom-px block max-w-none -scale-x-100" style={{ width: "max(34%,22px)" }} viewBox="0 0 44 26">
        <path d={BUSH} fill="url(#guide-bush)" />
      </svg>
    </div>
  )
}

/** The mountain with snow on top: the picture that gets described. */
export function Mountain({ x, y, w, h, radius = 6 }: Box & { radius?: number }) {
  return (
    <div
      className="absolute overflow-hidden shadow-[0_1px_2px_#2a2f4f30]"
      style={{ left: x, top: y, width: w, height: h, borderRadius: radius, background: "linear-gradient(color-mix(in srgb,var(--b) 78%,var(--c)),var(--b))" }}
    >
      <svg viewBox="0 0 148 104" className="block size-full max-w-none" preserveAspectRatio="xMidYMax slice">
        <path d="M-10 104C14 70 34 66 52 104ZM96 104C118 66 138 64 166 104Z" fill="var(--c)" opacity=".4" />
        <path d="M14 104C46 84 58 28 74 28S102 84 134 104Z" fill="url(#guide-hill)" />
        <path d="M57.500 54C64 34 69 28 74 28S84 34 90.500 54L82 49 74 57 66 49Z" fill="#fff" />
        <circle cx="36" cy="24" r="11" fill="#fba524" />
        <path d="M98 33Q92 33 92 27T100 22Q102 14 110 14T119 22Q127 23 127 28T121 33Z" fill="#fff" />
        <path d="M0 104V88Q6 82 14 86 20 88 21 94 30 92 32 104ZM148 104V88Q142 82 134 86 128 88 127 94 118 92 116 104Z" fill="#4fb889" />
      </svg>
    </div>
  )
}

/** A white sheet of paper. `chosen` draws the ring of a picked one. */
export function Sheet({ w, h, chosen = 0, children, ...at }: PlacedProps & { w: number; h: number; chosen?: number }) {
  return (
    <Placed
      {...at}
      w={w}
      h={h}
      from="corner"
      className={cn("rounded-xl", at.className)}
      style={{ background: "linear-gradient(160deg,#fff,#f4f5fa)", boxShadow: chosen ? `0 0 0 ${chosen}px var(--c),var(--drop)` : PAPER_SHADOW, ...at.style }}
    >
      {children}
    </Placed>
  )
}

/** A book page printed on paper with a folded corner. */
export function PrintedPage({ x, y, scale, turn, shown }: Pick<PlacedProps, "x" | "y" | "scale" | "turn" | "shown">) {
  return (
    <Placed x={x} y={y} scale={scale} turn={turn} shown={shown} w={96} h={130} style={{ filter: "drop-shadow(0 1px 1px #2a2f4f33) drop-shadow(0 6px 5px #2a2f4f3d)" }}>
      <svg viewBox="0 0 96 130" className="absolute inset-0 block max-w-none">
        <path d="M8 0H76L96 20V122Q96 130 88 130H8Q0 130 0 122V8Q0 0 8 0Z" fill="url(#guide-paper)" />
        <path d="M76 0V13Q76 20 83 20H96Z" fill="#d5d8e6" />
      </svg>
      <Heading x={9} y={10} w={52} h={7} />
      <Landscape x={41} y={36} w={47} h={47} radius={24} sun={11} />
      <Lines at={[[8, 24, 60], [8, 40, 27], [8, 49, 27], [8, 58, 27], [8, 67, 27], [8, 76, 20], [8, 91, 80], [8, 100, 80], [8, 109, 50]]} />
    </Placed>
  )
}

/** A reader's tablet. `inset` is the screen's distance from the edges, `camera` the place of the lens. */
export function Tablet({ w, h, inset, camera, screen, children, ...at }: PlacedProps & { w: number; h: number; inset: string; camera: { x: number; y: number }; screen?: string }) {
  return (
    <Placed
      {...at}
      w={w}
      h={h}
      className={cn("rounded-2xl", at.className)}
      style={{
        background: "linear-gradient(150deg,#565c6c,#3a3f4c 45%,#2f333e)",
        boxShadow: "inset 1.5px 2px 1.5px #8b91a1,inset -2px -3px 3px #1b1e27,0 2px 3px #2a2f4f38,0 15px 16px -9px #2a2f4f80",
      }}
    >
      <i className="absolute block size-[5px] rounded-full bg-[#20232c] shadow-[inset_-1px_-1px_0_#757b8c]" style={{ left: camera.x, top: camera.y }} />
      <div className="absolute overflow-hidden rounded-lg shadow-[0_0_0_1px_#20232c]" style={{ inset, background: screen ?? "linear-gradient(165deg,#fff,#f4f4fa)" }}>
        {children}
      </div>
    </Placed>
  )
}

/** A frame in the stage's colour (or amber, for text) around white. */
export function Frame({ box, border = 4.5, radius = 14, fill = "var(--c)", inner, shown = true, children }: { box: Box; border?: number; radius?: number; fill?: string; inner?: string; shown?: boolean; children?: ReactNode }) {
  return (
    <div
      className={cn("absolute", MOVES)}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h, borderRadius: radius, backgroundColor: fill, boxShadow: FRAME_SHADOW, opacity: shown ? undefined : 0 }}
    >
      <i className="absolute block" style={{ inset: border, borderRadius: radius - 4, background: inner ?? "linear-gradient(160deg,#fff,#f5f5fa)" }} />
      {children}
    </div>
  )
}

/** A numbered book page in a coloured frame. `state`: read, left out (grey), or picked (tinted, with a tick). */
export function BookPage({ n, small = false, state = "plain", ...at }: PlacedProps & { n: number; small?: boolean; state?: "plain" | "left-out" | "picked" }) {
  const out = state === "left-out"
  const picked = state === "picked"
  return (
    <Placed
      {...at}
      from="corner"
      w={small ? 46 : 58}
      h={small ? 64 : 80}
      style={{
        borderRadius: small ? 10 : 12,
        backgroundColor: out ? "#c9cedd" : "var(--c)",
        boxShadow: out ? "inset 1px 1px 1px #ffffff80" : small ? "var(--lit),0 1px 2px #2a2f4f2e,0 5px 7px -4px #2a2f4f5c" : FRAME_SHADOW,
      }}
    >
      <i className="absolute block" style={{ inset: small ? 4 : 4.5, borderRadius: small ? 6 : 8, background: out ? "#eef0f6" : picked ? "var(--b)" : PAPER, boxShadow: out ? undefined : "inset 0 1px 2px #2a2f4f2b" }} />
      <b className="absolute inset-x-0 text-center leading-5 font-bold tabular-nums" style={{ top: small ? 6 : 9, fontSize: small ? 15 : 17, color: out ? "#5d6273" : "var(--d)" }}>
        {n}
      </b>
      <Lines at={small ? [[9, 29, 26], [9, 38, 26], [9, 47, 16]] : [[11, 36, 34], [11, 46, 34], [11, 56, 22]]} />
      {small && (
        <span className={cn("absolute -top-[7px] -right-[7px] transition-opacity duration-200 motion-reduce:transition-none", !picked && "opacity-0")}>
          <Tick fill="var(--d)" />
        </span>
      )}
    </Placed>
  )
}

export function Tick({ size = 20, fill = "#2f9a6b", children }: { size?: number; fill?: string; children?: ReactNode }) {
  return (
    <i className="grid place-items-center rounded-full text-xs leading-none font-bold text-white not-italic shadow-[var(--lit),0_1px_2px_#2a2f4f40]" style={{ width: size, height: size, background: fill }}>
      {children ?? (
        <svg viewBox="0 0 24 24" style={{ width: size * 0.6, height: size * 0.6 }} fill="none" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="m5 12 5 5 9-10" />
        </svg>
      )}
    </i>
  )
}

export function Speaker() {
  return (
    <i className="grid size-6 shrink-0 place-items-center rounded-full bg-(--c) shadow-[var(--lit),0_2px_3px_#2a2f4f4d]">
      <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M11 5 6.500 9H3v6h3.500L11 19Z" fill="#fff" />
        <path d="M15.500 9.500a4 4 0 0 1 0 5M18.500 7a8 8 0 0 1 0 10" />
      </svg>
    </i>
  )
}

/** The arrow from the book to what is made of it. */
export function Arrow({ x, y }: { x: number; y: number }) {
  return (
    <Placed x={x} y={y}>
      <svg width="34" height="30" viewBox="0 0 34 30" className="block">
        <path d="M3 23Q9 12 19 12" fill="none" stroke="var(--c)" strokeWidth="7" strokeLinecap="round" />
        <path d="M18 3.500 31 12 18 20.500Z" fill="var(--c)" stroke="var(--c)" strokeWidth="3" strokeLinejoin="round" />
      </svg>
    </Placed>
  )
}

export function Dots({ x, y, shown = true }: { x: number; y: number; shown?: boolean }) {
  return (
    <Placed x={x} y={y} w={46} h={8} shown={shown} className="flex items-center justify-center gap-[5px]">
      {[0, 1, 2].map((dot) => (
        <i key={dot} className="block size-[5px] rounded-full bg-[#8a90a0]" />
      ))}
    </Placed>
  )
}

/** The amber note the person writes. */
export function Note({ x, y, w, turn = -2, title, children }: { x: number; y: number; w: number; turn?: number; title?: ReactNode; children: ReactNode }) {
  return (
    <Placed
      x={x}
      y={y}
      w={w}
      turn={turn}
      className="rounded-[4px] bg-[linear-gradient(170deg,#ffe28a,#ffd257)] px-2.5 pt-[7px] pb-[9px] text-xs leading-4 text-[#3a2c00] shadow-[0_1px_1px_#2a2f4f33,0_8px_10px_-6px_#2a2f4f73]"
    >
      {title && <small className="block text-[11px] leading-[14px] text-[#6b5200]">{title}</small>}
      {children}
    </Placed>
  )
}

/** A word lit in the stage's colour. */
export function Lit({ children, on = true, amber = false }: { children: ReactNode; on?: boolean; amber?: boolean }) {
  return (
    <mark
      className={cn("-mx-0.5 rounded-[4px] px-[3px] py-px text-inherit transition-colors duration-200 motion-reduce:transition-none", on ? "font-semibold" : "bg-transparent")}
      style={on ? { background: amber ? "#ffd968" : "var(--b)", color: amber ? "#3a2c00" : undefined } : undefined}
    >
      {children}
    </mark>
  )
}

/** The two names under a pair: without and with. `now` marks the one the setting is on. */
export function PairNames({ names, now = null, top = 149, left = [10, 145] }: { names: readonly [ReactNode, ReactNode | null]; now?: 0 | 1 | null; top?: number; left?: readonly [number, number] }) {
  return names.map((name, index) =>
    name === null ? null : (
      <Placed key={index} x={left[index]} y={top} w={135} h={20} className="flex justify-center text-xs leading-5 font-semibold whitespace-nowrap">
        <PairName on={now === index}>{name}</PairName>
      </Placed>
    ),
  )
}

export function PairName({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <span className="rounded-[10px] px-[9px] leading-5" style={on ? { background: "var(--pill)", color: "var(--pill-ink)" } : { color: "var(--on)" }}>
      {children}
    </span>
  )
}

/** Small words on a picture's own paper. */
export function Words({ x, y, w, center = false, className, style, children }: { x: number; y: number; w?: number; center?: boolean; className?: string; style?: CSSProperties; children: ReactNode }) {
  return (
    <span
      className={cn("absolute text-xs leading-4", center ? "text-center" : w === undefined && "whitespace-nowrap", className)}
      style={{ left: x, top: y, width: w, color: INK, ...style }}
    >
      {children}
    </span>
  )
}

/** Shared gradients of the landscape and the paper. Drawn once per open guide. */
export function PictureDefs() {
  return (
    <svg width="0" height="0" className="absolute" aria-hidden>
      <defs>
        <linearGradient id="guide-hill" x1=".3" y1="0" x2=".6" y2="1">
          <stop stopColor="color-mix(in srgb,var(--c) 82%,#fff)" />
          <stop offset="1" stopColor="var(--c)" />
        </linearGradient>
        <linearGradient id="guide-bush" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#6fd0a4" />
          <stop offset="1" stopColor="#3fa87a" />
        </linearGradient>
        <linearGradient id="guide-cloud" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#fff" />
          <stop offset="1" stopColor="#e6e7f3" />
        </linearGradient>
        <linearGradient id="guide-paper" x1="0" y1="0" x2=".6" y2="1">
          <stop stopColor="#fff" />
          <stop offset="1" stopColor="#eeeff7" />
        </linearGradient>
      </defs>
    </svg>
  )
}
