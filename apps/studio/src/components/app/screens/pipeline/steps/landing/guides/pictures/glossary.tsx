import { Trans } from "@lingui/react/macro"
import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { EXAMPLE } from "./examples"
import { INK, Lit, Note, PairNames, Placed, Sheet, Tablet } from "./parts"

const AMOUNTS = ["concise", "standard", "comprehensive"] as const
const WORD = "h-[22px] truncate rounded-md px-[9px] text-xs leading-[22px] font-semibold shadow-[0_1px_2px_#2a2f4f33]"

/** The words lit in the text become the glossary beside it. */
export function AmountPicture({ amount }: { amount: (typeof AMOUNTS)[number] }) {
  const { text, words } = EXAMPLE.glossary
  const level = AMOUNTS.indexOf(amount)
  const count = words.filter((word) => word.from <= level).length
  const top = 93 - (count * 25 - 3) / 2
  return (
    <>
      <Sheet x={16} y={17} w={138} h={152}>
        <p className="absolute top-[9px] left-[11px] w-[118px] text-xs leading-4" style={{ color: INK }}>
          {text.split(/\{(\d)\}/).map((piece, index) => {
            if (index % 2 === 0) return piece
            const word = words[Number(piece)]
            return (
              <Lit key={index} on={word.from <= level}>
                {word.word}
              </Lit>
            )
          })}
        </p>
      </Sheet>
      {words.map(({ word, from }, index) => (
        <Placed key={word} x={166} y={from <= level ? top + index * 25 : 120} scale={from <= level ? 1 : 0.8} shown={from <= level} w={108} className={WORD} style={{ background: "var(--b)", color: INK }}>
          {word}
        </Placed>
      ))}
    </>
  )
}

function List({ x, h, words, yours }: { x: number; h: number; words: readonly string[]; yours?: string }) {
  return (
    <Tablet x={x} y={10} w={124} h={h} inset="9px" camera={{ x: 4, y: 66 }}>
      <b className="absolute top-[7px] left-2 text-xs leading-4 font-semibold whitespace-nowrap text-(--d)">
        <Trans>Glossary</Trans>
      </b>
      {words.map((word, index) => (
        <div key={word} className={cn(WORD, "absolute left-[7px] w-[92px]")} style={{ top: 26 + index * 23, background: word === yours ? "#ffd968" : "var(--b)", color: INK }}>
          {word}
        </div>
      ))}
    </Tablet>
  )
}

function TwoLists({ left, right, h = 138, yours, names, top }: { left: readonly string[]; right: readonly string[]; h?: number; yours?: string; names: readonly [ReactNode, ReactNode | null]; top?: number }) {
  return (
    <>
      <List x={16} h={h} words={left} />
      <List x={150} h={h} words={right} yours={yours} />
      <PairNames names={names} top={top} />
    </>
  )
}

/** The person's own word is in the list whatever the AI picks. */
export function OwnWordPicture() {
  const { words, yours } = EXAMPLE.glossary
  const picked = [words[0].word, words[1].word, words[3].word]
  return <TwoLists left={picked} right={[yours, ...picked]} yours={yours} names={[<Trans key="ai">AI only</Trans>, <Trans key="own">With your word</Trans>]} />
}

/** A note that keeps people's names out. */
export function WordsNotePicture() {
  const { names, note } = EXAMPLE.glossary
  return (
    <>
      <TwoLists left={names} right={[names[1]]} h={114} names={[<Trans key="none">No note</Trans>, null]} top={130} />
      <Note x={150} y={125} w={124}>
        <Trans>Your note:</Trans> {note}
      </Note>
    </>
  )
}
