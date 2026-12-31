import { WebRenderingOutput, type StoryboardClassification, type StoryboardMergeState, type StoryboardRenderOrigin, type StoryboardConsent, type StoryboardProtectionSnapshot, type StoryboardPageProtection, type StoryboardWorkPlan, type StoryboardWorkItem, type StoryboardWorkProjection } from "@adt/types"
import { canonicalJson } from "@adt/types/fingerprint"
import { SectioningSafetyError } from "./sectioning-errors.js"

/** Only stored server output may be passed here. Admission strips metadata from
 * editor requests; import seeds/replays retain the imported trust boundary. */
export function classifyStoryboardRendering(data: unknown, pageId?: string): StoryboardClassification {
  const parsed = WebRenderingOutput.safeParse(data)
  if (!parsed.success) return "unknown"
  const value = parsed.data
  if (value.source === "manual") return "manual"
  if (value.imported) return "unknown"
  if (value.mergeState) {
    if (pageId && !value.mergeState.pageIds.includes(pageId)) return "unknown"
    if (value.mergeState.scope === "page") {
      return value.sections.length === 0 && value.mergeState.pageIds.length === 2
        && new Set(value.mergeState.pageIds).size === 2 && value.mergeState.sectionIds.length === 0
        ? "merge-invalidated" : "unknown"
    }
    // A same-page merge never makes edited siblings replaceable.
    if (!value.mergeState.sectionIds.length) return "unknown"
  }
  return value.source === "ai" ? "ai" : "unknown"
}

/** A selected null is missing output, including resets made before origin
 * tracking. Non-null empty or unreadable output remains present and protected. */
export function storyboardRenderingExists(data: unknown, version: number): boolean {
  return version > 0 && data !== null
}

/** Compare the persisted editable surface, not diagnostics or client origin.
 * HTML is deliberately not whitespace-normalized: scripts, CSS, inline spaces
 * and element typography are meaningful user content. Ownership normalization
 * must be applied identically to both operands before calling this helper. */
export function storyboardContentEqual(before: unknown, after: unknown): boolean {
  const a = WebRenderingOutput.safeParse(before)
  const b = WebRenderingOutput.safeParse(after)
  if (!a.success || !b.success) return false
  const content = (value: WebRenderingOutput) => value.sections.map(({ reasoning: _reason, activityReasoning: _activity, ownerReview: _review, promptInputs: _record, ...section }) => section)
  return canonicalJson(content(a.data)) === canonicalJson(content(b.data))
}

/** Apply a server-admitted operation. The next payload's origin is untrusted;
 * automatic/partial work carries origin from the previous selected version.
 * Spread next so future generation/acceptance evidence is not erased here. */
export function stampStoryboardRendering(previous: unknown, next: WebRenderingOutput, origin: StoryboardRenderOrigin, admittedMissing = false): WebRenderingOutput {
  const before = WebRenderingOutput.safeParse(previous)
  const { source: _source, imported: _imported, mergeState: _merge, renderTreeVersion: _tree, ...stamped } = next
  // SPEC-0011 AC-12: an entry's captured prompt inputs are server-owned. No
  // stamped write carries or accepts one; only the guarded generated
  // publication that produced the entry attaches it, after stamping.
  const content = { ...stamped, sections: stamped.sections.map(({ promptInputs: _record, ...entry }) => entry) }
  const retained: WebRenderingOutput = {
    ...content,
    ...(before.success && before.data.renderTreeVersion ? { renderTreeVersion: before.data.renderTreeVersion } : {}),
    ...(before.success && before.data.source ? { source: before.data.source } : {}),
    ...(before.success && before.data.imported ? { imported: true as const } : {}),
    ...(before.success && before.data.mergeState ? { mergeState: before.data.mergeState } : {}),
  }
  if (origin.kind === "editor" || origin.kind === "assistant") {
    if (storyboardContentEqual(previous, next)) return retained
    return { ...content, ...(before.success && before.data.renderTreeVersion ? { renderTreeVersion: before.data.renderTreeVersion } : {}), source: "manual" }
  }
  if ((origin.kind === "page-rerender" || origin.kind === "section-rerender" || origin.kind === "activity-regenerate") && origin.userInstruction?.trim()) {
    return { ...content, ...(before.success && before.data.renderTreeVersion ? { renderTreeVersion: before.data.renderTreeVersion } : {}), source: "manual" }
  }
  // A scoped fill has no authored page classification to retain when the
  // admitted output was genuinely missing. Keep its remaining owners eligible;
  // typed deliberate edits already took the manual branch above.
  if ((previous == null || admittedMissing) && origin.scope === "section" && ["automatic", "unprune", "section-rerender", "activity-regenerate"].includes(origin.kind)) {
    return { ...content, source: "ai" }
  }
  if (origin.kind === "stage" || origin.kind === "page-rerender" || (origin.kind === "merge-render" && origin.scope === "page")) {
    return { ...content, source: "ai" }
  }
  if (origin.kind === "merge-render") {
    const { mergeState: _consumed, ...result } = retained
    return result
  }
  return retained
}

/** A new imported projection is protected even when its bytes claim ai or a
 * pending merge. The immutable source archive/history is left unchanged. */
export function protectImportedStoryboard(data: WebRenderingOutput): WebRenderingOutput {
  const { source, mergeState: _merge, renderTreeVersion: _foreignTree, ...content } = data
  return { ...content, imported: true, ...(source === "manual" ? { source } : {}) }
}

/** Versioned structural result, not generated output. Call only inside the
 * guarded merge transaction and persist both cross-page participants together. */
export function markStoryboardMerge(previous: WebRenderingOutput, mergeState: StoryboardMergeState): WebRenderingOutput {
  if (mergeState.scope === "page") {
    const { source: _source, imported: _imported, ...content } = previous
    return { ...content, sections: [], mergeState }
  }
  // A further structural merge cannot turn an already cleared page into a
  // protected partial page. Its entire missing rendering still needs filling.
  if (classifyStoryboardRendering(previous) === "merge-invalidated") return previous
  // Not generated output, and the merge rewrites entries: it keeps no
  // captured prompt-input record (SPEC-0011 AC-12).
  return { ...previous, sections: previous.sections.map(({ promptInputs: _record, ...entry }) => entry), mergeState }
}

const refuseConsent = () => new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Saved content or replacement scope changed. Review the current pages and try again.")

/** Pure receipt comparison; the caller must recapture current state under writer
 * admission, queued execution and publication. Matching numeric versions alone
 * never proves book/input/owner identity. */
export function assertStoryboardSnapshotConsent(snapshot: StoryboardProtectionSnapshot, consent: StoryboardConsent, action: StoryboardConsent["action"]): void {
  if (consent.action !== action || consent.inputReceipt !== snapshot.inputReceipt) throw refuseConsent()
  if (!consent.pages.length || new Set(consent.pages.map(p => p.pageId)).size !== consent.pages.length || new Set(consent.sectionIds).size !== consent.sectionIds.length) throw refuseConsent()
  for (const page of consent.pages) {
    const current = snapshot.pages.find(p => p.pageId === page.pageId)
    if (!current || canonicalJson(current) !== canonicalJson(page)) throw refuseConsent()
  }
  if (snapshot.layoutSwitch && (action !== "layout-switch" || consent.pages.length !== snapshot.pages.length)) throw refuseConsent()
  if (!snapshot.layoutSwitch && action === "layout-switch") throw refuseConsent()
  const owners = new Set(consent.pages.flatMap(p => p.sectionIds))
  if (consent.sectionIds.some(owner => !owners.has(owner))) throw refuseConsent()
}

/** One projection for dialog counts and execution. #1205 can narrow known AI
 * only; protection, missing/merge fill and layout-window replacement remain
 * authoritative here. This predicate is server code, not request input. */
export function planStoryboardWork(
  snapshot: StoryboardProtectionSnapshot,
  consent?: StoryboardConsent,
  eligibleAi: (page: StoryboardPageProtection) => boolean | readonly string[] = () => true,
): StoryboardWorkPlan {
  if (consent) assertStoryboardSnapshotConsent(snapshot, consent, snapshot.layoutSwitch ? "layout-switch" : "stage")
  const selected = new Set(consent?.pages.map(p => p.pageId) ?? [])
  const manual = snapshot.pages.filter(p => p.legacyBlank !== "no-content" && p.exists && p.classification === "manual")
  const unknown = snapshot.pages.filter(p => p.legacyBlank !== "no-content" && p.exists && p.classification === "unknown")
  const work: StoryboardWorkItem[] = []
  for (const page of snapshot.pages) {
    if (page.legacyBlank === "no-content") continue
    if (snapshot.layoutSwitch || selected.has(page.pageId) || !page.exists || page.classification === "merge-invalidated") {
      work.push({ pageId: page.pageId })
    } else if (page.classification === "ai") {
      const eligibility = eligibleAi(page)
      if (eligibility === true) work.push({ pageId: page.pageId })
      else if (Array.isArray(eligibility) && eligibility.length) {
        if (new Set(eligibility).size !== eligibility.length || eligibility.some(id => !page.sectionIds.includes(id))) throw refuseConsent()
        work.push({ pageId: page.pageId, sectionIds: [...eligibility] })
      }
    }
  }
  return { work, manual, unknown, workCount: work.length }
}

/** Counts and checkbox deltas are derived from the same policy as execution.
 * Consumer reuse supplies its known-AI predicate here as well as at publication. */
export function projectStoryboardWork(snapshot: StoryboardProtectionSnapshot,
  eligibleAi: (page: StoryboardPageProtection) => boolean | readonly string[] = () => true,
): StoryboardWorkProjection {
  const plan = planStoryboardWork(snapshot, undefined, eligibleAi)
  return { ...plan, replacementWork: {
    manual: plan.manual.map(page => ({ pageId: page.pageId })),
    unknown: plan.unknown.map(page => ({ pageId: page.pageId })),
  } }
}
