import { Trans } from "@lingui/react/macro"
import type { ReactNode } from "react"
import { EXAMPLE } from "./examples"
import { INK, Lit, Mountain, Note, Placed, Sheet, Speaker } from "./parts"

function Tail() {
  return (
    <svg width="14" height="20" viewBox="0 0 14 20" className="absolute top-1/2 -left-3 -mt-2.5 block">
      <path d="M14 0V20L1 11Q0 10 1 9Z" fill="#fff" />
    </svg>
  )
}

/** One picture, described for three readers. */
export function LevelPicture({ level }: { level: "early" | "middle" | "advanced" }) {
  return (
    <>
      <Sheet x={16} y={45} w={108} h={96}>
        <Mountain x={6} y={6} w={96} h={84} radius={8} />
      </Sheet>
      <div className="absolute top-[93px] left-[140px] w-[136px] -translate-y-1/2 rounded-xl bg-white py-[9px] pr-2.5 pl-[11px] shadow-(--drop)">
        <Tail />
        <p key={level} className="text-xs leading-4 animate-in fade-in slide-in-from-bottom-1 duration-200 motion-reduce:animate-none" style={{ color: INK }}>
          {EXAMPLE.mountain[level]}
        </p>
        <span className="absolute -top-[13px] -right-[11px]">
          <Speaker />
        </span>
      </div>
    </>
  )
}

function Said({ y, title, children }: { y: number; title: ReactNode; children: ReactNode }) {
  return (
    <Placed x={144} y={y} w={132} className="rounded-xl bg-white pt-[7px] pr-[9px] pb-[9px] pl-[11px] text-xs leading-4 shadow-(--drop)" style={{ color: INK }}>
      <Tail />
      <small className="block text-[11px] leading-[15px] font-semibold text-(--d)">{title}</small>
      {children}
    </Placed>
  )
}

/** The note names the mountain, and the description does too. */
export function DescriptionNotePicture() {
  const { note, plain, named } = EXAMPLE.mountain
  return (
    <>
      <Sheet x={18} y={18} w={108} h={88}>
        <Mountain x={6} y={6} w={96} h={76} radius={8} />
      </Sheet>
      <Note x={16} y={110} w={112} title={<Trans>Your note</Trans>}>{note}</Note>
      <Said y={26} title={<Trans>No note</Trans>}>{plain}</Said>
      <Said y={107} title={<Trans>With a note</Trans>}>
        <Lit>{named[0]}</Lit>
        {named[1]}
      </Said>
    </>
  )
}
