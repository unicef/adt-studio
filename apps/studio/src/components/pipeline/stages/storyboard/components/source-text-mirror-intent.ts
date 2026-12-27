import { useMemo, useRef, type RefObject } from "react"
import type { PageSectioningSection } from "@adt/types"

/**
 * Local, draft-scoped record of which edit events produced the current
 * Storyboard draft. It only chooses which save command to send; the server
 * reads the selected originals and derives the result and its classification.
 * Each change replaces the record, so a save can match its exact captured
 * record when it is acknowledged.
 */
export interface SourceTextMirrorIntent {
  readonly scope: object
  /** Sticky: a direct, inspector, answer, image, element, HTML or structural edit. */
  readonly ordinary: boolean
  /** A source-tree text edit was mirrored into the preview. */
  readonly mirrored: boolean
  /** A text-only tree change has not yet been mirrored. */
  readonly awaitingMirror: boolean
}

/**
 * How the next draft write should be recorded. Unmarked writes are ordinary
 * edits; `preserve` keeps the record (acknowledgement rebases).
 */
type WriteKind = "source" | "mirror" | "preserve"

const fresh = (scope: object, ordinary = false): SourceTextMirrorIntent => ({ scope, ordinary, mirrored: false, awaitingMirror: false })

export const canUseSourceTextMirror = (intent: SourceTextMirrorIntent) =>
  intent.mirrored && !intent.ordinary && !intent.awaitingMirror

const withoutLeafText = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(withoutLeafText)
  if (!value || typeof value !== "object") return value
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "text").map(([key, child]) => [key, withoutLeafText(child)]))
}

/** True only when the tree change edits node text and nothing else. */
export const isTextOnlySectionChange = (prev: PageSectioningSection | undefined, next: PageSectioningSection) =>
  !!prev && prev.nodes !== next.nodes
  && JSON.stringify({ ...prev, nodes: withoutLeafText(prev.nodes) }) === JSON.stringify({ ...next, nodes: withoutLeafText(next.nodes) })

export function useSourceTextMirrorIntent(
  draft: RefObject<{ scope: object; sectioning: unknown; rendering: unknown }>,
  inspectorHtml: RefObject<unknown>,
) {
  const intentRef = useRef<SourceTextMirrorIntent | null>(null)
  const kindRef = useRef<WriteKind | null>(null)
  return useMemo(() => {
    const current = (): SourceTextMirrorIntent => {
      const { scope, sectioning, rendering } = draft.current
      const intent = intentRef.current
      if (intent?.scope === scope) return intent
      // A draft carried across a scope change has unknown origin.
      return (intentRef.current = fresh(scope, intent !== null && !!(sectioning || rendering || inspectorHtml.current)))
    }
    const withKind = <T,>(kind: WriteKind, run: () => T): T => {
      const previous = kindRef.current
      kindRef.current = kind
      try { return run() } finally { kindRef.current = previous }
    }
    const record = (patch: Partial<SourceTextMirrorIntent>) => { intentRef.current = { ...current(), ...patch } }
    return {
      current,
      reset: () => { intentRef.current = fresh(draft.current.scope) },
      /** Resets only when the acknowledged save sent this exact record. */
      acknowledge: (sent: SourceTextMirrorIntent) => { if (intentRef.current === sent) intentRef.current = fresh(sent.scope) },
      ordinary: () => record({ ordinary: true }),
      /** The server refused this exact record's mirror: only while it is still
       * current, route its next deliberate Save through the ordinary save. */
      refuseMirror: (sent: SourceTextMirrorIntent) => {
        if (intentRef.current !== sent || draft.current.scope !== sent.scope) return false
        intentRef.current = { ...sent, ordinary: true }
        return true
      },
      sourceWritten: () => {
        if (kindRef.current === "preserve") return
        record(kindRef.current === "source" ? { awaitingMirror: true } : { ordinary: true })
      },
      renderingWritten: () => {
        if (kindRef.current === "preserve") return
        record(kindRef.current === "mirror" ? { mirrored: true, awaitingMirror: false } : { ordinary: true })
      },
      /** Runs a text-only source-tree write. */
      asSourceText: <T,>(run: () => T): T => withKind("source", run),
      /** Runs the source-tree text mirror into the preview HTML. */
      asMirror: <T,>(run: () => T): T => withKind("mirror", run),
      /** Runs an acknowledgement rebase without recording an edit. */
      preserving: <T,>(run: () => T): T => withKind("preserve", run),
    }
  }, [draft, inspectorHtml])
}
