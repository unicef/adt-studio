import * as signatureModule from "../output-freshness.js"
import { buildLlmRenderPromptContext } from "../llm-render-context.js"
import { describe, expect, it, vi } from "vitest"
import { PageSectioningOutput, DEFAULT_TYPOGRAPHY, BookTypography, StoryboardRenderResources, type WebRenderingOutput } from "@adt/types"
import { acceptStoryboardGeneration, buildFixedStoryboardGenerationRecipe, buildStoryboardGenerationRecipe, inspectStoryboardGeneration } from "../storyboard-generation.js"
import { sectionFixedLayoutPage } from "../fixed-layout-rendering.js"
import { inputSignature } from "../output-freshness.js"
import { buildRenderStrategyResolver, buildRenderSectionInputs, type RenderPageInput } from "../web-rendering.js"

const input = (): RenderPageInput => ({ label: "book", pageId: "p1", pageImageBase64: "page-image",
  images: new Map(), sectioning: PageSectioningOutput.parse({ reasoning: "extraction diagnostics", sections: [1, 2].map(n => ({
    sectionId: `s${n}`, sectionType: "text", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false,
    nodes: [{ nodeId: `t${n}`, role: "text", text: `Text ${n}`, isPruned: false }],
  })) }) })
const output = (): WebRenderingOutput => ({ sections: [1, 2].map((n, sectionIndex) => ({ sectionId: `s${n}`, sectionIndex,
  sectionType: "text", reasoning: "generation diagnostics", html: `<p data-id="t${n}">Text ${n}</p>` })) })
const resolve = buildRenderStrategyResolver({ role_types: {}, structure_types: {} })
const resources = () => ({ prompt: inputSignature("prompt bytes"), model: inputSignature("resolved model/backend/parameters") })
const recipe = (value = input()) => buildStoryboardGenerationRecipe(value, resolve, resources)

it("uncertified owners override previously valid page and fresh-owner evidence", () => {
  const rendering = output(), currentRecipe = recipe()
  const a = acceptStoryboardGeneration({ recipe: currentRecipe, rendering, renderingVersion: 1, freshSectionId: "s1" })
  const evidence = acceptStoryboardGeneration({ recipe: currentRecipe, rendering, renderingVersion: 1,
    previous: { rendering, renderingVersion: 1, evidence: a } })
  expect(evidence.page).toBeDefined()
  const inspect = { recipe: currentRecipe, rendering, renderingVersion: 1, evidence }
  expect(inspectStoryboardGeneration(inspect)).toEqual({ current: true, retainedSectionIds: ["s1"] })
  expect(inspectStoryboardGeneration({ ...inspect, uncertifiedSectionIds: ["s1"] }))
    .toEqual({ current: false, retainedSectionIds: [] })
})

it("uncertified fresh acceptance omits target/page receipts while retaining a certified neighbor", () => {
  const rendering = output(), currentRecipe = recipe()
  const a = acceptStoryboardGeneration({ recipe: currentRecipe, rendering, renderingVersion: 1, freshSectionId: "s1" })
  const prior = acceptStoryboardGeneration({ recipe: currentRecipe, rendering, renderingVersion: 1,
    previous: { rendering, renderingVersion: 1, evidence: a } })
  const options = { recipe: currentRecipe, rendering, renderingVersion: 2, freshSectionId: "s2",
    previous: { rendering, renderingVersion: 1, evidence: prior } }
  const certified = acceptStoryboardGeneration(options)
  expect(certified.page).toBeDefined()
  expect(certified.freshSections.map(owner => owner.sectionId)).toEqual(["s1", "s2"])
  const refused = acceptStoryboardGeneration({ ...options, uncertifiedSectionIds: ["s2"] })
  expect(refused.page).toBeUndefined()
  expect(refused.freshSections).toEqual(prior.freshSections)
  expect(inspectStoryboardGeneration({ recipe: currentRecipe, rendering, renderingVersion: 2,
    evidence: refused, uncertifiedSectionIds: ["s2"] })).toEqual({ current: false, retainedSectionIds: ["s1"] })
})

describe("Storyboard consumed-input receipts", () => {
  it("AC-18: fixed layout uses positioned content, used assets and shared scale without LLM inputs", () => {
    const section = sectionFixedLayoutPage({ pageId: "p1", pageNumber: 1, viewport: { width: 100, height: 100 },
      drawItems: [{ kind: "image", imageId: "i1", bounds: { x: 0, y: 0, width: 100, height: 100 } }],
      availableImageIds: new Set(["i1"]) }).sections[0]
    const options = { pageId: "p1", section, referenceWidth: 100, imageUrlPrefix: "/images", imageDigests: new Map([["i1", inputSignature("pixels")]]) }
    const first = buildFixedStoryboardGenerationRecipe(options)
    const withDiagnostics = { ...section, reasoning: "ignored diagnostics" }
    expect(buildFixedStoryboardGenerationRecipe({ ...options, section: withDiagnostics })).toEqual(first)
    expect(buildFixedStoryboardGenerationRecipe({ ...options, referenceWidth: 200 }).signature).not.toBe(first.signature)
    expect(buildFixedStoryboardGenerationRecipe({ ...options, imageDigests: new Map([["i1", inputSignature("changed pixels")]]) }).signature).not.toBe(first.signature)
    expect(() => buildFixedStoryboardGenerationRecipe({ ...options, imageDigests: new Map() })).toThrow("image recipe")
  })
  it("AC-18: compares consumed values, not version/diagnostic movement or one-shot instructions", () => {
    const baseline = recipe()
    const changed = input()
    changed.sectioning.reasoning = "new extraction diagnostics"
    changed.sectioning.source = "manual"
    changed.userPrompt = "one-shot trial instructions"
    expect(recipe(changed)).toEqual(baseline)
    const irrelevantImage = input(); irrelevantImage.images.set("unused", { base64: "unconsumed" })
    expect(recipe(irrelevantImage)).toEqual(baseline)
  })

  it("AC-18: changed relevant content changes only its owner; shared consumed context changes both", () => {
    const baseline = recipe()
    const changed = input(); changed.sectioning.sections[1].nodes[0].text = "Changed B"
    expect(recipe(changed).signature).not.toBe(baseline.signature)
    expect(recipe(changed).owners[0]).toEqual(baseline.owners[0])
    expect(recipe(changed).owners[1]).not.toEqual(baseline.owners[1])
    for (const modify of [(v: RenderPageInput) => { v.styleguide = "new style" },
      (v: RenderPageInput) => { v.pageImageBase64 = "different pixels" },
      (v: RenderPageInput) => { v.pageDirection = "rtl" }]) {
      const value = input(); modify(value)
      expect(recipe(value).owners.every((owner, i) => owner.signature !== baseline.owners[i].signature)).toBe(true)
    }
  })

  it("AC-18: prompt/model/template content and ordered/pruned owners enter effective recipes", () => {
    const baseline = recipe()
    expect(buildStoryboardGenerationRecipe(input(), resolve, () => ({ ...resources(), prompt: inputSignature("changed") })).signature).not.toBe(baseline.signature)
    expect(buildStoryboardGenerationRecipe(input(), resolve, () => ({ ...resources(), model: inputSignature("new endpoint") })).signature).not.toBe(baseline.signature)
    const reordered = input(); reordered.sectioning.sections.reverse()
    expect(recipe(reordered).signature).not.toBe(baseline.signature)
    const pruned = input(); pruned.sectioning.sections[1].isPruned = true
    expect(recipe(pruned).owners.map(owner => owner.sectionId)).toEqual(["s1"])
    const template = () => ({ ...resolve("text"), renderType: "template" as const, templateName: "plain" })
    const first = buildStoryboardGenerationRecipe(input(), template, () => ({ template: inputSignature("template + includes") }))
    const irrelevant = input(); irrelevant.styleguide = "LLM-only"; irrelevant.pageImageBase64 = "unused page"
    expect(buildStoryboardGenerationRecipe(irrelevant, template, () => ({ template: inputSignature("template + includes") }))).toEqual(first)
    expect(() => buildStoryboardGenerationRecipe(input(), template, resources)).toThrow("template recipe")
  })

  it("AC-17: AC-19: absent/corrupt/wrong-version receipts and absent output never become current", () => {
    const accepted = acceptStoryboardGeneration({ recipe: recipe(), rendering: output(), renderingVersion: 1 })
    const inspect = (evidence: unknown, rendering: unknown = output(), renderingVersion = 1) => inspectStoryboardGeneration({ recipe: recipe(), rendering, renderingVersion, evidence })
    expect(inspect(accepted).current).toBe(true)
    for (const bad of [undefined, null, {}, { ...accepted, renderingVersion: 2 }, { ...accepted, pageId: "other" }]) expect(inspect(bad).current).toBe(false)
    expect(inspectStoryboardGeneration({ recipe: recipe(), rendering: undefined, renderingVersion: 1, evidence: accepted }).current).toBe(false)
    expect(inspect(accepted, { sections: [] }).current).toBe(false)
    expect(inspect(accepted, output(), 2).current).toBe(false)
    const blank = output(); blank.sections[0].html = ""
    expect(inspect(accepted, blank).current).toBe(false)
  })

  it("AC-20d: AC-20e: AC-22g: fresh A is retained while B lacks evidence, without certifying B", () => {
    const rendered = output(); rendered.sections[0].html = "<p>Fresh A</p>"
    const accepted = acceptStoryboardGeneration({ recipe: recipe(), rendering: rendered, renderingVersion: 2, freshSectionId: "s1" })
    expect(accepted.page).toBeUndefined()
    expect(inspectStoryboardGeneration({ recipe: recipe(), rendering: rendered, renderingVersion: 2, evidence: accepted }))
      .toEqual({ current: false, retainedSectionIds: ["s1"] })
    const bChanged = input(); bChanged.sectioning.sections[1].nodes[0].text = "outdated B"
    expect(inspectStoryboardGeneration({ recipe: recipe(bChanged), rendering: rendered, renderingVersion: 2, evidence: accepted }).retainedSectionIds).toEqual(["s1"])
    bChanged.sectioning.sections[0].nodes[0].text = "changed A"
    expect(inspectStoryboardGeneration({ recipe: recipe(bChanged), rendering: rendered, renderingVersion: 2, evidence: accepted }).retainedSectionIds).toEqual([])
    const completed = acceptStoryboardGeneration({ recipe: recipe(), rendering: rendered, renderingVersion: 3,
      previous: { rendering: rendered, renderingVersion: 2, evidence: accepted } })
    expect(inspectStoryboardGeneration({ recipe: recipe(), rendering: rendered, renderingVersion: 3, evidence: completed }).current).toBe(true)
    // Historical output cannot borrow later page evidence.
    expect(inspectStoryboardGeneration({ recipe: recipe(), rendering: output(), renderingVersion: 1, evidence: accepted }).current).toBe(false)
  })

  it("AC-20d: a neighbor insertion cannot de-retain an unchanged stable fresh owner", () => {
    const rendering = output()
    const evidence = acceptStoryboardGeneration({ recipe: recipe(), rendering, renderingVersion: 1, freshSectionId: "s1" })
    const changed = input()
    changed.sectioning.sections.unshift({ ...changed.sectioning.sections[1], sectionId: "s0", nodes: [{ nodeId: "t0", role: "text", text: "New neighbor", isPruned: false }] })
    const next = recipe(changed)
    expect(next.owners.find(owner => owner.sectionId === "s1")?.signature).toEqual(recipe().owners[0].signature)
    expect(inspectStoryboardGeneration({ recipe: next, rendering, renderingVersion: 1, evidence })).toEqual({ current: false, retainedSectionIds: ["s1"] })
    rendering.sections[0].sectionIndex = 1
    expect(inspectStoryboardGeneration({ recipe: next, rendering, renderingVersion: 1, evidence }).retainedSectionIds).toEqual(["s1"])
  })

  it("AC-17: AC-18: all accepted current fresh owners prove complete work without a page-wide attempt", () => {
    const rendering = output()
    const a = acceptStoryboardGeneration({ recipe: recipe(), rendering, renderingVersion: 1, freshSectionId: "s1" })
    const b = acceptStoryboardGeneration({ recipe: recipe(), rendering, renderingVersion: 2, freshSectionId: "s2",
      previous: { rendering, renderingVersion: 1, evidence: a } })
    expect(b.page).toBeUndefined()
    expect(inspectStoryboardGeneration({ recipe: recipe(), rendering, renderingVersion: 2, evidence: b }).current).toBe(true)
    const reordered = structuredClone(rendering); reordered.sections.reverse()
    expect(inspectStoryboardGeneration({ recipe: recipe(), rendering: reordered, renderingVersion: 2, evidence: b }).current).toBe(false)
  })

  it("AC-22g: partial fresh results cannot certify missing, changed or ambiguous neighbors", () => {
    const before = output(), prior = acceptStoryboardGeneration({ recipe: recipe(), rendering: before, renderingVersion: 1 })
    const after = output(); after.sections[0].html = "<p>fresh A</p>"
    const accept = (rendering: WebRenderingOutput) => acceptStoryboardGeneration({ recipe: recipe(), rendering, renderingVersion: 2,
      freshSectionId: "s1", previous: { rendering: before, renderingVersion: 1, evidence: prior } })
    expect(accept(after).page).toBeDefined()
    after.sections[1].html = "unrelated unaccepted mutation"
    expect(accept(after).page).toBeUndefined()
    after.sections.pop()
    expect(accept(after).page).toBeUndefined()
    expect(() => acceptStoryboardGeneration({ recipe: recipe(), rendering: after, renderingVersion: 2 })).toThrow("incomplete")
    after.sections.push(after.sections[0])
    expect(() => accept(after)).toThrow("unambiguous")
  })

  it("AC-26: diagnostics are not output changes; answers/scripts and genuine recipe changes are", () => {
    const accepted = acceptStoryboardGeneration({ recipe: recipe(), rendering: output(), renderingVersion: 1 })
    const rendered = output(); rendered.sections[0].reasoning = "new diagnostics"
    expect(inspectStoryboardGeneration({ recipe: recipe(), rendering: rendered, renderingVersion: 1, evidence: accepted }).current).toBe(true)
    rendered.sections[0].activityAnswers = { answer: true }
    expect(inspectStoryboardGeneration({ recipe: recipe(), rendering: rendered, renderingVersion: 1, evidence: accepted }).current).toBe(false)
    const script = output(); script.sections[0].html += "<script>changed()</script>"
    expect(inspectStoryboardGeneration({ recipe: recipe(), rendering: script, renderingVersion: 1, evidence: accepted }).current).toBe(false)
  })
})


it("AC-17: AC-26: identical partial deterministic publication retains complete current evidence", () => {
  const rendering = output(), currentRecipe = recipe()
  const prior = acceptStoryboardGeneration({ recipe: currentRecipe, rendering, renderingVersion: 1 })
  const next = acceptStoryboardGeneration({ recipe: currentRecipe, rendering, renderingVersion: 1, partial: true,
    previous: { rendering, renderingVersion: 1, evidence: prior } })
  expect(next).toEqual(prior)
  const changed = output(); changed.sections[0].html = "changed"
  expect(acceptStoryboardGeneration({ recipe: currentRecipe, rendering: changed, renderingVersion: 2, partial: true,
    previous: { rendering, renderingVersion: 1, evidence: prior } }).page).toBeUndefined()
})

it("AC-17: fresh owner after a pruned predecessor proves current without a free rebuild", () => {
  const source = input(); source.sectioning.sections[0].isPruned = true
  const currentRecipe = recipe(source), rendering = { sections: [output().sections[1]] }
  expect(currentRecipe.owners[0].index).toBe(1)
  const evidence = acceptStoryboardGeneration({ recipe: currentRecipe, rendering, renderingVersion: 1, freshSectionId: "s2" })
  expect(inspectStoryboardGeneration({ recipe: currentRecipe, rendering, renderingVersion: 1, evidence }).current).toBe(true)
})


describe("AC-18 isolated consumed field propagation", () => {
  const cases = ["sourcePages", "bookFonts", "typography", "answerPrompt", "answerModel", "reviewPrompt", "reviewModel", "screenshotRuntime", "iterations", "backgroundColor", "textColor"] as const
  it.each(cases)("changes exactly the owners consuming %s", field => {
    const value = input()
    value.sectioning.sections.forEach((section, index) => { section.sourcePageIds = [`source${index}`] })
    value.sourcePageImages = new Map([["source0", "pixels0"], ["source1", "pixels1"]])
    value.bookFonts = [{ family: "Noto Sans", role: "body", category: "sans-serif", usage_notes: "Body" }]
    value.typography = BookTypography.parse(structuredClone(DEFAULT_TYPOGRAPHY))
    const template = field === "backgroundColor" || field === "textColor"
    const config = { ...resolve("text"), renderType: template ? "template" as const : "activity" as const,
      templateName: "plain", answerPromptName: "answers", visualRefinement: {
        enabled: true, maxIterations: 2, promptName: "review", timeoutMs: 1000, temperature: 0,
      } }
    const perOwner = new Map(["s1", "s2"].map(id => [id, StoryboardRenderResources.parse({ ...resources(),
      template: inputSignature("template"), answerPrompt: inputSignature("answers"), answerModel: inputSignature("answer model"),
      reviewPrompt: inputSignature("review"), reviewModel: inputSignature("review model"), screenshotRuntime: inputSignature("runtime"),
    })]))
    const build = () => buildStoryboardGenerationRecipe(value, () => config, (_config, _type, id) => perOwner.get(id)!)
    const before = build()
    expect(before.owners.map(owner => owner.sectionId)).toEqual(["s1", "s2"])
    expect(build()).toEqual(before)
    switch (field) {
      case "sourcePages": value.sourcePageImages.set("source0", "changed pixels"); break
      case "bookFonts": value.bookFonts[0].family = "Other Font"; break
      case "typography": value.typography.styles[0].desktopPx += 1; BookTypography.parse(value.typography); break
      case "iterations": config.visualRefinement.maxIterations += 1; break
      case "backgroundColor": value.sectioning.sections[0].backgroundColor = "red"; break
      case "textColor": value.sectioning.sections[0].textColor = "blue"; break
      default: perOwner.get("s1")![field] = inputSignature(`changed ${field}`)
    }
    PageSectioningOutput.parse(value.sectioning)
    const after = build(), shared = ["bookFonts", "typography", "iterations"].includes(field)
    expect(after.owners[0].signature).not.toBe(before.owners[0].signature)
    expect(after.owners[1].signature === before.owners[1].signature).toBe(!shared)
    expect(after.signature).not.toBe(before.signature)
  })

  it("does not retain a fresh owner when only its selected fresh-review digest changes", () => {
    const value = input(), rendering = output()
    let digest = inputSignature("fresh original")
    const build = () => buildStoryboardGenerationRecipe(value, resolve, () => ({ ...resources(),
      freshReviewPrompt: { name: "visual_review_flexible" as const, digest } }))
    const original = build()
    const evidence = acceptStoryboardGeneration({ recipe: original, rendering, renderingVersion: 1, freshSectionId: "s1" })
    expect(inspectStoryboardGeneration({ recipe: original, rendering, renderingVersion: 1, evidence }).retainedSectionIds).toEqual(["s1"])
    digest = inputSignature("fresh changed")
    const changed = build()
    expect(changed.signature).toBe(original.signature)
    expect(inspectStoryboardGeneration({ recipe: changed, rendering, renderingVersion: 1, evidence }).retainedSectionIds).toEqual([])
  })
})


it("recipe consumed context stays aligned with the actual initial-prompt builder", () => {
  const value = input(), config = resolve("text")
  const invocation = [...buildRenderSectionInputs(value, () => config)][0]
  const { promptContext } = buildLlmRenderPromptContext(invocation.sectionInput, config)
  const spy = vi.spyOn(signatureModule, "inputSignature")
  try {
    recipe(value)
    const consumed = spy.mock.calls.map(([argument]) => argument).find(argument =>
      typeof argument === "object" && argument !== null && "renderType" in argument && "sectionId" in argument) as Record<string, any>
    expect(consumed).toBeDefined()
    const context = consumed.context
    const projected = { label: consumed.label, page_image_base64: consumed.pageImageBase64,
      source_pages: consumed.sourcePages.map((page: { pageId: string; image: string }) => ({ page_id: page.pageId, image_base64: page.image })),
      section_id: consumed.sectionId, section_type: consumed.sectionType, nodes: context.nodes,
      leaf_texts: context.leaf_texts, images: context.image_refs, group_ids: context.group_ids,
      styleguide: consumed.styleguide, book_fonts: consumed.bookFonts, typography: consumed.typography,
      viewports: consumed.viewports, _isActivity: consumed.renderType === "activity",
      _allowNonHeadingFontSizes: consumed.allowNonHeadingFontSizes, page_direction: consumed.pageDirection }
    const { user_instructions: _oneShot, ...actual } = promptContext
    expect(Object.keys(projected).sort()).toEqual(Object.keys(actual).sort())
    expect(projected).toEqual(actual)
  } finally { spy.mockRestore() }
})
