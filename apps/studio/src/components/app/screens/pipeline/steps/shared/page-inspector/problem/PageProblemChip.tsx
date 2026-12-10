import { useLingui } from "@lingui/react/macro"
import { LayoutGrid } from "lucide-react"
import { OutcomeNotice } from "@/components/app/screens/pipeline/outcome/OutcomeNotice"
import type { PageProblem } from "./usePageProblem"

/** A page's problem as the outcome notice in its chip shape (fixed red / amber tones), opening the card. */
export function PageProblemChip({
  problem,
  hex,
  stageName,
  onAllPages,
}: {
  problem: PageProblem
  hex: string
  stageName: string
  onAllPages: () => void
}) {
  const { t } = useLingui()
  const tone = problem.level === "blocked" ? "critical" : "attention"
    return (
      <OutcomeNotice
        shape="chip"
        hex={hex}
        chipLabel={problem.scope === "page" ? t`This page failed` : problem.level === "blocked" ? t`${stageName} failed` : t`${stageName} didn't finish`}
        className="self-center"
        outcome={{
          slug: "page",
          kind: problem.scope === "page" ? "partial" : problem.level === "blocked" ? "failed" : "busy",
          tone,
          icon: problem.icon,
          title: problem.title,
          body: problem.body,
          details: problem.details,
          action: problem.action ?? null,
          extras: problem.scope === "stage" ? [{ key: "all", label: t`See it on All pages`, icon: LayoutGrid, onClick: onAllPages }] : [],
          pages: [],
          items: 0,
          fresh: false,
        }}
      />
    )
}
