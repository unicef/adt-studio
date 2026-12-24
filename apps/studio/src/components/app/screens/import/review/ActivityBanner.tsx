import type { ReactNode } from "react"
import { Plural, Trans, useLingui } from "@lingui/react/macro"
import { CircleAlert } from "lucide-react"
import {
  activityReviewKind,
  failsOnlyChecks,
  pageName,
  useActivityReasonLabel,
  useControlsLabel,
  type ActivityReviewItem,
} from "@/components/import/ActivityClassificationDialog/activity-labels"
import { Button } from "@/components/ui/button"
import { CopyButton } from "../CopyButton"
import { Banner, BUTTON, MAIN_BUTTON, STATE_NOTE_ID } from "../importLook"

/** Pages named before the rest fold into "+N more". */
const SHOWN_PAGES = 2

/** Activity pages that need a type, or a yes to the type they have (#1155). It can't be closed: import waits on it. */
export function ActivityBanner({ items, activityPrompt, onChooseTypes }: {
  /** The pages still to answer. */
  items: ActivityReviewItem[]
  activityPrompt: string | null
  onChooseTypes: () => void
}) {
  const { t } = useLingui()
  const kind = activityReviewKind(items)
  const count = items.length
  const more = count - SHOWN_PAGES
  return (
    <Banner
      tone="amber"
      icon={<CircleAlert />}
      label={kind === "checks" ? t`Activity pages to confirm` : t`Activity pages to review`}
      actions={(
        <>
          {activityPrompt && <CopyButton value={activityPrompt}><Trans>Copy AI instructions</Trans></CopyButton>}
          <Button type="button" data-open-activities="" aria-haspopup="dialog" onClick={onChooseTypes} className={MAIN_BUTTON}>
            {kind === "checks" ? <Trans>Confirm pages</Trans> : kind === "mixed" ? <Trans>Review pages</Trans> : <Trans>Choose types</Trans>}
          </Button>
        </>
      )}
    >
      <div id={STATE_NOTE_ID}>
        <h3 className="text-[13.5px] leading-[18px] font-semibold">
          {kind === "checks"
            ? <Plural value={count} one="Confirm # activity page" other="Confirm # activity pages" />
            : kind === "mixed"
              ? <Plural value={count} one="Review # activity page" other="Review # activity pages" />
              : <Plural value={count} one="Choose a type for # activity page" other="Choose a type for # activity pages" />}
        </h3>
        <p className="text-[12.5px] leading-[18px] text-pretty text-foreground/80">
          {kind === "checks"
            ? <Plural
                value={count}
                one="Its activity type is accepted, but the page fails accessibility checks for it. Import can’t start until you confirm the page: keep its type, or choose another."
                other="Their activity type is accepted, but they fail accessibility checks for it. Import can’t start until you confirm each page: keep its type, or choose another."
              />
            : kind === "mixed"
              ? <Trans>Some pages need an activity type, and others fail accessibility checks for theirs. Import can’t start until each page is reviewed.</Trans>
              : <Trans>Import can’t start until each page has a type. Pick them yourself, or give the instructions to your AI assistant.</Trans>}
        </p>
      </div>
      <ul className="mt-1.5 flex flex-wrap gap-x-6 gap-y-1 text-[12.5px] leading-[18px]">
        {items.slice(0, SHOWN_PAGES).map((item) => <li key={item.sectionId} className="min-w-0"><PageProblem item={item} /></li>)}
        {more > 0 && <li className="font-semibold text-brand-700"><Trans>+{more} more</Trans></li>}
      </ul>
    </Banner>
  )
}

function PageProblem({ item }: { item: ActivityReviewItem }): ReactNode {
  const controlsLabel = useControlsLabel()
  const reasonLabel = useActivityReasonLabel()
  const name = pageName(item)
  if (failsOnlyChecks(item)) {
    const problems = item.validationErrors.length
    return <Trans><span className="font-semibold">{name}</span>: <Plural value={problems} one="# accessibility problem found" other="# accessibility problems found" /></Trans>
  }
  // Without controls, "has interactive controls" would be untrue: say why it was flagged.
  if (!item.controls?.length) {
    const reason = reasonLabel(item.reasons[0])
    return <Trans><span className="font-semibold">{name}</span>: {reason}</Trans>
  }
  const controls = controlsLabel(item.controls)
  return <Trans><span className="font-semibold">{name}</span> has {controls}</Trans>
}
