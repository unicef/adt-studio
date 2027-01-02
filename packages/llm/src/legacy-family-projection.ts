/**
 * SPEC-0011 slice C (#1367): pure legacy book-family selection projection.
 *
 * Not exported from the package index or an internal entry point. Its only
 * importer is `prompt-inputs.ts`, which evaluates it as recorded evidence and
 * only under the explicit `namespace` precedence; production passes `legacy`,
 * so it never runs there and never chooses bytes. It predicts the family
 * selection D (#1368) would materialize for a legacy book family, following the
 * transition contract's D rule; production keeps the historical model-first
 * resolution until D activates the new precedence.
 *
 * Pure: no filesystem, model configuration, environment, clock or randomness.
 * The adapter supplies frozen observations from the supported legacy reader and
 * the effective models resolved upstream; this function only decides. It never
 * mutates its input and returns a deeply frozen result whose order does not
 * depend on input order.
 *
 * Not claimed here: reading or enumerating legacy history (off-model copies are
 * simply never selected; retaining them is D's), materialization, consent
 * translation, or that the supplied consumers are every consumer of the family.
 */
import {
  LegacyFamilyProjection,
  LegacyFamilyProjectionInput,
  promptCandidateId,
  type PromptCandidate,
  type PromptLegacyConsumerSelection,
} from "@adt/types"

type Edit = Extract<PromptLegacyConsumerSelection["selected"], { kind: "edit" }>
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

/** Throws a ZodError for malformed, duplicate or incomplete input: that is an adapter defect, not a state. */
export function projectLegacyFamilySelection(rawInput: unknown): LegacyFamilyProjection {
  const input = LegacyFamilyProjectionInput.parse(rawInput)
  const done = (result: LegacyFamilyProjection) => deepFreeze(LegacyFamilyProjection.parse(result))

  const namespace = input.namespace
  if (namespace.state === "unreadable") return done({ outcome: "unavailable", cause: "namespace-unreadable", code: namespace.code })
  if (namespace.state !== "legacy") return done({ outcome: "initialized", state: namespace.state })

  const modelEdit = new Map(input.modelEdits.map((entry) => [entry.modelId, entry.observation]))
  const base = input.baseEdit
  const generic: PromptCandidate = { kind: "generic" }
  const perConsumer: PromptLegacyConsumerSelection[] = []
  for (const consumer of [...input.consumers].sort((a, b) => compare(a.task, b.task))) {
    const own = modelEdit.get(consumer.modelId)!
    if (own.status === "unavailable") return done({ outcome: "unavailable", cause: "model-edit-unavailable", code: null })
    let selected: PromptLegacyConsumerSelection["selected"]
    if (own.status === "present") {
      selected = { kind: "edit", candidate: { kind: "model", modelId: consumer.modelId }, sourceId: own.sourceId, contentSha256: own.contentSha256 }
    } else if (base.status === "unavailable") {
      return done({ outcome: "unavailable", cause: "base-edit-unavailable", code: null })
    } else {
      selected = base.status === "present"
        ? { kind: "edit", candidate: generic, sourceId: base.sourceId, contentSha256: base.contentSha256 }
        : { kind: "inherit" }
    }
    perConsumer.push({ task: consumer.task, modelId: consumer.modelId, selected })
  }

  // Source identity, never bytes, decides a common winner.
  const winners = new Set(perConsumer.map(({ selected }) => (selected.kind === "edit" ? `edit:${selected.sourceId}` : "inherit")))
  if (winners.size === 1) {
    const first = perConsumer[0]!.selected
    if (first.kind === "inherit") return done({ outcome: "selected", rule: "common", selection: { kind: "inherit" }, perConsumer })
    const candidates = new Map(perConsumer.map(({ selected }) => [promptCandidateId((selected as Edit).candidate), (selected as Edit).candidate]))
    return done({
      outcome: "selected",
      rule: "common",
      selection: {
        kind: "edit",
        sourceId: first.sourceId,
        contentSha256: first.contentSha256,
        candidates: [...candidates].sort(([a], [b]) => compare(a, b)).map(([, candidate]) => candidate),
      },
      perConsumer,
    })
  }
  if (base.status === "unavailable") return done({ outcome: "unavailable", cause: "base-edit-unavailable", code: null })
  if (base.status === "present") {
    return done({
      outcome: "selected",
      rule: "base-edit",
      selection: { kind: "edit", sourceId: base.sourceId, contentSha256: base.contentSha256, candidates: [generic] },
      perConsumer,
    })
  }
  // No base edit exists here, so every edit is a model edit; at least one exists.
  const snapshot = new Map<string, Edit>()
  for (const { selected } of perConsumer) if (selected.kind === "edit") snapshot.set(promptCandidateId(selected.candidate), selected)
  return done({
    outcome: "unresolved",
    snapshot: [...snapshot].sort(([a], [b]) => compare(a, b)).map(([, edit]) => edit),
    perConsumer,
  })
}
