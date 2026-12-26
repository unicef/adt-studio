import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { createPromptEngine, type GenerateObjectOptions, type GenerateObjectResult, type LLMModel } from "@adt/llm"
import { createBookStorage, type Storage } from "@adt/storage"
import {
  STORYBOARD_COMPONENTS_MIN_SECTIONS,
  STORYBOARD_DESIGN_COMPONENTS_PROMPT,
  STORYBOARD_DESIGN_FOUNDATION_PROMPT,
  STORYBOARD_DESIGN_ITEM_ID,
  STORYBOARD_DESIGN_LIMITS,
  STORYBOARD_DESIGN_MIN_SECTIONS,
  STORYBOARD_DESIGN_NODE,
  STORYBOARD_DESIGN_PLAN_PROMPT,
  STORYBOARD_DESIGN_SCHEMA_VERSION,
  type AppConfig,
  type ContentNodeData,
  type PageSectioningOutput,
  type StoryboardComponentBuildLLMOutput,
  type StoryboardDesignFoundationLLMOutput,
  type StoryboardDesignPlanLLMOutput,
} from "@adt/types"
import {
  resolveStoryboardDesign as resolveDesign,
  storyboardComponentsEnabled,
  storyboardDesignAvailability,
  storyboardDesignFallbackMessage,
  storyboardDesignFingerprint,
  storyboardDesignSnapshot,
  type ResolveStoryboardDesignOptions,
} from "../storyboard-design.js"
import {
  buildStoryboardDesignConfig,
  planComponentBatches,
  selectAnchorComponents,
  validateComponentBatch,
  validateStoryboardDesignFoundation,
  validateStoryboardDesignPlan,
} from "../storyboard-design-generation.js"
import {
  buildStoryboardDesignInventory,
  patternFrequencyBand,
  selectBatchPages,
  selectRepresentativePages,
} from "../storyboard-design-inventory.js"
import { createStoryboardPrompts } from "../storyboard-prompts.js"
import { plannedComponentsFromLLMOutput, type PlannedComponent } from "../storyboard-components.js"

const PROMPTS_DIR = path.join(process.cwd(), "prompts")
const PROMPTS = createStoryboardPrompts(createPromptEngine(PROMPTS_DIR))

function resolveStoryboardDesign(options: Omit<ResolveStoryboardDesignOptions, "prompts"> & Partial<Pick<ResolveStoryboardDesignOptions, "prompts">>) {
  return resolveDesign({ prompts: PROMPTS, ...options })
}

function leaf(nodeId: string, role: string, text = "text"): ContentNodeData {
  return { nodeId, isPruned: false, role, text }
}

type SectionSpec = { type: string; roles: string[]; pruned?: boolean; from?: string[]; hostContent?: boolean }

function sectioning(pageId: string, sections: SectionSpec[]): PageSectioningOutput {
  return {
    reasoning: "",
    sections: sections.map((section, index) => ({
      sectionId: `${pageId}_sec${index}`,
      sectionType: section.type,
      nodes: [...(section.from && !section.hostContent ? [] : [pageId]), ...(section.from ?? [])].flatMap((origin) =>
        section.roles.map((role, roleIndex) => leaf(`${origin}_${index}_${roleIndex}`, role))),
      ...(section.from && { sourcePageIds: section.from }),
      backgroundColor: "#fff",
      textColor: "#000",
      pageNumber: 1,
      isPruned: section.pruned ?? false,
    })),
  } as PageSectioningOutput
}

const BOOK = [
  sectioning("p1", [{ type: "chapter_start", roles: ["chapter_title", "section_text"] }]),
  sectioning("p2", [{ type: "text_only", roles: ["section_heading", "section_text"] }]),
  sectioning("p3", [{ type: "text_only", roles: ["section_heading", "section_text"] }, { type: "callout", roles: ["section_text"] }]),
  sectioning("p4", [{ type: "text_only", roles: ["section_heading", "section_text"] }]),
  sectioning("p5", [{ type: "chapter_start", roles: ["chapter_title", "section_text"] }]),
  sectioning("p6", [{ type: "activity_matching", roles: ["activity_question"] }]),
  sectioning("p7", [{ type: "text_only", roles: ["section_heading", "section_text"] }, { type: "ignored", roles: ["section_text"], pruned: true }]),
]

function dense(pages: PageSectioningOutput[], copies = 3): PageSectioningOutput[] {
  return pages.map((page) => ({ ...page, sections: Array.from({ length: copies }, () => page.sections).flat() }))
}

const FOUNDATION: StoryboardDesignFoundationLLMOutput = {
  reasoning: "Cream pages with yellow tips.",
  style_guide: "Warm cream pages; tips in yellow panels.",
  tokens: [
    { name: "surface-accent", classes: "bg-[#FFF4D6]", description: "Tip panels" },
    { name: "radius-panel", classes: "rounded-xl", description: "Panel corners" },
    { name: "pad-panel", classes: "p-6  max-sm:p-4", description: "Panel padding" },
  ],
}

type PlanEntry = StoryboardDesignPlanLLMOutput["components"][number]

function planEntry(key: string, category: string, overrides: Partial<PlanEntry> = {}): PlanEntry {
  return {
    key,
    category,
    description: `${key} description`,
    section_types: ["text_only"],
    roles: [],
    slots: [{ name: "body", description: "Text", required: true }],
    ...overrides,
  }
}

const PLAN: StoryboardDesignPlanLLMOutput = {
  reasoning: "Callouts and chapter openers recur.",
  components: [
    planEntry("callout", "callout", { description: "Yellow tip box", section_types: ["callout"] }),
    planEntry("chapter-header", "heading", {
      description: "Blue chapter band",
      section_types: ["chapter_start"],
      roles: ["chapter_title"],
      slots: [{ name: "title", description: "Title", required: true }],
    }),
  ],
}

const LARGE_PLAN: StoryboardDesignPlanLLMOutput = {
  reasoning: "",
  components: [
    ...Array.from({ length: 12 }, (_, index) => planEntry(`callout-${index}`, "callout", index === 5 ? { section_types: ["callout", "text_only"] } : {})),
    ...Array.from({ length: 12 }, (_, index) => planEntry(`panel-${index}`, "layout", index === 0 ? { section_types: ["chapter_start"] } : { section_types: [], roles: ["section_text"] })),
    ...Array.from({ length: 6 }, (_, index) => planEntry(`header-${index}`, "heading", { section_types: ["chapter_start"] })),
  ],
}

function build(key: string, slot: string): StoryboardComponentBuildLLMOutput["components"][number] {
  return {
    key,
    host_classes: "block my-6",
    template: `<aside class="rounded-xl p-6" data-part="frame"><slot name="${slot}"></slot></aside>`,
    variants: [{ name: "tip", description: "Yellow", parts: [{ part: "frame", classes: "bg-[#FFF4D6]" }] }],
    example: `<adt-c-${key} variant="tip"><p slot="${slot}" class="adt-body"><span data-id="TEXT_ID">Words</span></p></adt-c-${key}>`,
  }
}

type RequestedComponent = { key: string; category: string; slots: Array<{ name: string }> }

function requested(options: GenerateObjectOptions): RequestedComponent[] {
  return (options.context?.components ?? []) as RequestedComponent[]
}

function requestedKeys(options: GenerateObjectOptions): string[] {
  return requested(options).map((component) => component.key)
}

function buildAll(options: GenerateObjectOptions): StoryboardComponentBuildLLMOutput {
  return { reasoning: "", components: requested(options).map((component) => build(component.key, component.slots[0].name)) }
}

interface FakeRow { version: number; data: unknown }

function createFakeStorage(pages = dense(BOOK)) {
  const rows = new Map<string, FakeRow[]>()
  const images = new Map<string, string>()
  const key = (node: string, itemId: string) => `${node}/${itemId}`
  const put = (node: string, itemId: string, data: unknown): number => {
    const history = rows.get(key(node, itemId)) ?? []
    const version = history.length + 1
    rows.set(key(node, itemId), [...history, { version, data }])
    return version
  }
  pages.forEach((page, index) => put("page-sectioning", `p${index + 1}`, page))
  const storage = {
    getPages: () => pages.map((_, index) => ({ pageId: `p${index + 1}`, pageNumber: index + 1, text: "" })),
    getLatestNodeData: (node: string, itemId: string) => {
      const latest = rows.get(key(node, itemId))?.at(-1)
      return latest ? { node, itemId, version: latest.version, data: latest.data } : null
    },
    getPageImageBase64: (pageId: string) => images.get(pageId) ?? `image-of-${pageId}`,
    putNodeData: put,
    transaction: <T>(operation: () => T): T => operation(),
  }
  return { storage: storage as unknown as Storage, rows, put, images }
}

type Responder = (options: GenerateObjectOptions) => unknown

interface ResponderOverrides {
  foundation?: () => unknown
  plan?: () => unknown
  build?: (options: GenerateObjectOptions) => unknown
}

function defaultResponder(overrides: ResponderOverrides = {}): Responder {
  return (options) => {
    if (options.prompt === STORYBOARD_DESIGN_FOUNDATION_PROMPT) return (overrides.foundation ?? (() => FOUNDATION))()
    if (options.prompt === STORYBOARD_DESIGN_PLAN_PROMPT) return (overrides.plan ?? (() => PLAN))()
    return (overrides.build ?? buildAll)(options)
  }
}

function fakeModel(respond: Responder = defaultResponder(), delayMs = 0) {
  const calls: GenerateObjectOptions[] = []
  const activity = { running: 0, peak: 0 }
  const model: LLMModel = {
    generateObject: async <T>(options: GenerateObjectOptions) => {
      calls.push(options)
      activity.running++
      activity.peak = Math.max(activity.peak, activity.running)
      try {
        if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs))
        const raw = respond(options)
        const check = options.validate?.(raw, options.context ?? {})
        if (check && !check.valid) throw new Error(`validation failed: ${check.errors.join("; ")}`)
        return { object: (check?.cleaned ?? raw) as T } as GenerateObjectResult<T>
      } finally {
        activity.running--
      }
    },
  } as LLMModel
  return { model, calls, activity }
}

const DEFAULTS: AppConfig = { role_types: {}, structure_types: {} }
const DESIGN_KEY = `${STORYBOARD_DESIGN_NODE}/${STORYBOARD_DESIGN_ITEM_ID}`
const STAGE_PROMPTS = [STORYBOARD_DESIGN_FOUNDATION_PROMPT, STORYBOARD_DESIGN_PLAN_PROMPT, STORYBOARD_DESIGN_COMPONENTS_PROMPT]

function inventoryOf(pages = BOOK) {
  return buildStoryboardDesignInventory(pages.map((page, index) => ({ pageId: `p${index + 1}`, pageNumber: index + 1, sectioning: page })))
}

function sampled(pageIds: string[]) {
  return pageIds.map((pageId) => ({ pageId, pageNumber: Number(pageId.slice(1)), imageBase64: pageId }))
}

function planned(plan: StoryboardDesignPlanLLMOutput): PlannedComponent[] {
  return plannedComponentsFromLLMOutput(plan)
}

describe("storyboard design inventory and sampling", () => {
  it("AC-2: builds a deterministic structural inventory that ignores pruned sections", () => {
    const inventory = inventoryOf()
    expect(inventory.patterns.map((pattern) => [pattern.sectionType, pattern.count])).toEqual([
      ["text_only", 4],
      ["chapter_start", 2],
      ["activity_matching", 1],
      ["callout", 1],
    ])
    expect(inventory.patterns.some((pattern) => pattern.sectionType === "ignored")).toBe(false)
    expect(inventoryOf()).toEqual(inventory)
  })

  it("AC-1: the inventory only counts sections that can use components", () => {
    const pages = BOOK.map((page, index) => ({ pageId: `p${index + 1}`, pageNumber: index + 1, sectioning: page }))
    const inventory = buildStoryboardDesignInventory(pages, (sectionType) => sectionType === "callout")
    expect(inventory.patterns.map((pattern) => pattern.sectionType)).toEqual(["callout"])
    expect(inventory.pages.filter((page) => page.patternKeys.length > 0).map((page) => page.pageId)).toEqual(["p3"])
  })

  it("AC-2: selects a bounded, ordered sample and records omitted patterns", () => {
    const inventory = inventoryOf()
    const full = selectRepresentativePages(inventory)
    expect(full.omittedPatternKeys).toEqual([])
    expect(full.pageIds).toEqual([...full.pageIds].sort())
    expect(full.pageIds.length).toBeLessThanOrEqual(STORYBOARD_DESIGN_LIMITS.maxSampledPages)

    const bounded = selectRepresentativePages(inventory, 2)
    expect(bounded.pageIds).toHaveLength(2)
    expect(bounded.pageIds).toContain("p3")
    expect(bounded.omittedPatternKeys.length).toBeGreaterThan(0)
    expect(selectRepresentativePages(inventory, 2)).toEqual(bounded)
  })

  it("AC-2: a build batch prefers pages where its patterns occur and loads them on demand", () => {
    const inventory = inventoryOf()
    const loaded: string[] = []
    const input = {
      inventory,
      sampledPages: sampled(["p1", "p3", "p5", "p6"]),
      loadPageImage: (pageId: string) => {
        loaded.push(pageId)
        return pageId === "p2" ? undefined : `loaded-${pageId}`
      },
    }
    const components = planned(PLAN)
    const heading = components.filter((component) => component.category === "heading")
    const callout = components.filter((component) => component.category === "callout")
    expect(selectBatchPages(input, heading).map((page) => page.pageId)).toEqual(["p1", "p5"])
    expect(selectBatchPages(input, callout).map((page) => page.pageId)).toEqual(["p3"])
    expect(loaded).toEqual([])

    const textOnly = [{ sectionTypes: ["text_only"], roles: [] }]
    const pages = selectBatchPages(input, textOnly)
    expect(pages.map((page) => [page.pageId, page.imageBase64])).toEqual([["p3", "p3"], ["p4", "loaded-p4"], ["p7", "loaded-p7"]])
    expect(loaded).toEqual(["p2", "p4", "p7"])
    expect(selectBatchPages(input, textOnly, 1).map((page) => page.pageId)).toEqual(["p3"])
    expect(selectBatchPages({ inventory, sampledPages: input.sampledPages }, textOnly).map((page) => page.pageId)).toEqual(["p3"])
    expect(selectBatchPages(input, [{ sectionTypes: ["unknown"], roles: [] }]).map((page) => page.pageId)).toEqual(["p1", "p3"])
  })
})

describe("evidence pages of merged sections", () => {
  const MERGED = [
    sectioning("p1", [{ type: "text_only", roles: ["section_text"] }]),
    sectioning("p2", [{ type: "callout", roles: ["section_heading"], from: ["p4"] }]),
    sectioning("p3", [{ type: "text_only", roles: ["section_text"] }]),
    sectioning("p4", []),
    sectioning("p5", [{ type: "spread", roles: ["image_caption"], from: ["p6"], hostContent: true }]),
    sectioning("p6", []),
    sectioning("p7", [{ type: "outside", roles: ["quote"], from: ["p99"] }]),
  ]

  it("AC-2: a merged section is evidenced by the active pages its content came from", () => {
    const inventory = inventoryOf(MERGED)
    const evidence = Object.fromEntries(inventory.patterns.map((pattern) => [pattern.sectionType, pattern.pageIds]))
    expect(evidence).toEqual({ text_only: ["p1", "p3"], callout: ["p4"], spread: ["p5", "p6"], outside: ["p7"] })
    expect(inventory.pages.find((page) => page.pageId === "p2")?.patternKeys).toEqual([])
    expect(inventory.patterns.find((pattern) => pattern.sectionType === "callout")?.count).toBe(1)
    expect(inventoryOf(MERGED)).toEqual(inventory)
  })

  it("AC-2: sampling shows the source pages and stays within the budget", () => {
    const inventory = inventoryOf(MERGED)
    const full = selectRepresentativePages(inventory)
    expect(full.pageIds).toEqual(["p1", "p4", "p5", "p6", "p7"])
    expect(full.omittedPatternKeys).toEqual([])
    const bounded = selectRepresentativePages(inventory, 4)
    expect(bounded.pageIds).toEqual(["p1", "p4", "p5", "p7"])
    expect(selectRepresentativePages(inventory, 2).pageIds).toHaveLength(2)
  })

  it("AC-2: a build batch reads the source page of a merged pattern", () => {
    const input = { inventory: inventoryOf(MERGED), sampledPages: sampled(["p1", "p5"]), loadPageImage: (pageId: string) => `loaded-${pageId}` }
    expect(selectBatchPages(input, [{ sectionTypes: ["callout"], roles: [] }]).map((page) => page.imageBase64)).toEqual(["loaded-p4"])
    expect(selectBatchPages(input, [{ sectionTypes: ["spread"], roles: [] }]).map((page) => page.pageId)).toEqual(["p5", "p6"])
    expect(selectBatchPages(input, [{ sectionTypes: ["spread"], roles: [] }], 1).map((page) => page.pageId)).toEqual(["p5"])
  })

  it("AC-2: records source pages in sources and coverage and reacts to a new image of one", async () => {
    const { storage, images } = createFakeStorage(dense(MERGED, 4))
    const plan: StoryboardDesignPlanLLMOutput = { reasoning: "", components: [planEntry("tip", "callout", { section_types: ["callout"] })] }
    const { model } = fakeModel(defaultResponder({ plan: () => plan }))
    const result = await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model })
    expect(result.mode).toBe("components")
    if (result.mode !== "components") return
    expect(result.design.sources.map((source) => source.pageId)).toEqual(["p1", "p4", "p5", "p6", "p7"])
    expect(result.design.coverage).toMatchObject({ sampledPageIds: ["p1", "p4", "p5", "p6", "p7"], coveredPatternCount: 4, omittedPatterns: [] })
    images.set("p4", "a-new-render-of-p4")
    expect(await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model })).toMatchObject({ reused: false, version: 2 })
  })
})

describe("staged preparation output validation", () => {
  it("AC-3: validates the foundation's guide and design tokens", () => {
    const valid = validateStoryboardDesignFoundation(FOUNDATION)
    expect(valid.valid).toBe(true)
    expect((valid.cleaned as StoryboardDesignFoundationLLMOutput).tokens[2].classes).toBe("p-6 max-sm:p-4")

    const withTokens = (tokens: StoryboardDesignFoundationLLMOutput["tokens"]) => validateStoryboardDesignFoundation({ ...FOUNDATION, tokens }).errors.join(" ")
    expect(withTokens(FOUNDATION.tokens.slice(0, 2))).toContain("between 3 and 12 design tokens")
    expect(withTokens(Array.from({ length: 13 }, (_, index) => ({ ...FOUNDATION.tokens[0], name: `token-${index}` })))).toContain("between 3 and 12 design tokens")
    expect(withTokens([...FOUNDATION.tokens, FOUNDATION.tokens[0]])).toContain('duplicate token "surface-accent"')
    expect(withTokens([...FOUNDATION.tokens, { name: "Big Title", classes: "p-2", description: "" }])).toContain("lowercase kebab-case")
    expect(withTokens([...FOUNDATION.tokens, { name: "title-size", classes: "text-2xl", description: "" }])).toContain("font-size utility")
    expect(withTokens([...FOUNDATION.tokens, { name: "texture", classes: "bg-[url('https://example.com/x.png')]", description: "" }])).toContain("unsafe characters")
    expect(withTokens([...FOUNDATION.tokens, { name: "label", classes: "before:content-[attr(data-part)]", description: "" }])).toContain("generated content")
    expect(withTokens([...FOUNDATION.tokens, { name: "vanish", classes: "max-sm:hidden", description: "" }])).toContain("hides content")
    expect(withTokens([...FOUNDATION.tokens, { name: "pinned", classes: "sticky top-0", description: "" }])).toContain("detaches content")
    expect(withTokens([...FOUNDATION.tokens, { name: "wide", classes: "md:p-8", description: "" }])).toContain("responsive prefix")
    expect(withTokens([...FOUNDATION.tokens, { name: "empty", classes: " ", description: "" }])).toContain("must not be empty")
    expect(withTokens([...FOUNDATION.tokens, { name: "long", classes: Array.from({ length: 60 }, (_, index) => `p-${index}`).join(" "), description: "" }])).toContain("class list is too long")
    expect(withTokens([...FOUNDATION.tokens, { name: "wordy", classes: "p-2", description: "x".repeat(161) }])).toContain("description is too long")
    expect(validateStoryboardDesignFoundation({ ...FOUNDATION, style_guide: "x".repeat(3001) }).errors[0]).toContain("too long")
    expect(validateStoryboardDesignFoundation({ ...FOUNDATION, style_guide: "  " }).errors[0]).toContain("must not be empty")
  })

  it("AC-3: validates the plan's categories, keys, slots, lengths and limits", () => {
    const inventory = inventoryOf()
    expect(validateStoryboardDesignPlan(PLAN, inventory).valid).toBe(true)
    const errorsFor = (components: PlanEntry[]) => validateStoryboardDesignPlan({ reasoning: "", components }, inventory).errors.join(" ")
    expect(errorsFor([planEntry("misc", "misc")])).toContain("category must be one of")
    expect(errorsFor(Array.from({ length: 16 }, (_, index) => planEntry(`callout-${index}`, "callout")))).toContain("at most 15 are allowed")
    expect(errorsFor(["heading", "callout", "media", "exercise", "layout"].flatMap((category) =>
      Array.from({ length: 11 }, (_, index) => planEntry(`${category}-${index}`, category))))).toContain("at most 50 components are allowed")
    expect(errorsFor([planEntry("a", "callout"), planEntry("a", "layout")])).toContain('duplicate component "a"')
    expect(errorsFor([planEntry("a", "callout", { slots: [{ name: "Body Text", description: "", required: true }] })])).toContain("invalid slot name")
    expect(errorsFor([planEntry("a", "callout", { slots: [] })])).toContain("between 1 and 6 slots")
    expect(errorsFor([planEntry("a", "callout", { description: "x".repeat(301) })])).toContain("description is too long (301 characters; limit 300)")
    expect(errorsFor([planEntry("a", "callout", { slots: [{ name: "body", description: "x".repeat(161), required: true }] })])).toContain('slot "body" description is too long')
  })

  it("AC-3: drops section types and roles that are not in the inventory and rejects components left with none", () => {
    const inventory = inventoryOf()
    const mixed = validateStoryboardDesignPlan({ reasoning: "", components: [planEntry("a", "callout", { section_types: ["callout", "sidebar"], roles: ["section_text", "invented_role"] })] }, inventory)
    expect(mixed.valid).toBe(true)
    expect((mixed.cleaned as StoryboardDesignPlanLLMOutput).components[0]).toMatchObject({ section_types: ["callout"], roles: ["section_text"] })
    const dead = validateStoryboardDesignPlan({ reasoning: "", components: [planEntry("a", "callout", { section_types: ["sidebar"], roles: ["invented_role"] })] }, inventory)
    expect(dead.errors.join(" ")).toContain("must name at least one section type or role that exists in the inventory")
  })

  it("AC-3: a build batch must return exactly the requested components, safely", () => {
    const callout = planned(PLAN).filter((component) => component.category === "callout")
    const validate = validateComponentBatch(callout)
    expect(validate({ reasoning: "", components: [build("callout", "body")] }).valid).toBe(true)
    expect(validate({ reasoning: "", components: [] }).errors.join(" ")).toContain("is missing")
    expect(validate({ reasoning: "", components: [build("callout", "body"), build("extra", "body")] }).errors.join(" ")).toContain("was not requested")
    expect(validate({ reasoning: "", components: [build("callout", "body"), build("callout", "body")] }).errors.join(" ")).toContain("more than once")
    expect(validate({ reasoning: "", components: [build("callout", "content")] }).valid).toBe(false)
    expect(validate({ reasoning: "", components: [{ ...build("callout", "body"), template: '<aside onclick="x()"><slot name="body"></slot></aside>' }] }).valid).toBe(false)
  })
})

describe("staged build planning", () => {
  it("AC-2: anchors are the most used planned component of each category, deterministically", () => {
    const inventory = inventoryOf()
    const components = planned(LARGE_PLAN)
    const anchors = selectAnchorComponents(inventory, components)
    expect(anchors.map((component) => component.key)).toEqual(["header-0", "callout-5", "panel-1"])
    expect(selectAnchorComponents(inventory, components)).toEqual(anchors)
    expect(selectAnchorComponents(inventory, [])).toEqual([])
  })

  it("AC-2: the remaining components are split into balanced per-category batches within the batch limit", () => {
    const components = planned(LARGE_PLAN)
    const anchors = selectAnchorComponents(inventoryOf(), components)
    const batches = planComponentBatches(components, anchors)
    expect(batches.map((batch) => [batch.category, batch.components.length])).toEqual([
      ["heading", 5],
      ["callout", 4], ["callout", 4], ["callout", 3],
      ["layout", 4], ["layout", 4], ["layout", 3],
    ])
    const batched = batches.flatMap((batch) => batch.components.map((component) => component.key))
    expect(new Set([...batched, ...anchors.map((component) => component.key)]).size).toBe(components.length)
    expect(batched).toHaveLength(components.length - anchors.length)
  })

  it("AC-2: a 50-component library needs at most 13 batches after the anchor call", () => {
    const inventory = inventoryOf()
    const distributions = [[10, 10, 10, 10, 10], [15, 15, 15, 4, 1], [12, 12, 12, 7, 7], [15, 15, 8, 6, 6]]
    for (const sizes of distributions) {
      const components = planned({
        reasoning: "",
        components: ["heading", "callout", "media", "exercise", "layout"].flatMap((category, at) =>
          Array.from({ length: sizes[at] }, (_, index) => planEntry(`${category}-${index}`, category))),
      })
      expect(components).toHaveLength(50)
      const anchors = selectAnchorComponents(inventory, components)
      const batches = planComponentBatches(components, anchors)
      expect(anchors).toHaveLength(5)
      expect(batches.length).toBeLessThanOrEqual(13)
      expect(Math.max(...batches.map((batch) => batch.components.length))).toBeLessThanOrEqual(STORYBOARD_DESIGN_LIMITS.maxComponentsPerBatch)
    }
  })
})

describe("storyboard design fingerprint", () => {
  const config = buildStoryboardDesignConfig(DEFAULTS)
  const fingerprint = (pages: PageSectioningOutput[]) => storyboardDesignFingerprint({ inventory: inventoryOf(pages), sampledImageHashes: [], config, promptIdentity: "prompts" })

  it("AC-6: small frequency changes keep the fingerprint; structural changes do not", () => {
    expect(patternFrequencyBand(1)).toBe(1)
    expect([2, 3].map(patternFrequencyBand)).toEqual([2, 2])
    expect([4, 7].map(patternFrequencyBand)).toEqual([3, 3])
    expect(patternFrequencyBand(8)).toBe(4)

    const oneMore = [...BOOK, sectioning("p8", [{ type: "text_only", roles: ["section_heading", "section_text"] }])]
    expect(fingerprint(oneMore)).toBe(fingerprint(BOOK))
    const reordered = [BOOK[4], BOOK[0], ...BOOK.slice(1, 4), ...BOOK.slice(5)]
    expect(fingerprint(reordered)).toBe(fingerprint(BOOK))
    const manyMore = [...BOOK, ...Array.from({ length: 4 }, (_, index) => sectioning(`p${index + 8}`, [{ type: "text_only", roles: ["section_heading", "section_text"] }]))]
    expect(fingerprint(manyMore)).not.toBe(fingerprint(BOOK))
    const newPattern = [...BOOK, sectioning("p8", [{ type: "text_only", roles: ["section_heading", "image_caption"] }])]
    expect(fingerprint(newPattern)).not.toBe(fingerprint(BOOK))
  })

  it("AC-8: retries and timeouts are bounded by default, lower for batches, and set by storyboard_design", () => {
    expect(config).toMatchObject({ timeoutMs: 300_000, maxRetries: 3, batchMaxRetries: 2 })
    expect(buildStoryboardDesignConfig({ ...DEFAULTS, storyboard_design: { timeout: 60, max_retries: 1 } })).toMatchObject({ timeoutMs: 60_000, maxRetries: 1, batchMaxRetries: 1 })
    expect(buildStoryboardDesignConfig({ ...DEFAULTS, storyboard_design: { max_retries: 6 } })).toMatchObject({ maxRetries: 6, batchMaxRetries: 2 })
  })

  it("AC-6: the model comes from storyboard_design, then the default, and never from styleguide_generation", () => {
    const other: AppConfig = { ...DEFAULTS, styleguide_generation: { model: "openai:styleguide", max_retries: 9 } }
    expect(buildStoryboardDesignConfig(other)).toEqual(config)
    expect(buildStoryboardDesignConfig({ ...other, default_model: "openai:default" }).modelId).toBe("openai:default")
    expect(buildStoryboardDesignConfig({ ...other, default_model: "openai:default", storyboard_design: { model: "openai:own", reasoning_effort: "high" } }))
      .toMatchObject({ modelId: "openai:own", reasoningEffort: "high" })
  })
})

describe("effective preparation prompts", () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
  })

  function promptDir(files: Record<string, string>): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-storyboard-prompts-"))
    dirs.push(dir)
    for (const [name, source] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
      fs.writeFileSync(path.join(dir, name), source)
    }
    return dir
  }

  const BASE = {
    "storyboard_design_foundation.liquid": "foundation\n{% include \"_shared\" %}\n",
    "storyboard_design_plan.liquid": "plan\n",
    "storyboard_design_components.liquid": "components\n",
    "_shared.liquid": "shared\n",
  }
  const NAMES = STAGE_PROMPTS
  const identity = (roots: string[], modelId = "openai:gpt-5.4") => createStoryboardPrompts(createPromptEngine(roots)).identity(NAMES, modelId)

  it("AC-6: the identity follows partials, book overrides and model variants, not line endings", () => {
    const base = promptDir(BASE)
    const crlf = promptDir(Object.fromEntries(Object.entries(BASE).map(([name, source]) => [name, source.replaceAll("\n", "\r\n")])))
    const partial = promptDir({ ...BASE, "_shared.liquid": "changed\n" })
    const override = promptDir({ "storyboard_design_plan.liquid": "book plan\n" })
    const variant = promptDir({ ...BASE, "openai_gpt_6_luna/storyboard_design_plan.liquid": "variant plan\n" })
    expect(identity([crlf])).toBe(identity([base]))
    expect(identity([partial])).not.toBe(identity([base]))
    expect(identity([override, base])).not.toBe(identity([base]))
    expect(identity([variant])).toBe(identity([base]))
    expect(identity([variant], "openai:gpt-6-luna")).not.toBe(identity([base], "openai:gpt-6-luna"))
  })

  it("AC-6: editing a preparation prompt prepares a new design version; missing prompts fall back", async () => {
    const { storage } = createFakeStorage()
    const { model, calls } = fakeModel()
    const override = promptDir({ "storyboard_design_plan.liquid": "book plan\n" })
    await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model })
    const prompts = createStoryboardPrompts(createPromptEngine([override, PROMPTS_DIR]))
    expect(await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model, prompts })).toMatchObject({ reused: false, version: 2 })
    expect(calls).toHaveLength(6)
    const missing = { ...PROMPTS, identity: () => { throw new Error("no prompt") } }
    expect(await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model, prompts: missing })).toEqual({ mode: "legacy", reason: "preparation-failed", error: "no prompt" })
    expect(calls).toHaveLength(6)
  })

  it("AC-1: component support follows the effective prompt source, not its name", async () => {
    const target = (promptName: string, modelId = "openai:gpt-5.4", renderType: "llm" | "activity" | "template" = "llm") => ({ renderType, promptName, modelId })
    for (const modelId of ["openai:gpt-5.4", "openai:gpt-6-luna", "openai:gpt-6.1-sol"]) {
      expect(PROMPTS.supportsComponents(target("web_generation_html", modelId))).toBe(true)
      expect(PROMPTS.supportsComponents(target("web_generation_html_overlay", modelId))).toBe(false)
    }
    expect(PROMPTS.supportsComponents(target("web_generation_html", undefined, "activity"))).toBe(false)
    expect(PROMPTS.supportsComponents(target("missing_prompt"))).toBe(false)
    expect(PROMPTS.receivesDesign(target("missing_prompt"))).toBe(false)
    expect(PROMPTS.receivesDesign(target("web_generation_html"))).toBe(true)
    expect(PROMPTS.receivesDesign(target("web_generation_html_overlay"))).toBe(false)
    expect(PROMPTS.receivesDesign(target("activity_matching", undefined, "template"))).toBe(false)
    for (const activity of ["fill_in_a_table", "fill_in_the_blank", "matching", "multi_select", "multiple_choice", "open_ended_answer", "ordering", "sorting", "true_false", "underline_text"]) {
      expect(PROMPTS.receivesDesign(target(`activity_${activity}`, undefined, "activity"))).toBe(true)
      expect(PROMPTS.supportsComponents(target(`activity_${activity}`, undefined, "activity"))).toBe(false)
      if (!["open_ended_answer", "ordering"].includes(activity)) expect(PROMPTS.receivesDesign(target(`activity_${activity}_answers`, undefined, "activity"))).toBe(false)
    }

    const legacyOverride = promptDir({ "web_generation_html.liquid": "a user prompt without the partial\n" })
    const legacy = createStoryboardPrompts(createPromptEngine([legacyOverride, PROMPTS_DIR]))
    expect(legacy.supportsComponents(target("web_generation_html"))).toBe(false)
    const custom = promptDir({ "my_prompt.liquid": "{% include \"_storyboard_components\" %}\n" })
    expect(createStoryboardPrompts(createPromptEngine([custom, PROMPTS_DIR])).supportsComponents(target("my_prompt"))).toBe(true)

    expect(legacy.receivesDesign(target("web_generation_html"))).toBe(false)
    const tokensOnly = promptDir({ "my_prompt.liquid": "{% include \"_storyboard_design\" %}\n" })
    const tokensOnlyPrompts = createStoryboardPrompts(createPromptEngine([tokensOnly, PROMPTS_DIR]))
    expect([tokensOnlyPrompts.receivesDesign(target("my_prompt")), tokensOnlyPrompts.supportsComponents(target("my_prompt"))]).toEqual([true, false])

    const { storage } = createFakeStorage()
    const { model, calls } = fakeModel()
    expect(await resolveStoryboardDesign({ storage, config: { ...DEFAULTS, default_model: "openai:gpt-5.4" }, resolveModel: () => model, prompts: legacy })).toEqual({ mode: "legacy", reason: "not-applicable" })
    expect(calls).toHaveLength(0)
  })
})

describe("resolveStoryboardDesign", () => {
  it("AC-1: enabled unless switched off; disabled and fixed-layout books make no preparation call", async () => {
    const fixedLayout: AppConfig = { ...DEFAULTS, default_render_strategy: "fixed", render_strategies: { fixed: { render_type: "fixed_layout" } } }
    expect(storyboardComponentsEnabled(DEFAULTS)).toBe(true)
    expect(storyboardComponentsEnabled({ ...DEFAULTS, storyboard_components: true })).toBe(true)
    expect(storyboardComponentsEnabled({ ...DEFAULTS, storyboard_components: false })).toBe(false)
    expect(storyboardComponentsEnabled(fixedLayout)).toBe(false)

    const { storage, rows } = createFakeStorage()
    const { model, calls } = fakeModel()
    expect(await resolveStoryboardDesign({ storage, config: { ...DEFAULTS, storyboard_components: false }, resolveModel: () => model })).toEqual({ mode: "disabled" })
    expect(await resolveStoryboardDesign({ storage, config: fixedLayout, resolveModel: () => model })).toEqual({ mode: "disabled" })
    expect(calls).toHaveLength(0)
    expect(rows.has(DESIGN_KEY)).toBe(false)
  })

  it("AC-1/AC-6: a book without the setting prepares foundation, plan and anchors once, then reuses the design without calls", async () => {
    const { storage, rows } = createFakeStorage()
    const { model, calls } = fakeModel()
    const progress: string[] = []
    const first = await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model, styleguide: "User guide", onProgress: (message) => progress.push(message) })
    expect(first.mode).toBe("components")
    if (first.mode !== "components") return
    expect(first.reused).toBe(false)
    expect(first.version).toBe(1)
    expect(first.design.schemaVersion).toBe(STORYBOARD_DESIGN_SCHEMA_VERSION)
    expect(first.design.styleGuide).toBe("Warm cream pages; tips in yellow panels.")
    expect(first.design.tokens.map((token) => [token.name, token.classes])).toEqual([
      ["surface-accent", "bg-[#FFF4D6]"],
      ["radius-panel", "rounded-xl"],
      ["pad-panel", "p-6 max-sm:p-4"],
    ])
    expect(first.design.components.map((component) => [component.tag, component.category])).toEqual([
      ["adt-c-chapter-header", "heading"],
      ["adt-c-callout", "callout"],
    ])
    expect(first.design.coverage).toMatchObject({ totalPages: 7, plannedComponents: 2, failedComponents: [], referencePageIds: [] })
    expect(first.design.provenance).toMatchObject({ foundationPromptName: STORYBOARD_DESIGN_FOUNDATION_PROMPT, planPromptName: STORYBOARD_DESIGN_PLAN_PROMPT, componentsPromptName: STORYBOARD_DESIGN_COMPONENTS_PROMPT })
    expect(calls.map((call) => call.prompt)).toEqual(STAGE_PROMPTS)
    expect(calls.map((call) => call.maxTokens)).toEqual([8192, 32768, 16384])
    expect(calls.map((call) => call.maxRetries)).toEqual([3, 3, 3])
    expect(calls[0].context?.styleguide).toBe("User guide")
    expect(calls[1].context).toMatchObject({ design_guide: "Warm cream pages; tips in yellow panels.", max_components: 50, max_per_category: 15 })
    expect((calls[1].context?.design_tokens as Array<{ name: string }>).map((token) => token.name)).toEqual(["surface-accent", "radius-panel", "pad-panel"])
    expect(calls[2].context).toMatchObject({ stage: "anchor", anchors: [], other_components: [] })
    expect(requestedKeys(calls[2])).toEqual(["chapter-header", "callout"])
    expect((calls[2].context?.design_tokens as unknown[])).toHaveLength(3)
    expect(progress).toEqual([
      "STORYBOARD_DESIGN_PREPARING",
      "STORYBOARD_DESIGN_COMPONENTS: 0/1",
      "STORYBOARD_DESIGN_COMPONENTS: 1/1",
    ])

    const second = await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model, styleguide: "User guide", onProgress: (message) => progress.push(message) })
    expect(second).toMatchObject({ mode: "components", reused: true, version: 1 })
    expect(calls).toHaveLength(3)
    expect(progress).toHaveLength(3)
    expect(rows.get(DESIGN_KEY)).toHaveLength(1)
  })

  it("AC-1/AC-5: remaining components are built in bounded parallel batches against the anchors", async () => {
    const { storage } = createFakeStorage()
    const { model, calls, activity } = fakeModel(defaultResponder({ plan: () => LARGE_PLAN }), 5)
    const progress: string[] = []
    const result = await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model, onProgress: (message) => progress.push(message) })
    expect(result.mode).toBe("components")
    if (result.mode !== "components") return
    expect(result.design.components).toHaveLength(30)
    expect(result.design.coverage).toMatchObject({ plannedComponents: 30, failedComponents: [] })
    expect(result.design.components.map((component) => component.category)).toEqual([
      ...Array.from({ length: 6 }, () => "heading"),
      ...Array.from({ length: 12 }, () => "callout"),
      ...Array.from({ length: 12 }, () => "layout"),
    ])

    const builds = calls.filter((call) => call.prompt === STORYBOARD_DESIGN_COMPONENTS_PROMPT)
    expect(calls.map((call) => call.prompt).slice(0, 3)).toEqual(STAGE_PROMPTS)
    expect(builds).toHaveLength(8)
    expect(builds[0].context?.stage).toBe("anchor")
    expect(requestedKeys(builds[0])).toEqual(["header-0", "callout-5", "panel-1"])
    for (const batch of builds.slice(1)) {
      const context = batch.context!
      expect(context.stage).toBe("batch")
      expect(batch.maxRetries).toBe(2)
      expect(requested(batch).length).toBeLessThanOrEqual(STORYBOARD_DESIGN_LIMITS.maxComponentsPerBatch)
      expect(new Set(requested(batch).map((component) => component.category)).size).toBe(1)
      expect(context.design_guide).toBe("Warm cream pages; tips in yellow panels.")
      expect((context.design_tokens as unknown[])).toHaveLength(3)
      const anchors = context.anchors as Array<{ tag: string; host_classes: string; template: string; variants: Array<{ parts: unknown[] }> }>
      expect(anchors.map((anchor) => anchor.tag)).toEqual(["adt-c-header-0", "adt-c-callout-5", "adt-c-panel-1"])
      expect(anchors[0]).toMatchObject({ host_classes: "block my-6" })
      expect(anchors[0].template).toContain('<slot name="body"></slot>')
      expect(anchors[0].variants[0].parts).toEqual([{ part: "frame", classes: "bg-[#FFF4D6]" }])
      const others = (context.other_components as Array<{ tag: string }>).map((component) => component.tag)
      expect(others).toHaveLength(30 - 3 - requested(batch).length)
      expect(others).not.toContain("adt-c-header-0")
      expect((context.sampled_pages as unknown[]).length).toBeLessThanOrEqual(STORYBOARD_DESIGN_LIMITS.maxPagesPerBatch)
    }
    expect(activity.peak).toBeGreaterThan(1)
    expect(activity.peak).toBeLessThanOrEqual(STORYBOARD_DESIGN_LIMITS.maxBuildConcurrency)
    expect(progress).toEqual([
      "STORYBOARD_DESIGN_PREPARING",
      ...Array.from({ length: 9 }, (_, done) => `STORYBOARD_DESIGN_COMPONENTS: ${done}/8`),
    ])
  })

  it("AC-2: records every reference page a build call saw and regenerates when one of them changes", async () => {
    const { storage, rows, images } = createFakeStorage()
    const plan: StoryboardDesignPlanLLMOutput = { reasoning: "", components: [planEntry("body-card", "layout")] }
    const { model, calls } = fakeModel(defaultResponder({ plan: () => plan }))
    const result = await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model })
    expect(result.mode).toBe("components")
    if (result.mode !== "components") return
    expect((calls[0].context?.sampled_pages as Array<{ page_id: string }>).map((page) => page.page_id)).toEqual(["p1", "p3", "p5", "p6"])
    expect((calls[2].context?.sampled_pages as Array<{ page_id: string }>).map((page) => page.page_id)).toEqual(["p2", "p3", "p4", "p7"])
    expect(result.design.coverage).toMatchObject({ sampledPageIds: ["p1", "p3", "p5", "p6"], referencePageIds: ["p2", "p4", "p7"], patternCount: 4, coveredPatternCount: 4, omittedPatterns: [] })
    expect(result.design.sources.map((source) => source.pageId)).toEqual(["p1", "p2", "p3", "p4", "p5", "p6", "p7"])
    expect(result.design.sources.every((source) => source.imageHash.length > 0)).toBe(true)

    expect(await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model })).toMatchObject({ reused: true })
    expect(calls).toHaveLength(3)
    images.set("p4", "a-new-render-of-p4")
    expect(await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model })).toMatchObject({ mode: "components", reused: false, version: 2 })
    expect(rows.get(DESIGN_KEY)).toHaveLength(2)
  })

  it("AC-6: text edits and small frequency changes keep the design; effective input changes create a new version", async () => {
    const { storage, rows, put } = createFakeStorage()
    const { model, calls } = fakeModel()
    await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model })
    const edited = structuredClone(BOOK[1])
    edited.sections[0].nodes[1].text = "Edited words"
    put("page-sectioning", "p2", edited)
    expect(await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model })).toMatchObject({ reused: true })

    put("page-sectioning", "p2", sectioning("p2", [
      { type: "text_only", roles: ["section_heading", "section_text"] },
      { type: "text_only", roles: ["section_heading", "section_text"] },
    ]))
    expect(await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model })).toMatchObject({ reused: true })
    expect(calls).toHaveLength(3)
    expect(rows.get(DESIGN_KEY)).toHaveLength(1)

    const changed = await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model, styleguide: "A new guide" })
    expect(changed).toMatchObject({ mode: "components", reused: false, version: 2 })
    expect(calls).toHaveLength(6)

    put("page-sectioning", "p2", sectioning("p2", [{ type: "text_only", roles: ["section_heading", "image_caption"] }]))
    expect(await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model, styleguide: "A new guide" })).toMatchObject({ reused: false, version: 3 })
    expect(rows.get(DESIGN_KEY)!.map((row) => row.version)).toEqual([1, 2, 3])
  })

  it("AC-8: a failed batch only loses its own components and is retried on the next run", async () => {
    const { storage, rows } = createFakeStorage()
    let calloutBatchesWork = false
    const failing = (options: GenerateObjectOptions) => options.context?.stage === "batch" && options.context?.category === "callout" && requestedKeys(options).includes("callout-0")
    const { model, calls } = fakeModel(defaultResponder({
      plan: () => LARGE_PLAN,
      build: (options) => failing(options) && !calloutBatchesWork ? { reasoning: "", components: [] } : buildAll(options),
    }))
    const progress: string[] = []
    const partial = await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model, onProgress: (message) => progress.push(message) })
    expect(partial.mode).toBe("components")
    if (partial.mode !== "components") return
    expect(partial.design.coverage.failedComponents).toEqual(["callout-0", "callout-1", "callout-2", "callout-3"])
    expect(partial.design.components).toHaveLength(26)
    expect(partial.design.components.some((component) => component.key === "callout-0")).toBe(false)
    expect(partial.design.components.some((component) => component.key === "callout-4")).toBe(true)
    expect(progress.at(-1)).toBe("STORYBOARD_DESIGN_COMPONENTS: 8/8")

    calloutBatchesWork = true
    const before = calls.length
    const retried = await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model })
    expect(retried).toMatchObject({ mode: "components", reused: false, version: 2 })
    if (retried.mode !== "components") return
    expect(retried.design.components).toHaveLength(30)
    expect(retried.design.coverage.failedComponents).toEqual([])
    expect(calls.length - before).toBe(10)
    expect(rows.get(DESIGN_KEY)).toHaveLength(2)
    expect(await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model })).toMatchObject({ reused: true, version: 2 })
  })

  it("AC-8: failed anchors fall back to legacy without starting batches or publishing a design", async () => {
    const { storage, rows } = createFakeStorage()
    const { model, calls } = fakeModel(defaultResponder({
      plan: () => LARGE_PLAN,
      build: (options) => options.context?.stage === "anchor" ? { reasoning: "", components: [] } : buildAll(options),
    }))
    const result = await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model })
    expect(result).toMatchObject({ mode: "legacy", reason: "preparation-failed" })
    if (result.mode !== "legacy") return
    expect(result.error).toContain("Anchor components could not be built")
    expect(calls.map((call) => call.prompt)).toEqual(STAGE_PROMPTS)
    expect(rows.has(DESIGN_KEY)).toBe(false)
    expect(storyboardDesignFallbackMessage(result)).toBe("STORYBOARD_DESIGN_FALLBACK: preparation-failed")
  })

  it("AC-7: does not publish a design when Sectioning changes during preparation", async () => {
    const { storage, rows, put } = createFakeStorage()
    const { model } = fakeModel(defaultResponder({
      plan: () => {
        put("page-sectioning", "p3", dense(BOOK)[2])
        return PLAN
      },
    }))
    const result = await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model })
    expect(result).toEqual({ mode: "legacy", reason: "sources-changed" })
    expect(rows.has(DESIGN_KEY)).toBe(false)
    expect(storyboardDesignFallbackMessage(result)).toBe("STORYBOARD_DESIGN_FALLBACK: sources-changed")
  })

  it("AC-7: a failed publication write keeps the stored history and its selection", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-design-write-"))
    const storage = createBookStorage("book", root)
    try {
      for (const [index, page] of dense(BOOK).entries()) {
        const pageId = `p${index + 1}`
        storage.putExtractedPage({ pageId, pageNumber: index + 1, text: "", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 10, renderWidth: 10, renderHeight: 10 }, images: [], pageImage: { pageId, imageId: `${pageId}_page`, buffer: Buffer.from(pageId), format: "png", hash: pageId, width: 1, height: 1 } })
        storage.putNodeData("page-sectioning", pageId, page)
      }
      const options = { config: DEFAULTS, resolveModel: () => fakeModel().model }
      await resolveStoryboardDesign({ ...options, storage })
      const before = storage.getAllNodeVersions(STORYBOARD_DESIGN_NODE, STORYBOARD_DESIGN_ITEM_ID)
      expect(before).toHaveLength(1)
      const failing: Storage = {
        ...storage,
        putNodeData: (...args) => {
          storage.putNodeData(...args)
          throw new Error("disk full")
        },
      }
      await expect(resolveStoryboardDesign({ ...options, storage: failing, styleguide: "changed" })).rejects.toThrow("disk full")
      expect(storage.getAllNodeVersions(STORYBOARD_DESIGN_NODE, STORYBOARD_DESIGN_ITEM_ID)).toEqual(before)
      expect(storage.getLatestNodeData(STORYBOARD_DESIGN_NODE, STORYBOARD_DESIGN_ITEM_ID)?.version).toBe(1)
    } finally {
      storage.close()
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it("AC-8: a failed foundation or plan falls back to legacy, stops the later stages and keeps the previous design", async () => {
    const { storage, rows } = createFakeStorage()
    await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => fakeModel().model })

    const brokenPlan = structuredClone(PLAN)
    brokenPlan.components[0].category = "misc"
    const plan = fakeModel(defaultResponder({ plan: () => brokenPlan }))
    const afterPlan = await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => plan.model, styleguide: "changed" })
    expect(afterPlan).toMatchObject({ mode: "legacy", reason: "preparation-failed" })
    expect(plan.calls.map((call) => call.prompt)).toEqual(STAGE_PROMPTS.slice(0, 2))

    const foundation = fakeModel(defaultResponder({ foundation: () => ({ ...FOUNDATION, tokens: [] }) }))
    const afterFoundation = await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => foundation.model, styleguide: "changed" })
    expect(afterFoundation).toMatchObject({ mode: "legacy", reason: "preparation-failed" })
    expect(foundation.calls.map((call) => call.prompt)).toEqual(STAGE_PROMPTS.slice(0, 1))
    expect(rows.get(DESIGN_KEY)).toHaveLength(1)
  })

  it.each(["anchor", "batch"])("AC-8: cancellation during the %s build propagates, starts no further batch and publishes nothing", async (stage) => {
    const { storage, rows } = createFakeStorage()
    const controller = new AbortController()
    const { model, calls } = fakeModel(defaultResponder({
      plan: () => LARGE_PLAN,
      build: (options) => {
        if (options.context?.stage !== stage) return buildAll(options)
        controller.abort()
        throw new Error("aborted")
      },
    }), 2)
    const progress: string[] = []
    await expect(resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model, signal: controller.signal, onProgress: (message) => progress.push(message) })).rejects.toThrow()
    const builds = calls.filter((call) => call.prompt === STORYBOARD_DESIGN_COMPONENTS_PROMPT)
    expect(builds.length).toBeLessThanOrEqual(stage === "anchor" ? 1 : 1 + STORYBOARD_DESIGN_LIMITS.maxBuildConcurrency)
    expect(progress).not.toContain("STORYBOARD_DESIGN_COMPONENTS: 8/8")
    expect(rows.has(DESIGN_KEY)).toBe(false)
  })

  it("AC-8: a signal aborted before the plan stops the staged process after the foundation", async () => {
    const { storage, rows } = createFakeStorage()
    const controller = new AbortController()
    const { model, calls } = fakeModel(defaultResponder({
      foundation: () => {
        controller.abort()
        return FOUNDATION
      },
    }))
    await expect(resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model, signal: controller.signal })).rejects.toThrow()
    expect(calls.map((call) => call.prompt)).toEqual(STAGE_PROMPTS.slice(0, 1))
    expect(rows.has(DESIGN_KEY)).toBe(false)
  })

  it("reports no content without calling the provider", async () => {
    const { storage } = createFakeStorage([sectioning("p1", [{ type: "text_only", roles: ["x"], pruned: true }])])
    const { model, calls } = fakeModel()
    const result = await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model })
    expect(result).toEqual({ mode: "legacy", reason: "no-content" })
    expect(storyboardDesignFallbackMessage(result)).toBeUndefined()
    expect(calls).toHaveLength(0)
  })
})

describe("resolveStoryboardDesign for books that cannot use components", () => {
  const strategies: AppConfig["render_strategies"] = {
    llm: { render_type: "llm", config: { prompt: "web_generation_html" } },
    overlay: { render_type: "llm", config: { prompt: "web_generation_html_overlay" } },
    two_column: { render_type: "template", config: { template: "two_column_render" } },
    matching: { render_type: "activity", config: { prompt: "activity_matching" } },
  }

  it.each([
    ["a template-only book", { default_render_strategy: "two_column" }],
    ["a book rendered with a prompt that has no component contract", { default_render_strategy: "overlay" }],
  ] as Array<[string, Partial<AppConfig>]>)("AC-1: %s makes no preparation call and shows no fallback", async (_label, overrides) => {
    const { storage, rows } = createFakeStorage()
    const { model, calls } = fakeModel()
    const result = await resolveStoryboardDesign({ storage, config: { ...DEFAULTS, render_strategies: strategies, ...overrides }, resolveModel: () => model })
    expect(result).toEqual({ mode: "legacy", reason: "not-applicable" })
    expect(storyboardDesignFallbackMessage(result)).toBeUndefined()
    expect(calls).toHaveLength(0)
    expect(rows.has(DESIGN_KEY)).toBe(false)
  })

  const mixed: AppConfig = { ...DEFAULTS, render_strategies: strategies, default_render_strategy: "two_column", section_render_strategies: { callout: "llm", activity_matching: "matching" } }

  it("AC-1/AC-2: the foundation sees every section that receives the design; planning sees only those that can use components", async () => {
    const { storage } = createFakeStorage(dense(BOOK, 16))
    const plan: StoryboardDesignPlanLLMOutput = { reasoning: "", components: [planEntry("callout", "callout", { section_types: ["callout", "activity_matching"] })] }
    const { model, calls } = fakeModel(defaultResponder({ plan: () => plan }))
    const result = await resolveStoryboardDesign({ storage, config: mixed, resolveModel: () => model })
    expect(result.mode).toBe("components")
    if (result.mode !== "components") return
    const types = (call: GenerateObjectOptions) => (call.context?.patterns as Array<{ section_type: string }>).map((pattern) => pattern.section_type)
    const pages = (call: GenerateObjectOptions) => (call.context?.sampled_pages as Array<{ page_id: string }>).map((page) => page.page_id)
    expect(calls.map((call) => call.prompt)).toEqual(STAGE_PROMPTS)
    expect(calls.map(types)).toEqual([["activity_matching", "callout"], ["callout"], ["callout"]])
    expect(calls.map(pages)).toEqual([["p3", "p6"], ["p3"], ["p3"]])
    expect(result.design.components[0].sectionTypes).toEqual(["callout"])
    expect(result.design.coverage).toMatchObject({ patternCount: 2, sampledPageIds: ["p3", "p6"], referencePageIds: [] })
    expect(result.design.coverage.componentsSkipped).toBeUndefined()
  })

  it("AC-1: a book whose AI sections are mostly activities prepares the foundation only", async () => {
    const { storage } = createFakeStorage(dense(BOOK, 15))
    const { model, calls } = fakeModel()
    const result = await resolveStoryboardDesign({ storage, config: mixed, resolveModel: () => model })
    expect(calls.map((call) => call.prompt)).toEqual([STORYBOARD_DESIGN_FOUNDATION_PROMPT])
    expect(result).toMatchObject({ mode: "components", design: { components: [], coverage: { plannedComponents: 0, componentsSkipped: "too-few-sections" } } })
  })
})

describe("preparation gate", () => {
  const book = (count: number) => Array.from({ length: count }, (_, index) => sectioning(`p${index + 1}`, [{ type: "text_only", roles: ["section_text"] }]))
  const tip: StoryboardDesignPlanLLMOutput = { reasoning: "", components: [planEntry("tip", "callout")] }
  const resolveBook = async (count: number, storage = createFakeStorage(book(count)).storage) => {
    const { model, calls } = fakeModel(defaultResponder({ plan: () => tip }))
    const progress: string[] = []
    const result = await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model, onProgress: (message) => progress.push(message) })
    return { result, prompts: calls.map((call) => call.prompt), progress }
  }

  it("AC-1: below the first threshold nothing is prepared, and that is not a failure", async () => {
    const { result, prompts, progress } = await resolveBook(STORYBOARD_DESIGN_MIN_SECTIONS - 1)
    expect(result).toEqual({ mode: "legacy", reason: "too-few-sections" })
    expect(prompts).toEqual([])
    expect(progress).toEqual(["STORYBOARD_DESIGN_SKIPPED: design"])
    expect(storyboardDesignFallbackMessage(result)).toBeUndefined()
  })

  it.each([STORYBOARD_DESIGN_MIN_SECTIONS, STORYBOARD_COMPONENTS_MIN_SECTIONS - 1])("AC-1: with %i sections only the guide and tokens are prepared", async (count) => {
    const { result, prompts, progress } = await resolveBook(count)
    expect(prompts).toEqual([STORYBOARD_DESIGN_FOUNDATION_PROMPT])
    expect(progress).toEqual(["STORYBOARD_DESIGN_PREPARING", "STORYBOARD_DESIGN_SKIPPED: components"])
    expect(result).toMatchObject({ mode: "components", design: { components: [], coverage: { plannedComponents: 0, failedComponents: [], componentsSkipped: "too-few-sections" } } })
    if (result.mode === "components") expect(result.design.tokens).toHaveLength(3)
  })

  it("AC-1: components are planned from the second threshold on", async () => {
    expect((await resolveBook(STORYBOARD_COMPONENTS_MIN_SECTIONS)).prompts).toEqual(STAGE_PROMPTS)
  })

  it("AC-6: a new design is prepared when a book crosses a threshold, not when its section count changes on one side", async () => {
    const { storage, put } = createFakeStorage(book(12))
    expect((await resolveBook(0, storage)).prompts).toEqual([STORYBOARD_DESIGN_FOUNDATION_PROMPT])
    const withSections = (count: number) => put("page-sectioning", "p1", sectioning("p1", Array.from({ length: count }, () => ({ type: "text_only", roles: ["section_text"] }))))
    withSections(2)
    expect(await resolveBook(0, storage)).toMatchObject({ result: { reused: true, version: 1 }, prompts: [] })
    withSections(5)
    const crossed = await resolveBook(0, storage)
    expect(crossed.prompts).toEqual(STAGE_PROMPTS)
    expect(crossed.result).toMatchObject({ reused: false, version: 2 })
    withSections(1)
    expect((await resolveBook(0, storage)).result).toMatchObject({ reused: false, version: 3, design: { components: [] } })
  })

  it("AC-6: the scope alone changes the fingerprint", () => {
    const input = { inventory: inventoryOf(), sampledImageHashes: [], config: buildStoryboardDesignConfig(DEFAULTS), promptIdentity: "prompts" }
    expect(storyboardDesignFingerprint({ ...input, componentInventory: inventoryOf() })).not.toBe(storyboardDesignFingerprint(input))
  })

  it("AC-12: reads report the skipped design from the book's own sections", () => {
    const availability = (count: number) => storyboardDesignAvailability(DEFAULTS, PROMPTS, createFakeStorage(book(count)).storage)
    expect(availability(0)).toBe("available")
    expect(availability(STORYBOARD_DESIGN_MIN_SECTIONS - 1)).toBe("too-few-sections")
    expect(availability(STORYBOARD_DESIGN_MIN_SECTIONS)).toBe("available")
    expect(storyboardDesignAvailability(DEFAULTS, PROMPTS)).toBe("available")
  })
})

describe("resolveStoryboardDesign with reuseOnly", () => {
  it("AC-1: never calls the provider, writes nothing and emits no progress", async () => {
    const { storage, rows } = createFakeStorage()
    const { model, calls } = fakeModel()
    const progress: string[] = []
    const options = { storage, resolveModel: () => model, reuseOnly: true, onProgress: (message: string) => progress.push(message) }

    expect(await resolveStoryboardDesign({ ...options, config: { ...DEFAULTS, storyboard_components: false } })).toEqual({ mode: "disabled" })
    const unprepared = await resolveStoryboardDesign({ ...options, config: DEFAULTS })
    expect(unprepared).toEqual({ mode: "legacy", reason: "not-prepared" })
    expect(storyboardDesignFallbackMessage(unprepared)).toBe("STORYBOARD_DESIGN_FALLBACK: not-prepared")
    const templatesOnly: AppConfig = { ...DEFAULTS, default_render_strategy: "columns", render_strategies: { columns: { render_type: "template" } } }
    const inapplicable = await resolveStoryboardDesign({ ...options, config: templatesOnly })
    expect(inapplicable).toEqual({ mode: "legacy", reason: "not-applicable" })
    expect(storyboardDesignFallbackMessage(inapplicable)).toBeUndefined()
    expect(calls).toHaveLength(0)
    expect(progress).toEqual([])
    expect(rows.has(DESIGN_KEY)).toBe(false)
  })

  it("AC-6: returns the stored design even when its fingerprint no longer matches the current inputs", async () => {
    const { storage, rows, put } = createFakeStorage()
    const prepared = await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => fakeModel().model, styleguide: "Original guide" })
    expect(prepared.mode).toBe("components")
    if (prepared.mode !== "components") return
    put("page-sectioning", "p2", sectioning("p2", [{ type: "text_only", roles: ["section_heading", "image_caption"] }]))

    const { model, calls } = fakeModel()
    const progress: string[] = []
    const reused = await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model, styleguide: "A different guide", pages: [{ pageId: "p2", pageNumber: 2, text: "" }], reuseOnly: true, onProgress: (message) => progress.push(message) })
    expect(reused).toMatchObject({ mode: "components", reused: true, version: 1 })
    if (reused.mode !== "components") return
    expect(reused.design.fingerprint).toBe(prepared.design.fingerprint)
    expect(calls).toHaveLength(0)
    expect(progress).toEqual([])
    expect(rows.get(DESIGN_KEY)).toHaveLength(1)
  })

  it("AC-11: ignores a stored design written under an older contract", async () => {
    const { storage, rows, put } = createFakeStorage()
    put(STORYBOARD_DESIGN_NODE, STORYBOARD_DESIGN_ITEM_ID, { schemaVersion: 2, fingerprint: "old", components: [] })
    const { model, calls } = fakeModel()
    expect(await resolveStoryboardDesign({ storage, config: DEFAULTS, resolveModel: () => model, reuseOnly: true })).toEqual({ mode: "legacy", reason: "not-prepared" })
    expect(calls).toHaveLength(0)
    expect(rows.get(DESIGN_KEY)).toHaveLength(1)
  })
})
