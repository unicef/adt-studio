import { useStoryboardMergeConsent } from "@/hooks/use-storyboard-merge-consent"
import type { StoryboardConsent } from "@adt/types"
import { useStoryboardProtection } from "@/hooks/use-storyboard-protection"
import { useStoryboardPreviewReady } from "../../../components/storyboard-thumbnails"
import { rebaseDraft } from "@/lib/rebase-draft"
import { applyStoryboardSave, useStoryboardSaveReceipt } from "./use-storyboard-save-receipt"
import { isImageId, type StoryboardSaveResult } from "@adt/types"
import { sectioningSaveFromRendering } from "../lib/back-propagate-text"
import { canUseSourceTextMirror, isTextOnlySectionChange, useSourceTextMirrorIntent, type SourceTextMirrorIntent } from "./source-text-mirror-intent"
import { EditorBusyBoundary, useVersionRestoreBusy } from "../../../components/version-restore"
import { useState, useEffect, useRef, useCallback, useMemo, type ReactNode, type SetStateAction } from "react"
import { createPortal } from "react-dom"
import {
  AlertTriangle,
  Boxes,
  Check,
  Code,
  Eye,
  EyeOff,
  GripHorizontal,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Loader2,
  MessageSquare,
  Palette,
  PanelRightClose,
  PanelRightOpen,
  PenLine,
  Play,
  RotateCcw,
  Sparkles,
  Type,
  X,
} from "lucide-react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { api, ApiError, BASE_URL } from "@/api/client"
import { sectioningErrorMessage } from "@/lib/sectioning-error"
import type { PageDetail } from "@/api/client"
import { VersionPicker } from "@/components/pipeline/components/VersionPicker"
import { ReadyOnMount } from "@/components/pipeline/components/LazyThumb"
import type {
  ContentNodeData,
  PageSectioningOutput,
  PageSectioningSection,
} from "@adt/types"
import {
  addImageLeaf,
  collectLeafNodes,
  collectPrunedLeafIds,
  deleteNode,
  editLeafText,
  findNode,
  findNodePath,
  replaceNodeId,
  setLeafRole,
  toggleNodePruned,
} from "@adt/types"
import {
  useApiKey,
  useBookAgentAvailability,
  useBookStructuredTextAvailability,
} from "@/hooks/use-api-key"
import { useActiveConfig } from "@/hooks/use-debug"
import { usePage } from "@/hooks/use-pages"
import { useBookTasks } from "@/hooks/use-book-tasks"
import { useBookRun } from "@/hooks/use-book-run"
import { invalidateStoryboardDependents } from "@/hooks/use-page-mutations"
import { useStepHeader } from "../../../components/StepViewRouter"
import { LoadingState } from "../../../components/LoadingState"
import { StageEmptyState } from "../../../components/StageEmptyState"
import {
  useFloatingSave,
  useFloatingSaveDirtyEntries,
  PendingChip,
} from "../../../components/floating-save"
import {
  BookPreviewFrame,
  type BookPreviewFrameHandle,
  type ComputedTypographyStyles,
} from "./BookPreviewFrame"
import { SectionEditPanel } from "./SectionEditPanel"
import { FixedLayoutContentPanel } from "./FixedLayoutContentPanel"
import { writeCustomAnswerToHtml } from "../lib/activity-answer-labels"
import { updateOrderingAnswer } from "../lib/ordering-answers"
import { detectChangedStoryboardViewports } from "../lib/storyboard-viewport-changes"
import { StorySectionBanner } from "./StorySectionBanner"
import { EditableActivityPanel } from "./EditableActivityPanel"
import { ClassicActivityPanel } from "./ClassicActivityPanel"
import { sameAnchor, type ActivityAnchor } from "./activity-link"
import { cn, scrollBehavior } from "@/lib/utils"
import {
  StoryboardFeedbackOverlay,
  useSectionFeedbackCount,
} from "./feedback/StoryboardFeedbackOverlay"
import { REQUEST_TTL_MS, useCommentsMode } from "./feedback/use-comments-mode"
import { StepperActivityPreview } from "./StepperActivityPreview"
import {
  useActivityStructure,
  useConvertEditableActivity,
  useEditableActivities,
  useSetEditableActivityPresentation,
} from "@/hooks/use-editable-activities"
import { toast } from "sonner"
import { Puzzle, ListChecks, MessagesSquare, SkipForward } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { StyleEditorPanel } from "./style-editor"
import { FitScaleIndicator } from "./FitScaleIndicator"
import { ViewportToggle } from "./style-editor/ViewportToggle"
import {
  DEVICE_WIDTHS,
  useDeviceView,
} from "./style-editor/device-breakpoint"
import { ImageCropDialog, pageBoundsToCropRect } from "./ImageCropDialog"
import { AiImageDialog } from "./AiImageDialog"
import { AddImageDialog } from "./AddImageDialog"
import { ReplaceFromBookDialog } from "./ReplaceFromBookDialog"
import { SegmentPreviewDialog, type SegmentRegion } from "./SegmentPreviewDialog"
import { AiEditHistoryDrawer } from "./AiEditHistoryDrawer"
import { AiEditNotice } from "./AiEditNotice"
import { unsupportedFixedRenderingEdits } from "./fixed-layout-segments"
import { useAiEditOutcomes } from "./use-ai-edit-outcomes"
import { LayoutMirrorDialog } from "./LayoutMirrorDialog"
import { useStoryboardPageRetry } from "./use-storyboard-page-retry"
import { GenerateActivityDialog } from "./GenerateActivityDialog"
import { Input } from "@/components/ui/input"
import { useLingui } from "@lingui/react/macro"
import { msg } from "@lingui/core/macro"
import { i18n } from "@lingui/core"
import { getSectionTypeLabel } from "@/lib/section-constants"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog"

const TEXT_LIKE_TAGS = new Set([
  "p", "h1", "h2", "h3", "h4", "h5", "h6",
  "span", "em", "strong", "i", "b", "u", "s",
  "code", "kbd", "samp", "sub", "sup",
  "blockquote", "figcaption", "small", "mark", "cite",
])

// Image src format embedded in stored rendering HTML — must match the pipeline's
// web-rendering.ts `imageUrlFor`. Always relative so the iframe's <base> resolves it.
// Don't use BASE_URL here: in Electron BASE_URL is absolute (http://localhost:<port>/api),
// which won't match the relative URLs the pipeline writes into the HTML and causes
// crop / replace / segment / AI-image swaps to silently leave the old src in place.
function renderedImageSrc(label: string, imageId: string): string {
  return `/api/books/${label}/images/${imageId}`
}

// -- AI loading messages --

const AI_MESSAGE_DESCRIPTORS = [
  msg`Rewriting the story of this section...`,
  msg`Teaching the pixels new tricks...`,
  msg`Asking the AI to put on its creative hat...`,
  msg`Rearranging atoms of HTML...`,
  msg`Consulting the style council...`,
  msg`Sprinkling some digital fairy dust...`,
  msg`The AI is having a think...`,
  msg`Brewing a fresh batch of HTML...`,
  msg`Polishing paragraphs to perfection...`,
  msg`Untangling nested divs with care...`,
]

function getAiMessages() {
  return AI_MESSAGE_DESCRIPTORS.map((d) => i18n._(d))
}

// -- Types --

type SectioningData = PageSectioningOutput
type RenderingData = NonNullable<PageDetail["rendering"]>

// `_el#` data-ids are assigned by the iframe at runtime to give the inspector
// a stable handle on container elements; they must not be persisted.
function stripTransientIds(rendering: RenderingData): RenderingData {
  return {
    ...rendering,
    sections: rendering.sections.map((s) => ({
      ...s,
      html: s.html.replace(/\s+data-id="_el\d+"/g, ""),
    })),
  }
}

// Replace the section at index `sectionIndex` with the given section, producing
// a new PageSectioningOutput.
function replaceSection(
  sectioning: SectioningData,
  sectionIndex: number,
  next: PageSectioningSection
): SectioningData {
  return {
    ...sectioning,
    sections: sectioning.sections.map((s, i) => (i === sectionIndex ? next : s)),
  }
}

// Replace the tree of the section at `sectionIndex` with `nextNodes`.
function withSectionNodes(
  sectioning: SectioningData,
  sectionIndex: number,
  nextNodes: ContentNodeData[]
): SectioningData {
  return {
    ...sectioning,
    sections: sectioning.sections.map((s, i) =>
      i === sectionIndex ? { ...s, nodes: nextNodes } : s
    ),
  }
}

// Replace a single node (matched by id, anywhere in the tree) with `siblings`
// at the same slot. Used when segmentation produces multiple images from one.
function replaceNodeWithSiblings(
  nodes: ContentNodeData[],
  targetNodeId: string,
  siblings: ContentNodeData[]
): ContentNodeData[] {
  let replaced = false
  const walk = (list: ContentNodeData[]): ContentNodeData[] => {
    for (let i = 0; i < list.length; i++) {
      if (list[i].nodeId === targetNodeId) {
        replaced = true
        return [...list.slice(0, i), ...siblings, ...list.slice(i + 1)]
      }
      const children = list[i].children
      if (children) {
        const nextChildren = walk(children)
        if (nextChildren !== children) {
          return list.map((n, j) =>
            j === i ? { ...n, children: nextChildren } : n
          )
        }
      }
    }
    return list
  }
  const next = walk(nodes)
  return replaced ? next : nodes
}

function getRenderedSectionByIndex(
  rendering: RenderingData | null | undefined,
  sectionIndex: number
) {
  return rendering?.sections.find((s) => s.sectionIndex === sectionIndex)
}


/**
 * Pull the sectionIndex the generate-activity agent actually wrote to out of a
 * completed task's result. The agent's create tools return it directly, which
 * is the only reliable source — rendering skips pruned sections, so the new
 * section's index can exceed the rendered array's length. Returns undefined
 * when no create call landed, which just hides the banner's "View" button.
 */
function createdSectionIndexOf(result: unknown): number | undefined {
  const toolCalls = (result as { toolCalls?: unknown })?.toolCalls
  if (!Array.isArray(toolCalls)) return undefined
  for (const call of [...toolCalls].reverse()) {
    const { name, result: callResult } =
      (call ?? {}) as { name?: string; result?: unknown }
    if (name !== "createTemplatedActivity" && name !== "createCustomSection") {
      continue
    }
    const index = (callResult as { sectionIndex?: unknown })?.sectionIndex
    if (typeof index === "number" && Number.isInteger(index) && index >= 0) {
      return index
    }
  }
  return undefined
}

/**
 * Selectable tokens, option markers, and writable fields the activity runtime
 * binds to. A leaf whose rendered element contains any of these cannot have its
 * text mirrored in place — flattening it to a text node destroys the activity
 * (e.g. every `.activity-underline-option` span of an underline sentence, or
 * the `<input>`s of a fill-in-the-blank). Mirrors the guard the pipeline uses
 * before `replaceChildrenWithText` in `packages/pipeline/src/validate-html.ts`.
 */
const ACTIVITY_INTERACTIVE_DESCENDANT_SELECTOR =
  // eslint-disable-next-line lingui/no-unlocalized-strings -- CSS selector, not user-visible text
  ".activity-underline-option, [data-activity-item], input, textarea, select"

function hasActivityInteractiveDescendant(el: Element): boolean {
  return el.querySelector(ACTIVITY_INTERACTIVE_DESCENDANT_SELECTOR) !== null
}

/**
 * Compare pending (edited) HTML against saved (original) HTML and produce
 * structured LLM instructions describing the user's manual edits.
 * Returns an empty string if there are no meaningful differences.
 */
/* eslint-disable lingui/no-unlocalized-strings -- LLM prompt instructions, not user-visible */
function buildEditInstructions(savedHtml: string, pendingHtml: string): string {
  if (savedHtml === pendingHtml) return ""

  const parser = new DOMParser()
  const savedDoc = parser.parseFromString(savedHtml, "text/html")
  const pendingDoc = parser.parseFromString(pendingHtml, "text/html")

  const lines: string[] = []

  // Compare elements with data-id (text + image elements)
  pendingDoc.querySelectorAll("[data-id]").forEach((pendingEl) => {
    const dataId = pendingEl.getAttribute("data-id")
    if (!dataId) return
    const savedEl = savedDoc.querySelector(`[data-id="${dataId}"]`)

    // Class changes
    const pendingClasses = pendingEl.getAttribute("class") ?? ""
    const savedClasses = savedEl?.getAttribute("class") ?? ""
    if (pendingClasses !== savedClasses) {
      const tag = pendingEl.tagName.toLowerCase()
      if (pendingClasses.trim()) {
        lines.push(`- <${tag} data-id="${dataId}"> must use these Tailwind classes: "${pendingClasses}"`)
      } else if (savedClasses.trim()) {
        lines.push(`- <${tag} data-id="${dataId}"> had all classes removed — do NOT add any classes`)
      }
    }

    // Text content changes (non-image elements only)
    if (pendingEl.tagName !== "IMG" && savedEl) {
      const pendingText = pendingEl.textContent?.trim() ?? ""
      const savedText = savedEl.textContent?.trim() ?? ""
      if (pendingText !== savedText && pendingText) {
        lines.push(`- Element [data-id="${dataId}"] text was changed to: "${pendingText}"`)
      }
    }

    // Deleted elements (present in saved but missing in pending)
    // Note: we check saved → pending direction for deletions
  })

  // Check for elements deleted from saved
  savedDoc.querySelectorAll("[data-id]").forEach((savedEl) => {
    const dataId = savedEl.getAttribute("data-id")
    if (!dataId) return
    if (!pendingDoc.querySelector(`[data-id="${dataId}"]`)) {
      lines.push(`- Element [data-id="${dataId}"] was removed — do NOT include it`)
    }
  })

  // Compare structural/container elements (elements without data-id that wrap content)
  // Walk the pending doc and compare parent elements by structure
  const pendingWrapper = pendingDoc.getElementById("content") ?? pendingDoc.body
  const savedWrapper = savedDoc.getElementById("content") ?? savedDoc.body

  // Compare the wrapper class itself
  if (pendingWrapper.getAttribute("class") !== savedWrapper.getAttribute("class")) {
    const cls = pendingWrapper.getAttribute("class")
    if (cls?.trim()) {
      lines.push(`- The wrapper container (id="content") must use classes: "${cls}"`)
    }
  }

  // Compare direct section children class changes
  const pendingSections = pendingWrapper.querySelectorAll("section, [data-section-type]")
  const savedSections = savedWrapper.querySelectorAll("section, [data-section-type]")
  pendingSections.forEach((pSec, i) => {
    const sSec = savedSections[i]
    if (!sSec) return
    const pCls = pSec.getAttribute("class") ?? ""
    const sCls = sSec.getAttribute("class") ?? ""
    if (pCls !== sCls && pCls.trim()) {
      const sectionId = pSec.getAttribute("data-section-id") ?? `index ${i}`
      lines.push(`- The <section> (${sectionId}) must use classes: "${pCls}"`)
    }
  })

  if (lines.length === 0) return ""

  return [
    "IMPORTANT — PRESERVE THESE MANUAL EDITS THE USER MADE:",
    "The user has manually edited the previous rendering. When regenerating, you MUST preserve these specific changes:",
    ...lines,
    "",
    "Apply these edits to the new rendering. The classes and text changes above take priority over your default styling choices.",
  ].join("\n")
}
/* eslint-enable lingui/no-unlocalized-strings */

// -- Helpers --

function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

// -- Main component --

export function StoryboardSectionDetail({
  bookLabel,
  pageId,
  sectionIndex,
  page: incomingPage,
  navigationExtra,
  navigationArrows,
  onGeneratingChange,
  onNavigateSection,
  hasPrevPage,
  hasNextPage,
}: {
  bookLabel: string
  pageId: string
  sectionIndex: number
  page: PageDetail
  /** Page/section label rendered in the purple header */
  navigationExtra?: ReactNode
  /** Prev/next arrow buttons rendered at the far right of the purple header */
  navigationArrows?: ReactNode
  /** Called when AI image generation starts/stops so parent can guard navigation */
  onGeneratingChange?: (generating: boolean) => void
  /** Called to navigate to a different section index (e.g. after clone) */
  onNavigateSection?: (index: number) => void
  /** Whether there is a page before/after this one (for cross-page merge) */
  hasPrevPage?: boolean
  hasNextPage?: boolean
}) {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const { page, current: acknowledgedPage, acknowledge: acknowledgePage } = useStoryboardSaveReceipt(bookLabel, pageId, incomingPage)
  // #1206: a fixed-layout page is shown as its positioned render owner. Its
  // semantic tree belongs to Sectioning and is never written from here, and
  // the owner is never inferred from a semantic index or ID coincidence.
  const positionedSections = page.renderTree?.status === "positioned" ? page.renderTree.sections : null
  const {
    apiKey,
    hasImageProvider,
    anthropicKey,
    googleKey,
  } = useApiKey()
  const hasStructuredTextProvider = useBookStructuredTextAvailability(bookLabel)
  const hasAgentProvider = useBookAgentAvailability(bookLabel)
  const { headerSlotEl } = useStepHeader()
  const { stageState, skippedPageIds, skipPages, resumePages } = useBookRun()
  const storyboardRunning = stageState("storyboard") === "running" || stageState("storyboard") === "queued"
  const { data: activeConfigData } = useActiveConfig(bookLabel)
  // Resolved reflowable base font (gated server-side; null for fixed-layout /
  // Merriweather default) — applied to the preview shell to match output.
  const { data: pageDetail } = usePage(bookLabel, pageId)
  const applyBodyBackground = (activeConfigData?.merged as Record<string, unknown> | undefined)?.apply_body_background !== false

  const { restoring, restoringRef, onRestoringChange } = useVersionRestoreBusy(JSON.stringify([bookLabel, pageId, sectionIndex]))
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const [cloning, setCloning] = useState(false)
  const [merging, setMerging] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [confirmDeleteSection, setConfirmDeleteSection] = useState(false)
  const [confirmMerge, setConfirmMerge] = useState<{ scope: object; action: () => Promise<void>; label: string; warning?: string; consequence?: string } | null>(null)
  const sectioningBaseVersion = useRef<number | null>(null)
  const renderingBaseVersion = useRef<number | null>(null)
  const renderingDraftBase = useRef<RenderingData | null>(null)
  const [pendingSectioning, setPendingSectioningState] = useState<SectioningData | null>(null)
  const [pendingRendering, setPendingRenderingState] = useState<RenderingData | null>(null)
  // Inspector edits mutate the iframe DOM directly; this ref stashes the
  // resulting HTML and is committed to React state only at boundaries
  // (selection change, save, unmount) so per-keystroke changes don't
  // re-render BookPreviewFrame and rebuild its body.
  const pendingHtmlRef = useRef<{ html: string; sectionIndex: number } | null>(null)
  // Stamped by `discardAll` so late debounced commits get dropped.
  const lastDiscardAtRef = useRef(0)
  // Tracks whether iframe-DOM edits exist that haven't been flushed into
  // pendingRendering yet. Lights up the Save/Discard bar on every change
  // without forcing a per-keystroke iframe rebuild.
  const [hasUnflushedEdits, setHasUnflushedEdits] = useState(false)
  const draftScope = useMemo(() => ({ bookLabel, pageId, sectionIndex }), [bookLabel, pageId, sectionIndex])
  const latestDraftRef = useRef({ scope: draftScope, sectioning: pendingSectioning, rendering: pendingRendering })
  latestDraftRef.current.scope = draftScope
  // Chooses the source-text mirror command only; never sent as authority.
  const mirrorIntent = useSourceTextMirrorIntent(latestDraftRef, pendingHtmlRef)
  // Tags describing what kind of unsaved edits exist, surfaced in the floating
  // save bar so the user can see what they're about to discard or commit.
  // Cleared on save success and on discard.
  type PendingCategory = "sections" | "style" | "text" | "images" | "elements"
  const [pendingCategories, setPendingCategories] = useState<Set<PendingCategory>>(
    () => new Set()
  )
  const markPending = useCallback((category: PendingCategory) => {
    if (restoringRef.current) return
    if (category !== "text" && category !== "sections") mirrorIntent.ordinary()
    sectioningBaseVersion.current ??= page.versions.sectioning ?? 0
    renderingBaseVersion.current ??= page.versions.rendering ?? 0
    renderingDraftBase.current ??= page.rendering
    setPendingCategories((prev) => {
      if (prev.has(category)) return prev
      const next = new Set(prev)
      next.add(category)
      return next
    })
  }, [page.versions.sectioning, page.versions.rendering, page.rendering, mirrorIntent])
  // Tracks whether saved sectioning will still require an explicit LLM re-render.
  // Pure prune/delete can be resolved locally; unprune/type change/reorder need LLM.
  const needsRerenderRef = useRef(false)
  // Update refs at the edit boundary, before React commits the next render.
  // A response can arrive in the same batch as a successor edit.
  const setPendingSectioning = useCallback((next: SetStateAction<SectioningData | null>) => {
    if (restoringRef.current) return
    if (positionedSections && next !== null) return
    let value = typeof next === "function" ? next(latestDraftRef.current.sectioning) : next
    const canonical = acknowledgedPage.current.sectioningTree
    if (value && !latestDraftRef.current.sectioning && canonical && page.sectioningTree && canonical !== page.sectioningTree) value = rebaseDraft(page.sectioningTree as SectioningData, value, canonical as SectioningData).value
    latestDraftRef.current.sectioning = value
    if (value === null) sectioningBaseVersion.current = null
    else {
      mirrorIntent.sourceWritten()
      sectioningBaseVersion.current ??= page.versions.sectioning ?? 0
      renderingBaseVersion.current ??= page.versions.rendering ?? 0
      renderingDraftBase.current ??= page.rendering
    }
    setPendingSectioningState(value)
  }, [page.versions.sectioning, page.versions.rendering, page.rendering, page.sectioningTree, acknowledgedPage, mirrorIntent, positionedSections])
  const setPendingRendering = useCallback((next: SetStateAction<RenderingData | null>) => {
    if (restoringRef.current) return
    let value = typeof next === "function" ? next(latestDraftRef.current.rendering) : next
    const canonical = acknowledgedPage.current.rendering
    if (value && !latestDraftRef.current.rendering && canonical && page.rendering && canonical !== page.rendering) value = rebaseDraft(page.rendering, value, canonical).value
    latestDraftRef.current.rendering = value
    if (value === null) { renderingBaseVersion.current = null; renderingDraftBase.current = null }
    else {
      mirrorIntent.renderingWritten()
      renderingBaseVersion.current ??= page.versions.rendering ?? 0
      renderingDraftBase.current ??= page.rendering
    }
    setPendingRenderingState(value)
  }, [page.versions.rendering, page.rendering, acknowledgedPage, mirrorIntent])

  // A response acknowledges only the draft sent with that request. Editors
  // remain usable while saving; later source, HTML and inspector edits must
  // stay dirty, including when the user has navigated to a different section.
  const acknowledgeDraft = (sectioning: SectioningData | null, rendering: RenderingData | null) => {
    const latest = latestDraftRef.current
    if (latest.scope !== draftScope || latest.sectioning !== sectioning || latest.rendering !== rendering || pendingHtmlRef.current) return false
    setPendingSectioning(null)
    setPendingRendering(null)
    setPendingCategories(new Set())
    needsRerenderRef.current = false
    return true
  }
  const acceptSave = async (saved: StoryboardSaveResult, sentSectioning: SectioningData | null, sentRendering: RenderingData | null, sentIntent: SourceTextMirrorIntent) => {
    await queryClient.cancelQueries({ queryKey: ["books", bookLabel, "pages", pageId], exact: true })
    const sameScope = latestDraftRef.current.scope === draftScope
    const acknowledged = sameScope && acknowledgeDraft(sentSectioning, sentRendering)
    if (acknowledged) mirrorIntent.acknowledge(sentIntent)
    if (sameScope) {
      const latest = latestDraftRef.current
      // A successor keeps the intent of the events that made it.
      if (!acknowledged) mirrorIntent.preserving(() => {
        if (latest.sectioning && saved.sectioning) setPendingSectioning(rebaseDraft(sentSectioning ?? page.sectioningTree as SectioningData, latest.sectioning, saved.sectioning).value)
        if (latest.rendering && saved.rendering && sentRendering) setPendingRendering(rebaseDraft(sentRendering, latest.rendering, saved.rendering).value)
      })
      acknowledgePage(saved)
      // Keep the acknowledged guards even when no successor existed at the
      // instant of acknowledgement. A later edit can precede the GET response.
      if (saved.renderingVersion != null) renderingBaseVersion.current = saved.renderingVersion
      if (saved.sectioningVersion != null) sectioningBaseVersion.current = saved.sectioningVersion
      if (saved.rendering) renderingDraftBase.current = saved.rendering
    }
    queryClient.setQueryData<PageDetail>(["books", bookLabel, "pages", pageId], current => current ? applyStoryboardSave(current, saved) : current)
    return acknowledged
  }
  useEffect(() => {
    // A new authoritative query can be an external edit or an explicit restore.
    // Clean editors start their next draft there; dirty drafts retain their guard.
    if (!latestDraftRef.current.sectioning && !latestDraftRef.current.rendering && !pendingHtmlRef.current) {
      sectioningBaseVersion.current = null
      renderingBaseVersion.current = null
      renderingDraftBase.current = null
    }
  }, [incomingPage])
  const draftIsSaved = () => latestDraftRef.current.scope === draftScope && !latestDraftRef.current.sectioning && !latestDraftRef.current.rendering && !pendingHtmlRef.current

  // Inline editing state
  const [selectedElement, setSelectedElement] = useState<{
    dataId: string
    rect: DOMRect
    iframeTop: number
    iframeLeft: number
    /** Set for container elements (div, section, etc.) that were dynamically assigned a data-id */
    tagName?: string
  } | null>(null)
  const [selectedElementClasses, setSelectedElementClasses] = useState<string[] | null>(null)
  const [selectedComputedTypography, setSelectedComputedTypography] = useState<
    ComputedTypographyStyles | null
  >(null)
  const [deviceView, setDeviceView] = useDeviceView(bookLabel, "desktop")
  const [previewVisibleWidth, setPreviewVisibleWidth] = useState(0)
  const [previewScale, setPreviewScale] = useState(1)
  /** The pin overlay is drawn in this box's coordinates; the iframe's offset inside it is added
   *  back per pin, exactly as the Feedback view does. */
  const previewContainerRef = useRef<HTMLDivElement>(null)
  /** Shared with the page list's Comments filter: one switch for reviewing feedback. */
  const commentsMode = useCommentsMode(bookLabel)
  const feedbackShown = commentsMode.on
  const setFeedbackShown = commentsMode.setOn
  /** One selection shared by the pins and the sidebar: two states could disagree about which
   *  comment is open, and the author would see a highlighted row with no highlighted pin. */
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null)
  // Effective data
  const sectioningData = pendingSectioning ?? (page.sectioningTree as SectioningData | null)
  const dirty = pendingSectioning != null

  // Current section data: the positioned owner on a fixed-layout page.
  const section = positionedSections ? positionedSections[sectionIndex] : sectioningData?.sections[sectionIndex]
  // The rendered entry belongs to the owner by stable ID on a fixed-layout
  // page; elsewhere the existing index contract is unchanged.
  const renderIndex = positionedSections
    ? page.rendering?.sections.find((entry) => !!section && entry.sectionId === section.sectionId)?.sectionIndex ?? -1
    : sectionIndex

  const listedSections = positionedSections ?? sectioningData?.sections
  const onScreenSectionId = section?.sectionId && listedSections?.filter((entry) => entry.sectionId === section.sectionId).length === 1 ? section.sectionId : ""
  const feedbackCount = useSectionFeedbackCount(bookLabel, onScreenSectionId)

  /** A comment asked for from anywhere — a link, the page list, "Next with comments" — opens
   *  here, every time, once its own section is the one on screen. A request nothing took in time
   *  is dropped rather than left to reopen a comment on some later visit. */
  const { request: commentRequest, consume: consumeCommentRequest } = commentsMode
  useEffect(() => {
    if (commentRequest === null) return
    if (Date.now() - commentRequest.at > REQUEST_TTL_MS) {
      consumeCommentRequest()
      return
    }
    if (commentRequest.sectionId !== onScreenSectionId) return
    setSelectedThreadId(commentRequest.threadId)
    consumeCommentRequest()
  }, [commentRequest, consumeCommentRequest, onScreenSectionId])
  const previewFrameRef = useRef<BookPreviewFrameHandle>(null)
  const scrollContainerRef = useRef<HTMLDivElement>(null)

  // Clear cached classes when element is deselected
  useEffect(() => {
    if (!selectedElement) setSelectedElementClasses(null)
  }, [selectedElement])

  // Snapshot the iframe element's getComputedStyle so the inspector can show
  // the actually-rendered value when no explicit class is set (e.g., font-size
  // / color / weight inherited from a parent).
  useEffect(() => {
    if (!selectedElement) {
      setSelectedComputedTypography(null)
      return
    }
    setSelectedComputedTypography(
      previewFrameRef.current?.getComputedTypographyStyles(selectedElement.dataId) ?? null,
    )
  }, [selectedElement, selectedElementClasses])

  // Track current pageId so async callbacks can detect stale closures

  // Section data panel state
  const [panelOpen, setPanelOpenState] = useState(false)
  const readProtection = useStoryboardProtection(bookLabel, JSON.stringify([bookLabel, pageId, sectionIndex]))
  const [rerenderConsent, setRerenderConsent] = useState<StoryboardConsent | null>(null)
  const mergeExecution = useRef(0)
  const mergePageScope = useMemo(() => ({ bookLabel, pageId }), [bookLabel, pageId])
  const latestMergePageScope = useRef(mergePageScope)
  latestMergePageScope.current = mergePageScope
  const [savedMergeNotice, setSavedMergeNotice] = useState<{ scope: typeof mergePageScope; message: string } | null>(null)
  // The accepted same-page merge continuation runs as a task; it can fail after submission.
  const [mergeContinuationTask, setMergeContinuationTask] = useState<{ taskId: string; scope: typeof mergePageScope; execution: number } | null>(null)
  const prepareMerge = useStoryboardMergeConsent(bookLabel, JSON.stringify([bookLabel, pageId, sectionIndex]))
  useEffect(() => { setConfirmMerge(null) }, [bookLabel, pageId, sectionIndex])
  const rerenderBoxEpoch = useRef(0)
  const openRerenderBox = async (open: boolean) => {
    ++rerenderBoxEpoch.current
    if (!open) { readProtection.cancel(); setRerenderConsent(null); return }
    try {
      const state = await readProtection()
      if (state.targetLayout === "fixed") throw new Error(t`Section Re-render is unavailable for this content. Review saved versions in version history.`)
      const current = state.pages.find(p => p.pageId === pageId)
      const owner = sectioningData?.sections[sectionIndex]?.sectionId
      if (!current || !owner || current.renderingVersion !== (page.versions.rendering ?? 0) || current.sourceVersion !== (page.versions.sectioning ?? 0) || !current.sectionIds.includes(owner) || state.layoutSwitch) throw new Error(t`Saved content could not be verified. Try again.`)
      setRerenderConsent({ action: "section", inputReceipt: state.inputReceipt, pages: [current], sectionIds: [owner] })
    } catch (error) { if (!(error instanceof DOMException && error.name === "AbortError")) setAiError(error instanceof Error ? error.message : t`Saved content could not be verified. Try again.`) }
  }
  useEffect(() => { setRerenderConsent(null) }, [bookLabel, pageId, sectionIndex])
  // Closing the containing panel ends its rerender box too, whichever
  // control initiated the close. Accepted jobs continue independently.
  const setPanelOpen = (open: boolean) => {
    if (!open) void openRerenderBox(false)
    setPanelOpenState(open)
  }
  const openSectionPanel = () => setPanelOpen(!panelOpen)
  const [htmlPreview, setHtmlPreview] = useState(false)
  const [htmlPanelHeight, setHtmlPanelHeight] = useState(() => Math.floor(window.innerHeight * 0.35))
  const htmlPanelRef = useRef<HTMLDivElement>(null)
  const htmlDragging = useRef(false)
  const [htmlDraggingActive, setHtmlDraggingActive] = useState(false)
  const htmlDragCleanup = useRef<(() => void) | null>(null)

  // Clean up drag listeners on unmount
  useEffect(() => {
    return () => {
      htmlDragging.current = false
      htmlDragCleanup.current?.()
    }
  }, [])

  // Image crop state
  const [cropTarget, setCropTarget] = useState<string | null>(null)
  const [recropPageSrc, setRecropPageSrc] = useState<string | null>(null)

  // Image replace / AI image state — tracked via unified task system
  const [aiImageDialogTarget, setAiImageDialogTarget] = useState<string | null>(null)
  const { tasks: bookTasks } = useBookTasks(bookLabel)
  // Track the task we submitted from this component (for done/error dismiss)
  const [aiImageTaskId, setAiImageTaskId] = useState<string | null>(null)
  // Also track what image this task was targeting (for swap vs add)
  const [aiImageTargetInfo, setAiImageTargetInfo] = useState<{
    targetImageId: string
    mode: "swap" | "add"
  } | null>(null)

  // Find the active image-generate task for this page:
  // prefer the one we submitted, otherwise pick any running one (reconnect after navigation)
  const aiImageTask = useMemo(() => {
    if (aiImageTaskId) {
      return bookTasks.find((t) => t.taskId === aiImageTaskId) ?? null
    }
    return bookTasks.find(
      (t) => t.kind === "image-generate" && t.pageId === pageId && t.status === "running"
    ) ?? null
  }, [bookTasks, aiImageTaskId, pageId])

  // Derive pill status
  const aiImageGen = useMemo(() => {
    if (!aiImageTask) return null
    // For tasks we submitted, require aiImageTargetInfo; for reconnected tasks, synthesize it
    const target = aiImageTargetInfo?.targetImageId ?? "__reconnected__"
    if (aiImageTask.status === "running") {
      return { targetImageId: target, status: "generating" as const }
    }
    if (aiImageTask.status === "completed") {
      return { targetImageId: target, status: "done" as const }
    }
    if (aiImageTask.status === "failed") {
      return { targetImageId: target, status: "error" as const, error: aiImageTask.error }
    }
    return null
  }, [aiImageTask, aiImageTargetInfo])
  // Derive re-rendering state from task system (auto-reconnects on navigation)
  const rerendering = useMemo(
    () => bookTasks.some((t) => t.kind === "re-render" && t.pageId === pageId && t.status === "running"),
    [bookTasks, pageId]
  )

  const fileInputRef = useRef<HTMLInputElement>(null)
  const replaceTargetRef = useRef<string | null>(null)
  const [replaceFromBookTarget, setReplaceFromBookTarget] = useState<string | null>(null)

  // Image segmentation state
  const [segmenting, setSegmenting] = useState(false)
  const [segmentPreview, setSegmentPreview] = useState<{
    imageId: string
    imageSrc: string
    imageWidth: number
    imageHeight: number
    regions: SegmentRegion[]
  } | null>(null)

  // Add image dialog state
  const [addImageDialogOpen, setAddImageDialogOpen] = useState(false)

  // Notify parent when AI image generation starts/stops
  useEffect(() => {
    onGeneratingChange?.(aiImageGen?.status === "generating")
  }, [aiImageGen?.status])

  // Activity preview mode (try the activity in the editor). Activities load
  // interactive by default — matching the step-by-step presentation — and
  // "Edit activity" in the banner switches to the WYSIWYG editor. The
  // per-section reset effect below restores it to interactive on navigation.
  const [activityPreviewMode, setActivityPreviewMode] = useState(true)

  // Editable (step-by-step) activity — stored in its own node, opt-in per
  // section. Only fetched when the page actually contains an activity section.
  const pageHasActivitySection = Boolean(
    (page.sectioningTree as SectioningData | null)?.sections?.some((s) =>
      s.sectionType?.startsWith("activity_"),
    ),
  )
  const editableActivitiesQuery = useEditableActivities(
    bookLabel,
    pageId,
    pageHasActivitySection,
  )
  const [activityEditorKind, setActivityEditorKind] = useState<"stepper" | "classic" | null>(null)
  const editActivityPanelOpen = activityEditorKind !== null
  const activityDraftActions = useRef<{ captureDiscard: () => () => boolean } | null>(null)
  const floatingDirtyEntries = useFloatingSaveDirtyEntries()
  const activityDraftDirty = floatingDirtyEntries.some(
    (entry) => entry.id === `editable-activity:${bookLabel}:${pageId}:${sectionIndex}`,
  )
  const [linkedAnchor, setLinkedAnchor] = useState<ActivityAnchor | null>(null)
  const [linkedFromPage, setLinkedFromPage] = useState(false)
  const [hoverAnchor, setHoverAnchor] = useState<ActivityAnchor | null>(null)
  // Read-only structure + outline of a classic activity — organizes the
  // classic activity editor. Works for all activity types, but is only
  // consumed by the edit panel, so don't fetch until it opens (the server
  // re-parses the section HTML on every call).
  const savedSectionType = (page.sectioningTree as SectioningData | null)?.sections?.[
    sectionIndex
  ]?.sectionType
  const activityStructureQuery = useActivityStructure(
    bookLabel,
    pageId,
    sectionIndex,
    page.versions.rendering ?? 0,
    Boolean(savedSectionType?.startsWith("activity_")) && editActivityPanelOpen,
  )
  const convertEditableActivity = useConvertEditableActivity(bookLabel, pageId)
  const setEditablePresentation = useSetEditableActivityPresentation(bookLabel, pageId)

  // AI edit state
  const [aiInstruction, setAiInstruction] = useState("")
  const [aiError, setAiError] = useState<string | null>(null)
  const visibleAiError = aiError ?? (savedMergeNotice?.scope === mergePageScope ? savedMergeNotice.message : null)
  const [aiMessageIdx, setAiMessageIdx] = useState(0)
  const [showAiHistory, setShowAiHistory] = useState(false)
  const [layoutMirrorOpen, setLayoutMirrorOpen] = useState(false)
  const [generateActivityOpen, setGenerateActivityOpen] = useState(false)
  const {
    notice: aiEditNotice,
    dismissNotice: dismissAiEditNotice,
    trackSubmission: trackAiEditSubmission,
    reportResult: reportAiEditResult,
  } = useAiEditOutcomes({
    tasks: bookTasks,
    pageId,
    sectionIndex,
    onFailed: setAiError,
    setInstruction: setAiInstruction,
  })

  // Derive AI editing state from active tasks
  const aiEditing = useMemo(
    () => bookTasks.some((t) => t.kind === "ai-edit" && t.pageId === pageId && t.status === "running"),
    [bookTasks, pageId]
  )
  const layoutMirrorRunning = useMemo(
    () => bookTasks.some((t) => t.kind === "layout-mirror" && t.pageId === pageId && t.status === "running"),
    [bookTasks, pageId]
  )
  const generateActivityRunning = useMemo(
    () => bookTasks.some((t) => t.kind === "generate-activity" && t.pageId === pageId && t.status === "running"),
    [bookTasks, pageId]
  )

  // Surface failed agent tasks on this page through the existing aiError bar.
  // Watches each failed task once (keyed by taskId) so re-renders don't re-trigger.
  const reportedFailureIds = useRef(new Set<string>())
  useEffect(() => {
    for (const task of bookTasks) {
      if (
        (task.kind === "layout-mirror" || task.kind === "generate-activity") &&
        task.pageId === pageId &&
        task.status === "failed" &&
        !reportedFailureIds.current.has(task.taskId)
      ) {
        reportedFailureIds.current.add(task.taskId)
        setAiError(task.error ?? t`Agent task failed`)
      }
    }
  }, [bookTasks, pageId, t])

  // A late failure of the accepted merge continuation keeps the committed merge
  // and shows the supported recovery on the existing error surface.
  useEffect(() => {
    if (!mergeContinuationTask || !bookTasks.some(task => task.taskId === mergeContinuationTask.taskId && task.status === "failed")) return
    setMergeContinuationTask(null)
    if (mergeExecution.current === mergeContinuationTask.execution) setSavedMergeNotice({ scope: mergeContinuationTask.scope, message: t`The sections were combined, but re-rendering failed. Use Re-render on the combined section to try again. Previous versions stay in history.` })
  }, [bookTasks, mergeContinuationTask, t])

  // Surface successful agent completions as a transient banner with a "View"
  // button that scrolls to the newly-created section. Each task is shown at
  // most once.
  const [completionBanner, setCompletionBanner] = useState<{
    taskId: string
    message: string
    targetSectionIndex?: number
  } | null>(null)
  const announcedCompletionIds = useRef(new Set<string>())
  useEffect(() => {
    for (const task of bookTasks) {
      if (
        (task.kind === "generate-activity" || task.kind === "layout-mirror") &&
        task.pageId === pageId &&
        task.status === "completed" &&
        !announcedCompletionIds.current.has(task.taskId)
      ) {
        announcedCompletionIds.current.add(task.taskId)

        // Take the new section's index from the task result, not from the
        // page query: this effect runs on the synchronous setQueryData that
        // marks the task complete, before the page-detail refetch lands. The
        // agent's own sectionIndex is also the only correct value — rendering
        // skips pruned sections, so its array length doesn't track the index
        // the agent assigned.
        const target =
          task.kind === "generate-activity"
            ? createdSectionIndexOf(task.result)
            : sectionIndex // layout-mirror writes the same section the user was viewing

        setCompletionBanner({
          taskId: task.taskId,
          message:
            task.kind === "generate-activity"
              ? t`Activity created on this page`
              : t`Layout mirrored onto this section`,
          targetSectionIndex: target,
        })
      }
    }
  }, [bookTasks, pageId, sectionIndex, t])

  // Auto-dismiss the banner after 10s.
  useEffect(() => {
    if (!completionBanner) return
    const handle = setTimeout(() => setCompletionBanner(null), 10_000)
    return () => clearTimeout(handle)
  }, [completionBanner])

  // Any task running on this page — used to mask the section and prevent stacking operations
  const hasActiveTask = aiEditing || rerendering || layoutMirrorRunning || generateActivityRunning || (aiImageGen?.status === "generating")
  const aiLoading = aiEditing
  const aiMessages = getAiMessages()

  useEffect(() => {
    if (!aiLoading) {
      setAiMessageIdx(Math.floor(Math.random() * aiMessages.length))
      return
    }
    const rotate = setInterval(
      () => setAiMessageIdx((i) => (i + 1) % aiMessages.length),
      3000
    )
    return () => clearInterval(rotate)
  }, [aiLoading])

  // Fetch active config for type dropdowns
  const configQuery = useQuery({
    queryKey: ["books", bookLabel, "config", "active"],
    queryFn: () => api.getActiveConfig(bookLabel),
    staleTime: 5 * 60 * 1000,
  })

  const textTypes = configQuery.data?.merged?.role_types as Record<string, string> | undefined
  const groupTypes = configQuery.data?.merged?.structure_types as Record<string, string> | undefined
  const allSectionTypes = configQuery.data?.merged?.section_types as Record<string, string> | undefined
  const disabledSectionTypes = new Set(configQuery.data?.merged?.disabled_section_types as string[] ?? [])
  const sectionTypes = allSectionTypes
    ? Object.fromEntries(Object.entries(allSectionTypes).filter(([key]) => !disabledSectionTypes.has(key)))
    : undefined

  // Mirrors `discardAll` so navigating away also drops in-flight class edits.
  // The draft scope includes the book: the same page ID and section index in
  // another book must not inherit this book's draft, guards or saving state.
  useEffect(() => {
    setPendingSectioning(null)
    setPendingRendering(null)
    pendingHtmlRef.current = null
    mirrorIntent.reset()
    setHasUnflushedEdits(false)
    setPendingCategories(new Set())
    setSelectedElement(null)
    setCropTarget(null)
    setAiImageDialogTarget(null)
    setAddImageDialogOpen(false)
    // Don't cancel running tasks — they continue server-side.
    // Just detach tracking so the result won't be applied to the wrong page.
    setAiImageTaskId(null)
    setAiImageTargetInfo(null)
    setAiInstruction("")
    setAiError(null)
    setSaving(false)
    savingRef.current = false
    // Activities open interactive (matching step-by-step); "Edit activity"
    // in the banner opts into the WYSIWYG editor per section.
    setActivityPreviewMode(true)
    setActivityEditorKind(null)
    needsRerenderRef.current = false
  }, [bookLabel, pageId, sectionIndex])

  // Reset scroll position when page or section changes
  useEffect(() => {
    scrollContainerRef.current?.scrollTo(0, 0)
  }, [pageId, sectionIndex])

  /** Every section of this page, so the sidebar can group threads the way the author sees them.
   *  Sectioning is the reliable source — rendering skips pruned sections. */
  const pageSectionIds = useMemo(
    () => (listedSections ?? []).map((entry) => entry.sectionId && listedSections?.filter((candidate) => candidate.sectionId === entry.sectionId).length === 1 ? entry.sectionId : ""),
    [listedSections, pageId],
  )

  // Keep the viewed section in range — e.g. after rolling back to a version
  // with fewer sections, clamp to the last one instead of showing a blank pane.
  useEffect(() => {
    const count = listedSections?.length ?? 0
    if (count > 0 && sectionIndex >= count) {
      onNavigateSection?.(count - 1)
    }
  }, [listedSections, sectionIndex, onNavigateSection])

  const renderingData = pendingRendering ?? page.rendering
  const renderedSection = getRenderedSectionByIndex(renderingData, renderIndex)
  // Fixed-layout pages style every element via inline CSS (the `<p>`'s own
  // `style` + per-run `data-segments`), not Tailwind classes — so the class
  // editor's changes are always overridden and never apply. Disable the
  // class-based style controls for these pages until inline-style editing
  // lands; image actions, prune/delete, and inline text edits still work.
  const isFixedLayout = renderedSection?.sectionType === "fixed-layout-page"
  const targetedFixedLayout = activeConfigData?.merged?.layout_type === "fixed" || isFixedLayout
  const renderingDirty = pendingRendering != null || hasUnflushedEdits
  // #1206: a fixed-layout paragraph's segments carry text and line breaks only.
  // An edit with other formatting stays in the draft as typed, but it cannot be
  // saved until the author removes that formatting or discards the edit.
  const unsupportedFixedMessage = t`This fixed-layout page can only save text and line-break edits. Remove the added formatting (such as bold or a new style), or discard the edit.`
  const hasUnsupportedFixedEdit = useMemo(
    () => unsupportedFixedRenderingEdits(pendingRendering, page.rendering).length > 0,
    [pendingRendering, page.rendering],
  )

  // Idle Retry of a saved-skipped page. Active Resume stays the plain
  // `resumePages`. The configured fixed layout needs no structured-text
  // provider; the server snapshot's target layout is rechecked after observation.
  const pageRetry = useStoryboardPageRetry({ bookLabel, scopeKey: draftScope, hasStructuredTextProvider })
  const retryGuardRef = useRef({ page, hasActiveTask, storyboardRunning })
  retryGuardRef.current = { page, hasActiveTask, storyboardRunning }
  const idleRetryDisabled = hasActiveTask || dirty || renderingDirty || saving || restoring || pageRetry.busy
    || (!hasStructuredTextProvider && activeConfigData?.merged?.layout_type !== "fixed")
  const startIdleRetry = () => {
    if (idleRetryDisabled || storyboardRunning || savingRef.current || restoringRef.current || !draftIsSaved()) return
    // One clean action identity: scope object, edit-intent record and saved
    // versions. Any edit, discard, navigation or save in between rejects it.
    const scope = latestDraftRef.current.scope
    const intent = mirrorIntent.current()
    const { sectioning: sectioningVersion, rendering: renderingVersion } = page.versions
    void pageRetry.retry([pageId], () => {
      const guard = retryGuardRef.current
      const latest = latestDraftRef.current
      return latest.scope === scope && mirrorIntent.current() === intent
        && !latest.sectioning && !latest.rendering && !pendingHtmlRef.current
        && guard.page.versions.sectioning === sectioningVersion && guard.page.versions.rendering === renderingVersion
        && !savingRef.current && !restoringRef.current && !guard.hasActiveTask && !guard.storyboardRunning
    })
  }

  // When server-delivered HTML for the current section changes to something we
  // haven't rendered before, refresh the iframe's Tailwind CSS so new classes
  // get their styles. Local edits call refreshCss directly from their handler
  // (see handleClassesChange) for immediate feedback — this effect only covers
  // server-side changes (AI edit complete, re-render complete).
  const serverHtmlByIndexRef = useRef<Map<number, string>>(new Map())
  useEffect(() => {
    const html = getRenderedSectionByIndex(page.rendering, renderIndex)?.html
    if (!html) return
    const prev = serverHtmlByIndexRef.current.get(sectionIndex)
    serverHtmlByIndexRef.current.set(sectionIndex, html)
    if (prev !== undefined && prev !== html) {
      previewFrameRef.current?.refreshCss(html)
    }
  }, [page.rendering, sectionIndex, renderIndex])

  // Tree nodes for the current section (empty if section missing — hooks still run)
  const nodes = section?.nodes ?? []

  // Recovery notice for the server's exact refusal of a local mirror.
  const mirrorNoticeRef = useRef<{ message: string; sectioning: SectioningData; rendering: RenderingData | null } | null>(null)

  // Save / discard sectioning
  const saveSectioning = async (forNavigation = false) => {
    if (savingRef.current || restoringRef.current || storyboardRunning) {
      if (forNavigation) throw new Error(t`A save or run is still in progress. Wait for it to finish before leaving.`)
      return
    }
    if (!pendingSectioning) return
    savingRef.current = true
    setSaving(true)
    setPanelOpen(false)
    // Save retains the draft without invoking generation. Structural changes
    // that have not been mirrored into HTML leave Storyboard needing a render;
    // the user can explicitly re-render after reviewing the saved changes.
    const renderingInSync = !needsRerenderRef.current
    // Captured before any await so a refusal can be matched to this exact draft.
    let mirrorCommand: { intent: SourceTextMirrorIntent; sectioning: SectioningData; rendering: RenderingData | null } | null = null
    try {
      const minDelay = new Promise((r) => setTimeout(r, 400))

      // Flush inspector edits before pruning so the same saved HTML retains
      // the latest style/image draft and removes excluded content.
      const inspectorPending = pendingHtmlRef.current != null
      const flushed = flushPendingHtml()
      const renderingDraft = flushed ?? pendingRendering
      let renderingFromPrune: RenderingData | null = null
      const sectionToSave = pendingSectioning.sections[sectionIndex]
      if (sectionToSave) {
        const prunedIds = collectPrunedLeafIds(sectionToSave.nodes)
        if (prunedIds.length > 0) {
          renderingFromPrune = removeElementsFromRendering(prunedIds, renderingDraft ?? page.rendering)
        }
      }

      // Save rendering if dirty (from delete/prune removing HTML elements).
      // Use renderingFromPrune if we just stripped pruned elements above,
      // since React state won't have updated yet within this async call.
      const renderingToSave = renderingFromPrune ?? renderingDraft
      if (unsupportedFixedRenderingEdits(renderingToSave, page.rendering).length > 0) throw new Error(unsupportedFixedMessage)
      const sourceSave = renderingToSave ? sectioningSaveFromRendering(
        page.sectioningTree as SectioningData | null, pendingSectioning, sectionIndex,
        getRenderedSectionByIndex(renderingToSave, renderIndex)?.html ?? "",
        getRenderedSectionByIndex(page.rendering, renderIndex)?.html ?? "",
        needsRerenderRef.current,
      ) : { sectioning: pendingSectioning, renderingInSync }

      // Only known source-tree text edits, mirrored locally with nothing else
      // in the draft, use the mirror command: the server mirrors the selected
      // originals itself. Every other draft keeps the ordinary atomic payload.
      const sentIntent = mirrorIntent.current()
      const baseVersion = sectioningBaseVersion.current ?? page.versions.sectioning ?? 0
      const loadedRenderingBase = renderingBaseVersion.current ?? page.versions.rendering ?? 0
      const sourceTextMirror = renderingDraft != null && !inspectorPending && !renderingFromPrune
        && !needsRerenderRef.current && canUseSourceTextMirror(sentIntent)
      if (sourceTextMirror) mirrorCommand = { intent: sentIntent, sectioning: pendingSectioning, rendering: renderingToSave }

      // Both nodes in one request so a failure can't split them apart.
      const saved = await api.saveStoryboard(bookLabel, pageId, sourceTextMirror
        ? { sectioning: pendingSectioning, baseVersion, renderingBaseVersion: loadedRenderingBase, sourceTextMirror: true }
        : {
          ...sourceSave,
          baseVersion,
          renderingBaseVersion: loadedRenderingBase,
          rendering: renderingToSave ? stripTransientIds(renderingToSave) : undefined,
        })

      const acknowledged = await acceptSave(saved, pendingSectioning, renderingToSave, sentIntent)
      // The recovery notice belonged to the draft this save acknowledged.
      const notice = mirrorNoticeRef.current
      if (acknowledged && notice && notice.sectioning === pendingSectioning && notice.rendering === renderingToSave) {
        mirrorNoticeRef.current = null
        setAiError(current => current === notice.message ? null : current)
      }
      await queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "pages", pageId] })
      await queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "pages"] })
      invalidateStoryboardDependents(queryClient, bookLabel)
      await minDelay
      if (forNavigation && (!acknowledged || !draftIsSaved())) throw new Error(t`Newer edits are still unsaved. Save them before leaving.`)

    } catch (err) {
      // Only the exact code: never a status, message text or other conflict.
      const mirrorUnsupported = mirrorCommand != null && err instanceof ApiError && err.code === "STORYBOARD_TEXT_MIRROR_UNSUPPORTED"
      if (mirrorUnsupported) {
        // Only the same captured draft, still current, moves to the ordinary
        // save, and only on the user's next Save. No retry happens here.
        const latest = latestDraftRef.current
        const current = latest.scope === draftScope && latest.sectioning === mirrorCommand!.sectioning
          && latest.rendering === mirrorCommand!.rendering && !pendingHtmlRef.current
        if (current && mirrorIntent.refuseMirror(mirrorCommand!.intent)) {
          const notice = sectioningErrorMessage(undefined, err.code ?? undefined) ?? err.message
          mirrorNoticeRef.current = { message: notice, sectioning: mirrorCommand!.sectioning, rendering: mirrorCommand!.rendering }
          setAiError(notice)
        }
      } else if (latestDraftRef.current.scope === draftScope) setAiError(err instanceof Error ? err.message : t`Save failed`)
      if (forNavigation) throw err
    } finally {
      if (latestDraftRef.current.scope === draftScope) { savingRef.current = false; setSaving(false) }
    }
  }

  // Wipe every pending change (sectioning, rendering, in-flight class edits)
  // and re-inject the saved HTML into the iframe so live DOM mutations are
  // dropped. All Discard entry points route through here so the semantics stay
  // identical regardless of which control the user clicked.
  const discardAll = () => {
    lastDiscardAtRef.current = Date.now()
    setPendingSectioning(null)
    setPendingRendering(null)
    setPendingCategories(new Set())
    pendingHtmlRef.current = null
    setHasUnflushedEdits(false)
    needsRerenderRef.current = false
    mirrorIntent.reset()
    previewFrameRef.current?.resetContent()
  }

  // Save rendering (including back-propagation to sectioning)
  const saveRendering = async (forNavigation = false) => {
    // Every Save entrypoint must apply pending exclusions as well as HTML
    // edits. The floating bar and HTML panel can both carry a mixed draft.
    if (pendingSectioning) {
      await saveSectioning(forNavigation)
      return
    }
    if (savingRef.current || restoringRef.current || storyboardRunning) {
      if (forNavigation) throw new Error(t`A save or run is still in progress. Wait for it to finish before leaving.`)
      return
    }
    const flushed = flushPendingHtml()
    const renderingToSave = flushed ?? pendingRendering
    if (!renderingToSave) return
    savingRef.current = true
    setSaving(true)
    setPanelOpen(false)
    try {
      if (unsupportedFixedRenderingEdits(renderingToSave, page.rendering).length > 0) throw new Error(unsupportedFixedMessage)
      const minDelay = new Promise((r) => setTimeout(r, 400))

      // Back-propagate text changes into sectioning. `renderingToSave` already
      // includes the flushed inspector edit; the closure `pendingRendering`
      // is stale until React re-renders.
      const editedHtml = getRenderedSectionByIndex(renderingToSave, renderIndex)?.html
      // A positioned page's HTML never maps back onto its semantic tree.
      const sourceSave = positionedSections ? {} : sectioningSaveFromRendering(
        page.sectioningTree as SectioningData | null,
        pendingSectioning,
        sectionIndex,
        editedHtml ?? "",
        getRenderedSectionByIndex(page.rendering, renderIndex)?.html ?? "",
        needsRerenderRef.current,
      )
      const sentIntent = mirrorIntent.current()
      const saved = await api.saveStoryboard(bookLabel, pageId, {
        rendering: stripTransientIds(renderingToSave),
        ...sourceSave,
        baseVersion: sectioningBaseVersion.current ?? page.versions.sectioning ?? 0,
        renderingBaseVersion: renderingBaseVersion.current ?? page.versions.rendering ?? 0,
      })
      const acknowledged = await acceptSave(saved, pendingSectioning, renderingToSave, sentIntent)
      await queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "pages", pageId] })
      await queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "pages"] })
      invalidateStoryboardDependents(queryClient, bookLabel)
      await minDelay
      if (forNavigation && (!acknowledged || !draftIsSaved())) throw new Error(t`Newer edits are still unsaved. Save them before leaving.`)
    } catch (err) {
      if (latestDraftRef.current.scope === draftScope) setAiError(err instanceof Error ? err.message : t`Save failed`)
      if (forNavigation) throw err
    } finally {
      if (latestDraftRef.current.scope === draftScope) { savingRef.current = false; setSaving(false) }
    }
  }

  // Register combined pending state (sectioning + rendering + inspector edits)
  // with the shared floating save bar. Category chips carry over as the label.
  const pendingChipCats = (() => {
    const active = new Set(pendingCategories)
    if (dirty) active.add("sections")
    const ordered: PendingCategory[] = ["sections", "style", "text", "images", "elements"]
    return ordered.filter((c) => active.has(c))
  })()
  const pendingChipLabels: Record<PendingCategory, string> = {
    sections: t`Sections`,
    style: t`Style`,
    text: t`Text`,
    images: t`Images`,
    elements: t`Elements`,
  }
  const pendingChipIcons: Record<PendingCategory, typeof Layers> = {
    sections: Layers,
    style: Palette,
    text: Type,
    images: ImageIcon,
    elements: Boxes,
  }
  useFloatingSave({
    id: `storyboard:${pageId}`,
    stage: "storyboard",
    dirty: dirty || renderingDirty,
    saving: saving || restoring,
    saveDisabledReason: restoring
      ? t`Please wait for the current operation to finish`
      : hasUnsupportedFixedEdit ? unsupportedFixedMessage : undefined,
    labelKey: pendingChipCats.join(","),
    label:
      pendingChipCats.length > 0 ? (
        <div className="flex items-center gap-1">
          {pendingChipCats.map((cat) => (
            <PendingChip key={cat} icon={pendingChipIcons[cat]}>
              {pendingChipLabels[cat]}
            </PendingChip>
          ))}
        </div>
      ) : undefined,
    onSave: () => {
      if (renderingDirty) return saveRendering()
      if (pendingSectioning) return saveSectioning()
    },
    onSaveStay: () => {
      if (renderingDirty) return saveRendering(true)
      if (pendingSectioning) return saveSectioning(true)
    },
    onDiscard: () => { if (restoringRef.current) return false; discardAll() },
  })

  // Clone current section
  const handleCloneSection = async () => {
    if (restoringRef.current) return
    if (cloning || dirty || renderingDirty || saving || storyboardRunning) return
    setCloning(true)
    try {
      const result = await api.cloneSection(bookLabel, pageId, sectionIndex, page.versions.sectioning ?? 0)
      await queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "pages", pageId] })
      await queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "pages"] })
      await queryClient.invalidateQueries({ queryKey: ["editable-activities", bookLabel, pageId] })
      invalidateStoryboardDependents(queryClient, bookLabel)
      onNavigateSection?.(result.clonedSectionIndex)
      // Container/text ids are fresh; image leaves keep their ids, so their
      // authored element audio still resolves in the clone.
      toast.info(t`Section duplicated. Its images keep their authored element audio.`)
    } catch (err) {
      setAiError(err instanceof Error ? err.message : t`Clone failed`)
    } finally {
      setCloning(false)
    }
  }

  // Merge current section with next or previous (actual execution)
  const executeMergeSection = async (direction: "next" | "prev", consent: StoryboardConsent, supported: boolean) => {
    const execution = ++mergeExecution.current
    setAiError(null); setSavedMergeNotice(null); setMergeContinuationTask(null)
    setMerging(true)
    try {
      // The merge concatenates both sections' HTML into the kept entry, so no
      // section is left without one. With a key the targeted re-render keeps
      // the stage current; without one the server marks it for a full re-run.
      const result = await api.mergeSection(
        bookLabel,
        pageId,
        sectionIndex,
        direction,
        hasStructuredTextProvider && supported,
        consent.pages[0].sourceVersion,
        consent,
      )
      await queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "pages", pageId] })
      await queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "pages"] })
      await queryClient.invalidateQueries({ queryKey: ["editable-activities", bookLabel, pageId] })
      invalidateStoryboardDependents(queryClient, bookLabel)
      if (latestMergePageScope.current === mergePageScope && mergeExecution.current === execution) onNavigateSection?.(result.mergedSectionIndex)

      // Auto re-render the merged section so the LLM generates proper HTML for the combined content
      if (hasStructuredTextProvider && supported) {
        try {
          const continuation = result.continuations?.[0]
          if (result.continuations?.length !== 1 || !continuation || continuation.pageId !== pageId || continuation.origin.kind !== "merge-render" || continuation.origin.scope !== "section" || continuation.sectionIds.length !== 1 || continuation.consent?.action !== "merge-render" || !continuation.consent.operationId || !continuation.consent.sectionIds.includes(continuation.sectionIds[0])) throw new Error("Invalid merge continuation")
          const submitted = await api.reRenderPage(bookLabel, continuation.pageId, apiKey, result.mergedSectionIndex, undefined, { origin: continuation.origin, consent: continuation.consent, targetSectionId: continuation.sectionIds[0] })
          if (submitted.taskId && latestMergePageScope.current === mergePageScope && mergeExecution.current === execution) setMergeContinuationTask({ taskId: submitted.taskId, scope: mergePageScope, execution })
        } catch (error) {
          const guidance = error instanceof Error && "code" in error && error.code === "STORYBOARD_INPUT_CHANGED" ? error.message : ""
          if (latestMergePageScope.current === mergePageScope && mergeExecution.current === execution) setSavedMergeNotice({ scope: mergePageScope, message: [t`The merge was saved, but rendering could not start. Previous versions stay in history.`, guidance].filter(Boolean).join(" ") })
        }
      }
    } catch (err) {
      if (latestMergePageScope.current === mergePageScope && mergeExecution.current === execution) setAiError(err instanceof Error ? err.message : t`Merge failed`)
    } finally {
      if (mergeExecution.current === execution) setMerging(false)
    }
  }

  // Merge current section across page boundary (actual execution)
  const executeMergeCrossPage = async (direction: "next" | "prev", consent: StoryboardConsent, targetBaseVersion: number) => {
    const execution = ++mergeExecution.current
    setAiError(null); setSavedMergeNotice(null)
    setMerging(true)
    try {
      // This empties both pages' renderings outright — every section on them
      // loses its HTML, not just the merged one — so both pages have to be
      // re-rendered whole before the stage is complete again. Two page renders
      // is still the affected pages only, never the rest of the book.
      const result = await api.mergeSectionCrossPage(
        bookLabel,
        pageId,
        sectionIndex,
        direction,
        consent.pages.find(p => p.pageId === pageId)!.sourceVersion,
        targetBaseVersion,
        consent,
      )
      await queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "pages", result.sourcePageId] })
      await queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "pages", result.targetPageId] })
      await queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "pages"] })
      await queryClient.invalidateQueries({ queryKey: ["editable-activities", bookLabel, result.sourcePageId] })
      await queryClient.invalidateQueries({ queryKey: ["editable-activities", bookLabel, result.targetPageId] })
      invalidateStoryboardDependents(queryClient, bookLabel)
      // Navigate to the previous section or 0 since the current section was removed
      if (latestMergePageScope.current === mergePageScope && mergeExecution.current === execution) onNavigateSection?.(Math.max(0, sectionIndex - 1))

      if (hasStructuredTextProvider) {
        try {
          if (!Array.isArray(result.continuations) || result.continuations.length !== 2 || new Set(result.continuations.map(request => request.pageId)).size !== 2 || result.continuations.some(request => ![result.sourcePageId, result.targetPageId].includes(request.pageId) || request.origin.kind !== "merge-render" || request.origin.scope !== "page" || request.consent?.action !== "merge-render" || !request.consent.operationId) || result.continuations[0].consent?.operationId !== result.continuations[1].consent?.operationId) throw new Error("Invalid merge continuations")
          await api.reRenderPages(
            bookLabel,
            [result.sourcePageId, result.targetPageId],
            apiKey,
            { requests: result.continuations },
          )
        } catch (error) {
          const guidance = error instanceof Error && "code" in error && error.code === "STORYBOARD_INPUT_CHANGED" ? error.message : ""
          if (latestMergePageScope.current === mergePageScope && mergeExecution.current === execution) setSavedMergeNotice({ scope: mergePageScope, message: [t`The merge was saved, but rendering could not start. Previous versions stay in history.`, guidance].filter(Boolean).join(" ") })
        }
      }
    } catch (err) {
      if (latestMergePageScope.current === mergePageScope && mergeExecution.current === execution) setAiError(err instanceof Error ? err.message : t`Merge failed`)
    } finally {
      if (mergeExecution.current === execution) setMerging(false)
    }
  }

  const handleMergeSection = async (direction: "next" | "prev") => {
    if (restoringRef.current || merging || dirty || renderingDirty || saving || storyboardRunning) return
    const beforePreparation = mergeExecution.current
    const { sectioning: sourceDraft, rendering: renderingDraft } = latestDraftRef.current
    const inspectorDraft = pendingHtmlRef.current
    const ownsPreparation = () => latestDraftRef.current.scope === draftScope
      && mergeExecution.current === beforePreparation
      && latestDraftRef.current.sectioning === sourceDraft
      && latestDraftRef.current.rendering === renderingDraft
      && pendingHtmlRef.current === inspectorDraft
    try {
      const prepared = await prepareMerge(pageId, sectionIndex, direction, false, page)
      if (!ownsPreparation()) return
      const neighbor = sectioningData?.sections[sectionIndex + (direction === "next" ? 1 : -1)]
      const custom = [section?.sectionType, neighbor?.sectionType].some(type => type?.startsWith("activity_custom"))
      const supported = prepared.targetLayout !== "fixed" && !isFixedLayout && !custom
      setConfirmMerge({
        scope: draftScope,
        action: async () => { if (ownsPreparation()) await executeMergeSection(direction, prepared.consent, supported) },
        label: direction === "prev" ? t`merge with previous` : t`merge with next`,
        warning: prepared.disclosure,
        consequence: prepared.consent.pages[0].classification === "merge-invalidated"
          ? hasStructuredTextProvider && supported ? t`This page is empty and will be re-rendered automatically.` : t`This page is empty. Run Storyboard to render it again. Previous versions stay in history.`
          : prepared.targetLayout === "fixed" || isFixedLayout ? t`Section Re-render is unavailable for this content. Review saved versions in version history.`
          : custom ? renderedSection?.html ? t`Re-render is unavailable for this custom activity. Use ‘View HTML source’ to edit the combined content. Previous versions stay in history.` : t`Section Re-render is unavailable for this content. Review saved versions in version history.`
          : hasStructuredTextProvider ? t`The combined section will be re-rendered.` : t`The sections will be combined but not re-rendered. Once an AI provider is set up, use Re-render on the combined section.`,
      })
    } catch (error) { if (ownsPreparation() && !(error instanceof DOMException && error.name === "AbortError")) setAiError(error instanceof Error ? error.message : t`Saved content could not be verified. Try again.`) }
  }

  const handleMergeCrossPage = async (direction: "next" | "prev") => {
    if (restoringRef.current || merging || dirty || renderingDirty || saving || storyboardRunning) return
    const beforePreparation = mergeExecution.current
    const { sectioning: sourceDraft, rendering: renderingDraft } = latestDraftRef.current
    const inspectorDraft = pendingHtmlRef.current
    const ownsPreparation = () => latestDraftRef.current.scope === draftScope
      && mergeExecution.current === beforePreparation
      && latestDraftRef.current.sectioning === sourceDraft
      && latestDraftRef.current.rendering === renderingDraft
      && pendingHtmlRef.current === inspectorDraft
    try {
      const prepared = await prepareMerge(pageId, sectionIndex, direction, true, page)
      if (!ownsPreparation()) return
      setConfirmMerge({
        scope: draftScope,
        action: async () => { if (ownsPreparation()) await executeMergeCrossPage(direction, prepared.consent, prepared.targetBaseVersion) },
        label: direction === "prev" ? t`merge this section into the last section of the previous page` : t`merge this section into the first section of the next page`,
        warning: prepared.disclosure,
        consequence: hasStructuredTextProvider
          ? t`Both pages lose their rendering and will be re-rendered automatically.`
          : t`Both pages will be emptied. Run Storyboard to render them again. Previous versions stay in history.`,
      })
    } catch (error) { if (ownsPreparation() && !(error instanceof DOMException && error.name === "AbortError")) setAiError(error instanceof Error ? error.message : t`Saved content could not be verified. Try again.`) }
  }

  // Delete current section
  const handleDeleteSection = () => {
    if (restoringRef.current) return
    if (deleting || dirty || renderingDirty || saving || storyboardRunning) return
    setConfirmDeleteSection(true)
  }

  const confirmAndDeleteSection = async () => {
    if (restoringRef.current) return
    setConfirmDeleteSection(false)
    setDeleting(true)
    try {
      const result = await api.deleteSection(bookLabel, pageId, sectionIndex, page.versions.sectioning ?? 0)
      await queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "pages", pageId] })
      await queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "pages"] })
      await queryClient.invalidateQueries({ queryKey: ["editable-activities", bookLabel, pageId] })
      invalidateStoryboardDependents(queryClient, bookLabel)
      onNavigateSection?.(Math.max(0, Math.min(sectionIndex, result.remainingSections - 1)))
    } catch (err) {
      setAiError(err instanceof Error ? err.message : t`Delete failed`)
    } finally {
      setDeleting(false)
    }
  }

  // Manually trigger a re-render of the current section.
  // If there are pending rendering edits, diff them against the saved version
  // and inject structured instructions so the LLM preserves the user's changes.
  const handleRerender = async (prompt?: string) => {
    if (restoringRef.current) return false
    if (merging || hasActiveTask || storyboardRunning || dirty || renderingDirty || saving || targetedFixedLayout || !hasStructuredTextProvider) return false
    // Custom activities can't be re-rendered: the renderer rebuilds from the
    // flat, script-less sectioning tree and would discard the inline grading
    // script and bespoke markup. The button is disabled for them, but guard
    // here too so no other caller can wipe the script.
    if (section?.sectionType?.startsWith("activity_custom")) {
      setAiError(
        t`Re-render is disabled for custom activities — it would discard the interactive script. Use "View HTML source" or AI edit instead.`,
      )
      return false
    }
    if (!rerenderConsent) { setAiError(t`Saved content could not be verified. Try again.`); return false }
    setAiError(null)
    const boxEpoch = rerenderBoxEpoch.current
    const renderingAtSubmit = latestDraftRef.current.rendering
    const sectioningAtSubmit = latestDraftRef.current.sectioning
    const stillThisBox = () => latestDraftRef.current.scope === draftScope
      && rerenderBoxEpoch.current === boxEpoch
      && latestDraftRef.current.rendering === renderingAtSubmit
      && latestDraftRef.current.sectioning === sectioningAtSubmit
    // Build edit instructions from pending changes
    let editInstructions = ""
    if (pendingRendering && page.rendering) {
      const savedHtml = getRenderedSectionByIndex(page.rendering, renderIndex)?.html ?? ""
      const pendingHtml = getRenderedSectionByIndex(pendingRendering, renderIndex)?.html ?? ""
      editInstructions = buildEditInstructions(savedHtml, pendingHtml)
    }

    const origin = { kind: "section-rerender" as const, scope: "section" as const, userInstruction: prompt, automaticInstruction: editInstructions || undefined }
    let consent: StoryboardConsent
    try {
      const prepared = await readProtection({ kind: "targeted", request: { pageId, origin, sectionIds: rerenderConsent.sectionIds }, priorConsent: rerenderConsent })
      // Keep the original reviewed protection; only append the exact request's
      // dependency evidence. Fresh execution admission validates both again.
      consent = { ...rerenderConsent, contextClosures: prepared.contextClosures?.filter(closure => closure.pageId === pageId) }
    } catch (error) {
      if (stillThisBox() && !(error instanceof DOMException && error.name === "AbortError")) setAiError(error instanceof Error ? error.message : t`Saved content could not be verified. Try again.`)
      return false
    }
    if (!stillThisBox()) return false
    try {
      await api.reRenderPage(bookLabel, pageId, apiKey, sectionIndex, undefined, { origin, consent, targetSectionId: consent.sectionIds[0] })
    } catch (error) {
      if (stillThisBox()) setAiError(error instanceof Error ? error.message : t`Re-render failed`)
      return false
    }
    if (!stillThisBox()) return false
    setSavedMergeNotice(null)
    setPanelOpen(false)
    // Clear drafts only after the server accepts the submission. A refusal
    // before enqueue leaves both the instruction and local edits available.
    if (pendingRendering) setPendingRendering(null)
  }

  // Remove one or more data-id elements from the rendered HTML and update pendingRendering.
  // Returns the updated rendering, or null if nothing changed.
  const removeElementsFromRendering = useCallback(
    (dataIds: string[], renderingDraft?: RenderingData | null): RenderingData | null => {
      const rBase = renderingDraft ?? pendingRendering ?? page.rendering
      if (!rBase) return null
      const currentSection = getRenderedSectionByIndex(rBase, renderIndex)
      if (!currentSection?.html) return null

      const parser = new DOMParser()
      const doc = parser.parseFromString(currentSection.html, "text/html")
      let removed = false

      for (const dataId of dataIds) {
        // Shared images can appear more than once in this section. Excluding
        // their source leaf removes every local occurrence, never a neighbor's.
        for (const el of doc.querySelectorAll(`[data-id="${dataId}"]`)) {
          const blockParent = el.closest("div, p, figure, li, tr, section[data-section-id]")
          // Guard: never remove the section wrapper or the outer content/container div
          const isSectionWrapper = blockParent?.getAttribute("data-section-id") != null
          const isOuterContainer =
            blockParent?.id === "content" || blockParent?.classList.contains("container")
          if (isSectionWrapper || isOuterContainer) {
            el.remove()
          } else if (blockParent && blockParent.querySelectorAll("[data-id]").length <= 1) {
            blockParent.remove()
          } else {
            el.remove()
          }
          removed = true
        }
      }

      if (!removed) return null

      const newHtml = doc.body.innerHTML
      const updated: RenderingData = {
        ...rBase,
        sections: rBase.sections.map((s) => {
          if (s.sectionIndex !== renderIndex) return s
          return { ...s, html: newHtml }
        }),
      }
      setPendingRendering(updated)
      markPending("elements")
      return updated
    },
    [pendingRendering, page.rendering, sectionIndex, renderIndex, markPending]
  )

  // Clone data-id elements in the rendered HTML and insert after the originals.
  // `mappings` is an array of { sourceDataId, newDataId } pairs.
  // For group duplication, pass all text entries of the source group mapped to new IDs.
  const duplicateElementsInRendering = useCallback(
    (mappings: Array<{ sourceDataId: string; newDataId: string }>) => {
      const rBase = pendingRendering ?? page.rendering
      if (!rBase) return
      const currentSection = getRenderedSectionByIndex(rBase, renderIndex)
      if (!currentSection?.html) return

      const parser = new DOMParser()
      const doc = parser.parseFromString(currentSection.html, "text/html")

      // Resolve each source element's block-level target (the node we insert after)
      function getBlockTarget(el: Element): Element {
        const blockParent = el.closest("div, p, figure, li, tr")
        return blockParent && !blockParent.getAttribute("data-section-id") ? blockParent : el
      }

      // Find the last source element to use as insertion anchor — all clones go after it
      // so duplicated groups appear together rather than interleaved with originals.
      let lastTarget: Element | null = null
      const clones: Element[] = []

      for (const { sourceDataId, newDataId } of mappings) {
        const el = doc.querySelector(`[data-id="${sourceDataId}"]`)
        if (!el) continue

        const clone = el.cloneNode(true) as Element
        clone.setAttribute("data-id", newDataId)

        const target = getBlockTarget(el)
        lastTarget = target

        // Wrap clone in block parent copy if source was wrapped
        if (target !== el) {
          const bp = target.cloneNode(false) as Element
          bp.appendChild(clone)
          clones.push(bp)
        } else {
          clones.push(clone)
        }
      }

      if (!lastTarget || clones.length === 0) return

      // Insert all clones after the last source element's block target
      const insertionRef = lastTarget.nextSibling
      const parent = lastTarget.parentNode
      for (const c of clones) {
        parent?.insertBefore(c, insertionRef)
      }

      const newHtml = doc.body.innerHTML
      const updated: RenderingData = {
        ...rBase,
        sections: rBase.sections.map((s) => {
          if (s.sectionIndex !== renderIndex) return s
          return { ...s, html: newHtml }
        }),
      }
      setPendingRendering(updated)
      markPending("elements")
    },
    [pendingRendering, page.rendering, sectionIndex, renderIndex, markPending]
  )

  // Replace textContent of a single [data-id="..."] element in the rendered
  // HTML. Returns false when the edit could NOT be mirrored in place (element
  // missing or an activity leaf) — only the re-render flag was set, so the
  // caller must create pending state some other way or the edit is lost.
  const updateElementTextInRendering = useCallback(
    (dataId: string, newText: string): boolean => {
    if (restoringRef.current) return false
      const rBase = pendingRendering ?? page.rendering
      if (!rBase) return false
      const currentSection = getRenderedSectionByIndex(rBase, renderIndex)
      if (!currentSection?.html) return false
      const parser = new DOMParser()
      const doc = parser.parseFromString(currentSection.html, "text/html")
      const el = doc.querySelector(`[data-id="${dataId}"]`)
      // Activity leaves can't be mirrored in place: `textContent` would replace
      // the interactive children (underline option spans, blank inputs) with a
      // bare text node and leave a dead activity in the saved HTML. Fall back to
      // the same re-render path used when the element isn't in the HTML at all,
      // retaining the new source until the user explicitly regenerates the activity.
      if (!el || hasActivityInteractiveDescendant(el)) {
        needsRerenderRef.current = true
        return false
      }
      el.textContent = newText
      const newHtml = doc.body.innerHTML
      const updated: RenderingData = {
        ...rBase,
        sections: rBase.sections.map((s) => {
          if (s.sectionIndex !== renderIndex) return s
          return { ...s, html: newHtml }
        }),
      }
      setPendingRendering(updated)
      markPending("text")
      return true
    },
    [pendingRendering, page.rendering, sectionIndex, renderIndex, markPending]
  )

  // Atomic multi-key answer update — marking a multiple-choice option correct
  // must flip the whole radio group (selected → true, siblings → false) in one
  // pending-state write. Booleans stay booleans: the runtime treats any string
  // (including "false") as truthy.
  //
  // `activityAnswers` is only a DERIVED view. Custom activities (their inline
  // grading script) read the correct answer straight from the section HTML —
  // `data-correct-items` on a drop target, or `data-answer` on a per-slot input
  // — so for custom sections we also write each edit back into the HTML, or the
  // change would be cosmetic and never affect grading. Ordering activities
  // also carry an inspectable HTML order, so rank edits atomically swap the
  // displaced item and update both representations.
  const updateAnswers = useCallback(
    (patch: Record<string, string | boolean>) => {
    if (restoringRef.current) return
      const rBase = pendingRendering ?? page.rendering
      if (!rBase) return
      const isCustom = section?.sectionType.startsWith("activity_custom") ?? false
      const isOrdering = section?.sectionType === "activity_ordering"
      const currentSection = rBase.sections.find((s) => s.sectionIndex === renderIndex)
      let orderingUpdate: ReturnType<typeof updateOrderingAnswer> = null
      if (isOrdering) {
        const entries = Object.entries(patch)
        if (entries.length !== 1 || !currentSection) return
        const [itemId, value] = entries[0]
        orderingUpdate = updateOrderingAnswer(
          currentSection.html,
          currentSection.activityAnswers ?? {},
          itemId,
          value,
        )
        if (!orderingUpdate) return
      }
      const updated = {
        ...rBase,
        sections: rBase.sections.map((s) => {
          if (s.sectionIndex !== renderIndex) return s
          let html = orderingUpdate?.html ?? s.html
          if (isCustom && html) {
            for (const [itemKey, value] of Object.entries(patch)) {
              html = writeCustomAnswerToHtml(html, itemKey, String(value))
            }
          }
          return {
            ...s,
            html,
            activityAnswers: orderingUpdate?.answers ?? { ...s.activityAnswers, ...patch },
          }
        }),
      }
      setPendingRendering(updated)
      markPending("text")
    },
    [pendingRendering, page.rendering, sectionIndex, renderIndex, markPending, section]
  )

  // Update a single activity answer value in the rendering
  const updateAnswer = useCallback(
    (itemKey: string, value: string) => updateAnswers({ [itemKey]: value }),
    [updateAnswers]
  )

  // Delete selected block from rendered HTML and remove the matching leaf from sectioning.
  const handleDeleteBlock = useCallback(
    (dataId: string) => {
    if (restoringRef.current) return
      const treeIds = new Set([dataId])
      if (!removeElementsFromRendering([dataId])) {
        // Containers the renderer emitted without a data-id carry a transient
        // `_el#` id that exists only in the live iframe DOM, so the stored-HTML
        // removal above can't find them. Remove from the iframe and queue the
        // serialized result the same way class/style edits do — the deselect
        // below flushes it into pendingRendering. The subtree's real data-ids
        // are deleted from the sectioning tree as well; leaving them behind
        // would resurrect the content on the next LLM re-render and keep it in
        // the text catalog and TTS.
        const removed = previewFrameRef.current?.removeElement(dataId)
        if (removed) {
          pendingHtmlRef.current = { html: removed.html, sectionIndex: renderIndex }
          setHasUnflushedEdits(true)
          markPending("elements")
          for (const id of removed.removedDataIds) treeIds.add(id)
        }
      }
      const sBase = pendingSectioning ?? (page.sectioningTree as SectioningData | null)
      if (sBase && section) {
        let nextNodes = section.nodes
        for (const id of treeIds) nextNodes = deleteNode(nextNodes, id)
        if (nextNodes !== section.nodes) {
          setPendingSectioning(withSectionNodes(sBase, sectionIndex, nextNodes))
        }
      }
      setSelectedElement(null)
    },
    [removeElementsFromRendering, pendingSectioning, page.sectioningTree, sectionIndex, renderIndex, section, markPending]
  )

  // Replace the current section with an updated copy (from SectionTreeEditor).
  const handleSectionChange = useCallback(
    (next: PageSectioningSection) => {
    if (restoringRef.current) return
      const base = pendingSectioning ?? (page.sectioningTree as SectioningData | null)
      if (!base) return
      // A text-only tree change awaits its mirror; any other change is ordinary.
      const write = () => setPendingSectioning(replaceSection(base, sectionIndex, next))
      if (isTextOnlySectionChange(base.sections[sectionIndex], next)) mirrorIntent.asSourceText(write)
      else write()
    },
    [pendingSectioning, page.sectioningTree, sectionIndex, renderIndex, mirrorIntent]
  )

  // Toggle isPruned on a leaf or container in the current section (by nodeId).
  const toggleLeafPrunedById = useCallback(
    (nodeId: string) => {
    if (restoringRef.current) return
      const base = pendingSectioning ?? (page.sectioningTree as SectioningData | null)
      if (!base || !section) return
      const target = findNode(section.nodes, nodeId)
      const wasPruned = target?.isPruned ?? false
      const nextNodes = toggleNodePruned(section.nodes, nodeId)
      if (nextNodes === section.nodes) return
      setPendingSectioning(withSectionNodes(base, sectionIndex, nextNodes))
      // Unpruning restores the element to the render — LLM re-render required.
      if (wasPruned) needsRerenderRef.current = true
    },
    [pendingSectioning, page.sectioningTree, sectionIndex, renderIndex, section]
  )

  // Toggle isPruned on the current section
  const toggleSectionPruned = () => {
    if (restoringRef.current) return
    if (storyboardRunning) return
    const base = pendingSectioning ?? (page.sectioningTree as SectioningData | null)
    if (!base) return
    // Pruning a section is a read-time filter — packaging and the text catalog
    // skip it (`packaging/web.ts`, `text-catalog.ts`) but its HTML stays in
    // web-rendering. So unpruning restores it as-is and needs no LLM. The one
    // exception is a section that was already pruned when the storyboard ran:
    // `web-rendering.ts` skips pruned sections, so it has no HTML to restore.
    const unpruning = base.sections[sectionIndex]?.isPruned ?? false
    const renderedHtml = getRenderedSectionByIndex(
      pendingRendering ?? page.rendering, renderIndex)?.html
    if (unpruning && !renderedHtml) needsRerenderRef.current = true
    const updated: SectioningData = {
      ...base,
      sections: base.sections.map((s, si) => {
        if (si !== sectionIndex) return s
        return { ...s, isPruned: !s.isPruned }
      }),
    }
    setPendingSectioning(updated)
  }

  // Change section type
  const changeSectionType = (newType: string) => {
    if (restoringRef.current) return
    needsRerenderRef.current = true
    const base = pendingSectioning ?? (page.sectioningTree as SectioningData | null)
    if (!base) return
    const updated: SectioningData = {
      ...base,
      sections: base.sections.map((s, si) => {
        if (si !== sectionIndex) return s
        return { ...s, sectionType: newType }
      }),
    }
    setPendingSectioning(updated)
  }

  // Change text role for a leaf (by nodeId)
  const setLeafRoleById = useCallback(
    (nodeId: string, role: string) => {
      const base = pendingSectioning ?? (page.sectioningTree as SectioningData | null)
      if (!base || !section) return
      const nextNodes = setLeafRole(section.nodes, nodeId, role)
      if (nextNodes === section.nodes) return
      setPendingSectioning(withSectionNodes(base, sectionIndex, nextNodes))
      needsRerenderRef.current = true
    },
    [pendingSectioning, page.sectioningTree, sectionIndex, renderIndex, section]
  )

  // SectionTreeEditor callbacks — mirror tree changes into the preview HTML.
  // (The tree editor updates the section tree itself, so the mirror result
  // can be ignored: pending sectioning state already makes the edit savable.)
  const handleLeafTextEdited = useCallback(
    (nodeId: string, newText: string) => {
    if (restoringRef.current) return
      // Only this source-tree path is eligible for the mirror command; a
      // failed mirror keeps the ordinary save.
      if (!mirrorIntent.asMirror(() => updateElementTextInRendering(nodeId, newText))) mirrorIntent.ordinary()
    },
    [updateElementTextInRendering, mirrorIntent]
  )

  // ClassicActivityPanel text edits — unlike the tree editor, the panel edits
  // nothing else, so when the edit can't be mirrored into the rendered HTML
  // (activity leaves with interactive children) it must go into the section
  // tree instead: that creates pending state (Save enables) and the save path
  // retains the source draft for an explicit re-render without provider calls.
  const handleActivityPanelTextEdited = useCallback(
    (nodeId: string, newText: string) => {
    if (restoringRef.current) return
      if (updateElementTextInRendering(nodeId, newText)) return
      const base = pendingSectioning ?? (page.sectioningTree as SectioningData | null)
      const currentSection = base?.sections[sectionIndex]
      if (!base || !currentSection) return
      const nextNodes = editLeafText(currentSection.nodes, nodeId, newText)
      if (nextNodes === currentSection.nodes) return
      setPendingSectioning(withSectionNodes(base, sectionIndex, nextNodes))
    },
    [updateElementTextInRendering, pendingSectioning, page.sectioningTree, sectionIndex, renderIndex]
  )

  const handleLeafDuplicated = useCallback(
    (sourceNodeId: string, newNodeId: string) => {
    if (restoringRef.current) return
      duplicateElementsInRendering([{ sourceDataId: sourceNodeId, newDataId: newNodeId }])
    },
    [duplicateElementsInRendering]
  )

  const handleLeafDeleted = useCallback(
    (nodeId: string) => {
    if (restoringRef.current) return
      removeElementsFromRendering([nodeId])
    },
    [removeElementsFromRendering]
  )

  // Reorder / regroup: the HTML keeps the old order until re-rendered.
  const handleStructuralChange = useCallback(() => {
    if (restoringRef.current) return
    needsRerenderRef.current = true
  }, [])

  // Handle inline text edit from BookPreviewFrame
  const handleTextChanged = useCallback(
    (_dataId: string, _newText: string, fullHtml: string) => {
    if (restoringRef.current) return
      if (!page.rendering) return
      const base = pendingRendering ?? page.rendering
      const updated: RenderingData = {
        ...base,
        sections: base.sections.map((s) => {
          if (s.sectionIndex !== renderIndex) return s
          return { ...s, html: fullHtml }
        }),
      }
      setPendingRendering(updated)
      markPending("text")
    },
    [page.rendering, pendingRendering, sectionIndex, renderIndex, markPending]
  )

  // Handle element selection from BookPreviewFrame
  const handleSelectElement = useCallback((dataId: string, rect: DOMRect, tagName?: string) => {
    if (!dataId) {
      setSelectedElement(null)
      setSelectedElementClasses(null)
      return
    }
    // Capture iframe viewport position at click time for accurate toolbar placement
    const iframeRect = previewFrameRef.current?.getIframeRect()
    setSelectedElement({
      dataId,
      rect,
      iframeTop: iframeRect?.top ?? 0,
      iframeLeft: iframeRect?.left ?? 0,
      tagName,
    })
    // Snapshot element classes once at selection time (not during render)
    setSelectedElementClasses(previewFrameRef.current?.getElementClasses(dataId) ?? null)
  }, [])

  const revealAnchorInPage = useCallback((anchor: ActivityAnchor) => {
    const container = scrollContainerRef.current
    const rect = previewFrameRef.current?.getAnchorViewportRect(anchor)
    if (!container || !rect) return
    const view = container.getBoundingClientRect()
    const margin = 24
    if (rect.top >= view.top + margin && rect.bottom <= view.bottom - margin) return
    container.scrollBy({
      top: rect.top - view.top - (view.height - rect.height) / 2,
      behavior: scrollBehavior(),
    })
  }, [])

  const handleAnchorSelectFromPanel = useCallback(
    (anchor: ActivityAnchor | null) => {
      setLinkedAnchor(anchor)
      setLinkedFromPage(false)
      if (anchor) revealAnchorInPage(anchor)
    },
    [revealAnchorInPage],
  )

  const handleLinkSelectFromPage = useCallback((anchor: ActivityAnchor | null) => {
    setLinkedAnchor(anchor)
    setLinkedFromPage(true)
  }, [])

  const handleAnchorHover = useCallback((anchor: ActivityAnchor | null) => {
    setHoverAnchor((prev) => (sameAnchor(prev, anchor) || prev === anchor ? prev : anchor))
  }, [])

  const handleClassesChange = useCallback(
    (dataId: string, classes: string[]) => {
    if (restoringRef.current) return
      if (!page.rendering) return
      // 250ms covers the inspector's 200ms debounce plus slack.
      if (Date.now() - lastDiscardAtRef.current < 250) return
      const fullHtml = previewFrameRef.current?.setElementClasses(dataId, classes)
      if (!fullHtml) return
      setSelectedElementClasses(classes)
      previewFrameRef.current?.refreshCss(fullHtml)
      pendingHtmlRef.current = { html: fullHtml, sectionIndex: renderIndex }
      setHasUnflushedEdits(true)
      markPending("style")
    },
    [page.rendering, sectionIndex, renderIndex, markPending]
  )

  // Inline-style edits (e.g. per-element font-family). Unlike class edits these
  // need no Tailwind rebuild, so we skip refreshCss; we re-snapshot the
  // element's computed/inline typography so the inspector reflects the change.
  const handleStyleChange = useCallback(
    (dataId: string, property: string, value: string) => {
    if (restoringRef.current) return
      if (!page.rendering) return
      if (Date.now() - lastDiscardAtRef.current < 250) return
      const fullHtml = previewFrameRef.current?.setElementStyleProp(dataId, property, value)
      if (!fullHtml) return
      setSelectedComputedTypography(
        previewFrameRef.current?.getComputedTypographyStyles(dataId) ?? null
      )
      pendingHtmlRef.current = { html: fullHtml, sectionIndex: renderIndex }
      setHasUnflushedEdits(true)
      markPending("style")
    },
    [page.rendering, sectionIndex, renderIndex, markPending]
  )

  const flushPendingHtml = useCallback((): RenderingData | null => {
    const queued = pendingHtmlRef.current
    // Effect cleanup may run with a pre-acknowledgement closure. Merge queued
    // inspector HTML into the current draft, including canonical save fields.
    const pending = latestDraftRef.current.rendering
    if (!queued) return pending
    const base = pending ?? renderingDraftBase.current ?? page.rendering
    if (!base) return pending
    pendingHtmlRef.current = null
    setHasUnflushedEdits(false)
    const merged: RenderingData = {
      ...base,
      sections: base.sections.map((s) =>
        s.sectionIndex !== queued.sectionIndex ? s : { ...s, html: queued.html }
      ),
    }
    setPendingRendering(merged)
    return merged
  }, [page.rendering, setPendingRendering])

  useEffect(() => {
    return () => {
      flushPendingHtml()
    }
  }, [selectedElement?.dataId, flushPendingHtml])

  // Handle toolbar prune toggle (nodeId === data-id in tree shape)
  const handleToolbarPrune = useCallback(
    (dataId: string) => {
      toggleLeafPrunedById(dataId)
    },
    [toggleLeafPrunedById]
  )

  // Handle toolbar text role change
  const handleToolbarChangeTextType = useCallback(
    (dataId: string, newType: string) => {
      setLeafRoleById(dataId, newType)
    },
    [setLeafRoleById]
  )

  // Handle crop apply: upload cropped image, update sectioning + rendering HTML
  const handleCropApply = useCallback(
    async (blob: Blob) => {
    if (restoringRef.current) return
      if (!cropTarget) return
      const result = await api.uploadCroppedImage(bookLabel, pageId, cropTarget, blob)

      // 1. Update sectioning: swap the image leaf's nodeId (which IS the imageId)
      const sBase = pendingSectioning ?? (page.sectioningTree as SectioningData | null)
      if (sBase && section) {
        const nextNodes = replaceNodeId(section.nodes, cropTarget, result.imageId)
        if (nextNodes !== section.nodes) {
          setPendingSectioning(withSectionNodes(sBase, sectionIndex, nextNodes))
        }
      }

      // 2. Update rendered HTML to swap image references so preview reflects the crop
      const rBase = pendingRendering ?? page.rendering
      if (rBase) {
        const oldSrc = renderedImageSrc(bookLabel, cropTarget)
        const newSrc = renderedImageSrc(bookLabel, result.imageId)
        const updatedRendering: RenderingData = {
          ...rBase,
          sections: rBase.sections.map((s) => {
            if (s.sectionIndex !== renderIndex) return s
            let html = s.html
            html = html.replace(new RegExp(`data-id="${escapeRegex(cropTarget)}"`, "g"), `data-id="${result.imageId}"`)
            html = html.replace(new RegExp(escapeRegex(oldSrc), "g"), newSrc)
            return { ...s, html }
          }),
        }
        setPendingRendering(updatedRendering)
        markPending("images")
      }

      setCropTarget(null)
      setRecropPageSrc(null)
      setSelectedElement(null)
    },
    [cropTarget, bookLabel, pageId, pendingSectioning, page.sectioningTree, pendingRendering, page.rendering, sectionIndex, renderIndex, section]
  )

  // Recrop from page: fetch the full page image and open crop dialog with it
  const handleRecropFromPage = useCallback(async (dataId: string) => {
    if (restoringRef.current) return
    try {
      const { imageBase64 } = await api.getPageImage(bookLabel, pageId)
      setCropTarget(dataId)
      setRecropPageSrc(`data:image/png;base64,${imageBase64}`)
    } catch (err) {
      setAiError(err instanceof Error ? err.message : t`Failed to load page image`)
    }
  }, [bookLabel, pageId, t])

  // Image replace: open native file picker
  const handleImageReplace = useCallback((dataId: string) => {
    replaceTargetRef.current = dataId
    fileInputRef.current?.click()
  }, [])

  // Process uploaded file: upload to API, swap image in sectioning + rendering
  const handleImageUpload = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (restoringRef.current) return
      const file = e.target.files?.[0]
      const targetId = replaceTargetRef.current
      if (!file || !targetId) return
      e.target.value = "" // reset so same file can be re-selected
      replaceTargetRef.current = null

      let result: { imageId: string; width: number; height: number }
      try {
        result = await api.uploadCroppedImage(bookLabel, pageId, targetId, file)
      } catch (err) {
        setAiError(err instanceof Error ? err.message : t`Image upload failed`)
        return
      }

      const sBase = pendingSectioning ?? (page.sectioningTree as SectioningData | null)
      if (sBase && section) {
        const nextNodes = replaceNodeId(section.nodes, targetId, result.imageId)
        if (nextNodes !== section.nodes) {
          setPendingSectioning(withSectionNodes(sBase, sectionIndex, nextNodes))
        }
      }

      const rBase = pendingRendering ?? page.rendering
      if (rBase) {
        const oldSrc = renderedImageSrc(bookLabel, targetId)
        const newSrc = renderedImageSrc(bookLabel, result.imageId)
        const updatedRendering: RenderingData = {
          ...rBase,
          sections: rBase.sections.map((s) => {
            if (s.sectionIndex !== renderIndex) return s
            let html = s.html
            html = html.replace(new RegExp(`data-id="${escapeRegex(targetId)}"`, "g"), `data-id="${result.imageId}"`)
            html = html.replace(new RegExp(escapeRegex(oldSrc), "g"), newSrc)
            return { ...s, html }
          }),
        }
        setPendingRendering(updatedRendering)
        markPending("images")
      }
    },
    [bookLabel, pageId, pendingSectioning, page.sectioningTree, pendingRendering, page.rendering, sectionIndex, renderIndex, section, t]
  )

  // Replace from book: open picker dialog
  const handleReplaceFromBook = useCallback((dataId: string) => {
    setReplaceFromBookTarget(dataId)
  }, [])

  // Process replace-from-book selection: swap image in sectioning + rendering
  const handleReplaceFromBookSelect = useCallback(
    (newImageId: string) => {
    if (restoringRef.current) return
      const targetId = replaceFromBookTarget
      if (!targetId) return
      setReplaceFromBookTarget(null)

      const sBase = pendingSectioning ?? (page.sectioningTree as SectioningData | null)
      if (sBase && section) {
        const nextNodes = replaceNodeId(section.nodes, targetId, newImageId)
        if (nextNodes !== section.nodes) {
          setPendingSectioning(withSectionNodes(sBase, sectionIndex, nextNodes))
        }
      }

      const rBase = pendingRendering ?? page.rendering
      if (rBase) {
        const oldSrc = renderedImageSrc(bookLabel, targetId)
        const newSrc = renderedImageSrc(bookLabel, newImageId)
        const updatedRendering: RenderingData = {
          ...rBase,
          sections: rBase.sections.map((s) => {
            if (s.sectionIndex !== renderIndex) return s
            let html = s.html
            html = html.replace(new RegExp(`data-id="${escapeRegex(targetId)}"`, "g"), `data-id="${newImageId}"`)
            html = html.replace(new RegExp(escapeRegex(oldSrc), "g"), newSrc)
            return { ...s, html }
          }),
        }
        setPendingRendering(updatedRendering)
        markPending("images")
      }
    },
    [bookLabel, replaceFromBookTarget, pendingSectioning, page.sectioningTree, pendingRendering, page.rendering, sectionIndex, renderIndex, section]
  )

  // Open AI image dialog for a specific image
  const handleAiImage = useCallback((dataId: string) => {
    setAiImageDialogTarget(dataId)
  }, [])

  // Run LLM segmentation analysis on a single image (phase 1: get bounding boxes)
  const handleSegment = useCallback(
    async (dataId: string) => {
    if (restoringRef.current) return
      if (!hasStructuredTextProvider) return
      setSegmenting(true)

      try {
        const result = await api.segmentImage(bookLabel, dataId, pageId, apiKey)

        if (!result.segmented || !result.regions || result.regions.length === 0) {
          const noSegMsg = t`No segmentation needed for this image`
          setAiError(noSegMsg)
          setTimeout(() => setAiError((prev) => prev === noSegMsg ? null : prev), 3000)
          return
        }

        // Show preview dialog with bounding boxes
        setSegmentPreview({
          imageId: dataId,
          imageSrc: `${BASE_URL}/books/${bookLabel}/images/${dataId}`,
          imageWidth: result.imageWidth!,
          imageHeight: result.imageHeight!,
          regions: result.regions,
        })
      } catch (err) {
        setAiError(err instanceof Error ? err.message : t`Segmentation failed`)
      } finally {
        setSegmenting(false)
      }
    },
    [bookLabel, pageId, apiKey, hasStructuredTextProvider]
  )

  // Apply confirmed segmentation (phase 2: crop and save)
  const handleSegmentApply = useCallback(
    async (confirmedRegions: SegmentRegion[]) => {
    if (restoringRef.current) return
      if (!segmentPreview) return
      const { imageId } = segmentPreview

      // Close the dialog FIRST, before any async work or state updates.
      // This ensures the dialog unmounts cleanly in its own render cycle,
      // avoiding React DOM reconciliation conflicts with the sectioning/rendering updates.
      setSegmentPreview(null)

      try {
        const result = await api.applySegmentation(bookLabel, imageId, pageId, confirmedRegions)

        if (!result.segments || result.segments.length === 0) {
          setAiError(t`Segmentation produced no valid segments`)
          return
        }

        // Replace the original image with segment images in sectioning
        setPendingSectioning((prev) => {
          const sBase = prev ?? (page.sectioningTree as SectioningData | null)
          if (!sBase) return prev
          const targetSection = sBase.sections[sectionIndex]
          if (!targetSection) return prev
          const segmentLeaves: ContentNodeData[] = result.segments.map((seg) => ({
            nodeId: seg.imageId,
            role: "image",
            isPruned: false,
          }))
          const nextNodes = replaceNodeWithSiblings(
            targetSection.nodes,
            imageId,
            segmentLeaves
          )
          if (nextNodes === targetSection.nodes) return prev
          return withSectionNodes(sBase, sectionIndex, nextNodes)
        })

        // Replace the original <img> tag with segment <img> tags in rendering HTML
        setPendingRendering((prev) => {
          const rBase = prev ?? page.rendering
          if (!rBase) return prev
          return {
            ...rBase,
            sections: rBase.sections.map((s) => {
              if (s.sectionIndex !== renderIndex) return s
              let html = s.html
              const segImgs = result.segments
                .map(
                  (seg) =>
                    `<img data-id="${seg.imageId}" src="${renderedImageSrc(bookLabel, seg.imageId)}" width="${seg.width}" height="${seg.height}" alt="${seg.label}" class="w-full" />`
                )
                .join("\n")
              const imgPattern = new RegExp(
                `<img[^>]*data-id="${escapeRegex(imageId)}"[^>]*/?>`,
                "g"
              )
              html = html.replace(imgPattern, segImgs)
              return { ...s, html }
            }),
          }
        })
      } catch (err) {
        setAiError(err instanceof Error ? err.message : t`Segmentation apply failed`)
      }
    },
    [segmentPreview, bookLabel, pageId, page.sectioningTree, page.rendering, sectionIndex, renderIndex, t]
  )

  // Swap a generated/edited image into pending sectioning + rendering.
  // Uses functional setState to avoid stale closures from async callers (e.g. AI generation).
  const pageDataRef = useRef({
    sectioningTree: page.sectioningTree as SectioningData | null,
    rendering: page.rendering,
  })
  pageDataRef.current = {
    sectioningTree: page.sectioningTree as SectioningData | null,
    rendering: page.rendering,
  }

  const swapImage = useCallback(
    (targetId: string, newImageId: string, originalDims?: { w: number; h: number }) => {
      setPendingSectioning((prev) => {
        const sBase = prev ?? pageDataRef.current.sectioningTree
        if (!sBase) return prev
        const target = sBase.sections[sectionIndex]
        if (!target) return prev
        const nextNodes = replaceNodeId(target.nodes, targetId, newImageId)
        if (nextNodes === target.nodes) return prev
        return withSectionNodes(sBase, sectionIndex, nextNodes)
      })

      setPendingRendering((prev) => {
        const rBase = prev ?? pageDataRef.current.rendering
        if (!rBase) return prev
        const oldSrc = renderedImageSrc(bookLabel, targetId)
        const newSrc = renderedImageSrc(bookLabel, newImageId)
        return {
          ...rBase,
          sections: rBase.sections.map((s) => {
            if (s.sectionIndex !== renderIndex) return s
            let html = s.html
            html = html.replace(new RegExp(`data-id="${escapeRegex(targetId)}"`, "g"), `data-id="${newImageId}"`)
            html = html.replace(new RegExp(escapeRegex(oldSrc), "g"), newSrc)
            if (originalDims) {
              const escaped = escapeRegex(newImageId)
              html = html.replace(
                new RegExp(`(<img[^>]*data-id="${escaped}"[^>]*?)(/?>)`, "g"),
                (_, before, close) => {
                  let tag = before as string
                  tag = tag.replace(/\s+width="[^"]*"/, "")
                  tag = tag.replace(/\s+height="[^"]*"/, "")
                  return `${tag} width="${originalDims.w}" height="${originalDims.h}"${close}`
                }
              )
            }
            return { ...s, html }
          }),
        }
      })
    },
    [bookLabel, sectionIndex, renderIndex]
  )

  // Add a new image leaf to the current section (at root) and inject into HTML.
  const addImageToSection = useCallback(
    (newImageId: string, dims?: { w: number; h: number }) => {
      setPendingSectioning((prev) => {
        const sBase = prev ?? pageDataRef.current.sectioningTree
        if (!sBase) return prev
        const target = sBase.sections[sectionIndex]
        if (!target) return prev
        if (findNode(target.nodes, newImageId)) return prev
        const nextNodes = addImageLeaf(target.nodes, null, { imageId: newImageId })
        return withSectionNodes(sBase, sectionIndex, nextNodes)
      })

      setPendingRendering((prev) => {
        const rBase = prev ?? pageDataRef.current.rendering
        if (!rBase) return prev
        // eslint-disable-next-line lingui/no-unlocalized-strings
        const imgTag = `<img data-id="${newImageId}" src="${renderedImageSrc(bookLabel, newImageId)}"${dims ? ` width="${dims.w}" height="${dims.h}"` : ""} alt="${newImageId}" class="w-full" />`
        return {
          ...rBase,
          sections: rBase.sections.map((s) => {
            if (s.sectionIndex !== renderIndex) return s
            const closingIdx = s.html.lastIndexOf("</section>")
            const html = closingIdx >= 0
              ? s.html.slice(0, closingIdx) + imgTag + s.html.slice(closingIdx)
              : s.html + imgTag
            return { ...s, html }
          }),
        }
      })
    },
    [bookLabel, sectionIndex, renderIndex]
  )

  // Refresh page data when AI image task completes (server auto-saves new version)
  const prevAiTaskStatusRef = useRef<string | null>(null)
  useEffect(() => {
    if (!aiImageTask) {
      prevAiTaskStatusRef.current = null
      return
    }
    const prev = prevAiTaskStatusRef.current
    prevAiTaskStatusRef.current = aiImageTask.status

    // Only act on the transition to "completed"
    if (prev === "completed" || aiImageTask.status !== "completed") return

    // Server already saved new sectioning/rendering versions — just refresh
    void queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "pages", pageId] })

    // Auto-dismiss success after 3s
    setTimeout(() => {
      setAiImageTaskId((prev) => {
        if (prev === aiImageTask.taskId) return null
        return prev
      })
      setAiImageTargetInfo(null)
    }, 3000)
  }, [aiImageTask?.status, bookLabel, pageId, queryClient])

  // Handlers for AddImageDialog
  const handleAddExistingImage = useCallback(
    (imageIds: string[]) => {
    if (restoringRef.current) return
      setAddImageDialogOpen(false)
      for (const id of imageIds) {
        addImageToSection(id)
      }
    },
    [addImageToSection]
  )

  const handleAddImageUpload = useCallback(
    async (file: File) => {
    if (restoringRef.current) return
      setAddImageDialogOpen(false)
      setAiError(null)
      try {
        const result = await api.uploadNewImage(bookLabel, pageId, file)
        addImageToSection(result.imageId, { w: result.width, h: result.height })
      } catch (err) {
        setAiError(err instanceof Error ? err.message : t`Image upload failed`)
      }
    },
    [bookLabel, pageId, addImageToSection]
  )

  const handleAddImageGenerate = useCallback(
    async (prompt: string) => {
    if (restoringRef.current) return
      setAddImageDialogOpen(false)
      try {
        const result = await api.aiGenerateImage(bookLabel, pageId, prompt, apiKey, pageId, undefined, undefined, {
          sectionIndex,
          mode: "add",
        })
        if (result.taskId) {
          setAiImageTaskId(result.taskId)
          setAiImageTargetInfo({ targetImageId: "__adding__", mode: "add" })
        }
      } catch (err) {
        // Submission failed (not generation — that happens async)
        console.error("[ai-image] Task submission failed:", err)
      }
    },
    [bookLabel, pageId, apiKey, sectionIndex, renderIndex]
  )

  // Submit from AI image dialog: close dialog, submit task for generation
  const handleAiImageSubmit = useCallback(
    async (prompt: string, referenceImageId?: string, options?: { style?: string; imageType?: string; styleImageId?: string }) => {
    if (restoringRef.current) return
      const targetId = aiImageDialogTarget
      if (!targetId) return
      setAiImageDialogTarget(null)

      try {
        const result = await api.aiGenerateImage(bookLabel, pageId, prompt, apiKey, targetId, referenceImageId, undefined, {
          ...options,
          sectionIndex,
          mode: "swap",
        })
        if (result.taskId) {
          setAiImageTaskId(result.taskId)
          setAiImageTargetInfo({ targetImageId: targetId, mode: "swap" })
        }
      } catch (err) {
        console.error("[ai-image] Task submission failed:", err)
      }
    },
    [aiImageDialogTarget, bookLabel, pageId, apiKey, sectionIndex, renderIndex]
  )

  // AI edit handler
  const handleAiEdit = async () => {
    if (restoringRef.current) return
    if (!aiInstruction.trim() || !hasStructuredTextProvider || hasActiveTask || storyboardRunning || savingRef.current || !draftIsSaved()) return
    setAiError(null)
    dismissAiEditNotice()

    const currentHtml = getRenderedSectionByIndex(page.rendering, renderIndex)?.html
    const instruction = aiInstruction.trim()
    const target = { pageId, sectionIndex, instruction }
    setAiInstruction("")

    api.aiEditSection(
      bookLabel,
      pageId,
      sectionIndex,
      instruction,
      apiKey,
      currentHtml,
      sectioningBaseVersion.current ?? page.versions.sectioning ?? 0,
      renderingBaseVersion.current ?? page.versions.rendering ?? 0,
    ).then((response) => {
      if (response.status === "submitted") {
        trackAiEditSubmission(response.taskId, target)
      } else {
        reportAiEditResult(response, target)
      }
    }).catch((err) => {
      if (latestDraftRef.current.scope !== draftScope) return
      setAiInstruction(value => value || instruction)
      setAiError(err instanceof Error ? err.message : t`AI edit failed`)
    })
  }

  const handleLayoutMirrorSubmit = (
    source: { pageId: string; sectionIndex: number },
    instruction: string | undefined,
  ) => {
    if (restoringRef.current) return
    setLayoutMirrorOpen(false)
    if (!hasAgentProvider) return
    setAiError(null)
    api
      .agentLayoutMirror(
        bookLabel,
        source,
        [{ pageId, sectionIndex }],
        apiKey,
        instruction,
        {
          anthropicApiKey: anthropicKey || undefined,
          googleApiKey: googleKey || undefined,
        },
      )
      .catch((err) => {
        setAiError(err instanceof Error ? err.message : t`Layout mirror failed`)
      })
  }

  const handleGenerateActivitySubmit = (
    description: string,
    options: { inclusiveDesign: boolean; mode: "auto" | "templated" | "custom" },
  ) => {
    if (restoringRef.current) return
    setGenerateActivityOpen(false)
    if (!hasAgentProvider) return
    setAiError(null)
    api
      .agentGenerateActivity(bookLabel, pageId, description, apiKey, options, {
        anthropicApiKey: anthropicKey || undefined,
        googleApiKey: googleKey || undefined,
      })
      .catch((err) => {
        setAiError(
          err instanceof Error ? err.message : t`Activity generation failed`,
        )
      })
  }

  const getSelectedElementInfo = () => {
    if (!selectedElement || !sectioningData) return null
    const { dataId, tagName } = selectedElement
    const tag = tagName?.toLowerCase()

    const leafPath = section ? findNodePath(section.nodes, dataId) : null
    const leaf = leafPath ? leafPath[leafPath.length - 1] : null
    // A node in a pruned section is hidden whatever its own flag says; the
    // audio inspector must not offer a save the server will reject.
    const sectionPruned = section?.isPruned ?? false
    // A node under a pruned container is hidden whatever its own flag says.
    const ancestorPruned = sectionPruned || (leafPath?.slice(0, -1).some((n) => n.isPruned) ?? false)
    const isImage =
      tag === "img" ||
      leaf?.role === "image" ||
      (!leaf && !tag && isImageId(dataId))

    const isContainer = !isImage && (!tag || !TEXT_LIKE_TAGS.has(tag))

    return {
      isImage,
      isContainer,
      tagName: tag,
      textType: leaf && !isImage ? leaf.role : undefined,
      isPruned: (leaf?.isPruned ?? false) || ancestorPruned,
      ancestorPruned,
      hasTreeNode: leaf != null,
      imageSrc: isImage ? `${BASE_URL}/books/${bookLabel}/images/${dataId}` : undefined,
    }
  }

  const selectedInfo = selectedElement ? getSelectedElementInfo() : null

  // Compute pruned data-ids for optimistic preview feedback
  const prunedDataIds = useMemo(() => collectPrunedLeafIds(nodes), [nodes])

  // Compute changed elements by diffing pending vs saved state
  const changedElements = useMemo(() => {
    if (!pendingRendering && !pendingSectioning) return []
    const changes: Array<{ dataId: string; originalText?: string }> = []
    const seen = new Set<string>()

    // Diff rendered HTML for text edits + image src swaps
    if (pendingRendering && page.rendering) {
      const savedHtml = getRenderedSectionByIndex(page.rendering, renderIndex)?.html ?? ""
      const pendingHtml = getRenderedSectionByIndex(pendingRendering, renderIndex)?.html ?? ""
      if (savedHtml !== pendingHtml) {
        const parser = new DOMParser()
        const savedDoc = parser.parseFromString(savedHtml, "text/html")
        const pendingDoc = parser.parseFromString(pendingHtml, "text/html")

        pendingDoc.querySelectorAll("[data-id]").forEach((el) => {
          const dataId = el.getAttribute("data-id")
          if (!dataId || seen.has(dataId)) return
          const savedEl = savedDoc.querySelector(`[data-id="${dataId}"]`)
          if (!savedEl) return // new element — skip (it's an image swap, handled below)
          const isImg = el.tagName === "IMG"
          if (isImg) {
            if (el.getAttribute("src") !== savedEl.getAttribute("src")) {
              seen.add(dataId)
              changes.push({ dataId })
            }
          } else if (el.textContent?.trim() !== savedEl.textContent?.trim()) {
            seen.add(dataId)
            changes.push({ dataId, originalText: savedEl.textContent?.trim() })
          }
        })
      }
    }

    // Diff sectioning for image leaf id changes (segmentation / AI generation).
    // The tree form doesn't carry the old id forward, so we compare the leaf
    // id sets of the saved and pending sections — ids in pending but not saved
    // are the "new" leaves to highlight.
    if (pendingSectioning && page.sectioningTree) {
      const savedSection = page.sectioningTree.sections[sectionIndex]
      const pendingSection = pendingSectioning.sections[sectionIndex]
      if (savedSection && pendingSection) {
        const savedImageIds = new Set<string>()
        for (const leaf of collectLeafNodes(savedSection.nodes)) {
          if (leaf.role === "image") savedImageIds.add(leaf.nodeId)
        }
        for (const leaf of collectLeafNodes(pendingSection.nodes)) {
          if (leaf.role === "image" && !savedImageIds.has(leaf.nodeId) && !seen.has(leaf.nodeId)) {
            seen.add(leaf.nodeId)
            changes.push({ dataId: leaf.nodeId })
          }
        }
      }
    }

    return changes
  }, [pendingRendering, pendingSectioning, page.rendering, page.sectioningTree, sectionIndex, renderIndex])

  // Are there any text leaves or image leaves in the section tree?
  const leafNodes = useMemo(() => collectLeafNodes(nodes), [nodes])
  // Stable identity — the activity panel's memos and resync effect key on it.
  const unprunedLeafNodes = useMemo(() => leafNodes.filter((l) => !l.isPruned), [leafNodes])
  const hasTextParts = leafNodes.some((l) => l.role && l.role !== "image")
  const hasImageParts = leafNodes.some((l) => l.role === "image")

  // Activity sections get a banner above the rendered preview so the user can
  // tell at a glance that they're editing an interactive question/exercise
  // rather than narrative content. Detect primarily by section type (covers
  // activities with no fixed answers, e.g. open-ended) and fall back to the
  // rendered activity metadata.
  const isActivitySection = Boolean(
    section?.sectionType?.startsWith("activity_") ||
      renderedSection?.activityReasoning ||
      (renderedSection?.activityAnswers &&
        Object.keys(renderedSection.activityAnswers).length > 0)
  )
  const activityTypeLabel = section?.sectionType ? getSectionTypeLabel(section.sectionType) : ""

  // Editable (step-by-step) state for this section. Conversion extracts the
  // rendered HTML into structured steps stored in the separate
  // `editable-activity` node; the classic HTML is never modified.
  // A stored entry whose sectionType no longer matches the section is ignored
  // — the same gate packaging applies (enabledEditableActivity), so the editor
  // never claims stepper mode for a section the export renders classic.
  const editableEntryRaw = editableActivitiesQuery.data?.activities?.[String(sectionIndex)]
  const editableEntry =
    editableEntryRaw && editableEntryRaw.sectionType === section?.sectionType
      ? editableEntryRaw
      : undefined
  const editableVersion = editableActivitiesQuery.data?.version ?? 0
  const stepperEnabled = Boolean(editableEntry?.enabled)
  const canBeStepByStep =
    section?.sectionType === "activity_fill_in_the_blank" ||
    section?.sectionType === "activity_multiple_choice" ||
    section?.sectionType === "activity_true_false" ||
    section?.sectionType === "activity_open_ended_answer" ||
    section?.sectionType === "activity_underline_text"
  const editableBusy =
    !editableActivitiesQuery.data || convertEditableActivity.isPending || setEditablePresentation.isPending

  const activityLinkMode = isActivitySection && activityEditorKind === "classic"

  useEffect(() => {
    setLinkedAnchor(null)
    setLinkedFromPage(false)
    setHoverAnchor(null)
    if (editActivityPanelOpen) {
      setSelectedElement(null)
      setSelectedElementClasses(null)
    }
  }, [editActivityPanelOpen, sectionIndex, pageId])

  const handleToggleStepper = () => {
    if (restoringRef.current) return
    if (
      activityDraftDirty &&
      !window.confirm(t`If you leave now, your unsaved changes will be lost.`)
    ) {
      return
    }
    const discardConfirmed = activityDraftActions.current?.captureDiscard()
    if (editableEntry) {
      const enabling = !editableEntry.enabled
      setEditablePresentation.mutate(
        { sectionIndex, enabled: enabling },
        {
          onSuccess: () => {
            if (latestDraftRef.current.scope !== draftScope) return
            if (discardConfirmed?.() !== false) setActivityEditorKind(enabling ? "stepper" : null)
          },
          onError: (err) =>
            toast.error(err instanceof Error ? err.message : t`Switching presentation failed`),
        },
      )
    } else {
      convertEditableActivity.mutate(sectionIndex, {
        onSuccess: (result) => {
          if (latestDraftRef.current.scope !== draftScope) return
          const discarded = discardConfirmed?.() !== false
          toast.success(t`Converted to a step-by-step activity`)
          if (result.warnings.length > 0) toast.warning(result.warnings.join(" "))
          if (discarded) setActivityEditorKind("stepper")
        },
        onError: (err) =>
          toast.error(err instanceof Error ? err.message : t`Conversion failed`),
      })
    }
  }

  // Re-run extraction from the section's current HTML, overwriting the stored
  // step-by-step activity. Toggling the presentation only flips `enabled` and
  // never re-reads the page, so this is the way to pull in edits made to the
  // classic activity (or extraction improvements like the word bank) after the
  // first conversion. It discards manual edits to the steps, so confirm first.
  const handleReExtract = () => {
    if (restoringRef.current) return
    if (
      !window.confirm(
        t`Rebuild this step-by-step activity from the page? Any manual edits to the steps, answers, or feedback will be replaced.`,
      )
    ) {
      return
    }
    const discardConfirmed = activityDraftActions.current?.captureDiscard()
    convertEditableActivity.mutate(sectionIndex, {
      onSuccess: (result) => {
        if (latestDraftRef.current.scope !== draftScope) return
        const discarded = discardConfirmed?.() !== false
        toast.success(t`Rebuilt from the page`)
        if (result.warnings.length > 0) toast.warning(result.warnings.join(" "))
        if (discarded) setActivityEditorKind("stepper")
      },
      onError: (err) =>
        toast.error(err instanceof Error ? err.message : t`Rebuild failed`),
    })
  }

  const getChangedPreviewViewports = useCallback(
    (currentData: unknown, selectedData: unknown) => {
      const currentSection = getRenderedSectionByIndex(
        currentData as RenderingData, renderIndex)
      const selectedSection = getRenderedSectionByIndex(
        selectedData as RenderingData, renderIndex)
      return detectChangedStoryboardViewports(
        currentSection?.html ?? "",
        selectedSection?.html ?? ""
      )
    },
    [sectionIndex, renderIndex]
  )

  // Header controls rendered via portal into the purple step header. One flex
  // row with its own tight gap: as direct bar items (gap-3 each) the controls
  // need more than the 1280px desktop minimum window, so items squeezed, "Page N"
  // wrapped and trailing controls left the window (#1204). Every control keeps
  // its size; the Ask AI field (flex-1, min 100px) absorbs the spare width.
  // StepViewRouter narrows the Storyboard bar's own gap for the same reason.
  const headerControls = (
    <div className="flex flex-1 items-center gap-0.5">
      {navigationExtra}
      <button
        type="button"
        onClick={toggleSectionPruned}
        // #1206 P2: excluding or including a positioned owner is not a Storyboard write.
        disabled={!!positionedSections}
        className={`flex shrink-0 items-center justify-center w-7 h-7 rounded transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
          section?.isPruned
            ? "bg-amber-500/30 hover:bg-amber-500/40"
            : "bg-white/10 hover:bg-white/20"
        }`}
        title={positionedSections
          ? t`This page uses a fixed layout drawn from the PDF. Merging, splitting, duplicating, deleting or excluding it isn’t available in Storyboard. Edit its sections in Sectioning.`
          : section?.isPruned ? t`Restore section to flow` : t`Prune section from flow`}
      >
        {section?.isPruned ? (
          <EyeOff className="h-3.5 w-3.5 text-amber-200" />
        ) : (
          <Eye className="h-3.5 w-3.5" />
        )}
      </button>
      <VersionPicker
        step="web-rendering"
        itemId={pageId}
        currentVersion={page.versions.rendering}
        saving={saving || restoring || hasActiveTask || storyboardRunning}
        dirty={dirty || renderingDirty}
        bookLabel={bookLabel}
        onRestoringChange={onRestoringChange}
        onRestored={discardAll}
        onSave={saveRendering}
        onDiscard={discardAll}
        renderSaveBar={false}
        previewViewport={deviceView}
        getChangedPreviewViewports={getChangedPreviewViewports}
        renderPreview={(data, onReady, opts) => {
          const sec = getRenderedSectionByIndex(data as RenderingData, renderIndex)
          if (!sec) {
            return (
              <ReadyOnMount onReady={onReady}>
                <div className="flex h-full items-center justify-center p-2 text-center text-[11px] text-muted-foreground">
                  {t`This section doesn't exist in this version.`}
                </div>
              </ReadyOnMount>
            )
          }
          const previewViewport = opts?.viewport ?? (opts?.lite ? "desktop" : deviceView)
          return (
            <BookPreviewFrame
              html={sec.html}
              bookLabel={bookLabel}
              editable={false}
              renderWidth={DEVICE_WIDTHS[previewViewport]}
              deviceView={previewViewport}
              maxVisibleHeight={opts?.maxHeight}
              thumbnail={Boolean(opts?.lite)}
              // Skip the per-version Tailwind recompile for the tiny list chips
              // (base CSS is enough at chip size); keep it for the full-size
              // hover preview and compare panes where missing classes show.
              autoRefreshCss={!opts?.lite}
              applyBodyBackground
              bodyFontFamily={pageDetail?.reflowableFontFamily ?? undefined}
              onReady={onReady}
            />
          )
        }}
      />
      <ViewportToggle
        value={deviceView}
        onChange={setDeviceView}
        currentWidth={previewVisibleWidth}
      />
      {/* Comments mode, in the toolbar's own idiom — white-on-violet like the viewport switch
          beside it. The same switch as the page list's Comments filter: on, the page shows its
          pins and the list only the commented pages. Off until asked for: an author styling a
          page should not have somebody else's dots in the way. */}
      <button
        type="button"
        data-testid="storyboard-feedback-toggle"
        aria-pressed={feedbackShown}
        onClick={() => setFeedbackShown((shown) => !shown)}
        title={feedbackShown ? t`Hide reviewer comments` : t`Show reviewer comments, and only the pages that have them`}
        className={cn(
          "inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 text-[10px] transition-colors",
          feedbackShown
            ? "bg-white text-neutral-900"
            : "bg-white/10 text-white/80 hover:bg-white/20 hover:text-white",
        )}
      >
        <MessagesSquare className="h-3.5 w-3.5" />
        <span>{t`Comments`}</span>
        {feedbackCount > 0 ? (
          <span
            className={cn(
              "ml-0.5 rounded-full px-1 text-[9px] font-bold leading-4 tabular-nums",
              feedbackShown ? "bg-neutral-900 text-white" : "bg-white text-neutral-900",
            )}
          >
            {feedbackCount > 99 ? "99+" : feedbackCount}
          </span>
        ) : null}
      </button>
      {renderedSection?.html && hasStructuredTextProvider ? (
        <div className="relative flex-1 min-w-[100px]">
          <Sparkles className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-gray-400" />
          <Input
            value={aiInstruction}
            onChange={(e) => setAiInstruction(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault()
                handleAiEdit()
              }
            }}
            placeholder={hasActiveTask || storyboardRunning ? t`Task running...` : dirty || renderingDirty || saving ? t`Save or discard your changes before AI editing` : t`Ask AI to edit...`}
            disabled={hasActiveTask || storyboardRunning || dirty || renderingDirty || saving}
            className={`pl-7 h-7 text-[11px] bg-white border-white/40 text-gray-900 placeholder:text-gray-400 focus-visible:ring-white/50 ${hasActiveTask ? "opacity-60" : ""}`}
          />
        </div>
      ) : (
        <div className="flex-1" />
      )}
      {renderedSection?.html && hasStructuredTextProvider && (
        <button
          type="button"
          onClick={() => setShowAiHistory((v) => !v)}
          className={`flex items-center gap-1 px-2 py-1 rounded transition-colors cursor-pointer shrink-0 ${
            showAiHistory ? "bg-white/30" : "bg-white/10 hover:bg-white/20"
          }`}
          title={showAiHistory ? t`Hide AI edit history` : t`Show AI edit history`}
        >
          <MessageSquare className="h-3.5 w-3.5" />
        </button>
      )}
      {renderedSection?.html && hasAgentProvider && (
        <button
          type="button"
          onClick={() => setLayoutMirrorOpen(true)}
          disabled={hasActiveTask || storyboardRunning}
          className="flex items-center gap-1 px-2 py-1 rounded bg-white/10 hover:bg-white/20 transition-colors cursor-pointer shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
          title={t`Mirror layout from another section`}
        >
          <LayoutGrid className="h-3.5 w-3.5" />
        </button>
      )}
      {hasAgentProvider && (
        <button
          type="button"
          onClick={() => setGenerateActivityOpen(true)}
          disabled={hasActiveTask || storyboardRunning}
          className="flex items-center gap-1 px-2 py-1 rounded bg-white/10 hover:bg-white/20 transition-colors cursor-pointer shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
          title={t`Generate a new activity from a description`}
        >
          <Puzzle className="h-3.5 w-3.5" />
        </button>
      )}
      {renderedSection?.html && (
        <button
          type="button"
          onClick={() => setHtmlPreview((v) => !v)}
          className={`flex items-center gap-1 px-2 py-1 rounded transition-colors cursor-pointer shrink-0 ${
            htmlPreview ? "bg-white/30" : "bg-white/10 hover:bg-white/20"
          }`}
          title={htmlPreview ? t`Back to preview` : t`View HTML source`}
        >
          <Code className="h-3.5 w-3.5" />
          <span className="text-[10px]">{t`HTML`}</span>
        </button>
      )}
      <button
        type="button"
        onClick={openSectionPanel}
        className="flex items-center gap-1 px-2 py-1 rounded bg-white/10 hover:bg-white/20 transition-colors cursor-pointer shrink-0"
        title={panelOpen ? t`Close edit panel` : t`Open edit panel`}
      >
        {panelOpen ? (
          <PanelRightClose className="h-3.5 w-3.5" />
        ) : (
          <PanelRightOpen className="h-3.5 w-3.5" />
        )}
        <span className="text-[10px]">{t`Edit`}</span>
        {dirty && <span className="w-1.5 h-1.5 rounded-full bg-amber-400" title={t`Unsaved changes`} />}
      </button>
      {navigationArrows}
    </div>
  )

  const previewReady = useStoryboardPreviewReady(!section || !renderedSection?.html)

  if (!section) {
    return (
      <div className="p-4 text-sm text-muted-foreground">
        {t`Section not found.`}
      </div>
    )
  }

  // Single source of truth for which preview the section body renders. Both the
  // render tree below and the fit-scale pill gate switch on this, so the two can
  // never disagree about whether the scalable BookPreviewFrame is on screen.
  const previewMode: "none" | "stepper" | "classic-activity" | "book-frame" =
    !section || !renderedSection?.html
      ? "none"
      : stepperEnabled && editableEntry
        ? "stepper"
        : isActivitySection && activityPreviewMode && !editActivityPanelOpen
          ? "classic-activity"
          : "book-frame"

  // The sectionId names the section's HTML file in adt-preview and in every
  // bundle. Ids are allocated once and never reused, so one cannot be derived
  // from the array index — after a split/clone/delete a positional guess
  // resolves to a *different* section. Always set where it is read: every
  // preview mode that uses it requires `section`.
  const previewSectionId = section?.sectionId

  return (
    <EditorBusyBoundary busy={restoring}>
    {headerSlotEl && createPortal(headerControls, headerSlotEl)}
    <div className="h-full flex flex-col overflow-hidden">
    {/* Error bar below header, above the slide-out panels */}
    {visibleAiError && (
      <Alert variant="destructive" className="shrink-0 rounded-none border-x-0 border-t-0">
        <AlertTriangle className="h-4 w-4" />
        <div className="flex items-start gap-3">
          <AlertDescription className="flex-1 whitespace-pre-wrap break-words">{visibleAiError}</AlertDescription>
          <button
            type="button"
            onClick={() => { setAiError(null); setSavedMergeNotice(null) }}
            className="shrink-0 rounded p-0.5 cursor-pointer hover:bg-black/5 dark:hover:bg-white/10"
            aria-label={t`Dismiss`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </Alert>
    )}
    {hasUnsupportedFixedEdit && (
      <Alert role="status" className="shrink-0 rounded-none border-x-0 border-t-0 border-amber-200 bg-amber-50 text-amber-900">
        <AlertTriangle className="h-4 w-4" />
        <AlertDescription>{unsupportedFixedMessage}</AlertDescription>
      </Alert>
    )}
    <div className="flex-1 min-h-0 flex overflow-hidden">
    <div className="flex-1 flex flex-col min-w-0 relative overflow-hidden">
      {aiEditNotice && (
        <AiEditNotice notice={aiEditNotice} onDismiss={dismissAiEditNotice} />
      )}

      {/* Agent completion banner */}
      {completionBanner && (
        <div className="px-4 py-2 border-b shrink-0 bg-emerald-50 dark:bg-emerald-950/40 animate-in fade-in slide-in-from-top-2 duration-200">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-200">
              <Check className="h-3.5 w-3.5" />
              <p className="text-xs font-medium">{completionBanner.message}</p>
            </div>
            <div className="flex items-center gap-2">
              {completionBanner.targetSectionIndex !== undefined &&
                completionBanner.targetSectionIndex !== sectionIndex &&
                onNavigateSection && (
                  <button
                    type="button"
                    onClick={() => {
                      if (
                        completionBanner.targetSectionIndex !== undefined
                      ) {
                        onNavigateSection(completionBanner.targetSectionIndex)
                      }
                      setCompletionBanner(null)
                    }}
                    className="text-[11px] font-medium px-2 py-1 rounded-md bg-emerald-600 text-white hover:bg-emerald-700 transition-colors"
                  >
                    {t`View`}
                  </button>
                )}
              <button
                type="button"
                onClick={() => setCompletionBanner(null)}
                className="text-emerald-700 dark:text-emerald-300 hover:text-emerald-900 dark:hover:text-emerald-100 transition-colors"
                aria-label={t`Dismiss`}
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          </div>
        </div>
      )}

      {showAiHistory && (
        <div className="px-4 shrink-0">
          <AiEditHistoryDrawer
            open={showAiHistory}
            label={bookLabel}
            pageId={pageId}
            sectionIndex={sectionIndex}
          />
        </div>
      )}

      {renderedSection?.html && !section?.isPruned && skippedPageIds.has(pageId) && (
        <div role="status" className="mx-4 mt-2 flex shrink-0 items-center justify-between gap-3 rounded-md border border-violet-200 bg-violet-50 px-3 py-2 text-xs text-violet-900">
          <span>{t`This page was skipped in its last run. Its previous rendering is kept until it renders again.`}</span>
          <Button
            variant="outline"
            size="sm"
            className="h-7 shrink-0"
            onClick={() => storyboardRunning ? resumePages([pageId]) : startIdleRetry()}
            disabled={!storyboardRunning && idleRetryDisabled}
          >
            {storyboardRunning ? <Play className="mr-2 h-3.5 w-3.5" /> : <RotateCcw className="mr-2 h-3.5 w-3.5" />}
            {storyboardRunning ? t`Resume this page` : t`Retry this page`}
          </Button>
        </div>
      )}
      {pageRetry.error && (
        <div role="alert" className="mx-4 mt-2 shrink-0 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{pageRetry.error}</div>
      )}
      {pageRetry.dialog}

      {/* Preview — fills remaining space, scrolls independently */}
      <div
        className="flex-1 overflow-auto px-4 py-4 relative [scrollbar-gutter:stable]"
        ref={scrollContainerRef}
      >
        {previewMode === "book-frame" && <FitScaleIndicator scale={previewScale} />}
        {!section ? (
          <StageEmptyState
            icon={LayoutGrid}
            color="violet"
            title={t`No sections on this page`}
            subtitle={t`All sections have been deleted`}
          />
        ) : renderedSection?.html ? (
          <>
            {isActivitySection && (
              <StorySectionBanner
                tone="violet"
                icon={<Puzzle className="w-4 h-4" />}
                title={activityTypeLabel || t`Activity`}
                subtitle={
                  stepperEnabled
                    ? t`Interactive step-by-step activity.`
                    : t`Interactive page: AI conversion from the original PDF.`
                }
                action={
                  <div className="flex items-center gap-2">
                    {stepperEnabled ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setActivityEditorKind(kind => kind === "stepper" ? null : "stepper")}
                          className="flex items-center gap-1.5 h-7 px-3 rounded-md text-xs font-medium bg-violet-600 text-white hover:bg-violet-700 transition-colors cursor-pointer"
                        >
                          <ListChecks className="h-3.5 w-3.5" />
                          {t`Edit activity`}
                        </button>
                        <button
                          type="button"
                          onClick={handleReExtract}
                          disabled={editableBusy}
                          title={t`Rebuild the steps from the page's current content`}
                          className="flex items-center gap-1.5 h-7 px-3 rounded-md text-xs font-medium border text-muted-foreground hover:text-foreground hover:bg-accent transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          {editableBusy ? t`Rebuilding…` : t`Rebuild from page`}
                        </button>
                        <button
                          type="button"
                          onClick={handleToggleStepper}
                          disabled={editableBusy}
                          className="flex items-center gap-1.5 h-7 px-3 rounded-md text-xs font-medium border text-muted-foreground hover:text-foreground hover:bg-accent transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <PenLine className="h-3.5 w-3.5" />
                          {t`Back to classic activity`}
                        </button>
                      </>
                    ) : (
                      <>
                        {/* Content editing lives in the activity panel;
                            "Edit layout" opens the WYSIWYG editor for
                            layout/style work. */}
                        <button
                          type="button"
                          onClick={() => setActivityEditorKind(kind => kind === "classic" ? null : "classic")}
                          // Missing query data does not mean classic presentation.
                          // Wait before choosing which guarded editor owns the session.
                          disabled={!editableActivitiesQuery.data}
                          className="flex items-center gap-1.5 h-7 px-3 rounded-md text-xs font-medium bg-violet-600 text-white hover:bg-violet-700 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <ListChecks className="h-3.5 w-3.5" />
                          {t`Edit activity`}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setActivityEditorKind(null)
                            setActivityPreviewMode((v) => !v)
                          }}
                          className="flex items-center gap-1.5 h-7 px-3 rounded-md text-xs font-medium border text-muted-foreground hover:text-foreground hover:bg-accent transition-colors cursor-pointer"
                        >
                          {activityPreviewMode ? (
                            <>
                              <PenLine className="h-3.5 w-3.5" />
                              {t`Edit layout`}
                            </>
                          ) : (
                            <>
                              <Play className="h-3.5 w-3.5" />
                              {t`Try Activity`}
                            </>
                          )}
                        </button>
                        {canBeStepByStep && (
                          <button
                            type="button"
                            onClick={handleToggleStepper}
                            disabled={editableBusy}
                            className="flex items-center gap-1.5 h-7 px-3 rounded-md text-xs font-medium border text-muted-foreground hover:text-foreground hover:bg-accent transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <ListChecks className="h-3.5 w-3.5" />
                            {editableBusy ? t`Converting…` : t`Convert to step-by-step`}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                }
              />
            )}
            {previewMode === "stepper" ? (
              <>
                {editableEntry?.sourceRenderingVersion !== undefined &&
                  (page.versions.rendering ?? 0) !== editableEntry.sourceRenderingVersion && (
                    <div className="mb-2 flex justify-center">
                      <span className="text-[10px] text-amber-600 bg-amber-50 border border-amber-200 px-2 py-1 rounded">
                        {t`The section was edited after conversion — use "Rebuild from page" to refresh the steps.`}
                      </span>
                    </div>
                  )}
                <StepperActivityPreview
                  key={`stepper-${sectionIndex}-${editableVersion}`}
                  src={`${BASE_URL}/books/${bookLabel}/adt-preview/${previewSectionId}.html?embed=1&v=ea${editableVersion}`}
                  deviceView={deviceView}
                  onReady={previewReady}
                />
              </>
            ) : previewMode === "classic-activity" ? (
              <>
                {renderingDirty && (
                  <div className="mb-2 flex justify-center">
                    <span className="text-[10px] text-amber-600 bg-amber-50 border border-amber-200 px-2 py-1 rounded">
                      {t`Save changes first to preview the latest version`}
                    </span>
                  </div>
                )}
                <StepperActivityPreview
                  key={`classic-${sectionIndex}-${page.versions.rendering ?? 0}`}
                  src={`${BASE_URL}/books/${bookLabel}/adt-preview/${previewSectionId}.html?embed=1&v=${page.versions.rendering ?? 0}`}
                  deviceView={deviceView}
                  onReady={previewReady}
                />
              </>
            ) : (
              <div ref={previewContainerRef} className="relative w-full">
                <BookPreviewFrame
                  ref={previewFrameRef}
                  html={renderedSection.html}
                  onContentReady={previewReady}
                  bookLabel={bookLabel}
                  className="w-full rounded borde"
                  editable={!hasActiveTask && !storyboardRunning && !restoring}
                  prunedDataIds={prunedDataIds}
                  changedElements={changedElements}
                  onSelectElement={handleSelectElement}
                  onTextChanged={handleTextChanged}
                  applyBodyBackground={applyBodyBackground}
                  selectedDataId={selectedElement?.dataId ?? null}
                  renderWidth={DEVICE_WIDTHS[deviceView]}
                  deviceView={deviceView}
                  linkMode={activityLinkMode}
                  linkedAnchor={linkedAnchor}
                  previewAnchor={linkedAnchor ? null : hoverAnchor}
                  onLinkSelect={handleLinkSelectFromPage}
                  onLinkHover={handleAnchorHover}
                  onVisibleWidthChange={setPreviewVisibleWidth}
                  onScaleChange={setPreviewScale}
                  bodyFontFamily={pageDetail?.reflowableFontFamily ?? undefined}
                />

                <StoryboardFeedbackOverlay
                  bookLabel={bookLabel}
                  sectionId={onScreenSectionId}
                  pageSectionIds={pageSectionIds}
                  frameRef={previewFrameRef}
                  containerRef={previewContainerRef}
                  enabled={feedbackShown}
                  selectedThreadId={selectedThreadId}
                  onSelectThread={setSelectedThreadId}
                  onNavigateSection={onNavigateSection}
                />
              </div>
            )}
          </>
        ) : !section?.isPruned && skippedPageIds.has(pageId) ? (
          <div className="flex h-full w-full flex-col">
            <StageEmptyState
              icon={SkipForward}
              color="violet"
              title={t`Page skipped`}
              subtitle={
                storyboardRunning
                  ? t`This page will not be rendered in this run`
                  : t`This page has no Storyboard output yet. Retry it, or re-run Storyboard.`
              }
              cta={
                storyboardRunning ? (
                  <Button variant="outline" size="sm" onClick={() => resumePages([pageId])}>
                    <Play className="mr-2 h-4 w-4" />
                    {t`Resume this page`}
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={startIdleRetry}
                    disabled={idleRetryDisabled}
                  >
                    <RotateCcw className="mr-2 h-4 w-4" />
                    {t`Retry this page`}
                  </Button>
                )
              }
            />
          </div>
        ) : storyboardRunning && !section?.isPruned ? (
          <div className="flex h-full w-full flex-col items-center pb-8">
            <LoadingState stageSlug="storyboard" label={t`Rendering this section...`} />
            <Button variant="outline" size="sm" onClick={() => skipPages([pageId])}>
              <SkipForward className="mr-2 h-4 w-4" />
              {t`Skip this page`}
            </Button>
          </div>
        ) : (
          <StageEmptyState
            icon={LayoutGrid}
            color="violet"
            title={t`No rendered content for this section`}
            subtitle={t`This section has no storyboard rendering yet`}
          />
        )}

      </div>

      {/* Pruned section overlay */}
      {section?.isPruned && !hasActiveTask && (
        <div className="absolute inset-0 z-30 bg-background/60 backdrop-blur-[1px] flex items-center justify-center">
          <div className="flex flex-col items-center gap-3 text-center max-w-xs">
            <div className="w-10 h-10 rounded-full bg-amber-100 flex items-center justify-center">
              <EyeOff className="w-5 h-5 text-amber-600" />
            </div>
            <p className="text-sm font-medium text-muted-foreground">{t`Section pruned from flow`}</p>
            {positionedSections ? (
              <p className="text-xs text-muted-foreground">{t`This fixed layout page is excluded from the reading order. Including it again isn’t available in Storyboard.`}</p>
            ) : (
            <button
              type="button"
              onClick={toggleSectionPruned}
              className="text-xs font-medium rounded px-3 py-1.5 bg-muted hover:bg-accent hover:text-accent-foreground transition-colors cursor-pointer"
            >
              {t`Restore`}
            </button>
            )}
          </div>
        </div>
      )}

      {hasActiveTask && (
        <div className="absolute inset-0 z-[35] bg-background/50 backdrop-blur-[1px]" />
      )}
      {aiLoading && (
        <div className="absolute inset-0 z-40 bg-background/70 backdrop-blur-[2px] flex items-center justify-center">
          <div className="flex flex-col items-center gap-5 text-center max-w-xs">
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-purple-500 animate-bounce [animation-delay:0ms]" />
              <span className="w-2.5 h-2.5 rounded-full bg-purple-400 animate-bounce [animation-delay:150ms]" />
              <span className="w-2.5 h-2.5 rounded-full bg-purple-300 animate-bounce [animation-delay:300ms]" />
            </div>
            <p className="text-sm font-medium text-foreground animate-pulse">
              {aiMessages[aiMessageIdx]}
            </p>
          </div>
        </div>
      )}
      {(aiEditing ||
        (rerendering && !saving) ||
        layoutMirrorRunning ||
        generateActivityRunning) && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-40 flex flex-col items-center gap-2 animate-in fade-in slide-in-from-top-2 duration-200">
          {aiEditing && (
            <div className="flex items-center gap-2 rounded-full px-3.5 py-2 shadow-lg text-white text-xs font-medium bg-purple-600">
              <Loader2 className="h-3 w-3 animate-spin" />
              <span>{t`AI editing...`}</span>
            </div>
          )}
          {rerendering && !saving && (
            <div className="flex items-center gap-2 rounded-full px-3.5 py-2 shadow-lg text-white text-xs font-medium bg-blue-600">
              <Loader2 className="h-3 w-3 animate-spin" />
              <span>{t`Re-rendering...`}</span>
            </div>
          )}
          {layoutMirrorRunning && (
            <div className="flex items-center gap-2 rounded-full px-3.5 py-2 shadow-lg text-white text-xs font-medium bg-blue-600">
              <Loader2 className="h-3 w-3 animate-spin" />
              <span>{t`Mirroring layout...`}</span>
            </div>
          )}
          {generateActivityRunning && (
            <div className="flex items-center gap-2 rounded-full px-3.5 py-2 shadow-lg text-white text-xs font-medium bg-violet-600">
              <Loader2 className="h-3 w-3 animate-spin" />
              <span>{t`Generating activity...`}</span>
            </div>
          )}
        </div>
      )}

      {/* Slide-up HTML editor panel */}
      {htmlPreview && renderedSection && (
        <div
          ref={htmlPanelRef}
          className="border-t border-border bg-[#1e1e2e] flex flex-col shrink-0"
          style={{ height: htmlPanelHeight }}
        >
          <div
            className="flex items-center justify-center h-2 cursor-row-resize hover:bg-white/10 shrink-0"
            onMouseDown={(e) => {
              e.preventDefault()
              htmlDragging.current = true
              setHtmlDraggingActive(true)
              const startY = e.clientY
              const startH = htmlPanelRef.current?.offsetHeight ?? htmlPanelHeight
              const onMove = (ev: MouseEvent) => {
                if (!htmlDragging.current) return
                const delta = startY - ev.clientY
                const maxH = Math.floor(window.innerHeight * 0.8)
                setHtmlPanelHeight(Math.min(maxH, Math.max(150, startH + delta)))
              }
              const onUp = () => {
                htmlDragging.current = false
                setHtmlDraggingActive(false)
                document.removeEventListener("mousemove", onMove)
                document.removeEventListener("mouseup", onUp)
                htmlDragCleanup.current = null
              }
              document.addEventListener("mousemove", onMove)
              document.addEventListener("mouseup", onUp)
              htmlDragCleanup.current = onUp
            }}
          >
            <GripHorizontal className="h-3 w-3 text-gray-500" />
          </div>
          <textarea
            className="flex-1 min-h-0 w-full p-4 text-xs leading-relaxed text-gray-200 font-mono resize-none focus:outline-none bg-transparent"
            spellCheck={false}
            value={renderedSection.html ?? ""}
            onChange={(e) => {
              const base = pendingRendering ?? page.rendering
              if (!base) return
              const updated: RenderingData = {
                ...base,
                sections: base.sections.map((s) => {
                  if (s.sectionIndex !== renderIndex) return s
                  return { ...s, html: e.target.value }
                }),
              }
              setPendingRendering(updated)
            }}
          />
        </div>
      )}

      {/* Background image generation indicator — absolute to outer panel so it stays visible while scrolling */}
      {aiImageGen && (
        <div className="absolute top-3 right-3 z-40 animate-in fade-in slide-in-from-top-2 duration-200">
          <div
            className={`flex items-center gap-2 rounded-full px-3.5 py-2 shadow-lg text-white text-xs font-medium ${
              aiImageGen.status === "generating"
                ? "bg-purple-600"
                : aiImageGen.status === "done"
                  ? "bg-green-600"
                  : "bg-destructive"
            }`}
          >
            {aiImageGen.status === "generating" && (
              <>
                <Loader2 className="h-3 w-3 animate-spin" />
                <span>{t`Generating image...`}</span>
                <button
                  type="button"
                  onClick={() => {
                    setAiImageTaskId(null)
                    setAiImageTargetInfo(null)
                  }}
                  className="p-0.5 rounded-full hover:bg-white/20 transition-colors cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              </>
            )}
            {aiImageGen.status === "done" && (
              <>
                <Sparkles className="h-3 w-3" />
                <span>{t`Image generated`}</span>
              </>
            )}
            {aiImageGen.status === "error" && (
              <>
                <span>{aiImageGen.error ?? t`Generation failed`}</span>
                <button
                  type="button"
                  onClick={() => {
                    setAiImageTaskId(null)
                    setAiImageTargetInfo(null)
                  }}
                  className="p-0.5 rounded-full hover:bg-white/20 transition-colors cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Slide-out step-by-step activity editor (CMS). The key MUST include
          book+page: the component instance survives page navigation, and a
          colliding key would keep another page's draft alive — saving it
          would corrupt this page's activity. */}
      <EditableActivityPanel
          draftActionsRef={activityDraftActions}
          key={`${bookLabel}-${pageId}-${sectionIndex}`}
          open={activityEditorKind === "stepper"}
          onClose={() => setActivityEditorKind(null)}
          bookLabel={bookLabel}
          pageId={pageId}
          sectionIndex={sectionIndex}
          activity={editableEntry}
          version={editableVersion}
          activities={editableActivitiesQuery.data?.activities ?? {}}
          paletteAccent={editableActivitiesQuery.data?.paletteAccent ?? "#2563EB"}
        />

      {/* Slide-out classic-activity content editor — the non-converted
          counterpart: edits answers and data-id texts of the free-form HTML. */}
      {isActivitySection && !stepperEnabled && (
        <ClassicActivityPanel
          open={activityEditorKind === "classic"}
          onClose={() => setActivityEditorKind(null)}
          bookLabel={bookLabel}
          leaves={unprunedLeafNodes}
          answers={renderedSection?.activityAnswers}
          structure={activityStructureQuery.data?.activity ?? null}
          outline={activityStructureQuery.data?.outline ?? null}
          sectionType={section?.sectionType}
          activityTypes={
            sectionTypes
              ? Object.fromEntries(
                  Object.entries(sectionTypes).filter(([key]) => key.startsWith("activity_")),
                )
              : undefined
          }
          onChangeType={changeSectionType}
          onRegenerate={() => { setPanelOpen(true); void openRerenderBox(true) }}
          canRegenerate={
            hasStructuredTextProvider && !targetedFixedLayout && !merging && !hasActiveTask && !storyboardRunning && !saving && !renderingDirty && !dirty
          }
          onTextEdited={handleActivityPanelTextEdited}
          onAnswerEdited={updateAnswer}
          onAnswersEdited={updateAnswers}
          linkedAnchor={linkedAnchor}
          hoveredAnchor={hoverAnchor}
          linkedFromPage={linkedFromPage}
          onAnchorSelect={handleAnchorSelectFromPanel}
          onAnchorHover={handleAnchorHover}
          dirty={renderingDirty || dirty}
          saving={saving}
          onSave={() => {
            // Type/tree changes live in pending sectioning — its save path also
            // persists the rendering; generation remains an explicit action.
            if (dirty) void saveSectioning()
            else void saveRendering()
          }}
          onDiscard={discardAll}
        />
      )}

      {/* Slide-out section data panel. A positioned owner is not edited as a
          semantic section here (#1206): explain and link to Sectioning. */}
      {section && positionedSections && (
        <FixedLayoutContentPanel open={panelOpen} onClose={() => setPanelOpen(false)} bookLabel={bookLabel} pageId={pageId} />
      )}
      {section && !positionedSections && (
      <SectionEditPanel
        open={panelOpen}
        onClose={() => setPanelOpen(false)}
        section={section}
        sectionIndex={sectionIndex}
        sectionCount={sectioningData?.sections.length ?? 0}
        bookLabel={bookLabel}
        sectionTypes={sectionTypes}
        textTypes={textTypes}
        groupTypes={groupTypes}
        activityAnswers={renderedSection?.activityAnswers}
        activityHtml={renderedSection?.html}
        onChangeSectionType={changeSectionType}
        onToggleSectionPruned={toggleSectionPruned}
        onSectionChange={handleSectionChange}
        onLeafTextEdited={handleLeafTextEdited}
        onLeafDuplicated={handleLeafDuplicated}
        onLeafDeleted={handleLeafDeleted}
        onStructuralChange={handleStructuralChange}
        onMergeSection={handleMergeSection}
        onMergeCrossPage={handleMergeCrossPage}
        hasPrevPage={hasPrevPage}
        hasNextPage={hasNextPage}
        onCloneSection={handleCloneSection}
        onDeleteSection={handleDeleteSection}
        onRerender={handleRerender}
        rerenderBoxOpen={rerenderConsent !== null}
        onRerenderBoxChange={open => { void openRerenderBox(open) }}
        onRerenderDraftChange={() => { ++rerenderBoxEpoch.current }}
        replacementReady={rerenderConsent !== null && !targetedFixedLayout}
        fixedLayout={targetedFixedLayout}
        storyboardClassification={rerenderConsent?.pages[0].exists === false ? undefined : rerenderConsent?.pages[0].classification}
        onAddImage={() => setAddImageDialogOpen(true)}
        onUpdateAnswer={updateAnswer}
        versionPickerNode={
          <VersionPicker
            step="page-sectioning"
            itemId={pageId}
            currentVersion={page.versions.sectioning}
            saving={saving || restoring || hasActiveTask || storyboardRunning}
            dirty={dirty}
            bookLabel={bookLabel}
            onRestoringChange={onRestoringChange}
            onRestored={discardAll}
            onSave={saveSectioning}
            onDiscard={discardAll}
            renderSaveBar={false}
          />
        }
        merging={merging}
        cloning={cloning}
        deleting={deleting}
        saving={saving}
        pipelineRunning={storyboardRunning}
        rerendering={hasActiveTask}
        dirty={dirty}
        renderingDirty={renderingDirty}
        hasStructuredTextProvider={hasStructuredTextProvider}
      />
      )}

      {/* Transparent overlay during drag to prevent iframe from stealing mouse events */}
      {htmlDraggingActive && (
        <div className="absolute inset-0 z-50 cursor-row-resize" />
      )}
    </div>

    {/* Inline element style editor — opens automatically on selection */}
    <StyleEditorPanel
      open={!!selectedElement}
      onClose={() => setSelectedElement(null)}
      selectedDataId={selectedElement?.dataId ?? null}
      selectedTagName={selectedElement?.tagName ?? null}
      elementClasses={selectedElementClasses}
      computedTypography={selectedComputedTypography}
      elementProps={
        selectedElement && selectedInfo
          ? {
                isImage: selectedInfo.isImage,
                isContainer: selectedInfo.isContainer,
                textType: selectedInfo.textType,
                isPruned: selectedInfo.isPruned,
                ancestorPruned: selectedInfo.ancestorPruned,
                textTypes,
                imageSrc: selectedInfo.imageSrc,
                segmenting,
                // #1206: a positioned owner's prune and text roles live in its
                // semantic tree, which Storyboard never writes (Sectioning does).
                onChangeTextType:
                  storyboardRunning || selectedInfo.isContainer || positionedSections
                    ? undefined
                    : handleToolbarChangeTextType,
                // Containers with a sectioning-tree node prune like any leaf
                // (inherited prune greys and strips their contents at save).
                // Decoration containers the renderer invented have no tree
                // node to hold prune state, so they get no prune toggle —
                // Delete is their removal path. A node hidden by its pruned
                // container gets none either: its own flag changes nothing.
                onTogglePrune:
                  storyboardRunning ||
                  positionedSections ||
                  selectedInfo.ancestorPruned ||
                  (selectedInfo.isContainer && !selectedInfo.hasTreeNode)
                    ? undefined
                    : handleToolbarPrune,
                onCrop:
                  selectedInfo.isImage && !storyboardRunning
                    ? (dataId) => setCropTarget(dataId)
                    : undefined,
                onRecropFromPage:
                  selectedInfo.isImage && !storyboardRunning
                    ? handleRecropFromPage
                    : undefined,
                onReplace:
                  selectedInfo.isImage && !storyboardRunning
                    ? handleImageReplace
                    : undefined,
                onReplaceFromBook:
                  selectedInfo.isImage && !storyboardRunning
                    ? handleReplaceFromBook
                    : undefined,
                onAiImage:
                  selectedInfo.isImage && hasImageProvider && !storyboardRunning
                    ? handleAiImage
                    : undefined,
                onSegment:
                  selectedInfo.isImage && hasStructuredTextProvider && !storyboardRunning
                    ? handleSegment
                    : undefined,
                onDelete: !storyboardRunning ? handleDeleteBlock : undefined,
              }
            : null
        }
        onClassesChange={handleClassesChange}
        onStyleChange={handleStyleChange}
        deviceView={deviceView}
        isFixedLayout={isFixedLayout}
        bookLabel={bookLabel}
        pageId={pageId}
      />
    </div>
    </div>

    {/* Hidden file input for image replace */}
    <input
      ref={fileInputRef}
      type="file"
      accept="image/*"
      className="hidden"
      onChange={handleImageUpload}
    />

    {/* Image crop dialog */}
    {cropTarget && (() => {
      // Overlay the original placement only when recropping from the full page;
      // an in-place crop uses the image itself, where the full frame is correct.
      const bounds = recropPageSrc
        ? page.imagesMeta.find((m) => m.imageId === cropTarget)?.bounds
        : undefined
      return (
        <ImageCropDialog
          imageSrc={recropPageSrc ?? `${BASE_URL}/books/${bookLabel}/images/${cropTarget}`}
          initialRect={bounds ? pageBoundsToCropRect(bounds) : undefined}
          onApply={handleCropApply}
          onClose={() => { setCropTarget(null); setRecropPageSrc(null) }}
        />
      )
    })()}

    {/* Replace from book dialog */}
    {replaceFromBookTarget && (
      <ReplaceFromBookDialog
        bookLabel={bookLabel}
        currentImageId={replaceFromBookTarget}
        onSelect={handleReplaceFromBookSelect}
        onClose={() => setReplaceFromBookTarget(null)}
      />
    )}

    {/* AI image prompt dialog */}
    {aiImageDialogTarget && (
      <AiImageDialog
        currentImageSrc={`${BASE_URL}/books/${bookLabel}/images/${aiImageDialogTarget}`}
        imageId={aiImageDialogTarget}
        bookLabel={bookLabel}
        onSubmit={handleAiImageSubmit}
        onClose={() => setAiImageDialogTarget(null)}
      />
    )}

    {/* Segment preview dialog */}
    {segmentPreview && (
      <SegmentPreviewDialog
        imageSrc={segmentPreview.imageSrc}
        imageWidth={segmentPreview.imageWidth}
        imageHeight={segmentPreview.imageHeight}
        regions={segmentPreview.regions}
        onApply={handleSegmentApply}
        onClose={() => setSegmentPreview(null)}
      />
    )}

    {/* Add image dialog */}
    {addImageDialogOpen && (
      <AddImageDialog
        bookLabel={bookLabel}
        onSelectExisting={handleAddExistingImage}
        onUpload={handleAddImageUpload}
        onGenerate={hasImageProvider ? handleAddImageGenerate : undefined}
        onClose={() => setAddImageDialogOpen(false)}
      />
    )}

    {/* Layout mirror dialog */}
    {layoutMirrorOpen && (
      <LayoutMirrorDialog
        bookLabel={bookLabel}
        targetPageId={pageId}
        targetSectionIndex={sectionIndex}
        onSubmit={handleLayoutMirrorSubmit}
        onClose={() => setLayoutMirrorOpen(false)}
      />
    )}

    {/* Generate activity dialog */}
    {generateActivityOpen && (
      <GenerateActivityDialog
        anchorPageId={pageId}
        anchorPageNumber={page.pageNumber}
        onSubmit={handleGenerateActivitySubmit}
        onClose={() => setGenerateActivityOpen(false)}
      />
    )}

    {/* Merge confirmation dialog */}
    <Dialog open={!!confirmMerge && confirmMerge.scope === draftScope} onOpenChange={(open) => { if (!open) setConfirmMerge(null) }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{t`Confirm merge`}</DialogTitle>
          <DialogDescription>
            {t`Are you sure you want to ${confirmMerge?.label ?? ""}? This action cannot be undone.`}
            {confirmMerge?.consequence ? ` ${confirmMerge.consequence}` : null}
          </DialogDescription>
        </DialogHeader>
        {confirmMerge?.warning && (
          <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
            <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
            <p>{confirmMerge.warning}</p>
          </div>
        )}
        <DialogFooter>
          <button
            type="button"
            onClick={() => setConfirmMerge(null)}
            className="px-3 py-1.5 text-sm rounded border hover:bg-accent transition-colors cursor-pointer"
          >
            {t`Cancel`}
          </button>
          <button
            type="button"
            onClick={() => {
              const action = confirmMerge?.scope === draftScope ? confirmMerge.action : undefined
              setConfirmMerge(null)
              action?.()
            }}
            className="px-3 py-1.5 text-sm rounded bg-primary text-primary-foreground hover:bg-primary/90 transition-colors cursor-pointer"
          >
            {t`Continue`}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    {/* Delete section confirmation dialog */}
    <Dialog open={confirmDeleteSection} onOpenChange={setConfirmDeleteSection}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{t`Delete section`}</DialogTitle>
          <DialogDescription>
            {t`Are you sure you want to delete this section? This action cannot be undone.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <button
            type="button"
            onClick={() => setConfirmDeleteSection(false)}
            className="px-3 py-1.5 text-sm rounded border hover:bg-accent transition-colors cursor-pointer"
          >
            {t`Cancel`}
          </button>
          <button
            type="button"
            onClick={confirmAndDeleteSection}
            className="px-3 py-1.5 text-sm rounded bg-destructive text-destructive-foreground hover:bg-destructive/90 transition-colors cursor-pointer"
          >
            {t`Delete`}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </EditorBusyBoundary>
  )
}
