import { useCallback, useState } from "react"
import { createPortal } from "react-dom"
import { Trans, useLingui } from "@lingui/react/macro"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { TextRowsSkeleton, type PageAt } from "../../shared/bookpage/BookPageScreen"
import { reasonOf, type ItemStateCopy, type ReasonKind } from "../../shared/bookpage/ItemState"
import { PAGE_PICKER } from "../../shared/pagebypage/PageGroup"
import { useReportSave } from "../../shared/results/SaveTick"
import type { StageReview } from "../../shared/review/useStageReview"
import { CaptionsVersionPicker } from "../CaptionsVersionPicker"
import { useCaptionsPageData } from "../page/useCaptionsPageData"
import type { Picture, PicturePage } from "./bookPictures"
import { CaptionRow, type CaptionRowProps } from "./CaptionRow"
import { pictureKey } from "./pictureKey"
import { PicturesBySection } from "./PicturesBySection"

interface CaptionPageRowsProps {
  label: string
  hex: string
  of: PicturePage
  /** Set for the page that shows; a page the person left stays to finish its save. */
  at: PageAt | null
  review: StageReview
  wordsFor: (reason: ReasonKind | null, mine: boolean, failed: boolean) => ItemStateCopy
  running: boolean
  failed: boolean
  locked: boolean
  describeMissing: CaptionRowProps["describeMissing"]
  onLarger: (key: string) => void
}

/** One page's pictures with their descriptions, which save together as the page's next version. */
export function CaptionPageRows({ label, hex, of, at, review, wordsFor, running, failed, locked, describeMissing, onLarger }: CaptionPageRowsProps) {
  const { t } = useLingui()
  const { pageId, pageNumber } = of.page
  const { page, query, edits } = useCaptionsPageData(label, pageId, null, null, locked, hex)
  useReportSave({ saving: edits.saving, saveError: edits.saveError, lastChange: edits.lastChange, retry: () => void edits.save() })

  // The picture saved last on this page carries "Saved · Undo".
  const [lastId, setLastId] = useState<string | null>(null)
  const { setCaption, setDecorative, lastChange, save } = edits
  const onCaption = useCallback(
    (imageId: string, caption: string) => {
      setLastId(imageId)
      setCaption(imageId, caption)
    },
    [setCaption],
  )
  const onDecorative = useCallback(
    (imageId: string, decorative: boolean) => {
      setLastId(imageId)
      setDecorative(imageId, decorative)
    },
    [setDecorative],
  )
  const onUndo = useCallback(() => {
    lastChange?.undo()
    setLastId(null)
  }, [lastChange])
  const onRetry = useCallback(() => void save(), [save])
  // A failed save keeps its edits pending: the row says Not saved, not Saving….
  const failedNow = !edits.saving && edits.saveError !== null
  const savingNow = edits.saving || (edits.editedKeys.size > 0 && !failedNow)
  if (!at) return null

  const shown = new Set(at.group?.items.map((item) => item.key))
  const pictures = of.pictures.filter((picture) => shown.has(pictureKey(pageId, picture.id)))
  const now = new Map(edits.items.map((entry) => [entry.imageId, entry]))
  const renderPicture = (picture: Picture) => {
    const entry = now.get(picture.id)
    const decorative = entry?.decorative === true
    const missing = !decorative && !entry?.caption.trim()
    const key = pictureKey(pageId, picture.id)
    return (
      <CaptionRow
        key={key}
        label={label}
        rowKey={key}
        picture={picture}
        caption={entry?.caption ?? ""}
        decorative={decorative}
        edited={entry?.source === "manual"}
        count={of.pictures.length}
        pageNumber={pageNumber}
        selected={at.selectedKey === key}
        onSelect={at.select}
        review={review}
        words={wordsFor(reasonOf(picture.output, missing), picture.output?.manual ?? entry?.source === "manual", failed)}
        waiting={running && missing}
        save={lastId !== picture.id ? undefined : failedNow ? "failed" : savingNow ? "saving" : lastChange ? "saved" : undefined}
        onCaption={onCaption}
        onDecorative={onDecorative}
        onUndo={onUndo}
        onRetry={onRetry}
        onLarger={onLarger}
        locked={locked}
        lockedReason={t`Wait for ${getStageLabelI18n("captions")} to finish.`}
        describeMissing={describeMissing}
      />
    )
  }
  return (
    <>
      {at.headerSlot &&
        page?.imageCaptioning &&
        createPortal(
          <CaptionsVersionPicker
            label={label}
            pageId={pageId}
            currentVersion={page.versions.imageCaptioning}
            saving={edits.saving}
            dirty={edits.dirty}
            onRestored={edits.discard}
            triggerClassName={PAGE_PICKER}
          />,
          at.headerSlot,
        )}
      {!page ? (
        query.isError ? (
          <p className="flex h-24 items-center gap-1 px-3.5 text-[13.5px] text-muted-foreground">
            <Trans>This page didn't load.</Trans>
            <button type="button" onClick={() => void query.refetch()} className="font-semibold text-[color:var(--step-ink)] underline-offset-4 hover:underline">
              <Trans>Try again</Trans>
            </button>
          </p>
        ) : (
          <TextRowsSkeleton />
        )
      ) : pictures.length === 0 ? (
        <p className="px-3.5 py-3 text-[13.5px] text-muted-foreground">
          <Trans>No pictures on this page match.</Trans>
        </p>
      ) : (
        <PicturesBySection page={page} pictures={pictures} all={of.pictures} selectedKey={at.selectedKey} renderPicture={renderPicture} />
      )}
    </>
  )
}
