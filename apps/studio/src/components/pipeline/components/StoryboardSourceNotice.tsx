import type { MouseEvent } from "react"
import { Link } from "@tanstack/react-router"
import { Trans, useLingui } from "@lingui/react/macro"
import type { SourceOwnerEntry, SourceOwnerGroup } from "../stages/storyboard/components/source-owner-links"

const LONG_LIST = 6

/** Warning-only: keep the editor/preview and any local draft mounted. With
 * `groups`, names the exact affected owners; only a uniquely resolved owner
 * gets a link, keyed by its stable identity. */
export function StoryboardSourceNotice({ bookLabel, groups = [], currentSectionId, onOwnerClick }: {
  bookLabel?: string
  groups?: SourceOwnerGroup[]
  currentSectionId?: string
  onOwnerClick?: (event: MouseEvent<HTMLAnchorElement>, owner: SourceOwnerEntry) => void
}) {
  const { t } = useLingui()
  const count = groups.reduce((total, group) => total + group.owners.length, 0)
  const owner = (entry: SourceOwnerEntry, group: SourceOwnerGroup) => {
    const { location } = entry
    if (!location || !bookLabel) {
      return <span className="text-amber-800">{entry.layout === "fixed"
        ? t`${entry.sectionId} (fixed layout, not linked)`
        : entry.duplicated
          ? t`${entry.sectionId} (appears more than once, not linked)`
          : t`${entry.sectionId} (not available in the current pages)`}</span>
    }
    const ordinal = String(location.sectionIndex + 1)
    // The accessible name always carries the page; the list item shows it visually.
    const named = t`Page ${String(location.pageNumber)}, section ${ordinal}`
    const text = location.pageId === group.pageId ? t`Section ${ordinal}` : named
    // The open owner needs no action; a link to it would be a no-op.
    if (entry.sectionId === currentSectionId) return <span aria-current="location" className="font-medium">{t`${text} (open)`}</span>
    return <Link to="/books/$label/$step/$pageId" params={{ label: bookLabel, step: "storyboard", pageId: location.pageId }} search={{ sectionId: entry.sectionId }} aria-label={named}
      className="font-medium underline underline-offset-2 hover:text-amber-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-600"
      onClick={event => onOwnerClick?.(event, entry)}>{text}</Link>
  }
  const list = <ul aria-label={t`Sections with changed source`} className="mt-1 space-y-0.5">
    {groups.map(group => <li key={group.pageId}>
      <span className="font-medium">{group.pageNumber === undefined ? group.pageId : t`Page ${String(group.pageNumber)}`}:</span>{" "}
      {group.owners.map((entry, index) => <span key={entry.sectionId}>{index > 0 && ", "}{owner(entry, group)}</span>)}
    </li>)}
  </ul>
  // Only the summary is a live region; the owner links and toggle stay outside it.
  return <div className="shrink-0 border-b border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
    <div role="status">
      <Trans>Source content changed after some Storyboard output was saved. The saved output remains available.</Trans>
      {count > 0 && count <= LONG_LIST && <div className="mt-1">{t`Affected sections: ${String(count)}`}</div>}
    </div>
    {count > 0 && (count > LONG_LIST
      ? <details className="mt-1"><summary className="cursor-pointer">{t`Show ${String(count)} affected sections`}</summary>{list}</details>
      : list)}
  </div>
}
