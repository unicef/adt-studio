import { useMemo, useState } from "react"
import { Ellipsis, EyeOff, ImagePlus, RotateCcw, SmilePlus, Trash2, Undo2 } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { BASE_URL, type SignLanguageVideo } from "@/api/client"
import { ActionMenu } from "@/components/ui/action-menu"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { GlossaryImagePickerDialog } from "@/components/pipeline/stages/glossary/components/GlossaryImagePickerDialog"
import { cn } from "@/lib/utils"
import { AutoSaveText } from "../../shared/pagebypage/AutoSaveText"
import { HEADER_BUTTON } from "../../shared/pagebypage/PageByPageHeader"
import { MUTED_MEDIA } from "../../shared/ui"
import { EmojiInput } from "../EmojiInput"
import { GlossarySignVideo } from "../GlossarySignVideo"
import type { GlossaryRow } from "../glossaryRows"
import { OtherForms } from "./OtherForms"
import { WhereItAppears } from "./WhereItAppears"
import type { BookText, WordOrigin } from "./wordSentences"

/* eslint-disable lingui/no-unlocalized-strings -- Tailwind classes, not UI text */
const ICON_BUTTON = cn(HEADER_BUTTON, "w-8 justify-center px-0")
const MENU = "w-[300px] rounded-[10px] p-1 [&_[role=menuitem]]:items-start [&_[role=menuitem]]:rounded-md [&_[role=menuitem]]:py-2"
/* eslint-enable lingui/no-unlocalized-strings */

/** A ⋯ item with the line under it that says what it does. */
function MenuLabel({ title, body }: { title: React.ReactNode; body: React.ReactNode }) {
  return (
    <span className="flex flex-col gap-0.5 text-left">
      <span className="text-[13px] font-medium">{title}</span>
      <span className="text-[12px] leading-snug font-normal text-muted-foreground">{body}</span>
    </span>
  )
}

export interface WordPaneProps {
  label: string
  row: GlossaryRow
  origin: WordOrigin
  locked: boolean
  lockedReason?: string
  texts: readonly BookText[]
  textsLoading: boolean
  /** This word holds the last saved change: "✓ Saved · Undo" shows under its meaning. */
  saved: boolean
  saving: boolean
  failed: boolean
  onRetry: () => void
  onUndo?: () => void
  onMeaning: (definition: string) => void
  onEmojis: (emojis: string[]) => void
  onForms: (variations: string[]) => void
  onPicture: (imageId: string | undefined) => void
  onHide: (hidden: boolean) => void
  onRemove: () => void
  onOpenPage: (pageId: string) => void
  textId: string
  video: SignLanguageVideo | null
  videos: SignLanguageVideo[]
  videoBlockedReason?: string
}

/**
 * Glossary B's word pane (Design source 10825:6056): emoji, Add picture and ⋯ (Hide / Remove word) on top, the
 * word in the book's serif, its meaning (saves when you leave the box, then "Saved · Undo"), other forms and
 * "Where it appears". A hidden word says so in a band with Undo.
 */
export function WordPane(props: WordPaneProps) {
  const { label, row, origin, locked, lockedReason } = props
  const { t } = useLingui()
  const [pickPicture, setPickPicture] = useState(false)
  const hidden = row.pruned === true
  const forms = useMemo(() => [row.word, ...row.variations], [row.word, row.variations])
  return (
    <article aria-label={row.word} className="flex flex-col gap-5">
      {hidden && (
        <div role="status" className="flex min-h-12 items-center gap-3 rounded-lg bg-muted px-4 py-2 text-[13px]">
          <EyeOff aria-hidden className="size-4 shrink-0 text-foreground" />
          <p className="min-w-0 flex-1 text-muted-foreground">
            <strong className="mr-2 font-semibold text-foreground">
              <Trans>Hidden from the book.</Trans>
            </strong>
            <Trans>Readers won't see it, and Find words again won't pick it again.</Trans>
          </p>
          <button type="button" disabled={locked} onClick={() => props.onHide(false)} className={HEADER_BUTTON}>
            <Undo2 aria-hidden />
            <Trans>Undo</Trans>
          </button>
        </div>
      )}
      <div className="flex items-center gap-2">
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              disabled={locked}
              aria-label={row.emojis.length > 0 ? t`Emojis for ${row.word}: ${row.emojis.join(" ")}` : t`Add emojis to ${row.word}`}
              className={cn(HEADER_BUTTON, "h-8 px-2 text-[18px] tracking-[2px]", hidden && "opacity-60")}
            >
              {row.emojis.length > 0 ? row.emojis.join("") : <SmilePlus aria-hidden />}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-64 p-3">
            <EmojiInput value={row.emojis} disabled={locked} ariaLabel={t`Emojis for ${row.word}`} placeholder={t`Add emojis`} onChange={props.onEmojis} />
          </PopoverContent>
        </Popover>
        <span className="flex-1" />
        {row.imageId && (
          <img src={`${BASE_URL}/books/${label}/images/${row.imageId}`} alt={t`Picture for ${row.word}`} className={cn("h-8 w-11 rounded-md border object-cover", hidden && MUTED_MEDIA)} />
        )}
        <button type="button" disabled={locked} onClick={() => setPickPicture(true)} className={HEADER_BUTTON} title={locked ? lockedReason : undefined}>
          <ImagePlus aria-hidden />
          {row.imageId ? <Trans>Change picture</Trans> : <Trans>Add picture</Trans>}
        </button>
        <ActionMenu
          trigger={<Ellipsis aria-hidden className="size-4" />}
          triggerClassName={ICON_BUTTON}
          triggerAriaLabel={t`More for ${row.word}`}
          triggerDisabled={locked}
          menuClassName={MENU}
          items={[
            hidden
              ? { icon: RotateCcw, label: <MenuLabel title={<Trans>Put back in the book</Trans>} body={<Trans>Readers see it again. Find words again may pick it again.</Trans>} />, onClick: () => props.onHide(false) }
              : { icon: EyeOff, label: <MenuLabel title={<Trans>Hide from the book</Trans>} body={<Trans>Readers won't see it, and Find words again won't pick it again.</Trans>} />, onClick: () => props.onHide(true) },
            { hidden: !row.imageId, icon: ImagePlus, label: <Trans>Remove picture</Trans>, onClick: () => props.onPicture(undefined) },
            { separator: true },
            {
              icon: Trash2,
              danger: origin === "added",
              disabled: origin !== "added",
              label: <MenuLabel title={<Trans>Remove word</Trans>} body={<Trans>Only for words you added. AI words can be hidden instead.</Trans>} />,
              onClick: props.onRemove,
            },
          ]}
        />
      </div>
      <h2 className={cn("font-serif text-[32px] leading-tight font-semibold tracking-tight", hidden ? "text-muted-foreground" : "text-foreground")}>{row.word}</h2>
      <AutoSaveText
        value={row.definition}
        onCommit={props.onMeaning}
        ariaLabel={t`Meaning of ${row.word}`}
        placeholder={t`Add a meaning…`}
        disabled={locked}
        disabledReason={lockedReason}
        saved={props.saved}
        saving={props.saving}
        failed={props.failed}
        onRetry={props.onRetry}
        onUndo={props.onUndo}
        heightClass="min-h-12 max-h-48 [field-sizing:content]"
        boxClassName="px-4 py-3 font-serif text-[17px] leading-[1.5]"
      />
      <OtherForms word={row.word} forms={row.variations} disabled={locked} onChange={props.onForms} />
      <div className="border-t pt-5">
        <WhereItAppears forms={forms} texts={props.texts} loading={props.textsLoading} onOpenPage={props.onOpenPage} />
      </div>
      {props.videos.length > 0 && (
        <div className="border-t pt-5">
          <GlossarySignVideo label={label} textId={props.textId} video={props.video} videos={props.videos} muted={hidden} blockedReason={props.videoBlockedReason} />
        </div>
      )}
      {pickPicture && (
        <GlossaryImagePickerDialog
          bookLabel={label}
          initialSelected={row.imageId}
          onConfirm={(next) => {
            props.onPicture(next)
            setPickPicture(false)
          }}
          onClose={() => setPickPicture(false)}
        />
      )}
    </article>
  )
}
