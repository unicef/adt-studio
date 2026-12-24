import type { ReactNode } from "react"
import { Plural, Trans, useLingui } from "@lingui/react/macro"
import { ArrowUpCircle, CalendarPlus, Check, CheckCircle2, CloudOff, Copy, ExternalLink, Loader2, Play, RefreshCw, Unplug } from "lucide-react"
import { Button } from "@/components/ui/button"
import { RelativeTime } from "@/components/publication-feedback/RelativeTime"
import { useCopyLink } from "@/hooks/use-copy-link"
import { cn } from "@/lib/utils"
import type { DashLink } from "@/components/pipeline/stages/publish/dashboard/dashboard-data"
import { useInvitationMessage } from "@/components/pipeline/stages/publish/dashboard/invitation-message"
import { expiryState } from "@/components/pipeline/stages/publish/dashboard/LinkAccessWidget"
import { formatPublishDate } from "@/components/pipeline/stages/publish/expiry-options"
import { PublishingSettingsLink } from "@/components/pipeline/stages/publish/PublishingSettingsLink"
import type { SharingScreenState } from "../useSharingScreen"
import { AccessCode } from "./AccessCode"
import { Block, BlockTitle, Note, PRIMARY, QUIET, Small } from "./parts"

/** The link is open: what readers see of it, its code, the message to send and its end date. */
export function LivePanel({ screen, onEndDate }: { screen: SharingScreenState; onEndDate: () => void }) {
  const { link } = screen
  return (
    <div data-testid="sharing-live" className="flex flex-col">
      <Block>
        <LinkStatus screen={screen} />
      </Block>
      <Handout link={link} onEndDate={onEndDate} />
      <Block>
        <VersionLine link={link} versions={screen.versions} />
      </Block>
    </div>
  )
}

/** What goes to the readers: the code, the message and until when the link works. */
export function Handout({ link, onEndDate }: { link: DashLink; onEndDate: () => void }) {
  return (
    <>
      <Block>
        <AccessCode link={link} />
        {link.changeFailed && <ChangeFailed />}
      </Block>
      <Block>
        <MessageToSend link={link} />
      </Block>
      <Block>
        <EndDate link={link} onEndDate={onEndDate} />
      </Block>
    </>
  )
}

export function ChangeFailed() {
  return (
    <p role="alert" className="text-[13px] leading-5 font-medium text-amber-800 dark:text-amber-300">
      <Trans>That change didn't go through, so nothing changed. Try again in a moment.</Trans>
    </p>
  )
}

/** One thing at a time about the link, the most urgent first. */
function LinkStatus({ screen }: { screen: SharingScreenState }) {
  const { link, run } = screen
  const service = serviceNote(screen)
  if (service) return service
  // Right after an update the book's own status is still the old one for a moment.
  if (run.status === "done" && (screen.checking || link.changesWaiting !== true)) return <JustShared kind={run.kind} link={link} />
  if (link.changesWaiting === true)
    return (
      <Note
        tone="attention"
        icon={ArrowUpCircle}
        testId="sharing-newer-edits"
        title={<Trans>Readers don't see your latest edits</Trans>}
        body={<Trans>Update the link to send them — same address, same code.</Trans>}
        actions={
          <Button size="sm" className={cn(PRIMARY, "h-9 px-4 text-[13.5px]")} onClick={link.update}>
            <Trans>Update link</Trans>
          </Button>
        }
      />
    )
  return (
    <div className="flex flex-col gap-3">
      <div data-testid="sharing-up-to-date" className="flex items-start gap-2.5">
        {link.changesWaiting === false && <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />}
        <div className="flex min-w-0 flex-col items-start gap-1">
          <p className="text-[14px] leading-5 font-medium text-foreground">
            {link.changesWaiting === false ? <Trans>Up to date — readers see your latest edits.</Trans> : <Trans>Send readers your latest edits — same address, same code.</Trans>}
          </p>
          <Button variant="ghost" size="sm" className={cn(QUIET, "-ml-2.5")} onClick={link.update}>
            {link.changesWaiting === false ? <Trans>Send a fresh copy</Trans> : <Trans>Update link</Trans>}
          </Button>
        </div>
      </div>
      {screen.serviceOutdated && <ServiceOutdated />}
    </div>
  )
}

function JustShared({ kind, link }: { kind: "publish" | "update"; link: DashLink }) {
  const copy = useCopyLink(link.url)
  const open = (
    <Button asChild variant="ghost" size="sm" className={QUIET}>
      <a href={link.url} target="_blank" rel="noreferrer">
        <ExternalLink aria-hidden />
        <Trans>Open it</Trans>
      </a>
    </Button>
  )
  return (
    <div role="status">
      {kind === "publish" ? (
        <Note
          tone="good"
          icon={CheckCircle2}
          testId="sharing-just-shared"
          title={<Trans>Your book is online</Trans>}
          body={link.hasAccessCode ? <Trans>Send the link and the code to your readers.</Trans> : <Trans>Send the link to your readers.</Trans>}
          actions={
            <>
              <Button size="sm" variant="outline" className={QUIET} onClick={() => void copy.copy()}>
                {copy.copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                {copy.copied ? <Trans>Copied</Trans> : <Trans>Copy link</Trans>}
              </Button>
              {open}
            </>
          }
        />
      ) : (
        <Note
          tone="good"
          icon={CheckCircle2}
          testId="sharing-just-updated"
          title={<Trans>The link now shows your latest version</Trans>}
          body={<Trans>Everyone who already has the link sees the new copy.</Trans>}
          actions={open}
        />
      )}
    </div>
  )
}

/** The account's sharing service: another computer has it, it is disconnected, or it doesn't answer. */
export function serviceNote({ link, connected, checking, checkAgain }: SharingScreenState): ReactNode {
  if (link.workerRejected)
    return (
      <Note
        tone="attention"
        icon={Unplug}
        testId="sharing-managed-elsewhere"
        title={<Trans>Another ADT Studio took over sharing on this Cloudflare account</Trans>}
        body={<Trans>Readers still reach the link; reconnect here to manage it and see new feedback.</Trans>}
        actions={
          <PublishingSettingsLink variant="outline" size="sm" className={QUIET}>
            <Trans>Reconnect in Settings</Trans>
          </PublishingSettingsLink>
        }
      />
    )
  if (!connected)
    return (
      <Note
        tone="attention"
        icon={Unplug}
        testId="sharing-disconnected"
        title={<Trans>This Studio isn't connected to Cloudflare right now</Trans>}
        body={<Trans>Readers still reach the link; connect again to manage it and see new feedback.</Trans>}
        actions={
          <PublishingSettingsLink variant="outline" size="sm" className={QUIET}>
            <Trans>Reconnect in Settings</Trans>
          </PublishingSettingsLink>
        }
      />
    )
  if (!link.workerReachable)
    return (
      <Note
        tone="attention"
        icon={CloudOff}
        testId="sharing-not-answering"
        title={<Trans>The sharing service isn't answering</Trans>}
        body={<Trans>Readers may not reach the link, and new feedback shows up once it's back. Nothing here can change until then.</Trans>}
        actions={
          <Button variant="outline" size="sm" className={QUIET} aria-disabled={checking || undefined} onClick={checkAgain}>
            <RefreshCw aria-hidden className={cn(checking && "motion-safe:animate-spin")} />
            <Trans>Try again</Trans>
          </Button>
        }
      />
    )
  return null
}

export function ServiceOutdated() {
  return (
    <Note
      tone="info"
      icon={ArrowUpCircle}
      testId="sharing-service-outdated"
      title={<Trans>Your sharing service is older than this Studio</Trans>}
      body={<Trans>Newer features can be missing until you install it — your link and your readers are unaffected either way.</Trans>}
      actions={
        <PublishingSettingsLink variant="outline" size="sm" className={QUIET}>
          <Trans>Install the update</Trans>
        </PublishingSettingsLink>
      }
    />
  )
}

function MessageToSend({ link }: { link: DashLink }) {
  const { t } = useLingui()
  const message = useInvitationMessage(link)
  const copy = useCopyLink(message)
  return (
    <>
      <div className="flex min-h-9 items-center justify-between gap-3">
        <BlockTitle>
          <Trans>Message to send</Trans>
        </BlockTitle>
        <Button variant="outline" size="sm" className={cn(QUIET, "h-9 px-3")} onClick={() => void copy.copy()}>
          {copy.copied ? <Check aria-hidden /> : <Copy aria-hidden />}
          {copy.copied ? <Trans>Copied</Trans> : <Trans>Copy message</Trans>}
        </Button>
        <span role="status" className="sr-only">
          {copy.copied ? t`Message copied` : ""}
        </span>
      </div>
      <p data-testid="sharing-message" className="rounded-xl bg-muted px-3.5 py-3 text-[13.5px] leading-[21px] break-words whitespace-pre-wrap text-foreground/80">
        {message}
      </p>
      <Small>
        {copy.failed ? (
          <span className="font-medium text-amber-800 dark:text-amber-300">
            <Trans>That couldn't be copied. Select the message and copy it by hand.</Trans>
          </span>
        ) : link.accessCode ? (
          <Trans>The message carries the title, the link and the code.</Trans>
        ) : link.hasAccessCode ? (
          <Trans>The message carries the title and the link. Add the code yourself: it was set on another computer.</Trans>
        ) : (
          <Trans>The message carries the title and the link.</Trans>
        )}
      </Small>
    </>
  )
}

function EndDate({ link, onEndDate }: { link: DashLink; onEndDate: () => void }) {
  const { i18n } = useLingui()
  const state = expiryState(link)
  const soon = state.tone === "soon" || state.tone === "urgent"
  const locked = !link.workerReachable || link.isUpdating
  return (
    <>
      <div className="flex min-h-9 items-center justify-between gap-3">
        <h3 className={cn("text-[14.5px] font-semibold", soon ? "text-amber-800 dark:text-amber-300" : "text-foreground")}>
          {state.endsAt === null ? (
            <Trans>No end date</Trans>
          ) : state.tone === "urgent" ? (
            <Plural value={state.hours} one="Ends in # hour" other="Ends in # hours" />
          ) : (
            <Plural value={state.days} one="Ends in # day" other="Ends in # days" />
          )}
        </h3>
        <Button variant="ghost" size="sm" className={QUIET} disabled={locked} onClick={onEndDate}>
          <CalendarPlus aria-hidden />
          {state.endsAt === null ? <Trans>Add an end date</Trans> : soon ? <Trans>Extend</Trans> : <Trans>Change</Trans>}
        </Button>
      </div>
      <Small>
        {state.endsAt === null ? (
          <Trans>The link stays open until you stop sharing.</Trans>
        ) : (
          <Trans>The link stops working on {formatPublishDate(state.endsAt, i18n.locale)}.</Trans>
        )}
      </Small>
    </>
  )
}

function VersionLine({ link, versions }: { link: DashLink; versions: number }) {
  const { liveVersion, updatedAt } = link
  if (liveVersion === null) return null
  return (
    <Small className="tabular-nums">
      <Trans>v{liveVersion} is live</Trans>
      {versions > 0 && (
        <>
          {" · "}
          <Plural value={versions} one="# version shared" other="# versions shared" />
        </>
      )}
      {updatedAt && (
        <>
          {" · "}
          <Trans>
            last shared <RelativeTime iso={updatedAt} />
          </Trans>
        </>
      )}
    </Small>
  )
}

/** Resume's button, with its own words while it works. */
export function ResumeButton({ link }: { link: DashLink }) {
  return (
    <Button
      data-testid="sharing-resume"
      className={cn(PRIMARY, "h-11 w-full text-[14.5px]")}
      disabled={link.resuming || !link.workerReachable}
      onClick={() => {
        link.clearFailures()
        link.resume()
      }}
    >
      {link.resuming ? <Loader2 aria-hidden className="motion-safe:animate-spin" /> : <Play aria-hidden />}
      {link.resuming ? <Trans>Resuming…</Trans> : <Trans>Resume sharing</Trans>}
    </Button>
  )
}
