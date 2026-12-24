import { useEffect, useId, useRef, useState } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Check, Loader2 } from "lucide-react"
import { BrandedSwitch } from "@/components/ui/branded-switch"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import { expiryChoiceToIso, formatPublishDate, isoToExpiryChoice, type ExpiryChoiceValue } from "@/components/pipeline/stages/publish/expiry-options"
import type { DashLink } from "@/components/pipeline/stages/publish/dashboard/dashboard-data"
import { SHARING_HEX } from "../sharingStage"
import { AccessCode, Ask } from "./AccessCode"
import { ChangeFailed } from "./LivePanel"
import { Block, BlockTitle, ChoiceRow, PRIMARY, QUIET, Small } from "./parts"
import { useExpiryChoices } from "./useExpiryChoices"

export type LinkSettingsAt = "top" | "end-date"

/** What can change on a link that is open. What to include isn't here: it stays as it was first shared. */
export function LinkSettingsDialog({
  link,
  at,
  onClose,
  onStop,
  onCloseAutoFocus,
}: {
  link: DashLink
  at: LinkSettingsAt | null
  onClose: () => void
  onStop: () => void
  onCloseAutoFocus: (event: Event) => void
}) {
  // A change of the comments sends a fresh copy: its progress is on the screen behind.
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const { isUpdating } = link
  useEffect(() => {
    if (isUpdating) closeRef.current()
  }, [isUpdating])
  const endDate = useRef<HTMLDivElement>(null)
  return (
    <Dialog
      open={at !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        data-testid="sharing-link-settings"
        className="flex max-h-[calc(100vh-48px)] max-w-[560px] flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:rounded-2xl"
        onOpenAutoFocus={(event) => {
          if (at !== "end-date") return
          const first = endDate.current?.querySelector<HTMLElement>("input:checked")
          if (!first) return
          event.preventDefault()
          first.focus()
        }}
        onCloseAutoFocus={onCloseAutoFocus}
        onEscapeKeyDown={(event) => {
          if ((event.target as HTMLElement | null)?.closest?.("[data-ask]")) event.preventDefault()
        }}
      >
        <header className="flex shrink-0 flex-col gap-1 border-b px-6 pt-5 pr-14 pb-4">
          <DialogTitle className="text-[18px] leading-6">
            <Trans>Link settings</Trans>
          </DialogTitle>
          <DialogDescription className="text-[13.5px] leading-5">
            <Trans>Who can open the link, and for how long. Changes apply to the link you already sent.</Trans>
          </DialogDescription>
        </header>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-6 py-5">
          <Block>
            <AccessCode link={link} full />
          </Block>
          <Block ref={endDate}>
            <EndDate link={link} />
          </Block>
          <Block>
            <Comments link={link} />
          </Block>
          {link.changeFailed && <ChangeFailed />}
          <Block>
            <div className="flex items-center justify-between gap-4">
              <div className="flex min-w-0 flex-col gap-0.5">
                <BlockTitle>
                  <Trans>Stop sharing</Trans>
                </BlockTitle>
                <Small>
                  <Trans>Takes the link down for everyone. You can share again later.</Trans>
                </Small>
              </div>
              <Button variant="outline" size="sm" className={cn(QUIET, "h-9 shrink-0 border-destructive/40 px-3 text-destructive hover:bg-destructive/5 hover:text-destructive")} disabled={!link.workerReachable} onClick={onStop}>
                <Trans>Stop sharing…</Trans>
              </Button>
            </div>
          </Block>
        </div>
        <footer className="flex shrink-0 items-center justify-between gap-4 border-t px-6 py-3.5">
          <Small>
            <Trans>Read aloud, quizzes and the rest stay as first shared.</Trans>
          </Small>
          <DialogClose asChild>
            <Button variant="outline" size="sm" className={cn(QUIET, "h-9 px-4")}>
              <Trans>Close</Trans>
            </Button>
          </DialogClose>
        </footer>
      </DialogContent>
    </Dialog>
  )
}

/**
 * A choice counts from today, so it waits for Save: the arrow keys pass over the other dates on their way, and saving
 * the one already chosen renews it.
 */
function EndDate({ link }: { link: DashLink }) {
  const { i18n } = useLingui()
  const id = useId()
  const [choice, setChoice] = useState<ExpiryChoiceValue>(() => isoToExpiryChoice(link.expiresAt))
  const [saved, setSaved] = useState(false)
  const options = useExpiryChoices()
  const locked = !link.workerReachable || link.isUpdating || link.expiryBusy
  const same = choice === "never" && link.expiresAt === null
  const date = expiryChoiceToIso(choice)
  const done = saved && !link.expiryBusy && !link.changeFailed
  return (
    <>
      <BlockTitle id={`${id}-end`}>
        <Trans>End date</Trans>
      </BlockTitle>
      <ChoiceRow
        labelledBy={`${id}-end`}
        value={choice}
        onChange={(next) => {
          setSaved(false)
          setChoice(next)
        }}
        options={options}
        disabled={locked}
      />
      <div className="flex min-h-9 items-center justify-between gap-3">
        <Small>
          {link.expiresAt ? <Trans>The link stops working on {formatPublishDate(link.expiresAt, i18n.locale)}.</Trans> : <Trans>The link stays open until you stop sharing.</Trans>}
        </Small>
        {(!same || done) && (
          <Button
            size="sm"
            className={cn(PRIMARY, "h-8 shrink-0 px-3 text-[13px]")}
            disabled={locked}
            // It keeps the keyboard; the same date again changes nothing.
            aria-disabled={done || undefined}
            onClick={() => {
              if (done) return
              link.clearFailures()
              setSaved(false)
              link.setExpiry(date, () => setSaved(true))
            }}
          >
            {link.expiryBusy && <Loader2 aria-hidden className="motion-safe:animate-spin" />}
            {done && <Check aria-hidden />}
            {done ? <Trans>Saved</Trans> : date ? <Trans>Save: until {formatPublishDate(date, i18n.locale)}</Trans> : <Trans>Save: no end date</Trans>}
          </Button>
        )}
      </div>
      <div role="status" className="sr-only">
        {done ? <Trans>End date saved.</Trans> : null}
      </div>
    </>
  )
}

/** It sends a fresh copy, so it asks when that copy carries edits readers don't have yet. */
function Comments({ link }: { link: DashLink }) {
  const id = useId()
  const [asking, setAsking] = useState<boolean | null>(null)
  const field = useRef<HTMLButtonElement>(null)
  const locked = !link.workerReachable || link.isUpdating || link.commentsBusy
  const apply = (on: boolean) => {
    link.clearFailures()
    link.setComments(on)
  }
  return (
    <>
      <div className="flex min-h-9 items-center justify-between gap-4">
        <label htmlFor={`${id}-comments`} className="min-w-0 cursor-pointer text-[14.5px] font-semibold text-foreground">
          <Trans>Let readers comment and see each other</Trans>
        </label>
        <span className="flex shrink-0 items-center gap-2">
          {link.commentsBusy && <Loader2 aria-hidden className="size-4 text-muted-foreground motion-safe:animate-spin" />}
          <BrandedSwitch
            ref={field}
            id={`${id}-comments`}
            color={SHARING_HEX}
            aria-describedby={`${id}-comments-note`}
            checked={asking ?? link.comments}
            disabled={locked || asking !== null}
            onCheckedChange={(on) => (link.changesWaiting === false ? apply(on) : setAsking(on))}
            className="h-5 w-9 [&>span]:size-4 [&>span]:data-[state=checked]:translate-x-4"
          />
        </span>
      </div>
      {asking === null ? (
        <Small id={`${id}-comments-note`}>
          {link.changesWaiting === false ? (
            <Trans>Changing this sends a fresh copy of the book.</Trans>
          ) : (
            <Trans>Changing this sends a fresh copy, so readers also get the edits you haven't shared yet.</Trans>
          )}
        </Small>
      ) : (
        <Ask
          id={id}
          title={<Trans>Send your latest edits too?</Trans>}
          body={<Trans>Changing this sends a fresh copy, so readers also get the edits you haven't shared yet.</Trans>}
          confirm={<Trans>Change and send</Trans>}
          keep={<Trans>Cancel</Trans>}
          disabled={locked}
          onConfirm={() => {
            apply(asking)
            setAsking(null)
          }}
          onKeep={() => {
            setAsking(null)
            requestAnimationFrame(() => field.current?.focus())
          }}
        />
      )}
    </>
  )
}
