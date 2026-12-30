import { describe, expect, it } from "vitest"
import type { CapturedPromptInput, GlossaryItem } from "@adt/types"
import type { GlossaryConfig } from "../glossary.js"
import { mergeGeneratedGlossaryWithManualItems } from "../glossary.js"
import { glossaryGenerationRecipe } from "../glossary-generation-evidence.js"

const config: GlossaryConfig = { promptName: "glossary", modelId: "openai:gpt-4.1", maxRetries: 5, language: "en", batchSize: 10 }
// Only the identity fields the recipe reads; the rest of a capture is not consumed.
const prompt = {
  name: "glossary",
  model: { promptModelId: null },
  selection: { resolvedName: "glossary" },
  content: { sha256: "a".repeat(64), closureDigest: "b".repeat(64) },
} as unknown as CapturedPromptInput
const pageTexts = [{ pageNumber: 1, text: "Cells" }, { pageNumber: 2, text: "Roots" }]
const recipe = (overrides: { config?: Partial<GlossaryConfig>; pageTexts?: typeof pageTexts; prompt?: CapturedPromptInput; backend?: string } = {}) =>
  glossaryGenerationRecipe({
    config: { ...config, ...overrides.config },
    prepared: { pageTexts: overrides.pageTexts ?? pageTexts },
    prompt: "prompt" in overrides ? overrides.prompt : prompt,
    backend: "backend" in overrides ? overrides.backend : "backend-1",
  })
const term = (word: string, extra: Partial<GlossaryItem> = {}): GlossaryItem => ({ word, definition: `${word} def`, variations: [], emojis: [], ...extra })

describe("glossaryGenerationRecipe", () => {
  it("is deterministic and sensitive to every consumed input", () => {
    const base = recipe()
    expect(recipe()).toBe(base)
    const changed = [
      recipe({ pageTexts: [pageTexts[1], pageTexts[0]] }),
      recipe({ pageTexts: [{ ...pageTexts[0], text: "Cell walls" }, pageTexts[1]] }),
      recipe({ config: { batchSize: 5 } }),
      recipe({ config: { language: "fr" } }),
      recipe({ config: { modelId: "openai:other" } }),
      recipe({ config: { maxRetries: 2 } }),
      recipe({ config: { amount: "concise" } }),
      recipe({ config: { userPrompt: "Biology only" } }),
      recipe({ config: { seedTerms: [term("Root", { id: "s1" })] } }),
      recipe({ config: { seedTerms: [term("Root", { id: "s1", definition: "Other" })] } }),
      recipe({ config: { promptName: "glossary_v2" } }),
      recipe({ prompt: { ...prompt, content: { ...prompt.content, sha256: "c".repeat(64) } } as CapturedPromptInput }),
      recipe({ backend: "backend-2" }),
    ]
    expect(new Set([base, ...changed]).size).toBe(changed.length + 1)
  })

  it("is the empty text list when nothing is sent, and null when a request cannot be certified", () => {
    const empty = recipe({ pageTexts: [] })
    expect(empty).toMatch(/^[a-f0-9]{64}$/)
    expect(recipe({ pageTexts: [], config: { modelId: "x", amount: "concise" }, prompt: undefined, backend: undefined })).toBe(empty)
    expect(recipe({ prompt: undefined })).toBeNull()
    expect(recipe({ backend: undefined })).toBeNull()
  })
})

describe("mergeGeneratedGlossaryWithManualItems: unknown authorship", () => {
  const generated = { items: [term("Cell", { source: "ai", definition: "AI cell" }), term("Stoma", { source: "ai" })], pageCount: 1, generatedAt: "now" }

  it("keeps an unknown term with a generated word exactly, without an AI overwrite or a duplicate", () => {
    const unknown = term("cell", { id: "gl001", definition: "Teacher cell", imageId: "img" })
    const merged = mergeGeneratedGlossaryWithManualItems(generated, [unknown]).items
    expect(merged.filter((item) => item.word.toLowerCase() === "cell")).toEqual([unknown])
    expect(merged.find((item) => item.word === "Stoma")).toMatchObject({ source: "ai" })
  })

  it("keeps an unknown pruned term pruned and unstamped, and drops its generated duplicate", () => {
    const pruned = term("Stoma", { id: "gl002", pruned: true })
    const merged = mergeGeneratedGlossaryWithManualItems(generated, [pruned]).items
    expect(merged.filter((item) => item.word === "Stoma")).toEqual([pruned])
  })

  it("still relabels a manual term manual over the generated one", () => {
    const merged = mergeGeneratedGlossaryWithManualItems(generated, [term("Cell", { id: "gl003", source: "manual", definition: "Mine" })]).items
    expect(merged.filter((item) => item.word === "Cell")).toEqual([expect.objectContaining({ id: "gl003", source: "manual", definition: "Mine" })])
  })
})
