import { configHash } from "@adt/storage"
import type { StoryboardContextClosureReceipt, StoryboardProtectionSnapshot, StoryboardRenderRequest } from "@adt/types"
import { canonicalJson } from "@adt/types/fingerprint"
import { SectioningSafetyError } from "./sectioning-errors.js"

const definition = "storyboard-context-closure-v1" as const
const refuse = () => new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Review the current Storyboard inputs before retrying.")

/** Bind the original protected state and exact validated instruction/scope to
 * the evidence produced by the real async prompt evaluator. The evidence
 * digests cover context snapshots, source text and ordered lookup facts. */
export function storyboardContextClosureReceipt(
  snapshot: StoryboardProtectionSnapshot,
  request: Pick<StoryboardRenderRequest, "pageId" | "origin" | "sectionIds">,
  baseInputsDigest: string,
  evaluations: readonly { sectionId: string; name: string; modelId: string | null; contextDigest: string; digest: string; outcome: "rendered" | "missing-template" | "missing-target" | "failed" }[],
  requiredSectionIds: readonly string[],
): StoryboardContextClosureReceipt {
  const page = snapshot.pages.find(page => page.pageId === request.pageId)
  if (!page || new Set(request.sectionIds).size !== request.sectionIds.length) throw refuse()
  const allowed = new Set(request.origin.scope === "section" ? request.sectionIds : page.sectionIds)
  const required = new Set(requiredSectionIds)
  if (evaluations.length === 0 || new Set(evaluations.map(evaluation => evaluation.sectionId)).size !== evaluations.length ||
      required.size !== requiredSectionIds.length || required.size !== evaluations.length ||
      evaluations.some(evaluation => evaluation.outcome !== "rendered" || !allowed.has(evaluation.sectionId) || !required.has(evaluation.sectionId))) throw refuse()
  const requestDigest = configHash(canonicalJson({
    definition, pageId: request.pageId, pageReceipt: page.receipt,
    inputReceipt: snapshot.inputReceipt, configurationReceipt: snapshot.configurationReceipt,
    baseInputsDigest, origin: request.origin, sectionIds: [...request.sectionIds].sort(),
  }))
  return Object.freeze({
    definition, pageId: request.pageId, requestDigest,
    closureDigest: configHash(canonicalJson({ definition, requestDigest, phase: "initial-render", evaluations })),
  })
}

/** Check optional wire evidence against fresh operation-owned evidence.
 * Optional transport never makes required replacement evidence optional.
 * Ordinary requests without replacement consent still use a fresh prepared
 * capture; this function does not itself grant any rendering authority. */
export function assertStoryboardContextClosures(
  expected: readonly StoryboardContextClosureReceipt[],
  supplied: readonly StoryboardContextClosureReceipt[] | undefined,
  intendedPageIds: readonly string[],
  replacementPageIds: readonly string[],
  /** Fresh producer proof that these requests require no extra context
   * closure. Omitted preparation is never inferred to mean static. */
  staticPageIds: readonly string[] = [],
): void {
  const scope = new Set(intendedPageIds)
  if (scope.size !== intendedPageIds.length) throw refuse()
  const index = (values: readonly StoryboardContextClosureReceipt[]) => {
    const result = new Map<string, StoryboardContextClosureReceipt>()
    for (const value of values) {
      if (value.definition !== definition || !scope.has(value.pageId) || result.has(value.pageId)) throw refuse()
      result.set(value.pageId, value)
    }
    return result
  }
  const fresh = index(expected)
  const staticPages = new Set(staticPageIds)
  if (staticPages.size !== staticPageIds.length || staticPageIds.some(id => !scope.has(id) || fresh.has(id)) ||
      intendedPageIds.some(id => !fresh.has(id) && !staticPages.has(id))) throw refuse()
  const received = index(supplied ?? [])
  for (const [pageId, value] of received) {
    const current = fresh.get(pageId)
    if (!current || current.requestDigest !== value.requestDigest || current.closureDigest !== value.closureDigest) throw refuse()
  }
  for (const pageId of replacementPageIds) {
    if (!scope.has(pageId)) throw refuse()
    if (fresh.has(pageId) && !received.has(pageId)) throw refuse()
  }
}
