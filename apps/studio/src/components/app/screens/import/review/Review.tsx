import { Trans } from "@lingui/react/macro"
import { Upload } from "lucide-react"
import { isAdtBundleImportPreview, type AnyImportPreview } from "@/api/client"
import { previewCover, previewTitle } from "@/components/import/ImportReview/helpers"
import { useReviewModel } from "@/components/import/ImportReview/use-review-model"
import type { ImportFlow } from "@/components/import/useImportFlow"
import { Button } from "@/components/ui/button"
import { ErrorDetails } from "../ErrorDetails"
import { BUTTON, STATE_NOTE_ID, StatusNote } from "../importLook"
import { ActivityBanner } from "./ActivityBanner"
import { BookCard } from "./BookCard"
import { ImportBanner } from "./ImportBanner"
import { RepairReview } from "./Repair"
import { Checks, Column, Columns, Facts, Features, ImportWill } from "./ReviewColumns"

/** What is in the archive and what importing it will do, before anything is created. */
export function Review({ flow, file, preview, onReplace }: { flow: ImportFlow; file: File; preview: AnyImportPreview; onReplace: () => void }) {
  const { undecided, decidedSectionIds, setOpen } = flow.activities
  const model = useReviewModel(preview, undecided.length, flow.validationError, decidedSectionIds)
  const adt = isAdtBundleImportPreview(preview) ? preview : null
  const importing = flow.importState === "importing"
  const attention = model.mode === "activity" || model.mode === "blocked"
  return (
    <>
      <ImportBanner flow={flow} title={previewTitle(preview)} />
      <BookCard
        kind={model.kind}
        mode={model.mode}
        cover={previewCover(preview)}
        title={previewTitle(preview)}
        subtitle={model.subtitle}
        file={file}
        stats={model.stats}
        dimmed={importing}
        onReplace={onReplace}
      />
      {model.mode === "repair" && adt ? (
        <RepairReview preview={adt} archiveName={file.name} model={model} />
      ) : (
        <>
          {model.mode === "activity" && (
            <ActivityBanner items={undecided} activityPrompt={adt?.agentGuide?.activityPrompt ?? null} onChooseTypes={() => setOpen(true)} />
          )}
          <Columns count={model.mode === "blocked" ? 2 : 3} dimmed={importing}>
            <Column title={attention ? <Trans>Needs your attention</Trans> : <Trans>Status and checks</Trans>}>
              {model.status && model.mode !== "activity" && (
                <StatusNote id={STATE_NOTE_ID} status={model.status}>
                  {model.mode === "blocked" && (
                    <div className="mt-2 flex flex-col items-start gap-1.5">
                      <Button type="button" variant="outline" onClick={onReplace} className={BUTTON}>
                        <Upload aria-hidden />
                        <Trans>Choose another ZIP</Trans>
                      </Button>
                      {flow.rawValidationError && <ErrorDetails message={flow.rawValidationError} align="start" />}
                    </div>
                  )}
                </StatusNote>
              )}
              <Checks checks={model.checks} />
            </Column>
            {model.facts ? (
              <Column title={<Trans>About this part</Trans>}><Facts facts={model.facts} /></Column>
            ) : (
              <Column title={<Trans>Features</Trans>}><Features preview={preview} /></Column>
            )}
            {model.mode !== "blocked" && <Column title={<Trans>Import will</Trans>}><ImportWill steps={model.steps} /></Column>}
          </Columns>
        </>
      )}
    </>
  )
}
