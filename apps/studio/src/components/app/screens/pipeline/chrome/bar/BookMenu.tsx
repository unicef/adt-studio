import { useEffect, useState } from "react"
import { useNavigate } from "@tanstack/react-router"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural, select } from "@lingui/core/macro"
import { ChevronDown, Layers, Library, Scissors, Settings, ShieldAlert, SlidersHorizontal, Terminal, MessagesSquare } from "lucide-react"
import { BookCover } from "@/components/app/BookCover"
import { Kbd, MOD_KEY } from "@/components/app/ui/Kbd"
import { deriveCover } from "@/components/app/data"
import { useOpenBook } from "@/components/app/use-open-book"
import { useFeedbackBadge } from "@/components/publication-feedback/use-feedback-badge"
import { useBookRejectedTextProvider } from "@/hooks/use-api-key"
import { useConnectProvider } from "@/hooks/use-connect-provider"
import { providerSelectKey } from "@/i18n/provider-select-key"
import { STAGES } from "@/components/pipeline/stage-config"
import { APP_PATHS } from "@/components/app/nav"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { NO_DRAG_REGION } from "@/constants"
import { useBooks } from "@/hooks/use-books"
import { cn } from "@/lib/utils"
import { usePipelineNavigation } from "@/components/app/screens/pipeline/shared/usePipelineNavigation"
import { usePipelineDebug } from "@/components/app/screens/pipeline/debug/debugDock"
import { openPartsWindow } from "@/components/app/screens/pipeline/parts/partsWindow"
import { usePartsMark } from "@/components/app/screens/pipeline/parts/usePartsMark"
import { useBarSettings } from "../PipelineChrome"
import { rememberCoverUrl } from "@/components/app/ui/warmChromeImages"

const itemClassName =
  "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px] transition-colors duration-150 hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"

/** Develop's count of comments waiting for the author, in the Publish stage's colour. */
function CommentCount({ count }: { count: number }) {
  return (
    <span
      aria-hidden
      className={cn("flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full px-1 text-[9px] leading-none font-bold text-white tabular-nums", STAGES.find((stage) => stage.slug === "publish")?.color)}
    >
      {count > 99 ? "99+" : count}
    </span>
  )
}

export function BookMenu({ label }: { label: string }) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const nav = usePipelineNavigation(label)
  const navigate = useNavigate()
  const { data: books } = useBooks()
  const book = books?.find((candidate) => candidate.label === label)
  const title = book?.title || label
  const screenSettings = useBarSettings()
  const debug = usePipelineDebug()
  const openBook = useOpenBook()
  // Develop's two marks on its stage list, which this window does not have: a refused key and waiting comments.
  const rejected = useBookRejectedTextProvider(label)
  const updateKey = useConnectProvider(rejected ? { providerId: rejected.providerId } : {})
  const rejectedName = rejected?.displayName ?? ""
  const providerKey = providerSelectKey(rejected?.providerId ?? "")
  const rejectedText = rejected
    ? t({ comment: "providerKey: openai, anthropic, google, gemini, azure, elevenlabs, custom, ollama, codex, claude_agent. Use it to pick a gendered article.", message: `${select(providerKey, { other: `Your ${rejectedName} key was rejected` })}` })
    : null
  const waiting = useFeedbackBadge(label).unresolvedCount
  const waitingText = waiting === 0 ? null : waiting === 1 ? t`1 comment waiting for you` : t`${waiting} comments waiting for you`
  const marks = [rejectedText, waitingText].filter(Boolean).join(". ")
  const parts = usePartsMark(label)
  const inMenu = screenSettings && screenSettings.label !== t`Storyboard settings`
  const coverSrc = book ? deriveCover(book).src : undefined
  useEffect(() => {
    if (coverSrc !== undefined) rememberCoverUrl(label, coverSrc)
  }, [label, coverSrc])

  const pick = (action: () => void) => () => {
    // First the action: it reads which menu it was opened from.
    action()
    setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-book-menu=""
          style={NO_DRAG_REGION}
          title={marks ? `${title}. ${marks}` : title}
          aria-label={marks ? `${t`Book menu: ${title}`}. ${marks}` : t`Book menu: ${title}`}
          className={cn(
            "flex min-w-0 items-center gap-2 rounded-lg py-1 pl-1.5 pr-1 transition-colors duration-150 hover:bg-muted",
            open && "bg-muted",
          )}
        >
          {book && (
            <span className="h-6 w-[18px] shrink-0 overflow-hidden rounded-[3px] shadow-[0_1px_3px_rgb(0_0_0/0.2)] [&>div]:rounded-[3px] [&>div]:border-0">
              <BookCover title={title} author={book.authors.join(", ")} cover={deriveCover(book)} fit="cover" keep />
            </span>
          )}
          <span className="min-w-0 max-w-[min(36vw,560px)] truncate text-[13px] font-semibold">{title}</span>
          <ChevronDown
            aria-hidden
            className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform duration-200", open && "rotate-180")}
          />
          {rejected ? (
            <span data-rejected-key-dot aria-hidden className="mr-0.5 size-2 shrink-0 rounded-full bg-red-500 motion-safe:animate-in motion-safe:zoom-in-50 motion-safe:duration-300" />
          ) : waiting > 0 ? (
            <CommentCount count={waiting} />
          ) : null}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-1.5">
        <button type="button" onClick={pick(nav.openBookInfo)} className="flex w-full gap-2.5 rounded-md px-2 pb-2.5 pt-1.5 text-left transition-colors duration-150 outline-none hover:bg-muted focus-visible:bg-muted">
          {book && (
            <span className="h-11 w-8 shrink-0 overflow-hidden rounded-[4px] shadow-[0_1px_3px_rgb(0_0_0/0.2)] [&>div]:rounded-[4px] [&>div]:border-0">
              <BookCover title={title} author={book.authors.join(", ")} cover={deriveCover(book)} fit="cover" keep />
            </span>
          )}
          <span className="flex min-w-0 flex-col">
            <span className="text-[13px] font-semibold leading-snug">{title}</span>
            {book && (
              <span className="text-[12px] text-muted-foreground">
                {plural(book.pageCount, { one: "# page", other: "# pages" })}
                {book.languageCode ? ` · ${book.languageCode}` : ""}
              </span>
            )}
          </span>
        </button>
        <div className="mt-1 flex flex-col border-t pt-1">
          {rejectedText && (
            <button type="button" className={cn(itemClassName, "font-medium text-red-700 dark:text-red-300")} onClick={pick(() => void updateKey())}>
              <ShieldAlert className="size-3.5 shrink-0" />
              <span className="min-w-0 flex-1">{rejectedText}</span>
              <span className="shrink-0 underline underline-offset-2">
                <Trans>Update key</Trans>
              </span>
            </button>
          )}
          {waitingText && (
            <button type="button" className={cn(itemClassName, "font-medium")} onClick={pick(() => openBook(label, "publish"))}>
              <MessagesSquare className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">{waitingText}</span>
              <CommentCount count={waiting} />
            </button>
          )}
          {(rejectedText || waitingText) && <div className="my-1 h-px bg-border" />}
          {parts.hasWindow && (
            <>
              <button type="button" className={itemClassName} onClick={pick(() => openPartsWindow(label))}>
                <Scissors className="size-3.5 text-muted-foreground" />
                <Trans>Split & merge</Trans>
                {!parts.complete && parts.total > 0 && (
                  <span className="ml-auto text-[12px] text-muted-foreground tabular-nums">
                    <Trans>
                      {parts.merged} of {parts.total}
                    </Trans>
                  </span>
                )}
              </button>
              <div className="my-1 h-px bg-border" />
            </>
          )}
          {inMenu && screenSettings && (
            <>
              <button type="button" className={cn(itemClassName, "font-medium")} onClick={pick(screenSettings.onOpen)}>
                <SlidersHorizontal className="size-3.5 text-muted-foreground" />
                {screenSettings.label}
              </button>
              <div className="my-1 h-px bg-border" />
            </>
          )}
          <button type="button" className={itemClassName} onClick={pick(nav.openBookInfo)}>
            <Settings className="size-3.5 text-muted-foreground" />
            <Trans>Book settings</Trans>
          </button>
          <button type="button" className={itemClassName} onClick={pick(() => nav.openStepSettings("storyboard"))}>
            <SlidersHorizontal className="size-3.5 text-muted-foreground" />
            <Trans>Storyboard settings</Trans>
          </button>
          <button type="button" className={itemClassName} onClick={pick(() => nav.openStep("extract"))}>
            <Layers className="size-3.5 text-muted-foreground" />
            <Trans>Setup (Extract, Sectioning)</Trans>
          </button>
          {debug && (
            <button type="button" className={itemClassName} onClick={pick(debug.open)}>
              <Terminal className="size-3.5 text-muted-foreground" />
              <Trans>Debug panel</Trans>
              <Kbd keys={[MOD_KEY, "⇧", "D"]} className="ml-auto" />
            </button>
          )}
          <div className="my-1 h-px bg-border" />
          <button type="button" className={itemClassName} onClick={pick(() => void navigate({ to: APP_PATHS.library }))}>
            <Library className="size-3.5 text-muted-foreground" />
            <Trans>Back to the library</Trans>
          </button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
