import { Trans } from "@lingui/react/macro"
import type { ReactNode } from "react"
import { EXAMPLE } from "./examples"
import { INK, Lit } from "./parts"

function Version({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <div className="rounded-xl bg-white px-2.5 pt-1.5 pb-[7px] text-xs leading-4 shadow-(--drop)" style={{ color: INK }}>
      <small className="block text-[11px] leading-[15px] font-semibold text-(--d)">{title}</small>
      {children}
    </div>
  )
}

/** One sentence: in the book, simplified, and simplified with the person's own instructions. */
export function SimplifiedPicture() {
  const { book, plain, change, changed } = EXAMPLE.simpler
  return (
    <div className="absolute top-3.5 left-[19px] flex h-40 w-[252px] flex-col justify-center gap-1">
      <Version title={<Trans>In the book</Trans>}>{book}</Version>
      <Version title={<Trans>Without your change</Trans>}>
        {plain[0]}
        <Lit>{plain[1]}</Lit>
        {plain[2]}
      </Version>
      <Version
        title={
          <>
            <Trans>With your change:</Trans> <Lit amber>{change}</Lit>
          </>
        }
      >
        {changed[0]}
        <Lit>{changed[1]}</Lit>
        {changed[2]}
      </Version>
    </div>
  )
}
