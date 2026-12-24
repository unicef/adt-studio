import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { PUBLISH_AUTHOR_DEFAULT_NAME } from "@adt/types"
import { buildThreads, type FeedbackThread } from "@/components/publication-feedback/lib/threads"
import { useHeldResolve } from "@/components/pipeline/stages/publish/dashboard/use-held-resolve"
import { placePins, type PlacedPin, type UnplacedPin } from "@/components/pipeline/stages/storyboard/components/feedback/storyboard-pins"
import { useBookComments, type BookComments } from "@/components/pipeline/stages/storyboard/components/feedback/use-book-comments"
import { REQUEST_TTL_MS, useCommentsMode } from "@/components/pipeline/stages/storyboard/components/feedback/use-comments-mode"
import { useBookPublication } from "@/hooks/use-book-publication"
import { publicationCommentsKey, useAuthorIdentity, usePublicationComments, useReplyToThread, useResolveThread } from "@/hooks/use-publication-feedback"
import { useRightPanelOpen } from "@/components/app/screens/pipeline/shared/panelFit"
import { setRightPanelTab, useRightPanelTab } from "@/components/app/screens/pipeline/shared/rightPanelTab"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { useCanvasEditing } from "../editing/CanvasEditing"

/** The page reflows on its own (fonts, pictures, zoom, edits) and nothing says so: the pins are measured again this often. */
const REMEASURE_MS = 400
/** How long a loaded page gets to settle before a place that isn't found is called gone. */
const SETTLE_MS = 900
const SETTLE_LIMIT_MS = 3000

/** `notShown`: the section isn't drawn by the editor (a step-by-step activity, a page not built), so its places can't be looked up. */
/** `scale`: how much the device frame shrinks the page the pin is on. */
export type PagePin = ((PlacedPin & { scale: number }) | (Omit<UnplacedPin, "reason"> & { reason: UnplacedPin["reason"] | "notShown" })) & { sectionIndex: number }
export type PlacedPagePin = PlacedPin & { scale: number; sectionIndex: number }

export function isPlacedPin(pin: PagePin): pin is PlacedPagePin {
  return "x" in pin
}

export interface PageWithComments {
  pageId: string
  pageNumber: number
  waiting: number
}

/** The book's pages that have comments waiting, in the order the book reads. */
export function commentedPages(ordered: BookComments["ordered"]): PageWithComments[] {
  const pages = new Map<string, PageWithComments>()
  for (const { pageId, pageNumber, waiting } of ordered) {
    const page = pages.get(pageId)
    if (page) page.waiting += waiting
    else pages.set(pageId, { pageId, pageNumber, waiting })
  }
  return [...pages.values()]
}

/** The next page with comments after this one, wrapping round; `null` when no other page has any. */
export function nextCommentedPage(commented: readonly PageWithComments[], pageIds: readonly string[], pageId: string | null): PageWithComments | null {
  const others = commented.filter((page) => page.pageId !== pageId)
  const at = pageId ? pageIds.indexOf(pageId) : -1
  return others.find((page) => pageIds.indexOf(page.pageId) > at) ?? others[0] ?? null
}

export interface PageCommentsValue {
  /** The book has been shared: only then can there be comments. */
  published: boolean
  /** The Comments tab is picked: the pins are on the page. */
  on: boolean
  open: () => void
  loading: boolean
  failed: boolean
  /** Waiting in the whole book. */
  total: number
  commented: PageWithComments[]
  next: PageWithComments | null
  goToPage: (pageId: string) => void
  /** This page's comments, as the page reads; the ones without a pin come last. */
  pins: PagePin[]
  waiting: number
  selected: PagePin | null
  index: number
  select: (threadId: string | null) => void
  step: (by: number) => void
  reply: (thread: FeedbackThread, body: string) => Promise<void>
  /** Replies being written, by comment: they stay while another comment, or the list, is open. */
  drafts: Map<string, string>
  held: ReturnType<typeof useHeldResolve>
  reopen: (threadId: string) => void
}

const PageCommentsContext = createContext<PageCommentsValue | null>(null)

/** Null outside the Storyboard canvas. */
export function usePageComments(): PageCommentsValue | null {
  return useContext(PageCommentsContext)
}

interface Settling {
  document: Document | null
  since: number
  loaded: number | null
}

type Layout = { key: string; pins: PagePin[] }
const NO_LAYOUT: Layout = { key: "", pins: [] }

const round = (value: number) => Math.round(value * 2) / 2

/** What a new measure has to differ in to be drawn again. */
function layoutKey(pins: readonly PagePin[]): string {
  return JSON.stringify(
    pins.map((pin) => [
      pin.thread.root.id,
      ...(isPlacedPin(pin) ? [pin.scale, round(pin.x), round(pin.y), ...Object.values(pin.box).map(round), pin.quote] : [pin.reason]),
    ]),
  )
}

export function PageCommentsProvider({
  label,
  page,
  pages,
  onOpenPage,
  children,
}: {
  label: string
  page: PipelinePage | null
  pages: readonly PipelinePage[]
  onOpenPage: (pageId: string) => void
  children: ReactNode
}) {
  const { frame } = useCanvasEditing()
  const queryClient = useQueryClient()
  const book = useBookComments(label)
  const { published, locations } = book
  const status = useBookPublication(label)
  const comments = usePublicationComments(label, published)
  const identity = useAuthorIdentity(PUBLISH_AUTHOR_DEFAULT_NAME)
  const { mutateAsync: sendReply } = useReplyToThread(label, identity.authorName)
  const { mutateAsync: sendResolve } = useResolveThread(label, identity.authorName)
  const liveVersion = status.data?.publication?.current_version ?? null

  // ── on: the Comments tab, remembered for the session like develop's switch ──
  const [tab] = useRightPanelTab()
  const [panelOpen, setPanelOpen] = useRightPanelOpen()
  const { on: remembered, setOn: remember, request, consume } = useCommentsMode(label)
  const on = published && tab === "comments"
  const wasOn = useRef(remembered)
  useEffect(() => {
    if (published && wasOn.current) setRightPanelTab("comments")
  }, [published])
  const lastTab = useRef(tab)
  useEffect(() => {
    if (lastTab.current === tab) return
    lastTab.current = tab
    remember(tab === "comments")
  }, [tab, remember])
  const open = useCallback(() => {
    setRightPanelTab("comments")
    if (!panelOpen) setPanelOpen(true)
  }, [panelOpen, setPanelOpen])

  // ── this page's threads ──
  const pageId = page?.pageId ?? null
  const [picked, setPicked] = useState<{ pageId: string; threadId: string } | null>(null)
  const selectedId = picked && picked.pageId === pageId ? picked.threadId : null
  const sectionKey = (page?.sections ?? []).map((section) => `${section.sectionIndex}:${section.sectionId}`).join("|")
  const threads = useMemo(() => {
    const all = buildThreads(comments.data?.comments ?? []).filter((thread) => thread.root.deleted_at === null)
    return (page?.sections ?? [])
      .filter((section) => locations.has(section.sectionId))
      .map((section) => ({
        sectionIndex: section.sectionIndex,
        threads: all.filter((thread) => thread.pageSectionId === section.sectionId && (!thread.resolved || thread.root.id === selectedId)),
      }))
      .filter((section) => section.threads.length > 0)
    // The sections by what identifies them, not by the page object.
  }, [comments.data, sectionKey, selectedId, locations])
  const waiting = threads.reduce((sum, section) => sum + section.threads.filter((thread) => !thread.resolved).length, 0)

  // ── where they are on the page ──
  const settling = useRef(new Map<number, Settling>())
  useLayoutEffect(() => settling.current.clear(), [pageId])
  const measure = useCallback((): Layout => {
    const now = Date.now()
    const placed: PagePin[] = []
    const unplaced: PagePin[] = []
    for (const { sectionIndex, threads: here } of threads) {
      const handle = frame(sectionIndex)
      const doc = handle?.getDocument() ?? null
      let settle = settling.current.get(sectionIndex)
      if (!settle || settle.document !== doc) settling.current.set(sectionIndex, (settle = { document: doc, since: now, loaded: null }))
      if (settle.loaded === null && doc?.readyState === "complete") settle.loaded = now
      const settled = (settle.loaded !== null && now - settle.loaded >= SETTLE_MS) || now - settle.since >= SETTLE_LIMIT_MS
      const section = document.querySelector<HTMLElement>(`[data-canvas-section="${sectionIndex}"]`)
      const sectionRect = section?.getBoundingClientRect() ?? null
      const scale = section && section.offsetWidth > 0 && sectionRect ? round((sectionRect.width / section.offsetWidth) * 100) / 100 : 1
      const result = placePins(here, {
        doc,
        iframeRect: handle?.getIframeRect() ?? null,
        containerRect: sectionRect,
        liveVersion,
      })
      placed.push(...result.placed.sort((a, b) => a.y - b.y || a.x - b.x).map((pin) => ({ ...pin, scale, sectionIndex })))
      for (const pin of result.unplaced) {
        if (pin.reason === "unresolvable" && !settled) unplaced.push({ ...pin, reason: "measuring", sectionIndex })
        // eslint-disable-next-line lingui/no-unlocalized-strings -- a key, not UI text
        else if (pin.reason === "measuring" && settled) unplaced.push({ ...pin, reason: "notShown", sectionIndex })
        else unplaced.push({ ...pin, sectionIndex })
      }
    }
    const pins = [...placed, ...unplaced]
    return { key: layoutKey(pins), pins }
  }, [threads, frame, liveVersion])

  const [layout, setLayout] = useState<Layout>(NO_LAYOUT)
  // Before the page is painted: another page would show the comments of the one before for a moment.
  useLayoutEffect(() => {
    if (!on || threads.length === 0) {
      setLayout(NO_LAYOUT)
      return
    }
    // The threads themselves changed (a reply came in): drawn again even where nothing moved.
    setLayout(measure())
    const timer = window.setInterval(() => {
      if (document.hidden) return
      setLayout((current) => {
        const next = measure()
        return next.key === current.key ? current : next
      })
    }, REMEASURE_MS)
    return () => window.clearInterval(timer)
  }, [on, threads, measure])
  const { pins } = layout

  const select = useCallback(
    (threadId: string | null) => {
      setPicked(threadId && pageId ? { pageId, threadId } : null)
      if (threadId) open()
    },
    [pageId, open],
  )
  // A comment asked for from another screen (Sharing's "Fix in Storyboard"), once its page is here.
  const asked = published && request !== null && (page?.sections ?? []).some((section) => section.sectionId === request.sectionId) ? request : null
  useEffect(() => {
    if (!asked) return
    if (Date.now() - asked.at <= REQUEST_TTL_MS) select(asked.threadId)
    consume()
  }, [asked, select, consume])
  const index = pins.findIndex((pin) => pin.thread.root.id === selectedId)
  const step = useCallback(
    (by: number) => {
      if (pins.length > 0) select(pins[(Math.max(0, index) + by + pins.length) % pins.length].thread.root.id)
    },
    [pins, index, select],
  )

  // ── answering ──
  const resolve = useCallback(
    async (id: string, resolved: boolean) => {
      await sendResolve({ id, resolved })
      await queryClient.invalidateQueries({ queryKey: publicationCommentsKey(label) })
    },
    [label, queryClient, sendResolve],
  )
  const held = useHeldResolve(resolve)
  const [drafts] = useState(() => new Map<string, string>())
  const reopen = useCallback((id: string) => void resolve(id, false).catch(() => undefined), [resolve])
  const reply = useCallback(
    async (thread: FeedbackThread, body: string) => {
      await sendReply({ parentId: thread.root.id, pageSectionId: thread.pageSectionId, body })
    },
    [sendReply],
  )

  const commented = useMemo(() => commentedPages(book.ordered), [book.ordered])
  const next = useMemo(() => nextCommentedPage(commented, pages.map((item) => item.pageId), pageId), [commented, pages, pageId])
  const goRef = useRef(onOpenPage)
  goRef.current = onOpenPage
  const goToPage = useCallback((id: string) => goRef.current(id), [])

  const loading = published && comments.isPending
  const failed = comments.isError && comments.data === undefined
  const value = useMemo<PageCommentsValue>(
    () => ({ published, on, open, loading, failed, total: book.total, commented, next, goToPage, pins, waiting, selected: pins[index] ?? null, index, select, step, reply, drafts, held, reopen }),
    // `held` is a new object at every render; what it says is in its sets.
    [published, on, open, loading, failed, book.total, commented, next, goToPage, pins, waiting, index, select, step, reply, drafts, held.held, held.failed, reopen],
  )
  return <PageCommentsContext.Provider value={value}>{children}</PageCommentsContext.Provider>
}
