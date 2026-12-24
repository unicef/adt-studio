import { Trans } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { EXAMPLE } from "./examples"
import { AMBER, Arrow, BookPage, Dots, Frame, Heading, INK, Landscape, Line, Lines, PairNames, Placed, Sheet, type Box } from "./parts"

const row = (count: number, y: number) => Array.from({ length: count }, (_, index) => ({ x: 145 - (count * 70 - 12) / 2 + index * 70, y }))

/** The pages drawn: the first and the last page that are read with their neighbours, or all of a small book. */
export function drawnPages([from, to]: readonly [number, number], total: number): { n: number; x: number; y: number }[] {
  if (total <= 6) {
    const top = Math.min(3, Math.ceil(total / 2) < 3 && total <= 3 ? total : 3)
    const places = [...row(top, total <= 3 ? 53 : 8), ...row(total - top, 98)]
    return places.map((place, index) => ({ n: index + 1, ...place }))
  }
  const start = Math.max(1, from - 1)
  const end = Math.min(total, to + 1)
  const first = [start, start + 1, start + 2]
  const last = [end - 2, end - 1, end]
  if (last[0] > first[2] + 1) {
    const places = [18, 84, 150].map((x) => ({ x, y: 8 })).concat([82, 148, 214].map((x) => ({ x, y: 98 })))
    return [...first, ...last].map((n, index) => ({ n, ...places[index] }))
  }
  const near = Math.max(1, Math.min(start, total - 5))
  return [...row(3, 8), ...row(3, 98)].map((place, index) => ({ n: near + index, ...place }))
}

export function PagesPicture({ range, total }: { range: readonly [number, number]; total: number }) {
  const pages = drawnPages(range, total)
  const gap = pages.some((page, index) => index > 0 && page.n > pages[index - 1].n + 1)
  return (
    <>
      {pages.map(({ n, x, y }, index) => {
        const read = n >= range[0] && n <= range[1]
        return <BookPage key={index} n={n} state={read ? "plain" : "left-out"} x={read ? x : x + 3} y={read ? y : y + 4} scale={read ? 1 : 0.9} />
      })}
      <Dots x={220} y={45} shown={gap} />
      <Dots x={32} y={135} shown={gap} />
    </>
  )
}

const HALF = { left: "left-0 -ml-[5px]", right: "right-0 -mr-[5px]" }

function LoosePage({ n, x, side, joined = false }: { n: number; x: number; side?: "left" | "right"; joined?: boolean }) {
  const corners = side === "left" ? "8px 2px 2px 8px" : "2px 8px 8px 2px"
  return (
    <Placed x={x} y={28} scale={0.86} w={74} h={108} from="corner" className="rounded-xl" style={joined ? undefined : { backgroundColor: "var(--c)", boxShadow: "var(--lit),var(--drop)" }}>
      <i className="absolute block bg-[linear-gradient(160deg,#fff,#f1f2f8)] [transition:inset_.25s,border-radius_.25s] motion-reduce:transition-none" style={{ inset: joined ? 0 : 5, borderRadius: joined ? corners : 8 }} />
      <b className="absolute inset-x-0 top-[9px] text-center text-[17px] leading-5 font-bold text-(--d)">{n}</b>
      {side ? (
        <div className="absolute top-[38px] h-[60px] overflow-hidden [transition:left_.25s,right_.25s] motion-reduce:transition-none" style={{ left: joined ? 0 : 5, right: joined ? 0 : 5 }}>
          <svg viewBox="0 0 148 60" width="148" height="60" className={cn("absolute top-0 block max-w-none", joined ? (side === "left" ? "left-0" : "right-0") : HALF[side])}>
            <path d="M0 0H148V60H0Z" fill="color-mix(in srgb,var(--b) 80%,var(--c))" />
            <path d="M-10 60C14 34 30 30 48 60ZM100 60C118 32 134 30 160 60Z" fill="var(--c)" opacity=".4" />
            <path d="M22 60C48 46 60 8 74 8S100 46 126 60Z" fill="url(#guide-hill)" />
            <path d="M61 24C66 12 70 8 74 8S82 12 87 24L80 20 74 26 68 20Z" fill="#fff" />
            <circle cx="26" cy="17" r="8" fill="#fba524" />
            <path d="M106 22Q101 22 101 17.500T107 13.500Q109 7 115 7T122 13.500Q128 14 128 18T123 22Z" fill="#fff" />
            <path d="M0 60V46Q5 40 12 44 18 46 19 51 27 50 29 60ZM148 60V46Q143 40 136 44 130 46 129 51 121 50 119 60Z" fill="#4fb889" />
          </svg>
        </div>
      ) : (
        <Lines at={[[12, 38, 50], [12, 50, 50], [12, 62, 50], [12, 74, 30]]} />
      )}
      {joined && <i className="absolute inset-0 block" style={{ boxShadow: side === "left" ? "inset -9px 0 9px -6px #3b43664d" : "inset 9px 0 9px -6px #3b43664d" }} />}
    </Placed>
  )
}

const NAME = "grid place-items-center rounded-xl bg-white text-xs font-semibold whitespace-nowrap text-(--d) shadow-[0_1px_2px_#2a2f4f38]"

/** One picture printed across pages 2 and 3. */
export function GroupingPicture({ spread }: { spread: boolean }) {
  return (
    <>
      <Placed x={87} y={24} scale={spread ? 0.86 : 0.82} w={158} h={116} from="corner" shown={spread} className="rounded-xl bg-(--c) shadow-[var(--lit),var(--drop)]" />
      <LoosePage n={1} x={15} />
      <LoosePage n={2} x={spread ? 91 : 87} side="left" joined={spread} />
      <LoosePage n={3} x={spread ? 154.64 : 159} side="right" joined={spread} />
      <Placed x={15} y={138} w={64} h={22} className={NAME}>
        <Trans>Page 1</Trans>
      </Placed>
      <Placed x={spread ? 91 : 87} y={138} w={spread ? 127 : 64} h={22} className={NAME}>
        {spread ? <Trans>Pages 2–3</Trans> : <Trans>Page 2</Trans>}
      </Placed>
      <Placed x={159} y={138} w={64} h={22} shown={!spread} className={NAME}>
        <Trans>Page 3</Trans>
      </Placed>
      <Dots x={229} y={70} />
    </>
  )
}

function Kind({ picture }: { picture: boolean }) {
  return (
    <b className="absolute -top-2 left-[9px] z-2 h-[17px] rounded-lg px-[7px] text-[11px] leading-[17px] font-bold whitespace-nowrap shadow-[0_1px_2px_#2a2f4f59]" style={picture ? { background: "var(--d)", color: "#fff" } : { background: AMBER, color: "#3a2600" }}>
      {picture ? <Trans>Picture</Trans> : <Trans>Text</Trans>}
    </b>
  )
}

const CARD = { border: 4.5, radius: 12 }
const CHART_WORD = "text-center text-xs leading-[15px] font-semibold whitespace-nowrap"

/** A chart and a coloured box leave the page: as pictures (blue) or as text (amber). */
export function FiguresPicture({ mode }: { mode: "off" | "auto" | "all" }) {
  const whole = mode !== "off"
  const tipIsPicture = mode === "all"
  const tip: Box = whole ? { x: 156, y: 132, w: 122, h: 48 } : { x: 156, y: 144, w: 122, h: 37 }
  return (
    <>
      <Placed x={14} y={20} w={94} h={140} className="rounded-xl bg-[linear-gradient(160deg,#fff,#f1f2f8)] shadow-[var(--paper),var(--drop)]">
        <Heading x={11} y={12} w={52} h={7} />
        <div className="absolute top-[26px] left-[11px] h-[52px] w-[72px] rounded-lg bg-(--b)">
          {[13, 22, 17, 30].map((height, index) => (
            <i key={index} className="absolute bottom-3 block w-2.5 rounded-t-[2.5px] bg-(--c)" style={{ left: 9 + index * 15, height }} />
          ))}
          <i className="absolute top-[5px] left-2 block h-[3.5px] w-[34px] rounded-[2px] bg-[#5d6478]" />
          <i className="absolute bottom-[5px] left-2 block h-[3.5px] w-14 rounded-[2px] bg-[#5d6478]" />
        </div>
        <Line x={11} y={84} w={72} />
        <div className="absolute top-24 left-[11px] h-[30px] w-[72px] rounded-lg bg-[#d3f0e1]">
          <i className="absolute top-[9px] left-1.5 block size-2.5 rounded-full bg-[#3fa87a]" />
          <Lines at={[[21, 8, 44], [21, 17, 32]]} />
        </div>
      </Placed>
      <Arrow x={115} y={76} />
      <Frame {...CARD} box={{ x: 156, y: 10, w: 122, h: whole ? 108 : 62 }}>
        <Kind picture />
      </Frame>
      <Frame {...CARD} box={whole ? { x: 156, y: 66, w: 122, h: 46 } : { x: 156, y: 84, w: 122, h: 47 }} fill={AMBER} shown={!whole}>
        <Kind picture={false} />
      </Frame>
      <Frame {...CARD} box={tip} fill={tipIsPicture ? undefined : AMBER} inner={tipIsPicture ? "#d3f0e1" : undefined}>
        <Kind picture={tipIsPicture} />
        <span className="absolute inset-x-0 top-[5px] bottom-0 grid place-items-center text-xs font-semibold whitespace-nowrap" style={{ color: INK }}>
          {EXAMPLE.chart.tip}
        </span>
      </Frame>
      <Placed x={170} y={whole ? 36 : 18} scale={whole ? 0.94 : 0.74} w={94} h={64} style={{ transformOrigin: "50% 0" }}>
        {[26, 46, 36, 62].map((height, index) => (
          <i key={index} className="absolute bottom-0 block w-[18px] rounded-t-[5px] rounded-b-[1px] bg-[linear-gradient(100deg,color-mix(in_srgb,var(--c)_78%,#fff),var(--c)_70%)] shadow-(--lit)" style={{ left: 2 + index * 23, height }} />
        ))}
      </Placed>
      <Placed x={156} y={whole ? 20 : 95} w={122} className={CHART_WORD} style={{ color: INK }}>
        {EXAMPLE.chart.title}
      </Placed>
      <Placed x={156} y={whole ? 98 : 109} w={122} className={CHART_WORD} style={{ color: INK }}>
        {EXAMPLE.chart.years}
      </Placed>
    </>
  )
}

function StampedPage({ x }: { x: number }) {
  return (
    <Sheet x={x} y={18} w={100} h={126}>
      <Lines at={[[12, 14, 72], [12, 25, 48], [12, 103, 76], [12, 114, 50]]} />
      <Landscape x={12} y={40} w={76} h={52} sun={12} />
    </Sheet>
  )
}

/** The same page, stamped and clean. */
export function WatermarkPicture({ on }: { on: boolean }) {
  return (
    <>
      <StampedPage x={27} />
      <StampedPage x={162} />
      <Placed x={25} y={63} scale={0.85} turn={-52} w={104} h={36} className="text-center text-[27px] leading-9 font-bold tracking-[.02em] whitespace-nowrap text-[#4b5163]">
        <span className="opacity-60">{EXAMPLE.stamp}</span>
      </Placed>
      <PairNames names={[<Trans key="off">Off</Trans>, <Trans key="on">On</Trans>]} now={on ? 1 : 0} />
    </>
  )
}
