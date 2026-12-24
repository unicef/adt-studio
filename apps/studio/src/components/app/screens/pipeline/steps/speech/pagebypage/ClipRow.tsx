import { useState, type ReactNode } from "react"
import { CircleAlert, CircleDashed, Ellipsis, Hash, Pause, Play, RefreshCw, Type, Upload, VolumeX, type LucideIcon } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import type { CoreTtsCatalogEntry, WordTimestampEntry } from "@/api/client"
import { ActionMenu } from "@/components/ui/action-menu"
import { formatTime } from "@/components/pipeline/stages/languages/components/WaveformPlayer"
import { cn } from "@/lib/utils"
import { ACTION } from "../../shared/bookpage/marks"
import { ItemState, type ItemStateCopy } from "../../shared/bookpage/ItemState"
import { useAnnounce } from "../../shared/bookpage/announce"
import { BusyWords, PlainText, SaveLine, StateLine, TextRow, useTypedHere } from "../../shared/bookpage/TextRow"
import { clipName } from "../../shared/pagebypage/itemNames"
import type { StageReview } from "../../shared/review/useStageReview"
import { rowTag } from "../../translate/pagebypage/placeTag"
import type { SpeechRow } from "../speechRows"
import type { ClipAbility } from "../SpeechClipRow"
import type { ClipError } from "../useSpeechAudio"
import { useClipLabels } from "../useClipLabels"
import { ClipText } from "./ClipText"
import { clipTargets, type ClipNeed, type ClipOutputs } from "./clipNeed"
import { speechChanges } from "./speechDiff"
import { useClipTime, type ClipClock } from "./useClipPlayer"
import type { SpeechSaveState } from "./useSpeechTextSave"

/** What a clip is doing right now (only the one in the player gets anything but `IDLE_PLAY`). */
export interface ClipPlay {
  active: boolean
  playing: boolean
  duration: number
  failed: boolean
  /** The player's time, for the clip in the player only. */
  clock: ClipClock | null
}

export const IDLE_PLAY: ClipPlay = { active: false, playing: false, duration: 0, failed: false, clock: null }

export interface ClipActions {
  onPlay: (row: SpeechRow) => void
  onPlayOriginal: (row: SpeechRow) => void
  onSeek: (seconds: number) => void
  onToggleSkip: (id: string) => void
  onSpeech: (row: SpeechRow, text: string) => void
  onUndo: (id: string) => void
  onRetrySave: () => void
  onGenerate: (id: string) => void
  onPickFile: (id: string) => void
  onTiming: (id: string) => void
}

export interface ClipRowProps {
  label: string
  rowKey: string
  row: SpeechRow
  index: number
  count: number
  language: string
  selected: boolean
  onSelect: (key: string) => void
  outputs: ClipOutputs
  need: ClipNeed | null
  review: StageReview
  words: ItemStateCopy
  /** What the voice says; without it the text can't be reworded. */
  speech?: CoreTtsCatalogEntry
  timestamps?: WordTimestampEntry
  play: ClipPlay
  /** In a translated language: the book's own text and its clip. `silent`: nothing to say about its clip (skipped, a quiz answer, or no original audio in the book yet). */
  original?: { play: ClipPlay; duration: number; silent: boolean }
  /** The question about page numbers is open, and this clip is one of them. */
  looksLikePageNumber?: boolean
  /** Set when the skip comes from a content-type switch or the source text, so this row can't undo it. */
  skipLockedReason?: string
  ability: ClipAbility
  error?: ClipError
  /** What is being done to this clip, in words. */
  busy: string | null
  save?: SpeechSaveState
  actions: ClipActions
}

/**
 * One clip in Read aloud: the text in grey (the word being said lights up), what the voice says when it differs, its
 * play button and length on the right, and under it what it needs. The selected clip also shows its buttons.
 */
export function ClipRow({ label, rowKey, row, index, count, language, selected, onSelect, outputs, need, review, words, speech, timestamps, play, original, looksLikePageNumber = false, skipLockedReason, ability, error, busy, save, actions }: ClipRowProps) {
  const { t, i18n } = useLingui()
  const { focused, setFocused, holdLine } = useTypedHere(selected)
  const [typed, setTyped] = useState(false)
  const name = clipName(i18n, index, count)
  const tag = rowTag(row.id)
  const before = tag ? `${i18n._(tag)}. ` : undefined
  const time = useClipTime(play.active ? play.clock : null)
  const skipped = row.state === "muted"
  const { locked } = ability
  // A clip can be on the list while its file is gone: there is nothing to play, replace or time.
  const hasAudio = !!row.audio && !(need?.part === "audio" && need.reason === "missing")
  const reworded = !!speech && speech.speechText !== null && speech.speechText !== speech.displayText
  const duration = play.active && play.duration > 0 ? play.duration : (timestamps?.duration ?? 0)
  const generateBlocked = locked || !ability.canGenerate
  const generateReason = locked ? ability.lockReason : (ability.generateReason ?? undefined)
  const hint = t`Saves when you click away · Esc undoes typing`

  let state: ReactNode = null
  if (busy)
    state = (
      <StateLine>
        <BusyWords>{busy}</BusyWords>
      </StateLine>
    )
  else if (focused && typed) state = <StateLine>{hint}</StateLine>
  else if (save) state = <SaveLine state={save === "undoing" ? "saving" : save} onUndo={() => actions.onUndo(row.id)} onRetry={actions.onRetrySave} />
  else if (need)
    state = (
      <ItemState
        label={label}
        output={need.output}
        // A clip without audio is made on its own right away; the rest goes through the step's update.
        targets={need.part === "audio" && need.reason === "missing" ? [] : clipTargets(outputs, need)}
        reason={need.reason}
        review={review}
        copy={words}
        locked={locked}
        onMakeMissing={() => actions.onGenerate(row.id)}
        makeDisabled={generateBlocked}
        makeReason={generateReason}
      />
    )
  else if (holdLine) state = <StateLine>{focused && hint}</StateLine>

  const text = row.text ? <ClipText text={row.text} before={original ? undefined : before} timestamps={timestamps} time={time} active={play.active} /> : <Trans>No text in this language yet</Trans>

  return (
    <TextRow
      rowKey={rowKey}
      name={name}
      selected={selected}
      onSelect={onSelect}
      source={
        original ? (
          <>
            <span className="flex items-start gap-3 pb-1">
              <span className="min-w-0 flex-1">{`${before ?? ""}${row.baseText}`}</span>
              {!original.silent && (row.baseAudio ? <OriginalPlay name={name} {...original} onPlay={() => actions.onPlayOriginal(row)} /> : <NoOriginalAudio />)}
            </span>
            <span dir="auto" className={cn("block", row.text && "text-[16px] leading-6 text-foreground")}>
              {text}
            </span>
          </>
        ) : (
          text
        )
      }
      footer={
        <>
          {skipped ? (
            <Note>{!selected ? (
              <>
                <Trans>Not read aloud</Trans>
                {!skipLockedReason && !locked && (
                  <button type="button" className={cn(ACTION, "ml-3 text-foreground")} aria-label={t`Read ${name} aloud again`} onClick={() => actions.onToggleSkip(row.id)}>
                    <Trans>Read it</Trans>
                  </button>
                )}
              </>
            ) : skipLockedReason ? <Trans>Not read aloud. {skipLockedReason}</Trans> : <Trans>Not read aloud. Click Skipped to read it again.</Trans>}</Note>
          ) : (
            speech && <WordingNote speech={speech} />
          )}
          <Problem row={row} error={error} playFailed={play.failed} />
          {state}
          {selected && <ClipButtons row={row} hasAudio={hasAudio} name={name} hasTiming={!!timestamps} skipLockedReason={skipLockedReason} ability={ability} generate={{ blocked: generateBlocked, reason: generateReason }} busy={!!busy} actions={actions} />}
        </>
      }
    >
      <div className="relative flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <PlainText
            value={reworded ? (speech.speechText ?? "") : ""}
            onCommit={(next) => actions.onSpeech(row, next)}
            onFocusChange={setFocused}
            onChangedChange={setTyped}
            ariaLabel={t`What the voice says for ${name}`}
            placeholder={t`Read as written`}
            disabled={locked || !speech}
            disabledReason={locked ? ability.lockReason : undefined}
            lang={language}
          />
        </div>
        {looksLikePageNumber && (
          <span className="flex shrink-0 items-center gap-1.5 pt-0.5 text-[13px] leading-5 text-[#a8530a] dark:text-amber-300">
            <Hash aria-hidden className="size-3.5" />
            <Trans>Looks like a page number</Trans>
          </span>
        )}
        {hasAudio && (
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => actions.onPlay(row)}
              aria-label={play.playing ? t`Pause ${name}` : t`Play ${name}`}
              className="-my-0.5 grid size-7 place-items-center rounded-full bg-[color-mix(in_oklab,var(--chrome-hex)_12%,var(--card))] text-[color:var(--step-ink)] hover:bg-[color-mix(in_oklab,var(--chrome-hex)_22%,var(--card))] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {play.playing ? <Pause aria-hidden className="size-3 fill-current" /> : <Play aria-hidden className="ml-0.5 size-3 fill-current" />}
            </button>
            <span className="w-8 text-right text-[13.5px] text-muted-foreground tabular-nums">{play.active ? formatTime(time) : duration > 0 ? formatTime(duration) : "–"}</span>
          </div>
        )}
        {/* It has no height of its own, so nothing moves when a clip starts. The slider over the thin line is what is clicked. */}
        {play.active && (
          <span className="group/seek absolute inset-x-0 -bottom-2 flex h-2.5 items-center">
            <span aria-hidden className="block h-0.5 w-full overflow-hidden rounded-full bg-foreground/10 transition-[height] group-focus-within/seek:h-1.5 group-hover/seek:h-1.5 motion-reduce:transition-none">
              <span className="block h-full rounded-full bg-[color:var(--chrome-hex)]" style={{ width: `${duration > 0 ? Math.min(100, (time / duration) * 100) : 0}%` }} />
            </span>
            <input
              type="range"
              min={0}
              max={duration || 1}
              step={0.1}
              value={Math.min(time, duration || 1)}
              disabled={duration === 0}
              onChange={(event) => actions.onSeek(Number(event.target.value))}
              aria-label={t`Position in ${name}`}
              aria-valuetext={t`${formatTime(time)} of ${formatTime(duration)}`}
              className="absolute inset-0 size-full cursor-pointer opacity-0"
            />
          </span>
        )}
      </div>
    </TextRow>
  )
}

/** The original's own play button, in grey: the translated clip is the one this row is about. */
function OriginalPlay({ name, play, duration, onPlay }: { name: string; play: ClipPlay; duration: number; onPlay: () => void }) {
  const { t } = useLingui()
  const time = useClipTime(play.active ? play.clock : null)
  const length = play.active && play.duration > 0 ? play.duration : duration
  return (
    <span className="flex shrink-0 items-center gap-2">
      {play.failed && (
        <span role="alert" className="text-destructive">
          <Trans>This clip couldn't be played.</Trans>
        </span>
      )}
      <button
        type="button"
        onClick={onPlay}
        aria-label={play.playing ? t`Pause the original of ${name}` : t`Play the original of ${name}`}
        className="-my-1 grid size-7 place-items-center rounded-full bg-muted text-foreground/70 hover:bg-muted-foreground/20 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        {play.playing ? <Pause aria-hidden className="size-3 fill-current" /> : <Play aria-hidden className="ml-0.5 size-3 fill-current" />}
      </button>
      <span className="w-8 text-right tabular-nums">{play.active ? formatTime(time) : length > 0 ? formatTime(length) : "–"}</span>
    </span>
  )
}

function NoOriginalAudio() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5">
      <CircleDashed aria-hidden className="size-3.5" />
      <Trans>No audio</Trans>
    </span>
  )
}

function Note({ children }: { children: ReactNode }) {
  return <p className="pt-1 text-[13px] leading-5 text-muted-foreground">{children}</p>
}

/** Where the voice says something else than the text, and who decided it. */
function WordingNote({ speech }: { speech: CoreTtsCatalogEntry }) {
  const edited = speech.generation.mode === "manual"
  const reworded = speech.speechText !== null && speech.speechText !== speech.displayText
  if (!edited && !reworded) return null
  const changes = reworded && speech.speechText ? speechChanges(speech.displayText, speech.speechText) : null
  const first = changes?.[0]
  const more = changes ? changes.length - 1 : 0
  const strong = "font-semibold text-foreground"
  return (
    <Note>
      {edited ? <Trans>Edited by you</Trans> : <Trans>Adjusted for speech</Trans>}
      {first && (
        <>
          {": "}
          {first.from && first.to ? (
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
          )}
        </>
      )}
      {more > 0 && ` +${more}`}
    </Note>
  )
}

/** What went wrong with this clip: the last action's error, then playing it, then the run's failure. */
function Problem({ row, error, playFailed }: { row: SpeechRow; error?: ClipError; playFailed: boolean }) {
  const { t } = useLingui()
  const labels = useClipLabels()
  const failure = row.failure ? labels.failure(row.failure) : null
  // Several failed clips of a page say it once.
  useAnnounce(error ? `${labels.error(error.kind)}. ${error.message}` : playFailed ? t`This clip couldn't be played.` : (failure?.title ?? null), "assertive")
  if (!error && !playFailed && !failure)
    return row.timingFailure ? (
      // The audio is fine; only its words can't light up.
      <p className="flex items-start gap-1.5 pt-1 text-[13px] leading-5 text-[#b45309] dark:text-[#fbbf24]">
        <CircleAlert aria-hidden className="mt-[3px] size-3.5 shrink-0" />
        <span className="min-w-0 break-words">
          <span className="font-medium">
            <Trans>Highlighting failed</Trans>
          </span>{" "}
          · {row.timingFailure}
        </span>
      </p>
    ) : null
  return (
    <p className="flex items-start gap-1.5 pt-1 text-[13px] leading-5 text-destructive" title={row.failure ?? error?.message}>
      <CircleAlert aria-hidden className="mt-[3px] size-3.5 shrink-0" />
      <span className="min-w-0 break-words">
        {error ? (
          <>
            <span className="font-medium">{labels.error(error.kind)}</span> · {error.message}
          </>
        ) : playFailed ? (
          <Trans>This clip couldn't be played.</Trans>
        ) : (
          <>
            <span className="font-medium">{failure?.title}</span> · {failure?.body}
          </>
        )}
      </span>
    </p>
  )
}

const QUIET = "inline-flex h-7 items-center gap-1.5 rounded-md text-[13.5px] font-medium whitespace-nowrap text-foreground underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-45"

function Quiet({ icon: Icon, children, ...props }: { icon: LucideIcon; children: ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...props} className={cn(QUIET, props["aria-disabled"] && "cursor-default opacity-60")}>
      <Icon aria-hidden className="size-3.5" />
      {children}
    </button>
  )
}

function ClipButtons({
  row,
  hasAudio,
  name,
  hasTiming,
  skipLockedReason,
  ability,
  generate,
  busy,
  actions,
}: {
  row: SpeechRow
  hasAudio: boolean
  name: string
  hasTiming: boolean
  skipLockedReason?: string
  ability: ClipAbility
  generate: { blocked: boolean; reason?: string }
  busy: boolean
  actions: ClipActions
}) {
  const { t } = useLingui()
  const { locked, lockReason } = ability
  const skipped = row.state === "muted"
  const noTranscriber = !hasTiming && !ability.hasTranscriber
  const skipReason = skipLockedReason ?? (locked ? lockReason : undefined)
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 pt-1.5">
      <Quiet
        icon={Upload}
        onClick={() => actions.onPickFile(row.id)}
        disabled={locked || busy}
        title={locked ? lockReason : undefined}
        aria-label={hasAudio ? t`Replace the audio of ${name}` : t`Upload audio for ${name}`}
      >
        {hasAudio ? <Trans>Replace audio</Trans> : <Trans>Upload audio</Trans>}
      </Quiet>
      {hasAudio && (
        <Quiet
          icon={Type}
          onClick={() => actions.onTiming(row.id)}
          disabled={locked || busy || noTranscriber}
          title={locked ? lockReason : noTranscriber ? t`Word timing needs an OpenAI key` : undefined}
          aria-label={hasTiming ? t`Word timing of ${name}` : t`Add word timing to ${name}`}
        >
          <Trans>Word timing</Trans>
        </Quiet>
      )}
      {/* Don't read and Skipped: one click stops a clip from being read, a second reads it again. */}
      <Quiet
        icon={VolumeX}
        onClick={skipReason ? undefined : () => actions.onToggleSkip(row.id)}
        aria-pressed={skipped}
        aria-disabled={!!skipReason || undefined}
        title={skipReason ?? (skipped ? t`Read this clip aloud again` : t`The reader skips this clip`)}
      >
        {skipped ? <Trans>Skipped</Trans> : <Trans>Don't read</Trans>}
      </Quiet>
      {hasAudio && (
        <ActionMenu
          trigger={<Ellipsis aria-hidden className="size-4" />}
          triggerAriaLabel={t`More for ${name}`}
          triggerClassName="grid size-7 place-items-center rounded-md text-foreground hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          items={[{ icon: RefreshCw, label: <Trans>Make audio again</Trans>, onClick: () => actions.onGenerate(row.id), disabled: generate.blocked || busy }]}
        />
      )}
    </div>
  )
}
