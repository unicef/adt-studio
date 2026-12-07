import type { StoryboardProtectionSnapshot } from "@adt/types"
import { Trans } from "@lingui/react/macro"

/** Display the server's protection groups in the existing rerun dialog. */
export function StoryboardRunChoices({ snapshot, manual, legacy, onManual, onLegacy }: {
  snapshot: StoryboardProtectionSnapshot
  manual: boolean
  legacy: boolean
  onManual: (value: boolean) => void
  onLegacy: (value: boolean) => void
}) {
  const edited = snapshot.pages.filter(p => p.exists && p.classification === "manual")
  const unknown = snapshot.pages.filter(p => p.exists && p.classification === "unknown")
  const pageNumbers = edited.map(p => p.pageNumber).join(", ")
  const count = unknown.length
  if (snapshot.layoutSwitch) return <div className="space-y-2 text-sm">
    <p><Trans>Switching layout rebuilds every page in this book's active page range. All pages are replaced only after the complete rebuild succeeds.</Trans></p>
    {edited.length > 0 && <p><Trans>Pages edited manually: {pageNumbers}</Trans></p>}
    <p><Trans>Pages made before edits were tracked: {count}</Trans></p>
  </div>
  return <div className="space-y-3 text-sm">
    {unknown.length > 0 && <div className="space-y-1">
      <p><Trans>Pages made before edits were tracked</Trans></p>
      <p>{unknown.map(p => p.pageNumber).join(", ")}</p>
      <label className="flex gap-2"><input type="checkbox" checked={legacy} onChange={e => onLegacy(e.target.checked)} /><Trans>Also regenerate pages made before edits were tracked</Trans></label>
    </div>}
    {edited.length > 0 && <div className="space-y-1">
      <p><Trans>Pages edited manually</Trans></p>
      <p>{pageNumbers}</p>
      <label className="flex gap-2"><input type="checkbox" checked={manual} onChange={e => onManual(e.target.checked)} /><Trans>Also regenerate pages edited manually</Trans></label>
    </div>}
    {snapshot.workCount + (manual ? edited.length : 0) + (legacy ? unknown.length : 0) === 0 && <p><Trans>No pages will be regenerated with these choices.</Trans></p>}
  </div>
}
