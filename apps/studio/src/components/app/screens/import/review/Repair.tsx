import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { BookOpen, TriangleAlert } from "lucide-react"
import type { AdtBundleImportPreview, AdtImportUnreadableDetails } from "@/api/client"
import { buildUnreadableRepairPrompt, repairRequestFileName, shownRepairRequest } from "@/components/import/ImportProject/repair-prompt"
import type { Issue, IssueGroup, ReviewModel } from "@/components/import/ImportReview/use-review-model"
import { useUnreadableReview } from "@/components/import/ImportReview/useUnreadableReview"
import { Button } from "@/components/ui/button"
import { BUTTON, CARD, Pill, STATE_NOTE_ID, StatusNote } from "../importLook"
import { BookCard } from "./BookCard"
import { RepairGuide } from "./RepairGuide"
import { RepairRequest } from "./RepairRequest"

/** What to fix on the left, the request that fixes it on the right. Each side scrolls by itself. */
function RepairLayout({ problems, request }: { problems: ReactNode; request: ReactNode }) {
  const { t } = useLingui()
  return (
    <div className="grid min-h-[380px] flex-1 grid-cols-[minmax(0,486fr)_minmax(0,620fr)] gap-3.5">
      <section
        aria-label={t`To fix`}
        // Its list can have nothing to focus, and has to scroll with the keyboard too.
        tabIndex={0}
        className={`${CARD} flex min-h-0 flex-col gap-3.5 overflow-y-auto p-[18px] outline-none focus-visible:ring-2 focus-visible:ring-ring`}
      >
        {problems}
      </section>
      <div className={`${CARD} flex min-h-0 flex-col p-[18px]`}>{request}</div>
    </div>
  )
}

const HEADING = "text-[14px] leading-5 font-semibold"

/** An export whose files don't follow the editing rules. */
export function RepairReview({ preview, archiveName, model }: { preview: AdtBundleImportPreview; archiveName: string; model: ReviewModel }) {
  const request = preview.agentGuide.repairPrompt
  const shown = useMemo(() => shownRepairRequest(request), [request])
  const [guideOpen, setGuideOpen] = useState(false)
  const openRef = useRef<HTMLButtonElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)

  // Opening or closing the guide takes away the button that did it.
  const wasOpen = useRef(false)
  useEffect(() => {
    if (wasOpen.current === guideOpen) return
    wasOpen.current = guideOpen
    ;(guideOpen ? closeRef : openRef).current?.focus()
  }, [guideOpen])

  return (
    <RepairLayout
      problems={(
        <>
          {model.status && (
            <StatusNote id={STATE_NOTE_ID} status={model.status}>
              {preview.compatibility.omittedIssueCount ? (
                <p className="mt-1.5 text-[12.5px] leading-[18px] text-foreground/80">
                  <Trans>The list below shows a few examples of each problem. The repair request lists every affected file.</Trans>
                </p>
              ) : null}
            </StatusNote>
          )}
          {model.activityNotice && <StatusNote status={model.activityNotice} />}
          <h3 className={HEADING}><Trans>To fix</Trans></h3>
          <IssueGroups groups={model.issueGroups} />
        </>
      )}
      request={(
        <>
          <RepairRequest
            text={shown.text}
            copyValue={request}
            fileName={repairRequestFileName(archiveName)}
            hidden={guideOpen}
            className="flex-1"
            headerAction={(
              <Button ref={openRef} type="button" variant="outline" onClick={() => setGuideOpen(true)} className={BUTTON}>
                <BookOpen aria-hidden />
                <Trans>AI repair guide</Trans>
              </Button>
            )}
            note={shown.withGuide && (
              <Trans>The copy and the download also include the current guide, because this archive’s guide is missing or outdated.</Trans>
            )}
          />
          {guideOpen && <RepairGuide guide={preview.agentGuide} closeRef={closeRef} onClose={() => setGuideOpen(false)} />}
        </>
      )}
    />
  )
}

/** An ADT export ADT Studio knows but couldn't read: the book as far as it could be read, and the same two sides. */
export function UnreadableReview({ file, details, rawError, onReplace }: { file: File; details: AdtImportUnreadableDetails; rawError: string; onReplace: () => void }) {
  const { t } = useLingui()
  const { stats, problems, somethingMissing } = useUnreadableReview(details, rawError, file.name)
  return (
    <>
      <BookCard kind="adt" mode="repair" cover={details.coverBase64} title={details.title} subtitle={null} file={file} stats={stats} onReplace={onReplace} />
      <RepairLayout
        problems={(
          <>
            <h3 className={HEADING}><Trans>To fix</Trans></h3>
            <StatusNote
              id={STATE_NOTE_ID}
              status={{
                tone: "red",
                icon: TriangleAlert,
                title: t`This export can’t be read`,
                text: t`One of its files is broken, so ADT Studio stopped reading it. An AI assistant can fix it; nothing is imported until you choose the repaired ZIP.`,
              }}
            />
            <Issues issues={problems} />
            {somethingMissing && (
              <p className="text-[12.5px] leading-[18px] text-muted-foreground"><Trans>Details marked “—” couldn’t be read because of this problem.</Trans></p>
            )}
          </>
        )}
        request={<RepairRequest text={buildUnreadableRepairPrompt(file.name, rawError)} fileName={repairRequestFileName(file.name)} className="flex-1" />}
      />
    </>
  )
}

/** One group per kind of problem: what it is, a few of the files it is in, and how many more there are. */
function IssueGroups({ groups }: { groups: IssueGroup[] }) {
  return (
    <div className="flex flex-col divide-y [&>*]:py-3.5 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">
      {groups.map((group) => (
        <section key={group.code} aria-label={group.name}>
          <div className="flex items-start justify-between gap-3">
            <h4 className="text-[13px] leading-[22px] font-semibold">{group.name}</h4>
            <Pill tone="plain">{group.countLabel}</Pill>
          </div>
          <p className="text-[12.5px] leading-[18px] text-muted-foreground">
            {group.description} <code className="font-mono text-[11px] whitespace-nowrap">{group.code}</code>
          </p>
          <ul className="mt-1.5 flex flex-col gap-1">
            {group.examples.map((example, index) => (
              <li key={`${example.file}:${index}`} className="rounded-md bg-muted px-2 py-[3px] text-[12px] leading-[17px] break-words">
                <span className="font-semibold">{example.file}</span>
                {example.detail && <span className="text-foreground/75"> {example.detail}</span>}
              </li>
            ))}
          </ul>
          {group.moreLabel && <p className="mt-1.5 text-[12.5px] leading-[18px] font-medium">{group.moreLabel}</p>}
        </section>
      ))}
    </div>
  )
}

function Issues({ issues }: { issues: Issue[] }) {
  const { t } = useLingui()
  return (
    <ul aria-label={t`Problems to fix`} className="flex flex-col gap-3">
      {issues.map((issue, index) => (
        <li key={`${issue.code}:${issue.file}:${index}`}>
          <div className="flex items-start justify-between gap-3">
            <span className="min-w-0 text-[13px] leading-[22px] font-semibold break-words">{issue.file}</span>
            <Pill tone="plain">{issue.code}</Pill>
          </div>
          <p className="text-[12.5px] leading-[18px] break-words text-muted-foreground">{issue.text}</p>
        </li>
      ))}
    </ul>
  )
}
