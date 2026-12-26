import path from "node:path"
import { describe, expect, it } from "vitest"
import { createPromptEngine, type GenerateObjectOptions, type GenerateObjectResult, type LLMModel, type Message } from "@adt/llm"
import type { PageSectioningOutput, StoryboardComponentDefinition, StoryboardDesign } from "@adt/types"
import { renderPage, type RenderConfig, type StoryboardDesignSnapshot } from "../web-rendering.js"
import type { VisualRefinementDeps } from "../render-llm.js"
import { createStoryboardPrompts, storyboardDesignAccessOf } from "../storyboard-prompts.js"

const promptEngine = createPromptEngine(path.join(process.cwd(), "prompts"))

const MODEL_ID = "openai:gpt-test"
const access = storyboardDesignAccessOf(createStoryboardPrompts(promptEngine), [
  { renderType: "llm", promptName: "web_generation_html", modelId: MODEL_ID },
  { renderType: "llm", promptName: "web_generation_html_overlay", modelId: MODEL_ID },
  { renderType: "activity", promptName: "activity_matching", modelId: MODEL_ID },
])

const callout: StoryboardComponentDefinition = {
  key: "callout",
  tag: "adt-c-callout",
  category: "callout",
  description: "Highlighted tip box",
  sectionTypes: ["text_only"],
  roles: [],
  hostClasses: "block my-6",
  template: '<aside class="rounded-2xl p-6 SECRET-TEMPLATE-CLASS" data-part="frame"><div data-part="title"><slot name="heading"></slot></div><slot name="body"></slot></aside>',
  slots: [
    { name: "heading", description: "Title", required: true },
    { name: "body", description: "Text", required: true },
  ],
  variants: [{ name: "tip", description: "Yellow", parts: [{ part: "frame", classes: "bg-[#FFF4D6]" }] }],
  example: '<adt-c-callout variant="tip"><h3 slot="heading" data-id="TEXT_ID_1" class="adt-h3">Words</h3><p slot="body" class="adt-body"><span data-id="TEXT_ID_2">Words</span></p></adt-c-callout>',
}

const figure: StoryboardComponentDefinition = {
  ...callout,
  key: "figure-card",
  tag: "adt-c-figure-card",
  sectionTypes: ["text_and_images"],
  example: callout.example.replaceAll("adt-c-callout", "adt-c-figure-card"),
}

function snapshot(components: StoryboardComponentDefinition[]): StoryboardDesignSnapshot {
  return {
    version: 3,
    access,
    design: {
      schemaVersion: 3,
      fingerprint: "design-fingerprint",
      sectioningVersions: {},
      provenance: { modelId: "openai:gpt-test", foundationPromptName: "storyboard_design_foundation", planPromptName: "storyboard_design_plan", componentsPromptName: "storyboard_design_components", contractVersion: 3 },
      sources: [],
      coverage: { totalPages: 1, sampledPageIds: ["pg001"], referencePageIds: [], patternCount: 1, coveredPatternCount: 1, omittedPatterns: [], plannedComponents: components.length, failedComponents: [] },
      styleGuide: "Cream pages with yellow tips.",
      tokens: [
        { name: "surface-accent", classes: "bg-[#FFF4D6]", description: "Tip panels" },
        { name: "radius-panel", classes: "rounded-2xl", description: "" },
      ],
      components,
    } satisfies StoryboardDesign,
  }
}

const DESIGN = snapshot([callout, figure])

const SECTIONING: PageSectioningOutput = {
  reasoning: "",
  sections: [{
    sectionId: "pg001_sec001",
    sectionType: "text_only",
    nodes: [
      { nodeId: "t1", isPruned: false, role: "section_heading", text: "Did you know?", headingLevel: 3 },
      { nodeId: "t2", isPruned: false, role: "section_text", text: "Bees dance." },
    ],
    backgroundColor: "#ffffff",
    textColor: "#000000",
    pageNumber: 1,
    isPruned: false,
  }],
} as PageSectioningOutput

const CONFIG = (): RenderConfig => ({
  renderType: "llm",
  promptName: "web_generation_html",
  modelId: "openai:gpt-test",
  maxRetries: 2,
  timeoutMs: 1000,
  temperature: 0,
  answerPromptName: "",
  templateName: "",
})

const SECTION_OPEN = '<div id="content" class="container"><section data-section-type="text_only" data-section-id="pg001_sec001">'
const SECTION_CLOSE = "</section></div>"
const INVOCATION = '<adt-c-callout variant="tip"><h3 slot="heading" data-id="t1" class="adt-h3">Did you know?</h3><p slot="body" class="adt-body"><span data-id="t2">Bees dance.</span></p></adt-c-callout>'
const COMPOSED = `${SECTION_OPEN}${INVOCATION}${SECTION_CLOSE}`
const LEGACY = `${SECTION_OPEN}<h3 data-id="t1" class="adt-h3">Did you know?</h3><p class="adt-body"><span data-id="t2">Bees dance.</span></p>${SECTION_CLOSE}`
const EXPANDED_HOST = '<adt-c-callout data-adt-component="callout" data-adt-variant="tip" class="block my-6">'

function fakeModel(respond: (options: GenerateObjectOptions) => string) {
  const calls: GenerateObjectOptions[] = []
  const model = {
    generateObject: async <T>(options: GenerateObjectOptions) => {
      calls.push(options)
      const raw = { reasoning: "r", content: respond(options) }
      const check = options.validate?.(raw, options.context ?? {})
      if (check && !check.valid) throw new Error(`validation failed: ${check.errors.join("; ")}`)
      return { object: (check?.cleaned ?? raw) as T } as GenerateObjectResult<T>
    },
  } as LLMModel
  return { model, calls }
}

function render(model: LLMModel, design?: StoryboardDesignSnapshot, config: () => RenderConfig = CONFIG) {
  return renderPage(
    { label: "book", pageId: "pg001", pageImageBase64: "img", sectioning: SECTIONING, images: new Map(), ...(design && { design }) },
    config,
    model,
  )
}

function reviewer(revise: (currentHtml: string) => string): VisualRefinementDeps {
  return {
    webAssetsDir: "unused",
    screenshotRenderer: { screenshot: async () => "aGVsbG8=", close: async () => {} },
    llmModel: {
      renderPrompt: async () => [{ role: "system", content: "review" }],
      generateObject: async <T>(options: GenerateObjectOptions) => {
        const parts = options.messages?.at(-1)?.content
        const text = Array.isArray(parts) ? parts.map((part) => (part.type === "text" ? part.text : "")).join("\n") : String(parts ?? "")
        const current = text.match(/<current_html>\n([\s\S]*?)\n<\/current_html>/)?.[1] ?? ""
        return { object: { approved: false, content: revise(current), reasoning: "repair" } as T } as GenerateObjectResult<T>
      },
    },
  } as VisualRefinementDeps
}

async function renderWithReview(revise: (currentHtml: string) => string, maxIterations = 1) {
  const { model, calls } = fakeModel(() => COMPOSED)
  const output = await renderPage(
    { label: "book", pageId: "pg001", pageImageBase64: "img", sectioning: SECTIONING, images: new Map(), design: DESIGN },
    () => ({ ...CONFIG(), visualRefinement: { enabled: true, promptName: "visual_review", maxIterations, timeoutMs: 1000, temperature: 0 } }),
    model,
    undefined,
    reviewer(revise),
  )
  return { section: output.sections[0], calls }
}

function messageText(message: Message): string {
  if (typeof message.content === "string") return message.content
  return message.content.filter((part) => part.type === "text").map((part) => part.text).join("\n")
}

describe("storyboard design execution", () => {
  it("AC-5: sends the guide, the tokens and only the relevant compact component interfaces", async () => {
    const { model, calls } = fakeModel(() => COMPOSED)
    await render(model, DESIGN)
    const context = calls[0].context!
    expect(context.design_guide).toBe("Cream pages with yellow tips.")
    expect(context.design_tokens).toEqual(DESIGN.design.tokens)
    expect((context.design_components as Array<{ tag: string }>).map((component) => component.tag)).toEqual(["adt-c-callout"])
    expect(JSON.stringify(context.design_components)).not.toContain("SECRET-TEMPLATE-CLASS")

    const prompt = (await promptEngine.renderPrompt("web_generation_html", context)).map(messageText).join("\n")
    expect(prompt).toContain("## BOOK DESIGN")
    expect(prompt).toContain("Cream pages with yellow tips.")
    expect(prompt).toContain("- surface-accent: `bg-[#FFF4D6]` — Tip panels")
    expect(prompt).toMatch(/- radius-panel: `rounded-2xl`\r?\n/)
    expect(prompt).toContain("`<adt-c-callout>`")
    expect(prompt).toContain("never write `data-adt-component` or `data-adt-variant`")
    expect(prompt).not.toContain("adt-c-figure-card")
    expect(prompt).not.toContain("SECRET-TEMPLATE-CLASS")
  })

  it("AC-6: a changed component only reaches the sections it is offered to, and equal inputs give equal requests", async () => {
    const request = async (design: StoryboardDesignSnapshot, sectionType = "text_only") => {
      const { model, calls } = fakeModel(() => LEGACY.replace('data-section-type="text_only"', `data-section-type="${sectionType}"`))
      const sectioning = structuredClone(SECTIONING)
      sectioning.sections[0].sectionType = sectionType
      await renderPage({ label: "book", pageId: "pg001", pageImageBase64: "img", sectioning, images: new Map(), design }, CONFIG, model)
      const [{ prompt, context, maxTokens, temperature }] = calls
      return JSON.stringify({ prompt, context, maxTokens, temperature })
    }
    const changed = snapshot([callout, { ...figure, description: "A different card" }])
    changed.version = 4
    changed.design.fingerprint = "another-fingerprint"
    expect(await request(DESIGN)).toBe(await request(DESIGN))
    expect(await request(changed)).toBe(await request(DESIGN))
    expect(await request(changed, "text_and_images")).not.toBe(await request(DESIGN, "text_and_images"))
  })

  it("AC-5: a section is offered at most the candidate limit, most relevant first, and image sections match image components", async () => {
    const many = Array.from({ length: 12 }, (_, index): StoryboardComponentDefinition => ({
      ...callout,
      key: `generic-${index}`,
      tag: `adt-c-generic-${index}`,
      sectionTypes: index === 10 ? ["text_only"] : [],
      roles: ["section_text"],
      example: callout.example.replaceAll("adt-c-callout", `adt-c-generic-${index}`),
    }))
    const { model, calls } = fakeModel(() => LEGACY)
    await render(model, snapshot(many))
    const offered = (calls[0].context!.design_components as Array<{ tag: string }>).map((component) => component.tag)
    expect(offered).toEqual(["adt-c-generic-10", ...Array.from({ length: 7 }, (_, index) => `adt-c-generic-${index}`)])

    const imageCard: StoryboardComponentDefinition = { ...figure, sectionTypes: [], roles: ["image"] }
    const withImage = structuredClone(SECTIONING)
    withImage.sections[0].nodes.push({ nodeId: "img1", isPruned: false, role: "image" } as PageSectioningOutput["sections"][number]["nodes"][number])
    const imageRun = fakeModel(() => `${SECTION_OPEN}<h3 data-id="t1" class="adt-h3">Did you know?</h3><p class="adt-body"><span data-id="t2">Bees dance.</span></p><img data-id="img1" src="/api/books/book/images/img1" alt="">${SECTION_CLOSE}`)
    await renderPage(
      { label: "book", pageId: "pg001", pageImageBase64: "img", sectioning: withImage, images: new Map([["img1", { base64: "aW1n" }]]), design: snapshot([imageCard]) },
      CONFIG,
      imageRun.model,
    )
    expect((imageRun.calls[0].context!.design_components as Array<{ tag: string }>).map((component) => component.tag)).toEqual(["adt-c-figure-card"])
  })

  it.each(["visual_review", "visual_review_flexible"])("AC-5: %s receives the same compact design and the rules its validator enforces", async (promptName) => {
    const { model } = fakeModel(() => COMPOSED)
    const reviews: string[] = []
    await renderPage(
      { label: "book", pageId: "pg001", pageImageBase64: "img", sectioning: SECTIONING, images: new Map(), styleguide: "User colors", design: DESIGN },
      () => ({ ...CONFIG(), visualRefinement: { enabled: true, promptName, maxIterations: 1, timeoutMs: 1000, temperature: 0 } }),
      model,
      undefined,
      {
        webAssetsDir: "unused",
        screenshotRenderer: { screenshot: async () => "aGVsbG8=", close: async () => {} },
        llmModel: {
          renderPrompt: async (name, context) => {
            for (const modelId of ["openai:gpt-5.4", "openai:gpt-6.1-sol"]) {
              const messages = await promptEngine.renderPrompt(name, context, { modelId })
              reviews.push(messages.map(messageText).join("\n"))
            }
            return [{ role: "system", content: reviews[0] }]
          },
          generateObject: async <T>() => ({ object: { approved: true, content: "", reasoning: "OK" } as T } as GenerateObjectResult<T>),
        },
      },
    )
    expect(reviews).toHaveLength(2)
    for (const prompt of reviews) {
      expect(prompt).toContain("User colors")
      expect(prompt).toContain("Cream pages with yellow tips.")
      expect(prompt).toContain("- surface-accent: `bg-[#FFF4D6]`")
      expect(prompt).not.toContain("Tip panels")
      expect(prompt).toContain("`<adt-c-callout>`")
      expect(prompt).toContain("Variant `tip`: Yellow")
      expect(prompt).toContain("Keep every expanded component exactly")
      expect(prompt).toContain("Never write a new `<adt-c-*>` element")
      expect(prompt).toContain("replace the whole element with ordinary HTML")
      expect(prompt).not.toContain("adt-c-figure-card")
      expect(prompt).not.toContain("TEXT_ID_1")
    }
  })

  it("AC-5: the user's styleguide keeps precedence in the page prompt", async () => {
    const { model, calls } = fakeModel(() => COMPOSED)
    await renderPage(
      { label: "book", pageId: "pg001", pageImageBase64: "img", sectioning: SECTIONING, images: new Map(), styleguide: "User colors", design: DESIGN },
      CONFIG,
      model,
    )
    const prompt = (await promptEngine.renderPrompt("web_generation_html", calls[0].context!)).map(messageText).join("\n")
    expect(prompt.indexOf("User colors")).toBeLessThan(prompt.indexOf("## BOOK DESIGN"))
    expect(prompt).toContain("The STYLEGUIDE above has priority")
  })

  it("AC-1: without a design the page prompt is byte-identical to the legacy prompt", async () => {
    const { model, calls } = fakeModel(() => LEGACY)
    await render(model)
    const context = calls[0].context!
    expect(context.design_guide).toBeUndefined()
    expect(context.design_tokens).toBeUndefined()
    for (const modelId of ["openai:gpt-5.4", "openai:gpt-6-luna", "openai:gpt-6.1-sol"]) {
      const legacy = await promptEngine.renderPrompt("web_generation_html", context, { modelId })
      const blank = await promptEngine.renderPrompt("web_generation_html", { ...context, design_guide: "", design_tokens: [], design_components: [] }, { modelId })
      const designed = await promptEngine.renderPrompt("web_generation_html", { ...context, design_guide: "Guide", design_tokens: [], design_components: [] }, { modelId })
      expect(blank).toEqual(legacy)
      expect(legacy.map(messageText).join("\n")).not.toContain("BOOK DESIGN")
      expect(designed.map(messageText).join("\n")).toContain("## BOOK DESIGN")
      expect(designed.map(messageText).join("\n")).not.toContain("Design tokens")
    }
  })

  it("AC-1: sections whose prompt has no component contract ignore the design and record no usage", async () => {
    const { model, calls } = fakeModel(() => LEGACY)
    const output = await render(model, DESIGN, () => ({ ...CONFIG(), promptName: "web_generation_html_overlay" }))
    expect(calls).toHaveLength(1)
    expect(calls[0].context?.design_guide).toBeUndefined()
    expect(calls[0].context?._designComponents).toBeUndefined()
    expect(output.sections[0].storyboardDesign).toBeUndefined()
  })

  it.each<[string, StoryboardDesignSnapshot | undefined, () => RenderConfig]>([
    ["no design applies", undefined, CONFIG],
    ["the prompt has no component contract", DESIGN, () => ({ ...CONFIG(), promptName: "web_generation_html_overlay" })],
    ["the section is an activity", DESIGN, () => ({ ...CONFIG(), renderType: "activity", promptName: "activity_matching" })],
  ])("AC-3: component elements are rejected with an actionable message when %s", async (_label, design, config) => {
    for (const html of [COMPOSED, COMPOSED.replace("<adt-c-callout", `<adt-c-callout data-adt-component="callout"`)]) {
      const { model, calls } = fakeModel(() => html)
      await expect(render(model, design, config)).rejects.toThrow("<adt-c-callout>: reusable components are not available for this section; replace it with ordinary HTML")
      expect(calls).toHaveLength(1)
    }
  })

  it("AC-3/AC-8: the legacy fallback after a composition failure may not write component elements either", async () => {
    const { model, calls } = fakeModel((options) => options.context?._designComponents ? COMPOSED.replace(`slot="heading"`, "") : COMPOSED)
    await expect(render(model, DESIGN)).rejects.toThrow("reusable components are not available for this section")
    expect(calls).toHaveLength(2)
  })

  it("AC-4: stores the expanded light DOM with the consumed design version", async () => {
    const { model } = fakeModel(() => COMPOSED)
    const output = await render(model, DESIGN)
    const section = output.sections[0]
    expect(section.html).toContain(EXPANDED_HOST)
    expect(section.html).toContain('<h3 data-id="t1" class="adt-h3">Did you know?</h3>')
    expect(section.html).not.toContain("<slot")
    expect(section.html).not.toContain('slot="')
    expect(section.storyboardDesign).toEqual({ fingerprint: "design-fingerprint", version: 3, components: [{ key: "callout", variant: "tip" }] })
  })

  it("AC-3/AC-5: rejects components outside the run's design", async () => {
    const invented = COMPOSED.replaceAll("adt-c-callout", "adt-c-invented")
    const { model, calls } = fakeModel((options) => options.context?._designComponents ? invented : LEGACY)
    const output = await render(model, DESIGN)
    expect(calls).toHaveLength(2)
    expect(output.sections[0].html).not.toContain("adt-c-invented")
  })

  it.each([
    ["a hand-written implementation under a real component's name", `<adt-c-callout data-adt-component="callout"><div class="anything"><h3 data-id="t1" class="adt-h3">Did you know?</h3><p class="adt-body"><span data-id="t2">Bees dance.</span></p></div></adt-c-callout>`],
    ["an undefined element marked as expanded", `<adt-c-invented data-adt-component="invented"><h3 data-id="t1" class="adt-h3">Did you know?</h3><p class="adt-body"><span data-id="t2">Bees dance.</span></p></adt-c-invented>`],
  ])("AC-3: first-pass output with %s is rejected instead of being stored as component use", async (_label, forged) => {
    const errors: string[] = []
    const calls: GenerateObjectOptions[] = []
    const model = {
      generateObject: async <T>(options: GenerateObjectOptions) => {
        calls.push(options)
        const raw = { reasoning: "r", content: options.context?._designComponents ? `${SECTION_OPEN}${forged}${SECTION_CLOSE}` : LEGACY }
        const check = options.validate?.(raw, options.context ?? {})
        if (check && !check.valid) {
          errors.push(...check.errors)
          throw new Error(`validation failed: ${check.errors.join("; ")}`)
        }
        return { object: (check?.cleaned ?? raw) as T } as GenerateObjectResult<T>
      },
    } as LLMModel
    const output = await render(model, DESIGN)
    expect(errors.join(" ")).toContain("Component composition: <adt-c-")
    expect(errors.join(" ")).toContain("without data-adt-component or data-adt-variant")
    expect(calls).toHaveLength(2)
    expect(output.sections[0].html).not.toContain("adt-c-")
    expect(output.sections[0].storyboardDesign).toEqual({ fingerprint: "design-fingerprint", version: 3, components: [], fallback: "section-failed" })
  })

  it("AC-5: a review revision that keeps the expanded host intact is accepted", async () => {
    const { section } = await renderWithReview((html) => html
      .replace('class="adt-h3"', 'class="adt-h3 mt-2"')
      .replace('class="block my-6"', 'class="block my-6 w-full"'))
    expect(section.html).toContain('<h3 data-id="t1" class="adt-h3 mt-2">Did you know?</h3>')
    expect(section.html).toContain('class="block my-6 w-full"')
    expect(section.html).toContain("SECRET-TEMPLATE-CLASS")
    expect(section.storyboardDesign).toEqual({ fingerprint: "design-fingerprint", version: 3, components: [{ key: "callout", variant: "tip" }] })
  })

  it("AC-5: a review revision may replace a whole component with ordinary HTML", async () => {
    const { section } = await renderWithReview(() => LEGACY)
    expect(section.html).not.toContain("adt-c-callout")
    expect(section.storyboardDesign).toEqual({ fingerprint: "design-fingerprint", version: 3, components: [] })
  })

  it.each<[string, (html: string) => string]>([
    ["swaps the component's skeleton", (html) => html.replace(/<aside[\s\S]*<\/aside>/, '<div class="p-2 mt-2"><h3 data-id="t1" class="adt-h3">Did you know?</h3><p class="adt-body"><span data-id="t2">Bees dance.</span></p></div>')],
    ["restyles a component wrapper", (html) => html.replace('<div data-part="title">', '<div data-part="title" class="bg-red-500">')],
    ["invents a component tag", (html) => html.replaceAll("adt-c-callout", "adt-c-invented").replace('data-adt-component="callout"', 'data-adt-component="invented"')],
    ["uses an unknown variant", (html) => html.replace('data-adt-variant="tip"', 'data-adt-variant="neon"')],
    ["adds a new component invocation", (html) => html.replace(SECTION_CLOSE, `<adt-c-figure-card><h3 slot="heading" data-id="t1" class="adt-h3">Did you know?</h3></adt-c-figure-card>${SECTION_CLOSE}`)],
  ])("AC-5: a review revision that %s is rejected and the prior HTML is kept", async (_label, revise) => {
    const baseline = await render(fakeModel(() => COMPOSED).model, DESIGN)
    const seen: Array<{ current: string; revised: string }> = []
    const { section } = await renderWithReview((current) => {
      const revised = revise(current)
      seen.push({ current, revised })
      return revised
    })
    expect(seen).toHaveLength(1)
    expect(seen[0].current).toContain(EXPANDED_HOST)
    expect(seen[0].revised).not.toBe(seen[0].current)
    expect(section.html).toBe(baseline.sections[0].html)
    expect(section.storyboardDesign).toEqual({ fingerprint: "design-fingerprint", version: 3, components: [{ key: "callout", variant: "tip" }] })
  })

  it("AC-8: falls back to legacy generation for the affected section and records it", async () => {
    const { model, calls } = fakeModel((options) => options.context?._designComponents
      ? COMPOSED.replace('slot="heading"', "")
      : LEGACY)
    const output = await render(model, DESIGN)
    expect(calls).toHaveLength(2)
    expect(calls[1].context?.design_guide).toBeUndefined()
    expect(output.sections[0].html).not.toContain("adt-c-callout")
    expect(output.sections[0].storyboardDesign).toEqual({ fingerprint: "design-fingerprint", version: 3, components: [], fallback: "section-failed" })
  })

  it("AC-8: a section that used components but failed content validation also falls back to legacy", async () => {
    const { model, calls } = fakeModel((options) => options.context?._designComponents
      ? COMPOSED.replace("Bees dance.", "Completely different words that were never in the source.")
      : LEGACY)
    const output = await render(model, DESIGN)
    expect(calls).toHaveLength(2)
    expect(output.sections[0].storyboardDesign).toMatchObject({ fallback: "section-failed" })
  })

  it("AC-8: an ordinary content failure that involved no component is not repeated through legacy generation", async () => {
    const broken = LEGACY.replace('<h3 data-id="t1" class="adt-h3">Did you know?</h3>', "")
    const { model, calls } = fakeModel(() => broken)
    await expect(render(model, DESIGN)).rejects.toThrow("Missing required text data-id")
    expect(calls).toHaveLength(1)
    expect(calls[0].context?.design_guide).toBe("Cream pages with yellow tips.")
  })

  it("AC-8: cancellation does not start a fallback call", async () => {
    const controller = new AbortController()
    const calls: GenerateObjectOptions[] = []
    const model = {
      generateObject: async <T>(options: GenerateObjectOptions): Promise<GenerateObjectResult<T>> => {
        calls.push(options)
        options.validate?.({ reasoning: "r", content: COMPOSED.replace('slot="heading"', "") }, options.context ?? {})
        controller.abort()
        throw new Error("aborted")
      },
    } as LLMModel
    await expect(renderPage(
      { label: "book", pageId: "pg001", pageImageBase64: "img", sectioning: SECTIONING, images: new Map(), design: DESIGN },
      CONFIG,
      model,
      undefined,
      undefined,
      { signal: controller.signal },
    )).rejects.toThrow()
    expect(calls).toHaveLength(1)
  })

  describe("activity sections", () => {
    const ACTIVITY_PROMPTS = ["fill_in_a_table", "fill_in_the_blank", "matching", "multi_select", "multiple_choice", "open_ended_answer", "ordering", "sorting", "true_false", "underline_text"].map((name) => `activity_${name}`)
    const activityConfig = (): RenderConfig => ({ ...CONFIG(), renderType: "activity", promptName: "activity_matching" })
    const reviewed = () => ({ ...activityConfig(), visualRefinement: { enabled: true, promptName: "visual_review", maxIterations: 1, timeoutMs: 1000, temperature: 0 } })

    it("AC-5: receive the guide and tokens but no component, and record the design they used", async () => {
      const { model, calls } = fakeModel(() => LEGACY)
      const output = await render(model, DESIGN, activityConfig)
      expect(calls[0].context).toMatchObject({ design_guide: "Cream pages with yellow tips.", design_tokens: DESIGN.design.tokens, design_components: [] })
      expect(calls[0].context?._designComponents).toBeUndefined()
      expect(output.sections[0].storyboardDesign).toEqual({ fingerprint: "design-fingerprint", version: 3, components: [] })
    })

    it.each(ACTIVITY_PROMPTS)("AC-5: %s renders the shared design once, without components, and is unchanged without a design", async (promptName) => {
      const { model, calls } = fakeModel(() => LEGACY)
      await render(model, DESIGN, activityConfig)
      const context = { ...calls[0].context!, styleguide: "User colors" }
      const text = async (extra: Record<string, unknown>) => (await promptEngine.renderPrompt(promptName, { ...context, ...extra })).map(messageText).join("\n")
      const designed = await text({})
      expect(designed.split("## BOOK DESIGN")).toHaveLength(2)
      expect(designed).toContain("- surface-accent: `bg-[#FFF4D6]`")
      expect(designed).toContain("It never changes the elements, classes, attributes or states this activity requires")
      expect(designed).not.toContain("The STYLEGUIDE above")
      expect(designed).not.toContain("adt-c-")
      expect(await text({ design_components: [{ tag: "adt-c-callout", description: "", slots: [], variants: [], example: "" }] })).not.toContain("adt-c-")
      const plain = await text({ design_guide: undefined, design_tokens: undefined, design_components: undefined })
      expect(plain).not.toContain("BOOK DESIGN")
      expect(await text({ design_guide: "", design_tokens: [], design_components: [] })).toBe(plain)
      const source = promptEngine.sources(promptName).find(({ name }) => name === promptName)!.source
      expect(source.split('{% if design_guide.size > 0 %}{% include "_storyboard_design" %}{% endif %}')).toHaveLength(2)
    })

    it("AC-5: their visual review gets the same guide and tokens", async () => {
      const { model } = fakeModel(() => LEGACY)
      const reviews: string[] = []
      const deps = reviewer((html) => html)
      deps.llmModel.renderPrompt = async (name, context) => {
        const messages = await promptEngine.renderPrompt(name, context)
        reviews.push(messages.map(messageText).join("\n"))
        return messages
      }
      await renderPage({ label: "book", pageId: "pg001", pageImageBase64: "img", sectioning: SECTIONING, images: new Map(), design: DESIGN }, reviewed, model, undefined, deps)
      expect(reviews).toHaveLength(1)
      expect(reviews[0]).toContain("Cream pages with yellow tips.")
      expect(reviews[0]).toContain("- surface-accent: `bg-[#FFF4D6]`")
      expect(reviews[0]).not.toContain("adt-c-")
    })

    it("AC-3: a review revision may not add even a correctly expanded component of the book", async () => {
      const expanded = (await render(fakeModel(() => COMPOSED).model, DESIGN)).sections[0].html
      const { model } = fakeModel(() => LEGACY)
      const output = await renderPage({ label: "book", pageId: "pg001", pageImageBase64: "img", sectioning: SECTIONING, images: new Map(), design: DESIGN }, reviewed, model, undefined, reviewer(() => expanded))
      expect(output.sections[0].html).not.toContain("adt-c-")
    })
  })

  it("AC-5: a design without components still sends the guide and tokens and records its use", async () => {
    const { model, calls } = fakeModel(() => LEGACY)
    const output = await render(model, snapshot([]))
    const prompt = (await promptEngine.renderPrompt("web_generation_html", calls[0].context!)).map(messageText).join("\n")
    expect(prompt).toContain("- surface-accent: `bg-[#FFF4D6]`")
    expect(prompt).not.toContain("REUSABLE COMPONENTS")
    expect(output.sections[0].storyboardDesign).toEqual({ fingerprint: "design-fingerprint", version: 3, components: [] })
  })

  it("AC-5: the page prompt keeps source colors and decoration that no token covers, and forbids nested components", async () => {
    const { model, calls } = fakeModel(() => COMPOSED)
    await render(model, DESIGN)
    const prompt = (await promptEngine.renderPrompt("web_generation_html", calls[0].context!)).map(messageText).join("\n")
    expect(prompt).toContain("that no token covers keeps its own value")
    expect(prompt).toContain("Never replace a visibly different source color with a token")
    expect(prompt).toContain("never drop a decoration because no token matches")
    expect(prompt).not.toContain("instead of inventing other colors")
    expect(prompt).toContain("Never place a component inside another component")
    expect(prompt).toContain("Do not repeat decoration a component already draws")
  })

  it("AC-3/AC-8: a nested component is a composition failure that falls back for the section", async () => {
    const inner = INVOCATION.replace("<adt-c-callout", '<adt-c-callout slot="body"')
    const nested = `${SECTION_OPEN}<adt-c-callout><h3 slot="heading" class="adt-h3">x</h3>${inner}</adt-c-callout>${SECTION_CLOSE}`
    const { model, calls } = fakeModel((options) => options.context?._designComponents ? nested : LEGACY)
    const output = await render(model, DESIGN)
    expect(calls).toHaveLength(2)
    expect(output.sections[0].storyboardDesign).toMatchObject({ fallback: "section-failed" })
  })

  const preparationContext = {
    patterns: [{ section_type: "text_only", roles: "section_text", structures: "", count: 4, pages: 3 }],
    total_pages: 7,
    sampled_pages: [{ page_id: "p1", page_number: 1, image_base64: "aW1n", section_types: "text_only" }],
    styleguide: "User guide wins",
    typography: [],
    book_fonts: [],
    max_slots: 6,
    max_variants: 4,
    max_variant_parts: 12,
    max_class_chars: 600,
    max_template_chars: 4000,
    max_template_elements: 40,
    max_template_depth: 8,
    max_example_chars: 800,
    max_description_chars: 300,
    max_part_description_chars: 160,
  }
  const foundationContext = {
    design_guide: "Cream pages",
    design_tokens: [{ name: "surface-accent", classes: "bg-[#FFF4D6]", description: "Tip panels" }],
  }

  it("renders the foundation prompt with token limits and without components", async () => {
    const messages = await promptEngine.renderPrompt("storyboard_design_foundation", {
      ...preparationContext,
      max_style_guide_chars: 3000,
      min_tokens: 3,
      max_tokens: 12,
      max_token_class_chars: 200,
      max_token_description_chars: 160,
    })
    const prompt = messages.map(messageText).join("\n")
    expect(prompt).toContain("at most 3000 characters")
    expect(prompt).toContain("`tokens`: 3 to 12 shared design tokens")
    expect(prompt).toContain("at most 200 characters")
    expect(prompt).toContain("at most 160 characters")
    expect(prompt).toContain("Do NOT plan components and do NOT write HTML")
    expect(prompt).toContain("are not the complete palette")
    expect(prompt).toContain("never forbid other colors or decoration")
    expect(prompt).toContain("No generated content")
    expect(prompt).toContain("User guide wins")
    expect(prompt).toContain("text_only — roles: section_text")
    expect(prompt).toContain("Page 1 (p1)")
  })

  it("renders the planning prompt with the foundation, categories and limits and without templates", async () => {
    const messages = await promptEngine.renderPrompt("storyboard_design_plan", {
      ...preparationContext,
      ...foundationContext,
      max_components: 50,
      max_per_category: 15,
      max_pattern_refs: 32,
      max_pattern_ref_chars: 64,
    })
    const prompt = messages.map(messageText).join("\n")
    expect(prompt).toContain("at most 50 components in total and at most 15 per category")
    expect(prompt).toContain("`description`: at most 300 characters")
    expect(prompt).toContain("`description` (at most 160 characters)")
    expect(prompt).toContain("At most 32 entries per list, each at most 64 characters")
    expect(prompt).toContain("Values that are not in the inventory are ignored")
    expect(prompt).toContain("Do NOT write HTML")
    expect(prompt).toContain("Every component is self-contained")
    expect(prompt).toContain("Never plan a component meant to sit inside another")
    expect(prompt).toContain("`exercise`")
    expect(prompt).toContain("Cream pages")
    expect(prompt).toContain("- surface-accent: `bg-[#FFF4D6]` — Tip panels")
    expect(prompt).toContain("User guide wins")
    expect(prompt).toContain("text_only — roles: section_text")
    expect(prompt).toContain("Page 1 (p1)")
    expect(prompt).not.toContain("style_guide")
  })

  const buildContext = {
    ...preparationContext,
    ...foundationContext,
    category: "exercise",
    has_exercise: true,
    other_components: [{ tag: "adt-c-quote", category: "layout", description: "Quote block" }],
    components: [{ key: "task-panel", tag: "adt-c-task-panel", category: "exercise", description: "Numbered task frame", section_types: "activity_matching", roles: "", slots: [{ name: "instruction", description: "Instruction", required: true }] }],
  }

  it("renders the anchor build prompt without reference components", async () => {
    const messages = await promptEngine.renderPrompt("storyboard_design_components", { ...buildContext, stage: "anchor", anchors: [] })
    const prompt = messages.map(messageText).join("\n")
    expect(prompt).toContain("These are the ANCHOR components")
    expect(prompt).not.toContain("## ANCHOR COMPONENTS (already built")
    expect(prompt).toContain("- surface-accent: `bg-[#FFF4D6]` — Tip panels")
    expect(prompt).toContain("`<adt-c-task-panel>` (key `task-panel`, category `exercise`)")
    expect(prompt).toContain("at most 4000 characters, 40 elements and 8 levels of nesting")
    expect(prompt).toContain("at most 800 characters")
    expect(prompt).toContain("place the slots in the planned order")
    expect(prompt).toContain("No background (`bg-...`, with or without a prefix)")
    expect(prompt).toContain("Do not put a background behind slotted images")
    expect(prompt).toContain("Decoration that is the same in every use, such as dotted leaders")
    expect(prompt).toContain("Never add inputs, buttons")
  })

  it("renders a batch build prompt with the anchors as the reference implementation", async () => {
    const messages = await promptEngine.renderPrompt("storyboard_design_components", {
      ...buildContext,
      stage: "batch",
      has_exercise: false,
      anchors: [{
        tag: "adt-c-callout",
        category: "callout",
        description: "Tip box",
        host_classes: "block my-6",
        template: '<aside class="ANCHOR-TEMPLATE-CLASS" data-part="frame"><slot name="body"></slot></aside>',
        variants: [{ name: "tip", parts: [{ part: "frame", classes: "bg-[#FFF4D6]" }] }],
      }],
    })
    const prompt = messages.map(messageText).join("\n")
    expect(prompt).toContain("are already built and are this book's reference implementation")
    expect(prompt).toContain("### `<adt-c-callout>` (callout) — Tip box")
    expect(prompt).toContain("Element classes: `block my-6`")
    expect(prompt).toContain("ANCHOR-TEMPLATE-CLASS")
    expect(prompt).toContain("Variant `tip`: part `frame` adds `bg-[#FFF4D6]`")
    expect(prompt).toContain("Other planned components (built in other requests; do not build them or duplicate their purpose): `<adt-c-quote>`")
    expect(prompt).toContain("Cream pages")
    expect(prompt).toContain("`instruction` (required)")
    expect(prompt).not.toContain("Never add inputs, buttons")
  })
})
