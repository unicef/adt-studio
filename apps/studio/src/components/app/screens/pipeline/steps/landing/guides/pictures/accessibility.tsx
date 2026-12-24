import { Trans } from "@lingui/react/macro"
import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { EXAMPLE } from "./examples"
import { Heading, INK, Lines, Mountain, Placed, Sheet, Tick } from "./parts"

/** One check: a page with the problem on the left, the same page without it on the right. */
export type CheckId = "pictures" | "contrast" | "headings" | "regions" | "language"

const BAD = "#9a3412"
const WRONG = "#d9480f"

function Described({ fine }: { fine: boolean }) {
  return (
    <>
      <Mountain x={17} y={10} w={80} h={56} />
      <p className={cn("absolute inset-x-1 text-center text-xs leading-4", !fine && "font-semibold")} style={{ top: fine ? 71 : 80, color: fine ? INK : BAD }}>
        {fine ? EXAMPLE.mountain.alt : <Trans>No description</Trans>}
      </p>
    </>
  )
}

function Contrast({ fine }: { fine: boolean }) {
  return (
    <p
      className="absolute inset-x-2.5 top-[34px] h-[54px] rounded-lg text-center text-xl leading-[54px] font-bold whitespace-nowrap"
      style={fine ? { background: "var(--d)", color: "#fff" } : { background: "var(--c)", color: "color-mix(in srgb,var(--c) 72%,#fff)" }}
    >
      {EXAMPLE.contrast}
    </p>
  )
}

function Level({ level, row, wrong = false }: { level: number; row: number; wrong?: boolean }) {
  return (
    <>
      <b className="absolute size-[22px] rounded-full text-center text-xs leading-[22px] font-bold text-white" style={{ left: 10 + (level - 1) * 9, top: 14 + row * 35, background: wrong ? WRONG : "var(--d)" }}>
        {level}
      </b>
      <Heading x={37 + (level - 1) * 9} y={[19, 54, 89][row]} w={[66, 48, 36, 28][level - 1]} h={[12, 10, 8, 7][level - 1]} />
    </>
  )
}

function Levels({ fine }: { fine: boolean }) {
  return (
    <>
      <Level level={1} row={0} />
      {fine ? <Level level={2} row={1} /> : <Level level={4} row={1} wrong />}
      <Level level={fine ? 3 : 2} row={2} />
    </>
  )
}

const REGION = "absolute inset-x-2.5 block rounded-lg border-2"
const NAMED = "border-(--c) bg-[color-mix(in_srgb,var(--b)_35%,#fff)]"
const REGION_NAME = "absolute left-[17px] max-w-20 truncate text-[11px] leading-4 text-[#5f6475]"

function Regions({ fine }: { fine: boolean }) {
  return (
    <>
      <i className={cn(REGION, NAMED, "top-2.5 h-[58px]")} />
      <span className={cn(REGION_NAME, "top-4")}>
        <Trans context="the main part of a web page">Main</Trans>
      </span>
      <Lines at={[[18, 37, 70], [18, 48, 50]]} />
      <i className={cn(REGION, "top-[75px] h-[39px]", fine ? NAMED : "border-dashed border-[#d9480f]")} />
      {fine ? (
        <>
          <span className={cn(REGION_NAME, "top-[79px]")}>
            <Trans context="the bottom part of a web page">Footer</Trans>
          </span>
          <Lines at={[[18, 100, 70]]} />
        </>
      ) : (
        <Lines at={[[18, 86, 70], [18, 97, 48]]} />
      )}
    </>
  )
}

function Language({ fine }: { fine: boolean }) {
  return (
    <>
      <p className="absolute inset-x-0 top-7 text-center text-xl leading-[26px] font-bold" style={{ color: INK }}>
        {EXAMPLE.hello}
      </p>
      <b className="absolute inset-x-2 top-[72px] rounded-lg p-1 text-center text-xs leading-4 font-semibold" style={fine ? { background: "var(--b)", color: "var(--d)" } : { background: "#fde8dc", color: BAD }}>
        {fine ? <Trans>Portuguese</Trans> : <Trans>No language</Trans>}
      </b>
    </>
  )
}

const PAGES: Record<CheckId, (props: { fine: boolean }) => ReactNode> = {
  pictures: Described,
  contrast: Contrast,
  headings: Levels,
  regions: Regions,
  language: Language,
}

const RESULT = "flex items-center justify-center gap-1.5 text-xs font-semibold whitespace-nowrap"

export function CheckPicture({ check }: { check: CheckId }) {
  const Page = PAGES[check]
  return (
    <>
      <Sheet x={22} y={20} w={114} h={124}>
        <Page fine={false} />
      </Sheet>
      <Sheet x={154} y={20} w={114} h={124}>
        <Page fine />
      </Sheet>
      <Placed x={22} y={149} w={114} h={20} className={cn(RESULT, "text-[#9a3412] dark:text-orange-300")}>
        <Tick size={18} fill={WRONG}>!</Tick>
        <Trans context="result of an accessibility check">Problem</Trans>
      </Placed>
      <Placed x={154} y={149} w={114} h={20} className={cn(RESULT, "text-[#1d6b48] dark:text-emerald-300")}>
        <Tick size={18} />
        <Trans context="result of an accessibility check">Fine</Trans>
      </Placed>
    </>
  )
}
