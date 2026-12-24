import { Trans, useLingui } from "@lingui/react/macro"
import { TriangleAlert } from "lucide-react"
import type { AdtImportUnreadableDetails } from "@/api/client"
import { buildUnreadableRepairPrompt, repairRequestFileName } from "../ImportProject/repair-prompt"
import { HeroBand } from "./HeroBand"
import { RepairRequest } from "./RepairRequest"
import { IssueList, Panel, StatusRow } from "./ReviewParts"
import { useUnreadableReview } from "./useUnreadableReview"

/**
 * An ADT export ADT Studio recognized but could not read. It looks like the
 * repair review: the book as far as it could be read, the problem, and the
 * repair request. Details that couldn't be read are marked. Nothing can be
 * imported from here; the next step is choosing the repaired ZIP.
 */
export function UnreadableReview({
  file,
  details,
  rawError,
  onReplace,
}: {
  file: File
  details: AdtImportUnreadableDetails
  rawError: string
  onReplace: () => void
}) {
  const { t } = useLingui()
  const { stats, problems, somethingMissing } = useUnreadableReview(details, rawError, file.name)

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 motion-safe:duration-300">
      <HeroBand
        kind="adt"
        cover={details.coverBase64}
        title={details.title}
        file={file}
        mode="repair"
        subtitle={null}
        stats={stats}
        replaceDisabled={false}
        onReplace={onReplace}
      />
      <div className="grid min-h-[320px] flex-1 gap-4 lg:grid-cols-[1fr_1.3fr]">
        <Panel title={<Trans>To fix</Trans>}>
          <StatusRow
            status={{
              tone: "red",
              icon: TriangleAlert,
              title: t`This export can’t be read`,
              text: t`One of its files is broken, so ADT Studio stopped reading it. An AI assistant can fix it; nothing is imported until you choose the repaired ZIP.`,
            }}
          />
          <IssueList issues={problems} />
          {somethingMissing ? (
            <p className="text-xs text-muted-foreground">
              <Trans>Details marked “—” couldn’t be read because of this problem.</Trans>
            </p>
          ) : null}
        </Panel>
        <Panel>
          <RepairRequest text={buildUnreadableRepairPrompt(file.name, rawError)} fileName={repairRequestFileName(file.name)} className="flex-1" />
        </Panel>
      </div>
    </div>
  )
}
