import { Link } from "@tanstack/react-router"
import { Trans, useLingui } from "@lingui/react/macro"
import type { ExtractRerunStatus, SourceFinding } from "@adt/types"
import { Button } from "@/components/ui/button"
import { describeSourceRecommendation } from "@/lib/source-assessment-messages"
import { settingNote, type SettingNote } from "@/lib/source-assessment-view"

type SettingKey = Extract<SourceFinding["recommendation"], { type: "setting" }>["key"]

/** Where each recommended setting's control is in the Extract settings: the tab and the control's id. */
const CONTROL: Record<SettingKey, { tab: "general" | "overview"; anchor: string }> = {
  // Switches on the Overview tab: saved at once, applied by "Extract again".
  figure_extraction_mode: { tab: "overview", anchor: "figure-extraction" },
  remove_watermarks: { tab: "overview", anchor: "remove-watermarks" },
  editing_language: { tab: "general", anchor: "editing-language" },
  "image_filters.segmentation": { tab: "general", anchor: "segmentation-filter" },
}

function ExtractSettingsLink({ bookLabel, settingKey }: { bookLabel: string; settingKey: SettingKey }) {
  const { tab, anchor } = CONTROL[settingKey]
  return (
    <Link
      to="/books/$label/$step/settings"
      params={{ label: bookLabel, step: "extract" }}
      search={{ tab }}
      hash={anchor}
      className="font-medium underline underline-offset-2 hover:text-foreground"
    >
      <Trans>Open the Extract settings</Trans>
    </Link>
  )
}

/** How a recommended setting is applied on this book (SPEC-0021 decision 33). The panel starts nothing itself. */
function SettingNoteText({ note, bookLabel, settingKey }: { note: SettingNote; bookLabel: string; settingKey: SettingKey }) {
  switch (note) {
    case "replace":
      return (
        <>
          <Trans>This setting takes effect when the book is extracted again. This book can be extracted again: change the setting in the Extract settings, then choose “Extract again” there.</Trans>{" "}
          <ExtractSettingsLink bookLabel={bookLabel} settingKey={settingKey} />
        </>
      )
    case "part":
      return <Trans>This book is a part of a larger book, and this setting is fixed by the book it was split from. Change it there, before the parts are made.</Trans>
    case "run-active":
      return <Trans>This setting takes effect when the book is extracted again. A run is in progress; when it finishes, this note will say whether this book can be extracted again.</Trans>
    case "new-book":
      return <Trans>This setting takes effect when the book is extracted again, and this book can no longer be extracted again. To use the setting, create a new book from the PDF.</Trans>
    case "in-place":
      return (
        <>
          <Trans>Change it in the Extract settings. The assessment updates when you save.</Trans>{" "}
          <ExtractSettingsLink bookLabel={bookLabel} settingKey={settingKey} />
        </>
      )
    case "in-place-segmentation":
      return (
        <>
          <Trans>Change it in the Extract settings. Saving this updates the assessment. It does not segment the images that were already extracted.</Trans>{" "}
          <ExtractSettingsLink bookLabel={bookLabel} settingKey={settingKey} />
        </>
      )
  }
}

/**
 * What a finding recommends, in words (SPEC-0021, §Studio). A setting reads as
 * the control and the value it shows, with a note on how to apply it on this
 * book; an action is a sentence, with a link where it has a place to go. Nothing
 * here changes a setting or starts a run.
 */
export function SourceRecommendation({
  bookLabel,
  finding,
  extractRerun,
  isPart,
  pageLabel,
  onOpenPage,
  onShowSpreads,
}: {
  bookLabel: string
  finding: Pick<SourceFinding, "recommendation" | "evidence" | "pageIds">
  extractRerun: ExtractRerunStatus | undefined
  isPart: boolean
  pageLabel: (pageId: string) => string
  onOpenPage: (pageId: string) => void
  onShowSpreads?: () => void
}) {
  const { i18n } = useLingui()
  const text = describeSourceRecommendation(finding.recommendation, i18n)
  if (!text) return null

  if (text.type === "action") {
    // The row shows a button for every page the finding lists; a second one for the first page
    // would repeat it. Only a finding that lists no page opens the page of its evidence.
    const firstPage = finding.pageIds.length === 0 ? finding.evidence[0]?.pageId : undefined
    const page = firstPage ? pageLabel(firstPage) : ""
    return (
      <div data-source-recommendation className="mt-3 text-xs text-foreground">
        <p>{text.text}</p>
        {text.action === "mark-spreads" && onShowSpreads ? (
          <Button variant="outline" size="sm" className="mt-2 h-7 px-2.5 text-[11px]" onClick={onShowSpreads}>
            <Trans>Go to the spread review</Trans>
          </Button>
        ) : null}
        {text.action === "figure-cleanup" && firstPage ? (
          <Button variant="outline" size="sm" className="mt-2 h-7 px-2.5 text-[11px]" onClick={() => onOpenPage(firstPage)}>
            <Trans>Open {page}</Trans>
          </Button>
        ) : null}
      </div>
    )
  }

  const note = settingNote(text.key, { extractRerun, isPart })
  const { label, value } = text
  return (
    <div data-source-recommendation className="mt-3 text-xs text-foreground">
      <p>
        {value === null
          ? <Trans>Check <em>{label}</em>.</Trans>
          : <Trans>Set <em>{label}</em> to <strong>{value}</strong>.</Trans>}
      </p>
      {note ? (
        <p data-setting-note={note} className="mt-1 text-muted-foreground">
          <SettingNoteText note={note} bookLabel={bookLabel} settingKey={text.key} />
        </p>
      ) : null}
    </div>
  )
}
