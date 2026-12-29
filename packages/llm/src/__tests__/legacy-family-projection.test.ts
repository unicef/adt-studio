import { describe, expect, it } from "vitest"
import fs from "node:fs"
import path from "node:path"
import { ZodError } from "zod"
import type { LegacyFamilyProjectionInput, PromptLegacyObservation } from "@adt/types"
import { projectLegacyFamilySelection } from "../legacy-family-projection.js"

// SPEC-0011 C (#1367) preparation for AC-3 / AC-12 / AC-14; closes no AC.
const SOL = "openai:gpt-6.1-sol"
const LUNA = "openai:gpt-6.1-luna"
const sha = (char: string) => char.repeat(64)
type Present = Extract<PromptLegacyObservation, { status: "present" }>
const present = (sourceId: string, digit: string): Present => ({ status: "present", sourceId, contentSha256: sha(digit) })
const absent: PromptLegacyObservation = { status: "absent" }
const unavailable: PromptLegacyObservation = { status: "unavailable" }
const LEGACY = { state: "legacy", revision: `pr1-${sha("0")}` } as const
const SOL_EDIT = present("0:.versions/page_sectioning__openai_gpt_6_1_sol", "a")
const LUNA_EDIT = present("0:.versions/page_sectioning__openai_gpt_6_1_luna", "b")
const BASE_EDIT = present("0:.versions/page_sectioning", "c")

function input(
  consumers: Array<[task: string, modelId: string]>,
  modelEdits: Record<string, PromptLegacyObservation>,
  baseEdit: PromptLegacyObservation,
  namespace: unknown = LEGACY,
) {
  return {
    family: "page_sectioning",
    namespace,
    consumers: consumers.map(([task, modelId]) => ({ task, modelId })),
    modelEdits: Object.entries(modelEdits).map(([modelId, observation]) => ({ modelId, observation })),
    baseEdit,
  } as LegacyFamilyProjectionInput
}
const one = (model: string, edit: PromptLegacyObservation, base: PromptLegacyObservation) =>
  projectLegacyFamilySelection(input([["page_sectioning", model]], { [model]: edit }, base))
const two = (sol: PromptLegacyObservation, luna: PromptLegacyObservation, base: PromptLegacyObservation) =>
  projectLegacyFamilySelection(input([["page_sectioning", SOL], ["translation", LUNA]], { [SOL]: sol, [LUNA]: luna }, base))

describe("legacy book-family selection projection", () => {
  it("AC-3: one consumer selects its effective-model edit, else the base edit, else inherit", () => {
    expect(one(SOL, SOL_EDIT, BASE_EDIT)).toEqual({
      outcome: "selected", rule: "common",
      selection: { kind: "edit", sourceId: SOL_EDIT.sourceId, contentSha256: sha("a"), candidates: [{ kind: "model", modelId: SOL }] },
      perConsumer: [{ task: "page_sectioning", modelId: SOL, selected: { kind: "edit", candidate: { kind: "model", modelId: SOL }, sourceId: SOL_EDIT.sourceId, contentSha256: sha("a") } }],
    })
    expect(one(SOL, absent, BASE_EDIT)).toMatchObject({ outcome: "selected", rule: "common", selection: { kind: "edit", sourceId: BASE_EDIT.sourceId, candidates: [{ kind: "generic" }] } })
    expect(one(SOL, absent, absent)).toMatchObject({ outcome: "selected", rule: "common", selection: { kind: "inherit" } })
  })

  it("chooses a unique common winner shared by every consumer", () => {
    const sameModel = projectLegacyFamilySelection(input([["page_sectioning", SOL], ["quiz_generation", SOL]], { [SOL]: SOL_EDIT }, BASE_EDIT))
    expect(sameModel).toMatchObject({ outcome: "selected", rule: "common", selection: { sourceId: SOL_EDIT.sourceId } })
    expect(two(absent, absent, BASE_EDIT)).toMatchObject({ outcome: "selected", rule: "common", selection: { sourceId: BASE_EDIT.sourceId } })
    expect(two(absent, absent, absent)).toMatchObject({ outcome: "selected", rule: "common", selection: { kind: "inherit" } })
    // One legacy file reached through two model ids is one source: a common winner listing both candidates.
    expect(two(SOL_EDIT, SOL_EDIT, BASE_EDIT)).toMatchObject({
      outcome: "selected", rule: "common",
      selection: { sourceId: SOL_EDIT.sourceId, candidates: [{ kind: "model", modelId: LUNA }, { kind: "model", modelId: SOL }] },
    })
  })

  it("conflicting model winners fall back to the base edit, else stay unresolved with per-model selections", () => {
    expect(two(SOL_EDIT, LUNA_EDIT, BASE_EDIT)).toMatchObject({ outcome: "selected", rule: "base-edit", selection: { sourceId: BASE_EDIT.sourceId, candidates: [{ kind: "generic" }] } })
    expect(two(SOL_EDIT, absent, BASE_EDIT)).toMatchObject({ outcome: "selected", rule: "base-edit" })
    const unresolved = two(SOL_EDIT, LUNA_EDIT, absent)
    expect(unresolved).toEqual({
      outcome: "unresolved",
      snapshot: [
        { kind: "edit", candidate: { kind: "model", modelId: LUNA }, sourceId: LUNA_EDIT.sourceId, contentSha256: sha("b") },
        { kind: "edit", candidate: { kind: "model", modelId: SOL }, sourceId: SOL_EDIT.sourceId, contentSha256: sha("a") },
      ],
      perConsumer: [
        { task: "page_sectioning", modelId: SOL, selected: unresolved.outcome === "unresolved" ? unresolved.snapshot[1] : null },
        { task: "translation", modelId: LUNA, selected: unresolved.outcome === "unresolved" ? unresolved.snapshot[0] : null },
      ],
    })
  })

  it("mixed inherit and edit is not a false common winner", () => {
    expect(two(SOL_EDIT, absent, absent)).toEqual({
      outcome: "unresolved",
      snapshot: [{ kind: "edit", candidate: { kind: "model", modelId: SOL }, sourceId: SOL_EDIT.sourceId, contentSha256: sha("a") }],
      perConsumer: [
        { task: "page_sectioning", modelId: SOL, selected: { kind: "edit", candidate: { kind: "model", modelId: SOL }, sourceId: SOL_EDIT.sourceId, contentSha256: sha("a") } },
        { task: "translation", modelId: LUNA, selected: { kind: "inherit" } },
      ],
    })
  })

  it("equal bytes from distinct sources are distinct candidates", () => {
    const solSame = present(SOL_EDIT.sourceId, "e")
    const lunaSame = present(LUNA_EDIT.sourceId, "e")
    expect(two(solSame, lunaSame, BASE_EDIT)).toMatchObject({ outcome: "selected", rule: "base-edit" })
    const unresolved = two(solSame, lunaSame, absent)
    expect(unresolved.outcome === "unresolved" && unresolved.snapshot.map((entry) => entry.sourceId)).toEqual([LUNA_EDIT.sourceId, SOL_EDIT.sourceId])
    // A base edit with the model edit's bytes is still a different source.
    expect(two(solSame, absent, present(BASE_EDIT.sourceId, "e"))).toMatchObject({ outcome: "selected", rule: "base-edit", selection: { sourceId: BASE_EDIT.sourceId } })
  })

  it("AC-14: off-model-only copies stay inactive across a frozen model switch; an initialized namespace is never re-projected", () => {
    // Only a Sol legacy copy exists. Projected on Luna it is never chosen and nothing is invented.
    expect(one(LUNA, absent, absent)).toMatchObject({ outcome: "selected", selection: { kind: "inherit" } })
    // Before materialization the read-only projection follows the frozen model: Sol still resolves Sol's copy.
    expect(one(SOL, SOL_EDIT, absent)).toMatchObject({ outcome: "selected", selection: { sourceId: SOL_EDIT.sourceId } })
    // Once a namespace is committed (inherit materialized on Luna), switching to Sol does not reactivate it.
    const materialized = {
      state: "materialized", revision: LEGACY.revision, generation: 1, selected: null,
      selection: { format: 1, selectionId: "00000000-0000-4000-8000-000000000001", generation: 1, previousSelectionId: null, createdAt: "2026-12-27T00:00:00.000Z", kind: "inherit", cause: "reset" },
    }
    for (const model of [SOL, LUNA]) {
      expect(projectLegacyFamilySelection(input([["page_sectioning", model]], { [model]: model === SOL ? SOL_EDIT : absent }, absent, materialized)))
        .toEqual({ outcome: "initialized", state: "materialized" })
    }
  })

  it("never converts an unreadable namespace or an undecided observation into inherit", () => {
    expect(projectLegacyFamilySelection(input([["page_sectioning", SOL]], { [SOL]: absent }, absent, { state: "unreadable", code: "PROMPT_STORE_CORRUPT" })))
      .toEqual({ outcome: "unavailable", cause: "namespace-unreadable", code: "PROMPT_STORE_CORRUPT" })
    expect(one(SOL, unavailable, BASE_EDIT)).toEqual({ outcome: "unavailable", cause: "model-edit-unavailable", code: null })
    expect(one(SOL, absent, unavailable)).toEqual({ outcome: "unavailable", cause: "base-edit-unavailable", code: null })
    expect(two(SOL_EDIT, LUNA_EDIT, unavailable)).toEqual({ outcome: "unavailable", cause: "base-edit-unavailable", code: null })
    // The legacy reader never consults the base when the model edit exists.
    expect(one(SOL, SOL_EDIT, unavailable)).toMatchObject({ outcome: "selected", selection: { sourceId: SOL_EDIT.sourceId } })
    // A namespace state that does not parse is malformed input, not legacy.
    expect(() => projectLegacyFamilySelection(input([["page_sectioning", SOL]], { [SOL]: absent }, absent, { state: "materialized" }))).toThrow(ZodError)
  })

  it("refuses duplicate, malformed and incomplete input", () => {
    const good = input([["page_sectioning", SOL], ["translation", LUNA]], { [SOL]: SOL_EDIT, [LUNA]: absent }, BASE_EDIT)
    const bad: unknown[] = [
      { ...good, consumers: [...good.consumers, { task: "page_sectioning", modelId: LUNA }] },
      { ...good, modelEdits: [...good.modelEdits, { modelId: SOL, observation: absent }] },
      { ...good, modelEdits: good.modelEdits.slice(0, 1) },
      { ...good, modelEdits: [...good.modelEdits, { modelId: "openai:other", observation: absent }] },
      { ...good, modelEdits: [{ modelId: SOL, observation: SOL_EDIT }, { modelId: LUNA, observation: present(SOL_EDIT.sourceId, "f") }] },
      { ...good, baseEdit: present(SOL_EDIT.sourceId, "a") },
      { ...good, consumers: [] },
      { ...good, family: "Page-Sectioning" },
      { ...good, extra: true },
      { ...good, baseEdit: { status: "present", sourceId: "x", contentSha256: "nope" } },
      { ...good, consumers: [{ task: "page_sectioning" }] },
      { ...good, namespace: undefined },
    ]
    for (const value of bad) expect(() => projectLegacyFamilySelection(value)).toThrow(ZodError)
  })

  it("is deterministic over input order and leaves its frozen input unchanged", () => {
    const freeze = <T>(value: T): T => {
      if (value && typeof value === "object") { Object.values(value).forEach(freeze); Object.freeze(value) }
      return value
    }
    const forward = input([["page_sectioning", SOL], ["translation", LUNA], ["easy_read", LUNA]], { [SOL]: SOL_EDIT, [LUNA]: LUNA_EDIT }, absent)
    const reversed = { ...forward, consumers: [...forward.consumers].reverse(), modelEdits: [...forward.modelEdits].reverse() }
    const before = JSON.stringify(forward)
    const result = projectLegacyFamilySelection(freeze(forward))
    expect(JSON.stringify(forward)).toBe(before)
    expect(projectLegacyFamilySelection(freeze(reversed))).toEqual(result)
    expect(result.outcome === "unresolved" && result.perConsumer.map((entry) => entry.task)).toEqual(["easy_read", "page_sectioning", "translation"])
    expect(Object.isFrozen(result) && result.outcome === "unresolved" && Object.isFrozen(result.snapshot[0]!.candidate)).toBe(true)
  })
})

describe("legacy family projection dormancy and purity", () => {
  const packageRoot = path.resolve(import.meta.dirname, "../..")
  const text = fs.readFileSync(path.join(packageRoot, "src/legacy-family-projection.ts"), "utf8")

  it("imports only @adt/types and reads no filesystem, environment, clock or randomness", () => {
    const specifiers = [...text.matchAll(/from "([^"]+)"/g)].map((match) => match[1])
    expect(specifiers).toEqual(["@adt/types"])
    expect(text).not.toMatch(/process\.|node:|Date|Math\.random|randomUUID|STEP_TASK_MODEL_TARGETS|require\(/)
  })

  it("is exported from no entry point and is imported only by the prompt-input producer", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8")) as { exports: Record<string, string> }
    expect(Object.values(manifest.exports).some((target) => target.includes("legacy-family-projection"))).toBe(false)
    const repo = path.resolve(packageRoot, "../..")
    const found: string[] = []
    const walk = (folder: string) => {
      for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        const file = path.join(folder, entry.name)
        if (entry.isDirectory()) {
          if (!/^(node_modules|dist.*|out|build|release|coverage|__tests__|\..*)$/.test(entry.name)) walk(file)
        } else if (/\.[cm]?[jt]sx?$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name) && entry.name !== "legacy-family-projection.ts" &&
          /legacy-family-projection|projectLegacyFamilySelection/.test(fs.readFileSync(file, "utf8"))) {
          found.push(path.relative(repo, file).split(path.sep).join("/"))
        }
      }
    }
    for (const tier of ["packages", "apps", "scripts"]) walk(path.join(repo, tier))
    // prompt-inputs.ts evaluates it only under explicit `namespace` precedence
    // (see prompt-inputs.test.ts); production callers pass `legacy`.
    expect(found).toEqual(["packages/llm/src/prompt-inputs.ts"])
  })
})
