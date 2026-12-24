import { useState } from "react"
import { Trans, Plural, useLingui } from "@lingui/react/macro"
import { CalendarClock, Loader2, MessagesSquare } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { expiryChoiceToIso, formatPublishDate, type ExpiryChoiceValue } from "@/components/pipeline/stages/publish/expiry-options"
import type { SharingScreenState } from "../useSharingScreen"
import { ChangeFailed, ResumeButton, serviceNote } from "./LivePanel"
import { Block, BlockTitle, ChoiceRow, PanelTitle, PRIMARY, QUIET, Small } from "./parts"
import { useExpiryChoices } from "./useExpiryChoices"

/** The link doesn't open: it was stopped, or reached its end date. Open the same one again, or share on a new one. */
export function OffPanel({ screen, comments, onSeeComments }: { screen: SharingScreenState; comments: { waiting: number; all: number }; onSeeComments: () => void }) {
  const { t, i18n } = useLingui()
  const { link, view } = screen
  const stopped = link.access === "stopped"
  const [choice, setChoice] = useState<ExpiryChoiceValue>("30")
  const expiry = useExpiryChoices()
  const service = serviceNote(screen)
  const endedOn = link.expiresAt ? formatPublishDate(link.expiresAt, i18n.locale) : null
  const locked = !link.workerReachable || link.expiryBusy
  return (
    <div data-testid={stopped ? "sharing-stopped" : "sharing-ended"} data-view={view} className="flex flex-col">
      {service && <Block>{service}</Block>}
      <Block className="gap-3">
        <div className="flex flex-col gap-1.5">
          <PanelTitle>{stopped ? <Trans>Sharing is stopped</Trans> : <Trans>The link reached its end date</Trans>}</PanelTitle>
          <Small className="text-[14px] leading-[21px]">
            {stopped ? (
              <Trans>The link doesn't open right now. Resuming turns the same link back on, with every comment kept.</Trans>
            ) : endedOn ? (
              link.hasAccessCode ? (
                <Trans>It stopped opening on {endedOn}. Extend it to open the same link again, with the same code.</Trans>
              ) : (
                <Trans>It stopped opening on {endedOn}. Extend it to open the same link again.</Trans>
              )
            ) : (
              <Trans>It no longer opens. Extend it to open the same link again.</Trans>
            )}
          </Small>
        </div>
        {stopped ? (
          <ResumeButton link={link} />
        ) : (
          <>
            <ChoiceRow label={t`When the link should stop working`} value={choice} onChange={setChoice} options={expiry} disabled={locked} />
            <Button
              data-testid="sharing-extend"
              className={cn(PRIMARY, "h-11 w-full text-[14.5px]")}
              disabled={locked}
              onClick={() => {
                link.clearFailures()
                link.setExpiry(expiryChoiceToIso(choice))
              }}
            >
              {link.expiryBusy ? <Loader2 aria-hidden className="motion-safe:animate-spin" /> : <CalendarClock aria-hidden />}
              <Trans>Extend</Trans>
            </Button>
          </>
        )}
        {link.resumeError !== null && (
          <p role="alert" data-testid="sharing-resume-failed" className="text-[13px] leading-5 font-medium text-amber-800 dark:text-amber-300">
            <Trans>Sharing couldn't be resumed, so the link is still off. Try again in a moment.</Trans>
          </p>
        )}
        {link.changeFailed && <ChangeFailed />}
      </Block>
      <Block>
        <div className="flex items-center justify-between gap-3">
          <BlockTitle>
            <Trans>Or share on a new link</Trans>
          </BlockTitle>
          <Button variant="outline" size="sm" className={cn(QUIET, "h-9 px-3")} disabled={link.resuming || locked} onClick={screen.shareAgain}>
            <Trans>Share again</Trans>
          </Button>
        </div>
        <Small>
          {stopped ? (
            <Trans>For when the old link reached the wrong people. The old one stays closed.</Trans>
          ) : (
            <Trans>Readers will need the new link — the old one stays closed.</Trans>
          )}
        </Small>
      </Block>
      {comments.all > 0 && (
        <Block className="flex-row items-center gap-3">
          <MessagesSquare aria-hidden className="size-5 shrink-0 text-muted-foreground" />
          <div className="flex min-w-0 flex-1 flex-col">
            <BlockTitle>
              {comments.waiting > 0 ? <Plural value={comments.waiting} one="# comment waiting on you" other="# comments waiting on you" /> : <Plural value={comments.all} one="# comment" other="# comments" />}
            </BlockTitle>
            <Small>
              <Trans>Everything readers left is still here.</Trans>
            </Small>
          </div>
          <Button variant="ghost" size="sm" className={QUIET} onClick={onSeeComments}>
            <Trans>See comments</Trans>
          </Button>
        </Block>
      )}
    </div>
  )
}
