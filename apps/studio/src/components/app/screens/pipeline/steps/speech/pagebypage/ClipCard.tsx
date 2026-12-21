import { memo } from "react"
import { CircleAlert, Ellipsis, Pause, Play, RefreshCw, Type, Upload, VolumeX, WandSparkles } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import type { OutputStatus } from "@adt/types"
import type { CoreTtsCatalogEntry, WordTimestampEntry } from "@/api/client"
import { cn } from "@/lib/utils"
import { ActionMenu } from "@/components/ui/action-menu"
import { formatTime } from "@/components/pipeline/stages/languages/components/WaveformPlayer"
import { AutoSaveText } from "../../shared/pagebypage/AutoSaveText"
import { clipName } from "../../shared/pagebypage/itemNames"
import { ReviewPill } from "../../shared/review/ReviewPill"
import { ATTENTION_BORDER, GROWING_BOX, KindTag } from "../../easy-read/pagebypage/EasyReadTextCard"
import type { SpeechRow } from "../speechRows"
import type { ClipAbility } from "../SpeechClipRow"
import type { ClipError } from "../useSpeechAudio"
import { useClipLabels } from "../useClipLabels"
import { ClipText } from "./ClipText"
import { speechChanges } from "./speechDiff"
import { useClipTime, type ClipClock } from "./useClipPlayer"

/** What a clip card is doing right now (only the card in the player gets anything but `IDLE_PLAY`). */
export interface ClipPlay {
  active: boolean
  playing: boolean
  duration: number
  failed: boolean
  /** The player's time, for the card in the player only. */
  clock: ClipClock | null
}

export const IDLE_PLAY: ClipPlay = { active: false, playing: false, duration: 0, failed: false, clock: null }

export interface ClipCardActions {
  onPlay: (row: SpeechRow) => void
  onToggleSkip: (id: string) => void
  onSpeech: (row: SpeechRow, text: string) => void
  onUndo: (id: string) => void
  onGenerate: (id: string) => void
  onPickFile: (id: string) => void
  onTiming: (id: string) => void
}

const SMALL_BUTTON =
  "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border bg-card pr-3 pl-2.5 text-[13px] font-medium whitespace-nowrap text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50"

/** A clip row: border, 12 px corners, two equal halves 24 px apart (results figma round 9). */
// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
const ROW = "grid grid-cols-1 gap-x-6 gap-y-3 rounded-xl border px-4 @[720px]/pbp:grid-cols-2"

/**
 * One clip in Read aloud, as a full-width row (results figma 10792:4382, round 9). Left: play, "Clip 3 of 5",
 * length and type, then the text as written (the word being said lights up). Replace audio, Word timing and
 * ⋯ always show in that head. Right: "What the voice says", always editable (empty
 * while the voice reads the text as written), and Don't read at its top right. While a clip plays, its row
 * gets a progress line above the text (the row grows by that line). A skipped clip folds to one muted line.
 */
export const ClipCard = memo(function ClipCard({
  label,
  row,
  outputs,
  attention,
  writing,
  index,
  count,
  tag,
  speechEntry,
  timestamps,
  play,
  skipLockedReason,
  ability,
  error,
  generating,
  uploading,
  transcribing,
  saveState,
  actions,
}: {
  label: string
  row: SpeechRow
  /** The clip's speech text, audio and word timing in develop's output review (its marks and Keep / Regenerate). */
  outputs?: readonly OutputStatus[]
  /** It may need attention: amber border. */
  attention: boolean
  /** The running update writes it again. */
  writing: boolean
  index: number
  count: number
  tag: string | null
  speechEntry?: CoreTtsCatalogEntry
  timestamps?: WordTimestampEntry
  play: ClipPlay
  /** Set when the skip comes from a content-type switch or the source text, so this row can't undo it. */
  skipLockedReason?: string
  ability: ClipAbility
  error?: ClipError
  generating: boolean
  uploading: boolean
  transcribing: boolean
  saveState?: "saving" | "saved" | "undoing" | "failed"
  actions: ClipCardActions
}) {
  const { t, i18n } = useLingui()
  const labels = useClipLabels()
  const name = clipName(i18n, index, count)
  const time = useClipTime(play.active ? play.clock : null)
  const skipped = row.state === "muted"
  const needsAudio = row.state === "missing" || row.state === "failed"
  const hasAudio = !!row.audio
  const locked = ability.locked
  const duration = play.active && play.duration > 0 ? play.duration : (timestamps?.duration ?? 0)
  const edited = speechEntry?.generation.mode === "manual"
  const changed = !!speechEntry && speechEntry.speechText !== null && speechEntry.speechText !== speechEntry.displayText
  const changes = changed && speechEntry?.speechText ? speechChanges(speechEntry.displayText, speechEntry.speechText) : null
  const failure = row.failure ? labels.failure(row.failure) : null
  const stateText = labels.state(row.state)

  const note = writing ? (
    <span role="status" className="text-amber-800 dark:text-amber-300">{t`Updating…`}</span>
  ) : changed ? <ChangeNote edited={edited} changes={changes} /> : edited ? <span className="truncate">{t`Edited by you`}</span> : null
  const skip = (
    <SkipButton
      skipped={skipped}
      lockedReason={skipLockedReason ?? (locked ? ability.lockReason : undefined)}
      onToggle={() => actions.onToggleSkip(row.id)}
    />
  )
  const tagChip = tag && <KindTag shrink>{tag}</KindTag>

  if (skipped)
    return (
      <article data-clip-card={row.id} aria-label={name} className={cn(ROW, "items-center bg-muted/60 py-2.5")}>
        <div className="flex h-8 min-w-0 items-center gap-2 text-[13px] text-muted-foreground">
          <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full border bg-card opacity-45">
            <Play className="ml-0.5 size-3.5" />
          </span>
          <span className="shrink-0" title={row.id}>
            {name}
          </span>
          {tagChip}
          <span className="min-w-0 truncate">{row.text}</span>
        </div>
        <div className="flex h-8 min-w-0 items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">
            {skipLockedReason ? <Trans>Not read aloud. {skipLockedReason}</Trans> : <Trans>Not read aloud. Click Skipped to read it again.</Trans>}
          </span>
          {skip}
        </div>
      </article>
    )

  return (
    <article
      data-clip-card={row.id}
      aria-label={name}
      className={cn(
        ROW,
        "group/clip bg-card pt-3 pb-1.5 transition-[border-color] duration-200 ease-out motion-reduce:transition-none",
        attention && ATTENTION_BORDER,
        play.active && "border-[color:var(--chrome-hex)]",
      )}
    >
      <div className="@container/clip-left flex min-w-0 flex-col gap-2">
        <div className="flex h-8 min-w-0 items-center gap-2 text-[13px]">
          <button
            type="button"
            onClick={() => actions.onPlay(row)}
            disabled={!hasAudio}
            aria-label={play.playing ? t`Pause ${name}` : t`Play ${name}`}
            title={!hasAudio ? (stateText ?? undefined) : undefined}
            className={cn(
              "grid size-8 shrink-0 place-items-center rounded-full border transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-40",
              play.playing ? "border-transparent bg-[color:var(--chrome-hex)] text-white" : "bg-card text-foreground hover:bg-muted",
            )}
          >
            {play.playing ? <Pause aria-hidden className="size-3.5 fill-current" /> : <Play aria-hidden className="ml-0.5 size-3.5" />}
          </button>
          <span className="shrink-0 font-medium text-foreground" title={row.id}>
            {name}
          </span>
          {hasAudio ? (
            <span className="shrink-0 text-muted-foreground tabular-nums">{duration > 0 ? formatTime(duration) : "–"}</span>
          ) : (
            stateText && <span className={cn("shrink-0", row.state === "failed" ? "text-[#b45309] dark:text-[#fbbf24]" : "text-muted-foreground")}>{stateText}</span>
          )}
          {tagChip}
          <span className="flex-1" />
          <ClipActions
            row={row}
            name={name}
            needsAudio={needsAudio}
            hasTiming={!!timestamps}
            ability={ability}
            generating={generating}
            uploading={uploading}
            transcribing={transcribing}
            actions={actions}
          />
        </div>
        {play.active && (
          <div className="flex h-4 items-center gap-3 pl-10 text-[13px] text-muted-foreground">
            <span aria-hidden className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
              <span className="block h-full rounded-full bg-[color:var(--chrome-hex)]" style={{ width: `${duration > 0 ? Math.min(100, (time / duration) * 100) : 0}%` }} />
            </span>
            <span className="shrink-0 tabular-nums">
              {formatTime(time)} / {formatTime(duration)}
            </span>
          </div>
        )}
        {row.text ? (
          <ClipText text={row.text} timestamps={timestamps} time={time} active={play.active} className="pl-10 text-[14px] leading-5 whitespace-pre-line text-foreground" />
        ) : (
          <p className="pl-10 text-[13px] text-muted-foreground italic">
            <Trans>No text in this language yet</Trans>
          </p>
        )}
        {(failure || error || play.failed) && (
          <p className="flex items-start gap-1.5 pl-10 text-[12.5px] leading-snug text-[#b45309] dark:text-[#fbbf24]" title={row.failure ?? error?.message}>
            <CircleAlert aria-hidden className="mt-px size-3.5 shrink-0" />
            <span className="min-w-0">
              {error ? (
                <>
                  <span className="font-medium">{labels.error(error.kind)}</span> · {error.message}
                </>
              ) : play.failed ? (
                <span className="font-medium">
                  <Trans>This clip couldn't be played.</Trans>
                </span>
              ) : failure ? (
                <>
                  <span className="font-medium">{failure.title}</span> · {failure.body}
                </>
              ) : null}
            </span>
          </p>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex h-8 min-w-0 items-center gap-2">
          <span className="truncate text-[13px] font-medium text-foreground">
            <Trans>What the voice says</Trans>
          </span>
          <ReviewPill label={label} outputs={outputs} onlyAttention />
          <span className="flex-1" />
          {skip}
        </div>
        {speechEntry ? (
          <AutoSaveText
            value={changed ? (speechEntry.speechText ?? "") : ""}
            onCommit={(next) => actions.onSpeech(row, next)}
            ariaLabel={t`What the voice says for ${name}`}
            placeholder={t`Reads the text as written. Type to change how it sounds.`}
            disabled={locked}
            disabledReason={ability.lockReason}
            saved={saveState === "saved" || saveState === "saving" || saveState === "undoing"}
            saving={saveState === "saving" || saveState === "undoing"}
            onUndo={() => actions.onUndo(row.id)}
            heightClass={GROWING_BOX}
            boxClassName="text-[14px] leading-5"
            hint={t`Saves when you click away · Esc undoes typing`}
            note={note}
          />
        ) : (
          <p className="text-[13px] text-muted-foreground">
            <Trans>Reads the text as written.</Trans>
          </p>
        )}
      </div>
    </article>
  )
})

/** Don't read ↔ Skipped (black): one click stops a clip from being read; a second reads it again. */
function SkipButton({ skipped, lockedReason, onToggle }: { skipped: boolean; lockedReason?: string; onToggle: () => void }) {
  const { t } = useLingui()
  return (
    <button
      type="button"
      onClick={lockedReason ? undefined : onToggle}
      aria-pressed={skipped}
      aria-disabled={!!lockedReason || undefined}
      title={lockedReason ?? (skipped ? t`Read this clip aloud again` : t`The reader skips this clip`)}
      className={cn(
        "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border pr-3 pl-2.5 text-[13px] font-medium whitespace-nowrap transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        skipped ? "border-transparent bg-foreground text-background" : "bg-card text-foreground hover:bg-muted",
        lockedReason && "cursor-default opacity-60",
      )}
    >
      <VolumeX aria-hidden className="size-3.5" />
      {skipped ? <Trans>Skipped</Trans> : <Trans>Don't read</Trans>}
    </button>
  )
}

function ChangeNote({ edited, changes }: { edited: boolean; changes: ReturnType<typeof speechChanges> }) {
  const first = changes?.[0]
  const more = changes ? changes.length - 1 : 0
  const strong = "font-semibold text-foreground"
  const pair = !first ? null : first.from && first.to ? (
    <Trans>
      <b className={strong}>{first.from}</b> read as <b className={strong}>{first.to}</b>
    </Trans>
  ) : first.from ? (
    <Trans>
      <b className={strong}>{first.from}</b> not read
    </Trans>
  ) : (
    <Trans>
      <b className={strong}>{first.to}</b> added
    </Trans>
  )
  return (
    <>
      {edited ? (
        <span className="shrink-0">
          <Trans>Edited by you</Trans>
          {pair && ":"}
        </span>
      ) : (
        <span className="inline-flex h-[18px] shrink-0 items-center rounded border border-[color-mix(in_oklab,var(--chrome-hex)_35%,transparent)] px-1.5 font-medium text-[color-mix(in_oklab,var(--chrome-hex)_88%,black)] dark:text-[color-mix(in_oklab,var(--chrome-hex)_70%,white)]">
          <Trans>Adjusted for speech</Trans>
        </span>
      )}
      {pair && <span className="min-w-0 truncate">{pair}</span>}
      {more > 0 && <span className="shrink-0">+{more}</span>}
    </>
  )
}

function ClipActions({
  row,
  name,
  needsAudio,
  hasTiming,
  ability,
  generating,
  uploading,
  transcribing,
  actions,
}: {
  row: SpeechRow
  name: string
  needsAudio: boolean
  hasTiming: boolean
  ability: ClipAbility
  generating: boolean
  uploading: boolean
  transcribing: boolean
  actions: ClipCardActions
}) {
  const { t } = useLingui()
  const locked = ability.locked
  const generateBlocked = locked || !ability.canGenerate || generating
  const generateReason = locked ? ability.lockReason : generating ? t`Making this clip…` : (ability.generateReason ?? undefined)
  const timingBlocked = locked || (!hasTiming && !ability.hasTranscriber)
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {needsAudio && (
        <button type="button" onClick={() => actions.onGenerate(row.id)} disabled={generateBlocked} title={generateReason} className={SMALL_BUTTON}>
          <WandSparkles aria-hidden className="size-3.5" />
          <span className="@max-[480px]/clip-left:sr-only">{generating ? <Trans>Making…</Trans> : <Trans>Make audio</Trans>}</span>
        </button>
      )}
      <button
        type="button"
        onClick={() => actions.onPickFile(row.id)}
        disabled={locked || uploading}
        title={locked ? ability.lockReason : undefined}
        aria-label={row.audio ? t`Replace the audio of ${name}` : t`Upload audio for ${name}`}
        className={SMALL_BUTTON}
      >
        <Upload aria-hidden className="size-3.5" />
        <span className="@max-[480px]/clip-left:sr-only">{uploading ? <Trans>Uploading…</Trans> : row.audio ? <Trans>Replace audio</Trans> : <Trans>Upload audio</Trans>}</span>
      </button>
      {row.audio && (
        <button
          type="button"
          onClick={() => actions.onTiming(row.id)}
          disabled={timingBlocked || transcribing}
          title={locked ? ability.lockReason : !hasTiming && !ability.hasTranscriber ? t`Word timing needs an OpenAI key` : undefined}
          aria-label={hasTiming ? t`Word timing of ${name}` : t`Add word timing to ${name}`}
          className={SMALL_BUTTON}
        >
          <Type aria-hidden className="size-3.5" />
          <span className="@max-[480px]/clip-left:sr-only">{transcribing ? <Trans>Timing…</Trans> : <Trans>Word timing</Trans>}</span>
        </button>
      )}
      {row.audio && (
        <ActionMenu
          trigger={<Ellipsis aria-hidden className="size-3.5" />}
          triggerAriaLabel={t`More for ${name}`}
          triggerClassName="grid h-7 w-[30px] shrink-0 place-items-center rounded-md border bg-card text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          items={[{ icon: RefreshCw, label: <Trans>Make audio again</Trans>, onClick: () => actions.onGenerate(row.id), disabled: generateBlocked }]}
        />
      )}
    </div>
  )
}

/** A clip row's placeholder (the same boxes as a loaded row). */
export function ClipCardSkeleton() {
  return (
    <div aria-hidden className={cn(ROW, "bg-card pt-3 pb-1.5")}>
      <div className="flex flex-col gap-2">
        <div className="flex h-8 items-center gap-2">
          <span className="size-8 shrink-0 rounded-full bg-muted" />
          <span className="h-3 w-24 rounded bg-muted-foreground/15" />
        </div>
        <span className="ml-10 h-3 rounded bg-muted" />
        <span className="ml-10 h-3 w-2/3 rounded bg-muted" />
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="flex h-8 items-center justify-between">
          <span className="h-3 w-32 rounded bg-muted-foreground/15" />
          <span className="h-7 w-24 rounded-md bg-muted" />
        </div>
        <span className="h-[40px] rounded-lg bg-muted" />
        <span className="h-[18px]" />
      </div>
    </div>
  )
}
