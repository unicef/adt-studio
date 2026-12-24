import { Trans, useLingui } from "@lingui/react/macro"
import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { languageName } from "../../../translate/languageName"
import { EXAMPLE } from "./examples"
import { Heading, INK, Landscape, Lines, Lit, PairName, PairNames, Placed, Sheet, Speaker, Tick } from "./parts"

/** Copies that fit side by side; the rest is a number in the corner. */
const COPIES = 3
const SCALE = 1.12

const capital = (text: string, locale: string) => text.charAt(0).toLocaleUpperCase(locale) + text.slice(1)

/** The book in its own language, and a copy in each language that was added. */
export function CopiesPicture({ source, targets }: { source: string; targets: readonly string[] }) {
  const { i18n } = useLingui()
  const shown = [source, ...targets].slice(0, COPIES)
  const more = targets.length + 1 - shown.length
  const step = [0, 112, 88][shown.length - 1]
  const nameWidth = Math.max(step || 120, 78) - 4
  return (
    <>
      {shown.map((code, index) => {
        const middle = 145 + (index - (shown.length - 1) / 2) * step
        const word = EXAMPLE.sun[code.split("-")[0].toLowerCase()]
        return (
          <div key={code}>
            <Sheet x={middle - (62 * SCALE) / 2} y={20} scale={SCALE} w={62} h={96} chosen={index === 0 ? 2.5 : 0}>
              <Landscape x={6} y={6} w={50} h={38} sun={14} />
              {word ? (
                <span className="absolute inset-x-0 top-12 text-center text-xs leading-4 font-semibold whitespace-nowrap" style={{ color: INK }}>
                  {word}
                </span>
              ) : (
                <Heading x={13} y={53} w={36} h={7} />
              )}
              <Lines at={[[8, 70, 46], [8, 79, 46], [8, 87, 28]]} />
            </Sheet>
            <Placed x={middle - nameWidth / 2} y={20 + 96 * SCALE + 6} w={nameWidth} className="text-center text-[11px] leading-[15px] font-semibold tracking-[-.01em] text-(--on)">
              <span className="line-clamp-2">{capital(languageName(code, i18n.locale), i18n.locale)}</span>
              {index === 0 && (
                <small className="block text-[11px] leading-[14px] font-medium text-muted-foreground">
                  <Trans>original</Trans>
                </small>
              )}
            </Placed>
          </div>
        )
      })}
      <Placed x={250} y={8} w={28} h={28} shown={more > 0} className="rounded-full bg-(--d) text-center text-xs leading-7 font-semibold text-white">
        {`+${more}`}
      </Placed>
    </>
  )
}

function Voice({ y, on, name, children }: { y: number; on: boolean; name: ReactNode; children: ReactNode }) {
  return (
    <Placed x={19} y={y} w={252} h={44} className="flex items-center gap-2.5 rounded-xl bg-white px-2.5 shadow-(--drop)" style={{ color: INK }}>
      <span className="flex min-w-[42px] shrink-0 justify-center text-xs leading-5 font-semibold whitespace-nowrap [--on:var(--d)] [--pill-ink:#fff] [--pill:var(--d)]">
        <PairName on={on}>{name}</PairName>
      </span>
      <Speaker />
      <span className="min-w-0 flex-1 text-[12.5px] leading-4 font-semibold">{children}</span>
    </Placed>
  )
}

/** What the voice gets to read, off and on. */
export function NumbersPicture({ on }: { on: boolean }) {
  const { before, number, after, off, on: said } = EXAMPLE.distance
  return (
    <>
      <Sheet x={19} y={20} w={252} h={38}>
        <p className="absolute inset-x-0 top-2.5 text-center text-xs leading-4" style={{ color: INK }}>
          {before}
          <Lit>{number}</Lit>
          {after}
        </p>
      </Sheet>
      <Voice y={66} on={!on} name={<Trans>Off</Trans>}>{off}</Voice>
      <Voice y={117} on={on} name={<Trans>On</Trans>}>{said}</Voice>
    </>
  )
}

function SignPicture({ x, word, picked }: { x: number; word: string; picked: boolean }) {
  return (
    <Sheet x={x} y={30} w={120} h={112} chosen={picked ? 3 : 0}>
      <Landscape x={6} y={6} w={108} h={100} radius={8} sun={17} />
      <i className="absolute top-[62px] left-[57px] block h-11 w-1.5 bg-[#8a5a34]" />
      <div className="absolute top-[38px] left-[17px] h-[30px] w-[86px] rounded-md bg-[linear-gradient(#fff,#f1f2f8)] text-center text-sm leading-[30px] font-bold shadow-[0_0_0_2px_#8a5a34,0_3px_4px_#2a2f4f4d]" style={{ color: INK }}>
        {word}
      </div>
      <span className={cn("absolute -top-[7px] -right-[7px]", !picked && "hidden")}>
        <Tick fill="var(--c)" />
      </span>
    </Sheet>
  )
}

/** Only the picked picture changes. */
export function SignsPicture() {
  return (
    <>
      <SignPicture x={18} word={EXAMPLE.sign.book} picked={false} />
      <SignPicture x={152} word={EXAMPLE.sign.translated} picked />
      <PairNames names={[<Trans key="no">Not picked</Trans>, <Trans key="yes">Picked</Trans>]} />
    </>
  )
}
