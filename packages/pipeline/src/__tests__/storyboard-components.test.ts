import { describe, expect, it } from "vitest"
import { JSDOM } from "jsdom"
import type { StoryboardComponentDefinition } from "@adt/types"
import {
  STORYBOARD_COMPONENT_REGISTRATION_SCRIPT,
  componentDefinitionErrors,
  componentLibraryErrors,
  expandStoryboardComponents,
  expandedHostErrors,
  preExpandedHostErrors,
  renderedComponentUsage,
  selectComponentCandidates,
  storyboardComponentTags,
} from "../storyboard-components.js"
import { validateSectionHtml } from "../validate-html.js"
import { renderPageHtml } from "../packaging/web.js"

function callout(overrides: Partial<StoryboardComponentDefinition> = {}): StoryboardComponentDefinition {
  return {
    key: "callout",
    tag: "adt-c-callout",
    category: "callout",
    description: "Highlighted tip box",
    sectionTypes: ["text_only"],
    roles: ["section_heading"],
    hostClasses: "block my-6",
    template: '<aside class="rounded-2xl border-l-8 p-6 max-sm:p-4" data-part="frame" role="note"><div class="mb-2 font-bold" data-part="title"><slot name="heading"></slot></div><div class="space-y-2"><slot name="body"></slot></div><div class="h-1 w-12 bg-[#F2B705]" aria-hidden="true"></div></aside>',
    slots: [
      { name: "heading", description: "Callout title", required: true },
      { name: "body", description: "Callout text", required: true },
    ],
    variants: [
      { name: "tip", description: "Yellow tip", parts: [{ part: "frame", classes: "bg-[#FFF4D6] border-[#F2B705]" }] },
      { name: "warning", description: "Red warning", parts: [{ part: "frame", classes: "bg-[#FDE2E1] border-[#D93025]" }] },
    ],
    example: '<adt-c-callout variant="tip"><h3 slot="heading" data-id="TEXT_ID_1" class="adt-h3">Words</h3><p slot="body" class="adt-body"><span data-id="TEXT_ID_2">Words</span></p></adt-c-callout>',
    ...overrides,
  }
}

const SECTION_OPEN = '<div id="content" class="container"><section data-section-type="text_only" data-section-id="pg001_sec001">'
const SECTION_CLOSE = "</section></div>"

function invocation(attrs = ' variant="tip"'): string {
  return `<adt-c-callout${attrs}><h3 slot="heading" data-id="t1" class="adt-h3 font-bold">Did you know?</h3><p slot="body" class="adt-body"><span data-id="t2">Bees dance.</span> <span data-id="t3">They also hum.</span></p></adt-c-callout>`
}

describe("storyboard component definitions", () => {
  it("AC-3: accepts a valid declarative definition", () => {
    expect(componentDefinitionErrors(callout())).toEqual([])
    expect(componentLibraryErrors([callout(), callout({ key: "figure-card", tag: "adt-c-figure-card", example: callout().example.replaceAll("adt-c-callout", "adt-c-figure-card") })])).toEqual([])
  })

  const unsafe: Array<[string, Partial<StoryboardComponentDefinition>]> = [
    ["a script", { template: '<div><slot name="heading"></slot><slot name="body"></slot><script>alert(1)</script></div>' }],
    ["an event handler", { template: '<div onclick="x()"><slot name="heading"></slot><slot name="body"></slot></div>' }],
    ["inline style", { template: '<div style="color:red"><slot name="heading"></slot><slot name="body"></slot></div>' }],
    ["template text", { template: '<div>Tip:<slot name="heading"></slot><slot name="body"></slot></div>' }],
    ["a content id", { template: '<div data-id="x"><slot name="heading"></slot><slot name="body"></slot></div>' }],
    ["an image", { template: '<div><img src="https://example.com/a.png"><slot name="heading"></slot><slot name="body"></slot></div>' }],
    ["a heading", { template: '<div><h2></h2><slot name="heading"></slot><slot name="body"></slot></div>' }],
    ["a nested component", { template: '<div><adt-c-other></adt-c-other><slot name="heading"></slot><slot name="body"></slot></div>' }],
    ["a URL class", { template: `<div class="bg-[url('https://example.com/x.png')]"><slot name="heading"></slot><slot name="body"></slot></div>` }],
    ["a font-size utility", { template: '<div class="text-2xl"><slot name="heading"></slot><slot name="body"></slot></div>' }],
    ["a disallowed breakpoint", { template: '<div class="md:flex"><slot name="heading"></slot><slot name="body"></slot></div>' }],
    ["a missing slot", { template: '<div><slot name="heading"></slot></div>' }],
    ["a duplicated slot", { template: '<div><slot name="heading"></slot><slot name="heading"></slot><slot name="body"></slot></div>' }],
    ["an undeclared slot", { template: '<div><slot name="heading"></slot><slot name="body"></slot><slot name="extra"></slot></div>' }],
    ["a slot inside inline content", { template: '<div><span><slot name="heading"></slot></span><slot name="body"></slot></div>' }],
    ["a non-empty slot", { template: '<div><slot name="heading"><span></span></slot><slot name="body"></slot></div>' }],
    ["a variant for an unknown part", { variants: [{ name: "tip", description: "", parts: [{ part: "missing", classes: "bg-white" }] }] }],
    ["a hidden host", { hostClasses: "block max-sm:hidden" }],
    ["a sticky host", { hostClasses: "block sticky top-0" }],
    ["a wrapper around a slot that is hidden on phones", { template: `<div class="max-sm:hidden"><slot name="heading"></slot></div><slot name="body"></slot>` }],
    ["a transparent wrapper", { template: `<div class="opacity-0 hover:opacity-100"><slot name="heading"></slot></div><slot name="body"></slot>` }],
    ["a variant that hides a content part", { variants: [{ name: "tip", description: "", parts: [{ part: "title", classes: "sr-only" }] }] }],
    ["a hidden decoration that is not aria-hidden", { template: `<div class="max-sm:hidden"></div><slot name="heading"></slot><slot name="body"></slot>` }],
    ["a fixed decoration", { template: `<div class="fixed" aria-hidden="true"></div><slot name="heading"></slot><slot name="body"></slot>` }],
    ["a slot inside an aria-hidden element", { template: `<div aria-hidden="true"><slot name="heading"></slot></div><slot name="body"></slot>` }],
    ["an unsafe example", { example: '<adt-c-callout><h3 slot="heading" onclick="x()">A</h3><p slot="body">B</p></adt-c-callout>' }],
    ["a mismatched tag", { tag: "adt-c-other" }],
    ["an oversized template", { template: `<div>${"<div></div>".repeat(50)}<slot name="heading"></slot><slot name="body"></slot></div>` }],
    ["unbounded nesting", { template: `${"<div>".repeat(10)}<slot name="heading"></slot><slot name="body"></slot>${"</div>".repeat(10)}` }],
  ]
  for (const [label, override] of unsafe) {
    it(`AC-3: rejects ${label}`, () => {
      expect(componentDefinitionErrors(callout(override)).length).toBeGreaterThan(0)
    })
  }

  it.each(["hidden", "invisible", "collapse", "sr-only", "not-sr-only", "opacity-0", "fixed", "sticky", "max-sm:hidden", "max-lg:fixed", "!hidden", "print:invisible", "opacity-[0]", "[display:none]"])("AC-3: %s cannot style an element that holds content", (token) => {
    expect(componentDefinitionErrors(callout({ hostClasses: `block ${token}` })).join(" ")).toContain(`"${token}"`)
    expect(expandStoryboardComponents(invocation(` class="${token}"`), [callout()]).errors.join(" ")).toContain(`"${token}"`)
  })

  it("AC-3: utilities that only resemble a hiding one are accepted", () => {
    expect(componentDefinitionErrors(callout({ hostClasses: "block overflow-hidden opacity-80 border-collapse table-fixed" }))).toEqual([])
  })

  it("AC-3: slot-free decoration marked aria-hidden may be dropped on small screens, also by a variant", () => {
    const template = `<div class="flex"><div class="w-4 max-sm:hidden" aria-hidden="true" data-part="stripe"></div><div><slot name="heading"></slot></div></div><slot name="body"></slot>`
    expect(componentDefinitionErrors(callout({ template, variants: [{ name: "tip", description: "", parts: [{ part: "stripe", classes: "max-lg:hidden" }] }] }))).toEqual([])
  })

  it("AC-3: accepts a library of 50 components and rejects larger libraries and duplicate keys", () => {
    const library = (size: number) => Array.from({ length: size }, (_, index) => callout({ key: `c${index}`, tag: `adt-c-c${index}`, example: callout().example.replaceAll("adt-c-callout", `adt-c-c${index}`) }))
    expect(componentLibraryErrors(library(50))).toEqual([])
    expect(componentLibraryErrors(library(51)).some((error) => error.includes("at most 50"))).toBe(true)
    expect(componentLibraryErrors([callout(), callout()]).some((error) => error.includes("duplicate"))).toBe(true)
  })

  it("AC-3: rejects slots placed out of their declared order, generated text and examples that do not use the component", () => {
    const reordered = componentDefinitionErrors(callout({ template: '<div><slot name="body"></slot><slot name="heading"></slot></div>' }))
    expect(reordered.join(" ")).toContain("slots must appear in the template in their declared order (heading, body)")
    const generated = componentDefinitionErrors(callout({ template: '<div class="before:content-[attr(data-part)]" data-part="tip"><slot name="heading"></slot><slot name="body"></slot></div>' }))
    expect(generated.join(" ")).toContain("generated content utility")
    const arbitrary = componentDefinitionErrors(callout({ hostClasses: "block before:[content:attr(class)]" }))
    expect(arbitrary.join(" ")).toContain("generated content utility")
    expect(componentDefinitionErrors(callout({ example: '<p class="adt-body"><span data-id="TEXT_ID_1">Words</span></p>' })).join(" ")).toContain("must contain one <adt-c-callout> invocation")
    const preExpanded = '<adt-c-callout data-adt-component="callout"><h3 data-id="TEXT_ID_1">Words</h3></adt-c-callout>'
    expect(componentDefinitionErrors(callout({ example: preExpanded })).join(" ")).toContain("must contain one <adt-c-callout> invocation")
  })

  it("AC-3: enforces the tighter description and example sizes that every page prompt pays for", () => {
    expect(componentDefinitionErrors(callout({ description: "x".repeat(301) })).length).toBeGreaterThan(0)
    expect(componentDefinitionErrors(callout({ example: `${callout().example}${" ".repeat(801)}` })).length).toBeGreaterThan(0)
    expect(componentDefinitionErrors(callout({ slots: [{ name: "heading", description: "x".repeat(161), required: true }, callout().slots[1]] })).length).toBeGreaterThan(0)
  })
})

describe("storyboard component expansion", () => {
  it("AC-4: expands into light DOM and keeps source ids, text, order and native semantics", () => {
    const result = expandStoryboardComponents(`${SECTION_OPEN}${invocation()}${SECTION_CLOSE}`, [callout()])
    expect(result.errors).toEqual([])
    expect(result.used).toEqual([{ key: "callout", variant: "tip" }])
    const dom = new JSDOM(result.html)
    const host = dom.window.document.querySelector("adt-c-callout")!
    expect(host.getAttribute("data-adt-component")).toBe("callout")
    expect(host.getAttribute("data-adt-variant")).toBe("tip")
    expect(host.getAttribute("class")).toBe("block my-6")
    expect(host.shadowRoot).toBeNull()
    expect(host.querySelector("aside")!.className).toContain("bg-[#FFF4D6]")
    const heading = host.querySelector("h3[data-id='t1']")!
    expect(heading.textContent).toBe("Did you know?")
    expect(heading.hasAttribute("slot")).toBe(false)
    expect([...dom.window.document.querySelectorAll("[data-id]")].map((element) => element.getAttribute("data-id"))).toEqual(["t1", "t2", "t3"])
    expect(host.querySelector("slot")).toBeNull()
    expect(host.textContent!.replace(/\s+/g, " ").trim()).toBe("Did you know?Bees dance. They also hum.")
  })

  it("AC-4: the expanded section passes the existing content validator", () => {
    const { html } = expandStoryboardComponents(`${SECTION_OPEN}${invocation()}${SECTION_CLOSE}`, [callout()])
    const check = validateSectionHtml(html, ["t1", "t2", "t3"], [], "/api/books/b/images", {
      expectedTexts: new Map([["t1", "Did you know?"], ["t2", "Bees dance."], ["t3", "They also hum."]]),
      expectedSectionType: "text_only",
      expectedSectionId: "pg001_sec001",
      expectedContentIdOrder: ["t1", "t2", "t3"],
    })
    expect(check.errors).toEqual([])
    expect(check.valid).toBe(true)
    expect(check.sectionHtml).toContain('data-adt-component="callout"')
  })

  it("AC-9: re-expansion of saved output is a no-op, so templates are never reapplied", () => {
    const first = expandStoryboardComponents(invocation(), [callout()])
    const edited = first.html.replace("Did you know?", "Did you know this?")
    const again = expandStoryboardComponents(edited, [callout({ template: '<div><slot name="heading"></slot><slot name="body"></slot></div>' })])
    expect(again.errors).toEqual([])
    expect(again.html).toBe(edited)
    expect(renderedComponentUsage(edited)).toEqual([{ key: "callout", variant: "tip" }])
  })

  it("supports instances without a variant", () => {
    expect(expandStoryboardComponents(invocation(""), [callout()])).toMatchObject({ errors: [], used: [{ key: "callout" }] })
  })

  it.each([
    ["directly in a slot", (inner: string) => inner.replace("<adt-c-callout", '<adt-c-callout slot="body"')],
    ["inside slotted HTML", (inner: string) => `<div slot="body"><div>${inner}</div></div>`],
  ])("AC-3: rejects a component placed %s of another component", (_label, place) => {
    const inner = invocation("").replace(/data-id="t(\d)"/g, 'data-id="n$1"')
    const outer = `<adt-c-callout><h3 slot="heading" data-id="t0">Outer</h3>${place(inner)}</adt-c-callout>`
    const result = expandStoryboardComponents(outer, [callout()])
    expect(result.errors.join(" ")).toContain("a component cannot be placed inside another component (<adt-c-callout>)")
    expect(result.html).toBe(outer)
  })

  it.each(["bg-[#FFFFFF]", "max-sm:bg-white", "!bg-white", "hover:!bg-white", "[background-color:#fff]"])("AC-3: rejects the host background %s but not one on a template part", (token) => {
    const errors = componentDefinitionErrors(callout({ hostClasses: `block my-6 ${token}` }))
    expect(errors.join(" ")).toContain(`background "${token}" is not allowed on the component element`)
    expect(componentDefinitionErrors(callout({ template: callout().template.replace("rounded-2xl", `rounded-2xl ${token}`) }))).toEqual([])
  })

  it("AC-11: a stored component with a host background still expands and verifies", () => {
    const stored = callout({ hostClasses: "block my-6 bg-[#FFFFFF]" })
    const { html, errors } = expandStoryboardComponents(invocation(), [stored])
    expect(errors).toEqual([])
    expect(expandedHostErrors(html, [stored])).toEqual([])
  })

  it("AC-4: keeps the whitespace between inline siblings of one slot and puts no text outside slots", () => {
    const badge = callout({ key: "badge", tag: "adt-c-badge", variants: [], template: `<div data-part="title"><slot name="heading"></slot></div><div><slot name="body"></slot></div>` })
    const source = `<adt-c-badge>\n  <span slot="heading" data-id="a">a</span> <span slot="heading" data-id="b">b</span>\n  <span slot="body" data-id="c">c</span><span slot="body" data-id="d">d</span>\n</adt-c-badge>`
    const { html, errors } = expandStoryboardComponents(source, [badge])
    expect(errors).toEqual([])
    const host = new JSDOM(html).window.document.querySelector("adt-c-badge")!
    expect([...host.children].map((element) => element.textContent)).toEqual(["a b", "cd"])
    expect([...host.childNodes].every((node) => node.nodeType === 1)).toBe(true)
    expect(expandStoryboardComponents(html, [badge])).toEqual({ html, errors: [], used: [] })
    expect(expandedHostErrors(html, [badge])).toEqual([])
  })

  const invalid: Array<[string, string]> = [
    ["an undefined component", invocation().replaceAll("adt-c-callout", "adt-c-unknown")],
    ["an unknown variant", invocation(' variant="neon"')],
    ["an unknown attribute", invocation(' onclick="x()"')],
    ["an unsafe host class", invocation(` class="bg-[url('//x')]"`)],
    ["text directly inside the host", '<adt-c-callout>Loose text<h3 slot="heading" data-id="t1">A</h3><p slot="body"><span data-id="t2">B</span></p></adt-c-callout>'],
    ["a child without a slot", '<adt-c-callout><h3 data-id="t1">A</h3><p slot="body"><span data-id="t2">B</span></p></adt-c-callout>'],
    ["an unknown slot", '<adt-c-callout><h3 slot="title" data-id="t1">A</h3><p slot="body"><span data-id="t2">B</span></p></adt-c-callout>'],
    ["a missing required slot", '<adt-c-callout><h3 slot="heading" data-id="t1">A</h3></adt-c-callout>'],
    ["slots that reorder content", '<adt-c-callout><p slot="body"><span data-id="t2">B</span></p><h3 slot="heading" data-id="t1">A</h3></adt-c-callout>'],
  ]
  for (const [label, html] of invalid) {
    it(`AC-3: rejects ${label} and leaves the HTML unchanged`, () => {
      const result = expandStoryboardComponents(html, [callout()])
      expect(result.errors.length).toBeGreaterThan(0)
      expect(result.html).toBe(html)
      expect(result.used).toEqual([])
    })
  }

  it("AC-3: enforces the instance count limit", () => {
    const many = Array.from({ length: 51 }, (_, index) => invocation().replace(/data-id="t(\d)"/g, `data-id="i${index}_$1"`)).join("")
    expect(expandStoryboardComponents(many, [callout()]).errors[0]).toContain("too many component instances")
  })
})

describe("generated and reviewed component hosts", () => {
  const variantFree = callout({ key: "panel", tag: "adt-c-panel", variants: [], hostClasses: "block my-6 float-right ml-4", template: '<div class="p-4 text-left" data-part="frame"><slot name="heading"></slot><hr class="my-2" aria-hidden="true"><slot name="body"></slot></div>' })
  const library = [callout(), variantFree]
  const expanded = expandStoryboardComponents(`${SECTION_OPEN}${invocation()}${SECTION_CLOSE}`, library).html

  it("AC-3: first-pass output may not contain a pre-expanded host", () => {
    expect(preExpandedHostErrors(invocation())).toEqual([])
    expect(preExpandedHostErrors(`<p data-id="t1">Plain</p>`)).toEqual([])
    const forged = '<adt-c-callout data-adt-component="callout"><div class="anything"><p data-id="t1">Text</p></div></adt-c-callout>'
    expect(preExpandedHostErrors(forged).join(" ")).toContain("without data-adt-component or data-adt-variant")
    expect(preExpandedHostErrors('<adt-c-invented data-adt-component="invented"></adt-c-invented>')).toHaveLength(1)
    expect(preExpandedHostErrors('<adt-c-callout data-adt-variant="tip"></adt-c-callout>')).toHaveLength(1)
    expect(preExpandedHostErrors(expanded)).toHaveLength(1)
  })

  it("AC-5: a reviewed host that keeps its skeleton passes, with content edits and extra host classes", () => {
    expect(expandedHostErrors(expanded, library)).toEqual([])
    expect(expandedHostErrors(`${SECTION_OPEN}<p data-id="t1">Plain</p>${SECTION_CLOSE}`, library)).toEqual([])
    const edited = expanded
      .replace('class="adt-h3 font-bold"', 'class="adt-h3 font-bold mt-2"')
      .replace('<adt-c-callout data-adt-component="callout" data-adt-variant="tip" class="block my-6">', '<adt-c-callout class="w-full block my-6 max-lg:w-auto" data-adt-variant="tip" data-adt-component="callout">')
      .replace("<aside", "\n  <!-- frame -->\n  <aside")
      .replace('<p class="adt-body">', '<p class="adt-body">Intro </p><p class="adt-body">')
    expect(edited).not.toBe(expanded)
    expect(expandedHostErrors(edited, library)).toEqual([])
    const shuffledClasses = expanded.replace('class="rounded-2xl border-l-8 p-6 max-sm:p-4 bg-[#FFF4D6] border-[#F2B705]"', 'class="bg-[#FFF4D6] p-6 rounded-2xl  border-[#F2B705] max-sm:p-4 border-l-8"')
    expect(shuffledClasses).not.toBe(expanded)
    expect(expandedHostErrors(shuffledClasses, library)).toEqual([])
  })

  it("AC-11: nested hosts saved before nesting was refused stay valid and are each verified", () => {
    const inner = expandStoryboardComponents(invocation("").replace(/data-id="t(\d)"/g, 'data-id="n$1"'), library).html
    const nested = expandStoryboardComponents('<adt-c-panel><h3 slot="heading" data-id="t0">Outer</h3><p slot="body">INNER</p></adt-c-panel>', library).html.replace("<p>INNER</p>", inner)
    expect(nested).toContain(inner)
    expect(expandStoryboardComponents(nested, library)).toEqual({ html: nested, errors: [], used: [] })
    expect(expandedHostErrors(nested, library)).toEqual([])
    expect(expandedHostErrors(nested.replace('<div class="mb-2 font-bold" data-part="title">', '<div class="mb-2" data-part="title">'), library).join(" ")).toContain('component "callout" was changed')
  })

  it("AC-5: right-to-left storage rewrites of side classes still match the template", () => {
    const stored = expandStoryboardComponents('<adt-c-panel><h3 slot="heading" data-id="t1">A</h3><p slot="body"><span data-id="t2">B</span></p></adt-c-panel>', library).html
    const neutral = stored.replace("float-right ml-4", "float-start me-4").replace("text-left", "text-end")
    expect(neutral).not.toBe(stored)
    expect(expandedHostErrors(neutral, library)).toEqual([])
  })

  const rejected: Array<[string, (html: string) => string, string]> = [
    ["a restyled wrapper", (html) => html.replace('class="mb-2 font-bold"', 'class="mb-2 font-bold bg-red-500"'), "was changed"],
    ["a removed wrapper class", (html) => html.replace('class="space-y-2"', 'class=""'), "was changed"],
    ["a removed decoration", (html) => html.replace('<div class="h-1 w-12 bg-[#F2B705]" aria-hidden="true"></div>', ""), "was changed"],
    ["an extra wrapper around the template", (html) => html.replace("<aside", "<div><aside").replace("</aside>", "</aside></div>"), "was changed"],
    ["a replaced skeleton", (html) => html.replace(/<aside[\s\S]*<\/aside>/, '<div class="anything"><p data-id="t1">Did you know?</p></div>'), "was changed"],
    ["a changed wrapper attribute", (html) => html.replace('role="note"', 'role="group"'), "was changed"],
    ["an added wrapper attribute", (html) => html.replace('data-part="title"', 'data-part="title" id="x"'), "was changed"],
    ["an invented tag", (html) => html.replaceAll("adt-c-callout", "adt-c-invented").replace('data-adt-component="callout"', 'data-adt-component="invented"'), "is not a component of this book's design"],
    ["a key that belongs to another component", (html) => html.replace('data-adt-component="callout"', 'data-adt-component="panel"'), "is not a component of this book's design"],
    ["an unknown variant", (html) => html.replace('data-adt-variant="tip"', 'data-adt-variant="neon"'), 'unknown variant "neon"'],
    ["a switched variant without its classes", (html) => html.replace('data-adt-variant="tip"', 'data-adt-variant="warning"'), "was changed"],
    ["a dropped variant marker", (html) => html.replace(' data-adt-variant="tip"', ""), "was changed"],
    ["a removed host class", (html) => html.replace('class="block my-6">', 'class="my-6">'), "keep the component's own classes"],
    ["an unsafe host class", (html) => html.replace('class="block my-6">', 'class="block my-6 text-2xl">'), "font-size utility"],
    ["an extra host attribute", (html) => html.replace('class="block my-6">', 'class="block my-6" onclick="x()">'), 'attribute "onclick" is not allowed'],
    ["a new component invocation", (html) => html.replace(SECTION_CLOSE, `${invocation().replace(/data-id="t/g, 'data-id="x')}${SECTION_CLOSE}`), "do not write new component elements"],
  ]
  for (const [label, change, message] of rejected) {
    it(`AC-5: a review candidate with ${label} is rejected`, () => {
      const candidate = change(expanded)
      expect(candidate).not.toBe(expanded)
      expect(expandedHostErrors(candidate, library).join(" ")).toContain(message)
    })
  }

  it("AC-9: loading saved output stays a no-op even when its host would fail review verification", () => {
    const tampered = expanded.replace('class="mb-2 font-bold"', 'class="mb-2"')
    expect(expandedHostErrors(tampered, library).length).toBeGreaterThan(0)
    const reloaded = expandStoryboardComponents(tampered, library)
    expect(reloaded).toEqual({ html: tampered, errors: [], used: [] })
  })
})

describe("storyboard component selection and registration", () => {
  it("selects candidates by section type or content role", () => {
    const figure = callout({ key: "figure-card", tag: "adt-c-figure-card", sectionTypes: ["text_and_images"], roles: ["image_caption"] })
    const design = { components: [callout(), figure] }
    expect(selectComponentCandidates(design, "text_only", []).map((component) => component.key)).toEqual(["callout"])
    expect(selectComponentCandidates(design, "other", ["image_caption"]).map((component) => component.key)).toEqual(["figure-card"])
    expect(selectComponentCandidates(design, "other", ["body"])).toEqual([])
  })

  it("AC-5: ranks candidates by section type, then matching roles, then library order, and caps them", () => {
    const named = (key: string, sectionTypes: string[], roles: string[]) => callout({ key, tag: `adt-c-${key}`, sectionTypes, roles })
    const design = {
      components: [
        named("one-role", [], ["section_text"]),
        named("two-roles", [], ["section_text", "section_heading", "image_caption"]),
        named("type-only", ["text_only"], []),
        named("unrelated", ["chapter_start"], ["chapter_title"]),
        named("type-and-role", ["text_only"], ["section_text"]),
        named("one-role-later", [], ["section_heading", "section_heading"]),
        named("type-only-later", ["text_only", "callout"], ["chapter_title"]),
      ],
    }
    const roles = ["section_heading", "section_text", "section_text"]
    const ranked = selectComponentCandidates(design, "text_only", roles).map((component) => component.key)
    expect(ranked).toEqual(["type-and-role", "type-only", "type-only-later", "two-roles", "one-role", "one-role-later"])
    expect(selectComponentCandidates(design, "text_only", roles)).toEqual(selectComponentCandidates(design, "text_only", roles))
    expect(selectComponentCandidates(design, "text_only", roles, 2).map((component) => component.key)).toEqual(["type-and-role", "type-only"])
    expect(selectComponentCandidates(design, "text_only", roles, 0)).toEqual([])

    const generic = { components: Array.from({ length: 50 }, (_, index) => named(`generic-${index}`, index === 40 ? ["text_only"] : [], ["section_text"])) }
    const capped = selectComponentCandidates(generic, "text_only", ["section_text"]).map((component) => component.key)
    expect(capped).toEqual(["generic-40", ...Array.from({ length: 7 }, (_, index) => `generic-${index}`)])
  })

  it("AC-10: registration defines autonomous custom elements idempotently without touching content", () => {
    const { html } = expandStoryboardComponents(invocation(), [callout()])
    expect(storyboardComponentTags(html)).toEqual(["adt-c-callout"])
    const dom = new JSDOM(`<!DOCTYPE html><body>${html}</body>`, { runScripts: "outside-only" })
    const before = dom.window.document.body.innerHTML
    dom.window.eval(STORYBOARD_COMPONENT_REGISTRATION_SCRIPT)
    dom.window.eval(STORYBOARD_COMPONENT_REGISTRATION_SCRIPT)
    expect(dom.window.customElements.get("adt-c-callout")).toBeDefined()
    expect(dom.window.document.body.innerHTML).toBe(before)
    expect(dom.window.document.querySelector("adt-c-callout")!.shadowRoot).toBeNull()
  })

  it("AC-10: exported pages register components only when they contain them and stay readable without JS", () => {
    const { html } = expandStoryboardComponents(`${SECTION_OPEN}${invocation()}${SECTION_CLOSE}`, [callout()])
    const options = { language: "en", sectionId: "pg001_sec001", pageTitle: "Page", pageIndex: 1, hasMath: false, bundleVersion: "1" }
    const page = renderPageHtml({ ...options, content: html })
    expect(page).toContain(STORYBOARD_COMPONENT_REGISTRATION_SCRIPT)
    const noScript = new JSDOM(page)
    expect(noScript.window.document.querySelector("adt-c-callout [data-id='t1']")!.textContent).toBe("Did you know?")
    expect(renderPageHtml({ ...options, content: `${SECTION_OPEN}<p data-id="t1">Plain</p>${SECTION_CLOSE}` })).not.toContain("adt-c-")
  })
})
