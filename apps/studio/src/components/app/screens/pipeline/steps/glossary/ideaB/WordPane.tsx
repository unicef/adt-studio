import { useState } from "react"
import { Ellipsis, EyeOff, History, ImagePlus, Plus, RotateCcw, SmilePlus, Trash2, Undo2 } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { BASE_URL, type SignLanguageVideo } from "@/api/client"
import { ActionMenu } from "@/components/ui/action-menu"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { GlossaryImagePickerDialog } from "@/components/pipeline/stages/glossary/components/GlossaryImagePickerDialog"
import { cn } from "@/lib/utils"
import { EditedWords, PlainText, SaveLine, StateLine, useTypedHere, type SaveState } from "../../shared/bookpage/TextRow"
import { HEADER_BUTTON } from "../../shared/pagebypage/PageByPageHeader"
import { MUTED_MEDIA } from "../../shared/ui"
import { EmojiInput } from "../EmojiInput"
import { GlossarySignVideo } from "../GlossarySignVideo"
import type { GlossaryRow } from "../glossaryRows"
import { OtherForms } from "./OtherForms"
import { WhereItAppears } from "./WhereItAppears"
import type { WordFound, WordOrigin } from "./wordSentences"

/* eslint-disable lingui/no-unlocalized-strings -- Tailwind classes, not UI text */
/** A quiet button: no border, a grey background under the pointer. */
const QUIET = cn(HEADER_BUTTON, "border-transparent bg-transparent px-2.5")
const ICON_BUTTON = cn(QUIET, "w-8 justify-center px-0")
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
  found: WordFound
  textsLoading: boolean
  /** The place the page shows. */
  place: number
  onPlace: (place: number) => void
  /** This word holds the last change: how its save went shows under the meaning. */
  save: SaveState
  onRetry: () => void
  onUndo?: () => void
  onMeaning: (definition: string) => void
  onEmojis: (emojis: string[]) => void
  onForms: (variations: string[]) => void
  onPicture: (imageId: string | undefined) => void
  onHide: (hidden: boolean) => void
  onRemove: () => void
  textId: string
  video: SignLanguageVideo | null
  videos: SignLanguageVideo[]
  videoBlockedReason?: string
}

/**
 * The word: its emoji, Add picture and ⋯ (Hide / Remove word) beside it, its meaning edited in place (it saves when you
 * leave it, then "Saved · Undo"), its other forms and where it appears. A hidden word says so in a band with Undo.
 */
export function WordPane(props: WordPaneProps) {
  const { label, row, origin, locked, lockedReason, save } = props
  const { t } = useLingui()
  const [pickPicture, setPickPicture] = useState(false)
  const { focused, setFocused, holdLine } = useTypedHere(true)
  const hidden = row.pruned === true
  return (
    <article aria-label={row.word} className="flex flex-col gap-3">
      {hidden && (
        <div role="status" className="-mx-2.5 flex min-h-12 items-center gap-3 rounded-lg bg-muted px-3.5 py-2.5 text-[13.5px]">
          <EyeOff aria-hidden className="size-4 shrink-0 text-foreground" />
          <p className="min-w-0 flex-1 text-muted-foreground">
            <strong className="mr-1 font-semibold text-foreground">
              <Trans>Hidden from the book.</Trans>
            </strong>
            <Trans>Readers won't see it, and Find words again won't pick it again.</Trans>
          </p>
          <button type="button" disabled={locked} onClick={() => props.onHide(false)} className={cn(QUIET, "hover:bg-background")}>
            <Undo2 aria-hidden />
            <Trans>Undo</Trans>
          </button>
        </div>
      )}
      <div className="flex min-w-0 items-start gap-2.5">
        <h2 dir="auto" className={cn("min-w-0 text-[28px] leading-[34px] font-semibold tracking-tight wrap-anywhere", hidden ? "text-muted-foreground" : "text-foreground")}>
          {row.word}
        </h2>
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              disabled={locked}
              title={locked ? lockedReason : undefined}
              aria-label={row.emojis.length > 0 ? t`Emojis for ${row.word}: ${row.emojis.join(" ")}` : t`Add emojis to ${row.word}`}
              className={cn(
                "inline-flex h-[34px] min-w-[34px] shrink-0 items-center justify-center rounded-lg bg-muted px-2 text-[17px] whitespace-nowrap text-foreground hover:bg-muted-foreground/15 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4",
                hidden && "opacity-60",
              )}
            >
              {row.emojis.length > 0 ? row.emojis.join("") : <SmilePlus aria-hidden />}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-64 p-3">
            <EmojiInput value={row.emojis} disabled={locked} ariaLabel={t`Emojis for ${row.word}`} placeholder={t`Add emojis`} onChange={props.onEmojis} />
          </PopoverContent>
        </Popover>
        <span className="flex-1" />
        <div className="flex h-[34px] shrink-0 items-center gap-1">
          {row.imageId && (
            <img src={`${BASE_URL}/books/${label}/images/${row.imageId}`} alt={t`Picture for ${row.word}`} className={cn("h-8 w-11 rounded-md border object-cover", hidden && MUTED_MEDIA)} />
          )}
          <button type="button" disabled={locked} onClick={() => setPickPicture(true)} className={QUIET} title={locked ? lockedReason : undefined}>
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
      </div>
      <div>
        <PlainText
          large
          value={row.definition}
          onCommit={props.onMeaning}
          onFocusChange={setFocused}
          ariaLabel={t`Meaning of ${row.word}`}
          placeholder={t`Add a meaning…`}
          disabled={locked}
          disabledReason={lockedReason}
        />
        {focused ? (
          <StateLine>{t`Saves when you click away · Esc undoes typing`}</StateLine>
        ) : save ? (
          <SaveLine state={save} onUndo={props.onUndo} onRetry={props.onRetry} />
        ) : origin === "edited" ? (
          <StateLine>
            <EditedWords />
          </StateLine>
        ) : origin === "older" ? (
          <StateLine>
            <span className="inline-flex items-center gap-1.5">
              <History aria-hidden className="size-3.5" />
              <Trans>From an older version. Find words again keeps it.</Trans>
            </span>
          </StateLine>
        ) : origin === "added" ? (
          <StateLine>
            <span className="inline-flex items-center gap-1.5">
              <Plus aria-hidden className="size-3.5" />
              <Trans>Added by you</Trans>
            </span>
          </StateLine>
        ) : (
          holdLine && <StateLine />
        )}
      </div>
      <OtherForms word={row.word} forms={row.variations} disabled={locked} onChange={props.onForms} />
      <div className="pt-3">
        <WhereItAppears found={props.found} loading={props.textsLoading} sentence={props.found.places.at(props.place)?.sentence ?? null} onPlace={props.onPlace} />
      </div>
      <div className="pt-3">
        <GlossarySignVideo plain label={label} textId={props.textId} video={props.video} videos={props.videos} muted={hidden} blockedReason={props.videoBlockedReason} />
      </div>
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
