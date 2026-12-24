import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react"
import { useRouter } from "@tanstack/react-router"
import type { PreviewBridgePage, PreviewHighlightSeverity } from "@adt/types"
import { useAdtPages } from "@/hooks/use-adt-pages"
import { usePreviewBridge } from "@/hooks/use-preview-bridge"
import { normalizeAccessibilityHref } from "@/lib/accessibility-summary"
import { usePipelineState, type PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import type { Viewport } from "@/components/app/screens/pipeline/shared/types"
import { usePreviewSource, type PreviewSource } from "../usePreviewSource"
import { leavePreviewForPage, type PreviewTarget } from "./previewSurface"

export interface PreviewSession {
  source: PreviewSource
  frameSrc: string | null
  viewport: Viewport
  setViewport: (viewport: Viewport) => void
  page: PipelinePage | null
  liveSectionId: string | null
  frameRef: RefObject<HTMLIFrameElement | null>
  /** The page open in the frame, as the reader announced it. */
  bridgePage: PreviewBridgePage | null
  /** Outlines elements of the open page (an accessibility finding's). */
  highlight: (targets: string[], severity: PreviewHighlightSeverity) => void
  /** Turns the book to another of its pages. */
  goToPage: (href: string) => void
  openInBrowser: () => void
  editPage: (() => void) | null
}

let lastViewport: Viewport = "desktop"

function fileOf(href: string): string {
  return href.split("?")[0].split("#")[0].split("/").pop() ?? ""
}

export function usePreviewSession(label: string, target: PreviewTarget): PreviewSession {
  const router = useRouter()
  const source = usePreviewSource(label, target.sectionId, target.href)
  const { pages } = usePipelineState(label)
  const manifest = useAdtPages(label, { enabled: source.pkg.status === "ready" })
  const [viewport, setViewportState] = useState<Viewport>(lastViewport)
  const [startUrl, setStartUrl] = useState<string | null>(null)
  const [bridgePage, setBridgePage] = useState<PreviewBridgePage | null>(null)
  const frameRef = useRef<HTMLIFrameElement>(null)
  const liveUrl = useRef<string | null>(null)
  const shown = useRef(false)

  const frameSrc = source.src ? startUrl ?? source.src : null
  // The frame is on another origin in the desktop app, so its address can't be read: the reader says where it is.
  const { highlight, navigate: goToPage } = usePreviewBridge(
    frameRef,
    frameSrc ?? "",
    useCallback(
      (opened: PreviewBridgePage) => {
        if (frameSrc) liveUrl.current = new URL(fileOf(opened.href), new URL(frameSrc, window.location.href)).href
        setBridgePage({ ...opened, href: normalizeAccessibilityHref(opened.href) })
      },
      [frameSrc],
    ),
  )

  useEffect(() => {
    if (!source.src) return
    const file = liveUrl.current ? fileOf(liveUrl.current) : ""
    if (shown.current && file) {
      setStartUrl(source.src.replace(/[^/]*$/, file))
      return
    }
    shown.current = true
    setStartUrl(null)
    setBridgePage(null)
    liveUrl.current = null
  }, [source.src])

  const file = bridgePage ? fileOf(bridgePage.href) : null
  const liveSection = file ? (manifest.data?.find((candidate) => candidate.href === file)?.section_id ?? null) : null

  const sectionId =
    liveSection ??
    target.sectionId ??
    (target.href ? manifest.data?.find((entry) => entry.href === target.href)?.section_id ?? null : null)

  const page = useMemo(
    () => (sectionId ? pages.find((candidate) => candidate.sections.some((section) => section.sectionId === sectionId)) ?? null : null),
    [pages, sectionId],
  )

  const setViewport = (next: Viewport) => {
    setStartUrl(liveUrl.current)
    lastViewport = next
    setViewportState(next)
  }

  const openInBrowser = () => {
    const url = liveUrl.current ?? source.src
    if (!url) return
    window.open(url, "_blank", "noopener")
  }

  const editPage = page ? () => leavePreviewForPage(router, label, page.pageId) : null

  return {
    source,
    frameSrc,
    viewport,
    setViewport,
    page,
    liveSectionId: liveSection,
    frameRef,
    bridgePage,
    highlight,
    goToPage,
    openInBrowser,
    editPage,
  }
}
