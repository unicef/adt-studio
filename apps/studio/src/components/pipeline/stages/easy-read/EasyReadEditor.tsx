import { OutputReview } from "../../components/OutputReview"
import { EditorBusyBoundary, useVersionRestoreBusy } from "../../components/version-restore"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { FileText, RotateCcw, Search, Sparkles, X } from "lucide-react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useLingui } from "@lingui/react/macro"
import { api } from "@/api/client"
import type { EasyReadEntry, EasyReadSectionBlock } from "@/api/client"
import { VersionPicker } from "../../components/VersionPicker"
import { reportedBySurface } from "../../components/floating-save"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useStepHeader } from "../../components/StepViewRouter"
import { StageEmptyState } from "../../components/StageEmptyState"
import { PageJumper, type PageJumperEntry } from "./components/PageJumper"
import { PageCover } from "./components/PageCover"
import { PageLightbox } from "../../components/PageLightbox"

const TOOLBAR_OFFSET = 80

export function EasyReadEditor({
  bookLabel,
  selectedPageId,
  onSelectPage,
  isRunning,
  hasStructuredTextProvider,
  onRegenerate,
}: {
  bookLabel: string
  selectedPageId?: string
  onSelectPage?: (pageId: string | null) => void
  isRunning: boolean
  hasStructuredTextProvider: boolean
  onRegenerate: () => void
}) {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const { setExtra } = useStepHeader()
  const { data } = useQuery({
    queryKey: ["books", bookLabel, "easy-read"],
    queryFn: () => api.getEasyRead(bookLabel),
    enabled: !!bookLabel,
  })
  const { restoring, restoringRef, onRestoringChange } = useVersionRestoreBusy(bookLabel)
  const [draftBlocks, setDraftBlocksState] = useState<EasyReadSectionBlock[] | null>(null)
  const draftBlocksRef = useRef<EasyReadSectionBlock[] | null>(null)
  const setDraftBlocks = useCallback((next: EasyReadSectionBlock[] | null) => {
    if (restoringRef.current) return
    draftBlocksRef.current = next
    setDraftBlocksState(next)
  }, [])
  const savingRef = useRef(false)
  const [navigationError, setNavigationError] = useState<string | null>(null)
  const baseline = useRef({ baseVersion: 0, sourceSignature: "" })
  const [searchQuery, setSearchQuery] = useState("")
  const blocks = draftBlocks ?? data?.blocks ?? []
  const dirty = draftBlocks !== null
  const sharedSections = useMemo(() => {
    const owners = new Map<string, Set<string>>()
    for (const block of blocks) for (const entry of block.entries) {
      const sections = owners.get(entry.easyReadId) ?? new Set<string>()
      sections.add(JSON.stringify([block.pageId, block.sectionId]))
      owners.set(entry.easyReadId, sections)
    }
    return owners
  }, [blocks])
  const savedTexts = useMemo(
    () => new Map((data?.blocks ?? []).flatMap((block) => block.entries.map((entry) => [entry.easyReadId, entry.text] as const))),
    [data?.blocks],
  )

  const pageScopedBlocks = useMemo(
    () => (selectedPageId ? blocks.filter((block) => block.pageId === selectedPageId) : blocks),
    [blocks, selectedPageId],
  )

  const filteredBlocks = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    if (!query) return pageScopedBlocks
    return pageScopedBlocks.filter((block) => {
      if (block.sectionType.toLowerCase().includes(query)) return true
      return block.entries.some(
        (entry) =>
          entry.originalText.toLowerCase().includes(query) ||
          entry.text.toLowerCase().includes(query),
      )
    })
  }, [pageScopedBlocks, searchQuery])

  const filtersActive = searchQuery.trim().length > 0
  const clearFilters = () => setSearchQuery("")

  const pageGroups = useMemo(() => {
    const groups: { pageId: string; pageNumber: number; blocks: EasyReadSectionBlock[] }[] = []
    const indexByPage = new Map<string, number>()
    for (const block of filteredBlocks) {
      let gi = indexByPage.get(block.pageId)
      if (gi === undefined) {
        gi = groups.length
        indexByPage.set(block.pageId, gi)
        groups.push({ pageId: block.pageId, pageNumber: block.pageNumber, blocks: [] })
      }
      groups[gi].blocks.push(block)
    }
    return groups
  }, [filteredBlocks])

  const pageEntries = useMemo<PageJumperEntry[]>(
    () =>
      pageGroups.map((group) => ({
        pageId: group.pageId,
        pageNumber: group.pageNumber,
        preview: group.blocks[0]?.entries[0]?.text || group.blocks[0]?.entries[0]?.originalText || "",
      })),
    [pageGroups],
  )

  // Scroll-spy: track which page's blocks are at the top so the jumper can
  // highlight the active page (same approach as Captions).
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const [activePageId, setActivePageId] = useState<string | null>(null)
  const [lightboxPageId, setLightboxPageId] = useState<string | null>(null)

  useEffect(() => {
    const root = scrollContainerRef.current
    if (!root || filteredBlocks.length === 0) return
    let frame = 0
    const computeActive = () => {
      frame = 0
      const cards = root.querySelectorAll<HTMLElement>("[data-page-id]")
      if (cards.length === 0) return
      const rootTop = root.getBoundingClientRect().top
      let current = cards[0].dataset.pageId ?? null
      for (const card of cards) {
        if (card.getBoundingClientRect().top - rootTop <= TOOLBAR_OFFSET) {
          current = card.dataset.pageId ?? current
        } else {
          break
        }
      }
      if (current) setActivePageId(current)
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(computeActive)
    }
    root.addEventListener("scroll", onScroll, { passive: true })
    computeActive()
    return () => {
      root.removeEventListener("scroll", onScroll)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [filteredBlocks])

  const handleJumpToPage = useCallback((pageId: string) => {
    const root = scrollContainerRef.current
    if (!root) return
    const card = root.querySelector<HTMLElement>(`[data-page-id="${CSS.escape(pageId)}"]`)
    if (card) card.scrollIntoView({ behavior: "smooth", block: "start" })
  }, [])

  // Incoming versions must not discard an unsaved editor draft.

  const invalidateEasyReadDependents = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "outputs"] }),
      queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "easy-read"] }),
      queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "text-catalog"] }),
      queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "tts"] }),
      queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "step-status"] }),
      queryClient.invalidateQueries({ queryKey: ["package-adt-status", bookLabel] }),
      queryClient.invalidateQueries({ queryKey: ["debug", "accessibility", bookLabel] }),
      queryClient.invalidateQueries({ queryKey: ["debug", "versions", bookLabel, "accessibility-assessment", "book"] }),
    ])
  }

  const saveMutation = useMutation({
    mutationFn: async (nextBlocks: EasyReadSectionBlock[]) =>
      api.updateEasyRead(bookLabel, {
        blocks: nextBlocks,
        ...baseline.current,
        generatedAt: data?.generatedAt ?? new Date().toISOString(),
      }),
    onSuccess: async (result, submittedBlocks) => {
      // Only acknowledge the submitted snapshot. A user may keep typing while
      // the request is pending; its successor draft still needs to be saved.
      // Advance to our own response, never to a later concurrent writer's row.
      baseline.current = { ...baseline.current, baseVersion: result.version }
      if (draftBlocksRef.current === submittedBlocks) setDraftBlocks(null)
      await invalidateEasyReadDependents()
    },
  })

  const mutationError = navigationError ?? getErrorMessage(saveMutation.error)

  const saveBlocks = async (forNavigation = false) => {
    if (savingRef.current || restoringRef.current) {
      if (forNavigation) {
        const message = t`A save is still in progress. Wait for it to finish before leaving.`
        setNavigationError(message)
        throw new Error(message)
      }
      return
    }
    savingRef.current = true
    setNavigationError(null)
    try {
      await saveMutation.mutateAsync(draftBlocksRef.current ?? blocks)
      setNavigationError(null)
    }
    finally { savingRef.current = false }
    if (forNavigation && draftBlocksRef.current) {
      const message = t`Newer edits are still unsaved. Save them before leaving.`
      setNavigationError(message)
      throw new Error(message)
    }
  }

  const updateEntry = (
    _blockKey: { pageId: string; sectionId: string; sectionIndex: number },
    easyReadId: string,
    text: string,
  ) => {
    if (!draftBlocks) baseline.current = { baseVersion: data?.version ?? 0, sourceSignature: data?.sourceSignature ?? "" }
    const base = draftBlocks ?? data?.blocks ?? []
    setDraftBlocks(base.map((block) => {
      return {
        ...block,
        entries: block.entries.map((entry) =>
          entry.easyReadId === easyReadId ? { ...entry, text } : entry
        ),
      }
    }))
  }

  // Header controls live in the colored step header (same pattern as Glossary /
  // Quizzes). Refs keep the handlers fresh without re-running the effect on
  // every render.
  const actions = useRef({
    save: async () => {},
    saveStay: async () => {},
    discard: () => {},
    preview: (_data: unknown) => {},
    regenerate: () => {},
  })
  actions.current = {
    // The navigation guard awaits this callback. Propagate rejection so a
    // failed save keeps the editor (and its draft) on screen.
    save: () => saveBlocks(),
    saveStay: () => saveBlocks(true),
    discard: () => setDraftBlocks(null),
    preview: (versionData: unknown) => {
      const next = (versionData as { blocks?: EasyReadSectionBlock[] })?.blocks
      if (next) { baseline.current = { baseVersion: data?.version ?? 0, sourceSignature: data?.sourceSignature ?? "" }; setDraftBlocks(next) }
    },
    regenerate: onRegenerate,
  }

  const currentVersion = data?.version ?? null
  const saving = saveMutation.isPending || restoring
  const regenerateDisabled = !hasStructuredTextProvider || isRunning || dirty

  useEffect(() => {
    setExtra(
      <div className="ml-auto flex items-center gap-1.5">
        {!dirty && !saving && (
          <button
            type="button"
            onClick={() => actions.current.regenerate()}
            disabled={regenerateDisabled}
            title={t`Regenerate Easy Read`}
            className="flex items-center gap-1 rounded bg-white/20 px-2 py-0.5 text-[10px] font-medium text-white transition-colors hover:bg-white/30 disabled:cursor-default disabled:opacity-50 cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" />
            {t`Regenerate`}
          </button>
        )}
        <VersionPicker
          step="easy-read"
          itemId="book"
          currentVersion={currentVersion}
          saving={saving}
          dirty={dirty}
          bookLabel={bookLabel}
          onRestoringChange={onRestoringChange}
          onRestored={() => actions.current.discard()}
          // A failed save is already shown inline as the mutation error.
          onSave={() => reportedBySurface(actions.current.save())}
          onSaveStay={() => actions.current.saveStay()}
          onDiscard={() => actions.current.discard()}
          diff={{
            items: (d) => (d as { blocks?: EasyReadSectionBlock[] } | null)?.blocks?.flatMap((bl) => bl.entries) ?? [],
            keyOf: (e) => (e as EasyReadEntry).easyReadId,
            isEqual: (a, b) => {
              const x = a as EasyReadEntry
              const y = b as EasyReadEntry
              return x.text === y.text && x.originalText === y.originalText
            },
            diffText: (e) => (e as EasyReadEntry).text ?? "",
            searchText: (e) => {
              const x = e as EasyReadEntry
              return `${x.originalText ?? ""} ${x.text ?? ""}`
            },
            searchPlaceholder: t`Search original or Easy Read text…`,
            renderItem: (it, ctx) => {
              const e = it as EasyReadEntry
              const m = /^pg0*(\d+)/.exec(e.pageId ?? "")
              const pageRef = m ? t`p${m[1]}` : null
              return (
                <span className="flex min-w-0 flex-col gap-0.5">
                  {pageRef ? (
                    <span className="text-[9px] font-semibold uppercase tracking-wide text-muted-foreground tabular-nums">
                      {pageRef}
                    </span>
                  ) : null}
                  {e.originalText && e.originalText !== e.text ? (
                    <span className="line-clamp-2 text-[11px] text-muted-foreground">{e.originalText}</span>
                  ) : null}
                  {ctx?.diff ? (
                    <span className="text-foreground">{ctx.diff}</span>
                  ) : e.text ? (
                    <span className="text-foreground">{e.text}</span>
                  ) : null}
                </span>
              )
            },
          }}
        />
      </div>,
    )
    return () => setExtra(null)
  }, [setExtra, t, saving, dirty, currentVersion, regenerateDisabled, bookLabel])

  if (selectedPageId && pageScopedBlocks.length === 0) {
    return (
      <StageEmptyState
        icon={FileText}
        color="fuchsia"
        title={t`No Easy Read for this page`}
        subtitle={t`This page has no simplified text blocks`}
        cta={
          onSelectPage ? (
            <button
              type="button"
              onClick={() => onSelectPage(null)}
              className="text-xs font-medium text-fuchsia-600 transition-colors hover:text-fuchsia-700 hover:underline cursor-pointer"
            >
              {t`Show all pages`}
            </button>
          ) : undefined
        }
      />
    )
  }

  return (
    <EditorBusyBoundary busy={restoring}>
    <div ref={scrollContainerRef} className="flex flex-1 flex-col overflow-y-auto">
      <EasyReadHintBanner />

      <div className="sticky top-0 z-20 flex items-center gap-3 border-b border-border/60 bg-background/95 px-4 py-2.5 backdrop-blur-md">
        <div className="relative max-w-md flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground/70" />
          <input
            type="text"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder={t`Search original or Easy Read text…`}
            className="h-8 w-full rounded-md border border-border/70 bg-background pl-8 pr-8 text-[12px] transition-colors placeholder:text-muted-foreground/60 focus:border-fuchsia-400 focus:outline-none focus:ring-2 focus:ring-fuchsia-200"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label={t`Clear search`}
              className="absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        <div className="ml-auto flex items-center gap-2">
          {!selectedPageId && pageEntries.length > 1 && (
            <PageJumper
              pages={pageEntries}
              activePageId={activePageId}
              onJump={handleJumpToPage}
            />
          )}
          {selectedPageId && onSelectPage && (
            <button
              type="button"
              onClick={() => onSelectPage(null)}
              className="text-[12px] font-medium text-fuchsia-600 transition-colors hover:text-fuchsia-700 hover:underline cursor-pointer"
            >
              {t`Show all pages`}
            </button>
          )}
        </div>
      </div>

      {mutationError && (
        <div className="mx-4 mt-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
          {mutationError}
        </div>
      )}

      {filteredBlocks.length === 0 ? (
        <div className="flex flex-1 flex-col py-12">
          <StageEmptyState
            icon={Search}
            color="fuchsia"
            title={t`No matching blocks`}
            subtitle={t`Try a different search or filter`}
            cta={
              filtersActive ? (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="text-xs font-medium text-fuchsia-600 transition-colors hover:text-fuchsia-700 hover:underline cursor-pointer"
                >
                  {t`Clear filters`}
                </button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="flex flex-col gap-5 px-4 pb-12 pt-4">
          {pageGroups.map((group) => (
            <section
              key={group.pageId}
              data-page-id={group.pageId}
              className="scroll-mt-20 overflow-hidden rounded-xl border border-border/70 bg-card"
            >
              <div className="flex items-center gap-3 border-b border-border/60 bg-muted/20 px-3.5 py-2.5">
                <PageCover
                  bookLabel={bookLabel}
                  pageId={group.pageId}
                  onClick={() => setLightboxPageId(group.pageId)}
                />
                <div className="flex min-w-0 flex-col">
                  <span className="text-[15px] font-semibold leading-tight text-foreground">
                    {t`Page ${String(group.pageNumber)}`}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    {group.blocks.length === 1
                      ? t`1 section`
                      : t`${String(group.blocks.length)} sections`}
                  </span>
                </div>
              </div>

              <div className="divide-y divide-border/60">
                {group.blocks.map((block) => (
                  <div
                    key={`${block.sectionId}:${block.sectionIndex}`}
                    className="p-3.5"
                  >
                    <div className="mb-3 flex items-center gap-2">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span
                            className="inline-flex h-5 w-5 shrink-0 items-center justify-center"
                            aria-label={t`Generated by AI`}
                          >
                            <Sparkles className="h-3.5 w-3.5 text-fuchsia-600" aria-hidden />
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>{t`Generated by AI`}</TooltipContent>
                      </Tooltip>
                      <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                        {t`Section ${String(block.sectionIndex + 1)}`}
                      </span>
                      <span className="ml-auto rounded bg-muted px-1.5 py-0.5 text-[10px] capitalize text-muted-foreground">
                        {block.sectionType.replace(/_/g, " ")}
                      </span>
                    </div>

                    <div className="flex flex-col gap-3">
                      {block.entries.map((entry) => {
                        const unchanged = entry.text.trim() === entry.originalText.trim()
                        return (
                          <div key={entry.easyReadId} className="grid gap-3 md:grid-cols-2">
                            <div className="flex flex-col gap-1">
                              <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground/60">
                                {t`Original`}
                              </p>
                              <div className="rounded-md border border-border/50 bg-muted/30 p-2.5 text-[13px] leading-relaxed text-muted-foreground">
                                {entry.originalText}
                              </div>
                            </div>
                            <div className="flex flex-col gap-1">
                              <div className="flex items-center gap-1.5">
                                <p
                                  className={`text-[10px] font-medium uppercase tracking-wider transition-colors duration-150 ${
                                    unchanged ? "text-muted-foreground/50" : "text-fuchsia-600"
                                  }`}
                                >
                                  {t`Easy Read`}
                                </p>
                                {/* Same compact pill as Language: details and regenerate live in its popover. */}
                                <OutputReview bookLabel={bookLabel} id={entry.easyReadId} kinds={["easy-read"]} dirty={dirty}
                                  edited={dirty && entry.text !== (savedTexts.get(entry.easyReadId) ?? "")} compact />
                              </div>
                              {(sharedSections.get(entry.easyReadId)?.size ?? 0) > 1 && <p className="text-xs text-muted-foreground">{t`This Easy Read text is shared across sections. Saving it updates every referring section, including sections outside the current filter.`}</p>}
                              <AutoTextarea
                                value={entry.text}
                                onChange={(value) => updateEntry(block, entry.easyReadId, value)}
                                disabled={isRunning || restoring}
                                muted={unchanged}
                                ariaLabel={t`Easy Read text`}
                              />
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      <PageLightbox
        bookLabel={bookLabel}
        pageId={lightboxPageId}
        open={lightboxPageId != null}
        onOpenChange={(open) => {
          if (!open) setLightboxPageId(null)
        }}
      />
    </div>
    </EditorBusyBoundary>
  )
}


/** Textarea that grows to fit its content, with the inline-edit affordance used
 * across the gallery: dashed resting border, fuchsia focus ring. */
function AutoTextarea({
  value,
  onChange,
  disabled,
  muted,
  ariaLabel,
}: {
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  muted?: boolean
  ariaLabel?: string
}) {
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${el.scrollHeight + 2}px`
  }, [value])

  return (
    <textarea
      ref={ref}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      aria-label={ariaLabel}
      rows={1}
      className={`w-full resize-none overflow-hidden rounded-md border border-dashed border-border/60 bg-background/40 p-2.5 text-[13px] leading-relaxed text-foreground transition-all duration-150 hover:border-fuchsia-300 hover:bg-fuchsia-50/40 focus:border-solid focus:border-fuchsia-400 focus:bg-background focus:outline-none focus:ring-2 focus:ring-fuchsia-200 disabled:opacity-60 ${
        muted ? "opacity-55 hover:opacity-100 focus:opacity-100" : ""
      }`}
    />
  )
}

function EasyReadHintBanner() {
  const { t } = useLingui()
  return (
    <div className="mx-4 mt-3 flex items-start gap-3 rounded-lg border border-fuchsia-200/70 bg-fuchsia-50/60 px-4 py-3">
      <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-fuchsia-100 text-fuchsia-700">
        <Sparkles className="h-3.5 w-3.5" />
      </span>
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-[13px] font-semibold text-fuchsia-900">
          {t`How Easy Read works`}
        </span>
        <p className="text-[12px] leading-relaxed text-fuchsia-800/80">
          {t`Each block was simplified by AI. Edit any Easy Read text to refine it against the original, then Save. Changes are stored as a new version, so you can always roll back or regenerate.`}
        </p>
      </div>
    </div>
  )
}

function getErrorMessage(error: unknown): string | null {
  if (error instanceof Error) return error.message
  if (typeof error === "string") return error
  return null
}
