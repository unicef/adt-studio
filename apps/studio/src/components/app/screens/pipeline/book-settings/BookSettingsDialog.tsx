import { useCallback, useState, type CSSProperties } from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { Trans, useLingui } from "@lingui/react/macro"
import { useRouter } from "@tanstack/react-router"
import { X } from "lucide-react"
import { BookCover } from "@/components/app/BookCover"
import { deriveCover } from "@/components/app/data"
import { SettingsSearchBar } from "@/components/app/screens/settings/SettingsSearchBar"
import { SETTINGS_RESULTS_ID, SettingsResultsList, settingsResultId } from "@/components/app/screens/settings/SettingsResultsList"
import { useSettingsAnchor } from "@/components/app/screens/settings/useSettingsAnchor"
import { FloatingSaveProvider, useFloatingSaveFooter } from "@/components/pipeline/components/floating-save"
import { UnsavedChangesGuard } from "@/components/pipeline/components/UnsavedChangesGuard"
import { useBook } from "@/hooks/use-books"
import { SettingsDirtyTabsProvider } from "@/hooks/use-settings-dirty-tabs"
import { SettingsRemountProvider } from "@/hooks/use-settings-remount"
import { SettingsReturnProvider } from "@/hooks/use-settings-return"
import { SettingsFooter } from "../settings/StepSettingsDialog/SettingsFooter"
import { BookSettingsBody } from "./BookSettingsBody"
import { BookSettingsNavList } from "./BookSettingsNavList"
import {
  BOOK_SETTINGS_PARAM,
  bookSettingsOpener,
  closeBookSettingsSurface,
  showBookSettingsSection,
  useOpenBookSettingsSection,
} from "./bookSettingsSurface"
import { useBookSettingsSearch } from "./useBookSettingsSearch"

/** Book settings (board card 4): one window for the whole book, over whatever step is open. */
export function BookSettingsHost({ label }: { label: string }) {
  const section = useOpenBookSettingsSection()
  const router = useRouter()
  if (!section) return null
  return (
    <FloatingSaveProvider hideBar>
      <SettingsDirtyTabsProvider>
        <SettingsReturnProvider value={() => closeBookSettingsSurface(router)}>
          <UnsavedChangesGuard overlayKey={BOOK_SETTINGS_PARAM} />
          <BookSettingsDialog label={label} section={section} />
        </SettingsReturnProvider>
      </SettingsDirtyTabsProvider>
    </FloatingSaveProvider>
  )
}

function BookSettingsDialog({ label, section }: { label: string; section: string }) {
  const { t } = useLingui()
  const router = useRouter()
  const { data: book, error } = useBook(label)
  const footer = useFloatingSaveFooter()
  const [discardNonce, setDiscardNonce] = useState(0)
  useSettingsAnchor()

  const show = useCallback((next: string, anchor?: string) => showBookSettingsSection(router, next, anchor), [router])
  const search = useBookSettingsSearch(show)
  const close = () => closeBookSettingsSurface(router)
  const cancel = () => {
    footer.discard()
    closeBookSettingsSurface(router, { force: true })
  }

  const title = book?.metadata?.title ?? book?.title ?? label
  const authors = (book?.metadata?.authors?.length ? book.metadata.authors : (book?.authors ?? [])).join(", ")

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && close()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/25 animate-in fade-in-0 duration-200 ease-out motion-reduce:animate-none dark:bg-black/50" />
        <DialogPrimitive.Content
          style={{ "--sd-accent": "var(--color-brand-600)" } as CSSProperties}
          aria-modal="true"
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            ;(event.currentTarget as HTMLElement | null)?.focus()
          }}
          onCloseAutoFocus={(event) => {
            const opener = bookSettingsOpener()
            if (!opener?.isConnected) return
            event.preventDefault()
            opener.focus()
          }}
          // Pickers inside portal their lists outside the window; never close on an outside click.
          onPointerDownOutside={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          data-settings-dialog=""
          className="fixed top-1/2 left-1/2 z-50 flex h-[min(760px,calc(100dvh-32px))] w-[min(960px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl bg-background text-foreground shadow-[0_24px_64px_rgb(0_0_0/0.22)] outline-none animate-in fade-in-0 zoom-in-[0.98] duration-200 ease-out motion-reduce:animate-none dark:ring-1 dark:ring-border"
        >
          <header className="flex h-[76px] shrink-0 items-center gap-3 border-b px-6">
            <div className="h-11 w-8 shrink-0 overflow-hidden rounded-[5px] shadow-sm">
              {book ? <BookCover title={title} author={authors} cover={deriveCover(book)} fit="cover" /> : <div className="size-full bg-muted" />}
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <DialogPrimitive.Title className="text-[18px] leading-[22px] font-semibold">
                <Trans>Book settings</Trans>
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="truncate text-[13px] leading-4 text-muted-foreground">
                <Trans>{title} · for this book only</Trans>
              </DialogPrimitive.Description>
            </div>
            <button
              type="button"
              onClick={close}
              aria-label={t`Close book settings`}
              className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X aria-hidden className="size-4" />
            </button>
          </header>

          <div className="flex min-h-0 flex-1">
            <div className="flex w-[220px] shrink-0 flex-col gap-3 overflow-y-auto border-r bg-sidebar p-3">
              <SettingsSearchBar
                inputRef={search.inputRef}
                value={search.query}
                onChange={search.setQuery}
                onKeyDown={search.handleInputKeyDown}
                placeholder={t`Search book settings…`}
                inputClassName="pr-3"
                resultsId={search.hasQuery ? SETTINGS_RESULTS_ID : undefined}
                activeResultId={search.results[search.activeIndex] ? settingsResultId(search.results[search.activeIndex].id) : undefined}
                expanded={search.hasQuery}
              />
              {search.hasQuery ? (
                <SettingsResultsList
                  results={search.results}
                  activeIndex={search.activeIndex}
                  onActiveChange={search.setActiveIndex}
                  onRun={(result) => result.onSelect()}
                  query={search.query}
                  layout="rail"
                />
              ) : (
                <BookSettingsNavList section={section} onSelect={show} />
              )}
            </div>
            <div key={section} data-settings-body="" className="min-h-0 min-w-0 flex-1 overflow-y-auto px-8 py-6 [scrollbar-gutter:stable] [scrollbar-width:thin]">
              <SettingsRemountProvider value={() => setDiscardNonce((nonce) => nonce + 1)}>
                <BookSettingsBody key={discardNonce} label={label} book={book} bookError={(error as Error | null) ?? null} section={section} />
              </SettingsRemountProvider>
            </div>
          </div>

          <SettingsFooter onCancel={cancel} saveLabel={<Trans>Save changes</Trans>} />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
