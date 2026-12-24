import type { ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Check, CloudOff, Copy, ExternalLink, Link2Off, Lock } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useCopyLink } from "@/hooks/use-copy-link"
import { cn } from "@/lib/utils"
import { Cover } from "@/components/pipeline/stages/publish/setup/Cover"
import { PRIMARY } from "./parts"

/** `gate`: what the link shows, or will show. `off`: it doesn't open. `waiting`: nobody can see it yet. */
export type ReaderMode = "gate" | "off" | "waiting"

export interface ReaderViewProps {
  book: { label: string; title: string }
  mode: ReaderMode
  url: string
  /** The link opens right now: it can be copied and opened from here. */
  open: boolean
  asksCode: boolean
  comments: boolean
  /** In place of the address while there is none. */
  address: ReactNode
}

/**
 * What a reader meets at the link, drawn from the link's own settings, in a browser's frame. A picture: nothing in the
 * page can be used, and the sentence under it says the same in words.
 */
export function ReaderView({ book, mode, url, open, asksCode, comments, address }: ReaderViewProps) {
  const { t } = useLingui()
  const copy = useCopyLink(url)
  // The published reader asks for a name with the code, and also when comments are off.
  const asksName = asksCode || !comments
  return (
    <figure aria-label={t`What a reader sees`} data-testid="sharing-reader-view" data-mode={mode} className="m-0 flex h-full min-h-0 min-w-0 flex-col gap-3">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border">
        <div className="flex h-[52px] shrink-0 items-center gap-3 border-b bg-background px-4">
          <span aria-hidden className="flex gap-1.5">
            {[0, 1, 2].map((dot) => (
              <span key={dot} className="size-2.5 rounded-full bg-muted-foreground/25" />
            ))}
          </span>
          <span className="flex h-[34px] min-w-0 flex-1 items-center gap-2 rounded-lg bg-muted px-3 text-[13px]">
            {url && (mode === "off" ? <Link2Off aria-hidden className="size-3.5 shrink-0 text-muted-foreground" /> : <Lock aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />)}
            <span data-testid="sharing-address" title={url || undefined} className={cn("min-w-0 truncate", url ? "text-foreground" : "text-foreground/65")}>
              {url ? url.replace(/^https?:\/\//, "") : address}
            </span>
          </span>
          {open && (
            <>
              <Button asChild variant="ghost" size="sm" className="h-[34px] shrink-0 rounded-lg px-2.5 text-[13px] font-semibold">
                <a href={url} target="_blank" rel="noreferrer">
                  <ExternalLink aria-hidden />
                  <Trans>Open</Trans>
                </a>
              </Button>
              <Button size="sm" className={cn(PRIMARY, "h-[34px] shrink-0 px-3.5 text-[13px]")} onClick={() => void copy.copy()}>
                {copy.copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                {copy.copied ? <Trans>Copied</Trans> : <Trans>Copy link</Trans>}
              </Button>
              <span role="status" className="sr-only">
                {copy.copied ? t`Link copied` : copy.failed ? t`The link couldn't be copied. Select it in the message and copy it by hand.` : ""}
              </span>
            </>
          )}
        </div>
        {/* The reader's own page is always light. */}
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[#f1f0f5] p-5 text-neutral-900">
          <div
            aria-hidden
            inert
            className={cn("flex max-h-full min-h-0 w-full max-w-[460px] flex-col items-center text-center select-none", mode === "waiting" && "opacity-45")}
          >
            <Cover
              book={book}
              className={cn(
                "min-h-0 max-w-full flex-[0_1_auto] rounded-lg bg-white shadow-[0_10px_30px_-8px_rgb(15_23_41/0.35)]",
                asksName && mode !== "off" ? "max-h-[254px]" : "max-h-[320px]",
                mode === "off" && "opacity-60 grayscale",
              )}
            />
            <p className="mt-6 line-clamp-2 shrink-0 text-[21px] leading-7 font-semibold">{book.title}</p>
            {mode === "off" ? (
              <>
                <p className="mt-3 flex shrink-0 items-center gap-1.5 rounded-full bg-white px-3 py-1 text-[13px] font-medium text-neutral-700">
                  <CloudOff className="size-3.5" />
                  <Trans>Not being shared right now</Trans>
                </p>
                <p className="mt-2.5 max-w-[320px] shrink-0 text-[13.5px] leading-5 text-balance text-neutral-600">
                  <Trans>Ask the person who sent you this link to share it again.</Trans>
                </p>
              </>
            ) : asksName ? (
              <>
                <p className="mt-1.5 shrink-0 text-[13.5px] text-neutral-600">{asksCode ? <Trans>Type your name and the code you were given</Trans> : <Trans>Type your name to start</Trans>}</p>
                <div className="mt-4 flex w-full shrink-0 items-stretch justify-center gap-2">
                  <Field>
                    <Trans>Your name</Trans>
                  </Field>
                  {asksCode && (
                    <Field>
                      <Trans>Access code</Trans>
                    </Field>
                  )}
                  <OpenButton />
                </div>
              </>
            ) : (
              <p className="mt-1.5 shrink-0 text-[13.5px] text-neutral-600">
                <Trans>The book opens straight away</Trans>
              </p>
            )}
          </div>
        </div>
      </div>
      <figcaption className="shrink-0 text-center text-[13px] leading-5 text-balance text-muted-foreground">
        {mode === "waiting" ? (
          <Trans>Reader's view.</Trans>
        ) : mode === "off" ? (
          <Trans>What readers see if they open the link now.</Trans>
        ) : asksCode ? (
          <Trans>Reader's view. Readers see the cover, and type their name and the code before the book opens.</Trans>
        ) : asksName ? (
          <Trans>Reader's view. Readers see the cover, and type their name before the book opens.</Trans>
        ) : (
          <Trans>Reader's view. The link opens the book straight away, with no code.</Trans>
        )}
      </figcaption>
    </figure>
  )
}

function Field({ children }: { children: ReactNode }) {
  return <span className="flex h-[42px] min-w-0 flex-1 items-center truncate rounded-lg border border-neutral-300 bg-white px-3 text-left text-[13.5px] text-neutral-500">{children}</span>
}

function OpenButton() {
  return (
    <span className="flex h-[42px] shrink-0 items-center rounded-lg bg-neutral-800 px-4 text-[13.5px] font-semibold text-white">
      <Trans>Open the book</Trans>
    </span>
  )
}
