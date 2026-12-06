import { describe, expect, it } from "vitest"
import type { Quiz, QuizPresentation } from "@adt/types"

import { renderQuizHtml } from "../packaging/web.js"
import { DEFAULT_QUIZ_PALETTE } from "../quiz-palette.js"
import { captureQuizPresentation } from "../adt-round-trip/quiz-presentation-capture.js"
import {
  checkInlineStyle,
  checkQuizCss,
  checkQuizSelector,
  isAllowedQuizClass,
  resolveQuizPresentation,
} from "../adt-round-trip/quiz-presentation.js"

const quiz = {
  quizId: "qz001",
  quizIndex: 0,
  afterPageId: "pg002",
  pageIds: ["pg002"],
  question: "Which rock is molten?",
  options: [
    { text: "Granite", explanation: "Not quite." },
    { text: "Lava", explanation: "Correct!" },
    { text: "Slate", explanation: "Try again." },
  ],
  answerIndex: 1,
  reasoning: "",
} as Quiz

const DESIGN_CSS = `#simple-main .quiz-frame { border: 6px double #0f766e; }
@media (min-width: 768px) { #simple-main .quiz-answers { grid-template-columns: repeat(3, 1fr); } }`

const context = {
  source: { revisionId: "r1", href: "qz001.html", sha256: "abc", quizId: "qz001" },
  anchor: { afterPageId: "pg002" },
}

function page(options: { css?: string; book?: boolean; edit?: (html: string) => string } = {}): string {
  let content = renderQuizHtml(quiz, "qz001", undefined, options.book ? { palette: DEFAULT_QUIZ_PALETTE } : null)
  if (options.css !== undefined) {
    content = content.replace(/<style>[\s\S]*?<\/style>/, `<style>${options.css}</style>`)
      .replace('class="w-full max-w-3xl rounded-3xl p-10"', 'class="quiz-frame w-full"')
      .replace('class="mt-8 flex flex-col items-center gap-6"', 'class="quiz-answers"')
  }
  if (options.edit) content = options.edit(content)
  return `<!doctype html><html><head><style>body { font-family: serif }</style></head><body><main>${content}</main></body></html>`
}

function capture(html: string) {
  return captureQuizPresentation(html, "qz001", context)
}

function captured(html: string): QuizPresentation {
  const result = capture(html)
  if (!result.ok) throw new Error(`refused: ${result.reason} ${result.detail ?? ""}`)
  return result.presentation
}

describe("SPEC-0030 capture (D2, D4)", () => {
  it("AC-5: keeps scoped CSS and each element's classes, minus functional classes", () => {
    const presentation = captured(page({ css: DESIGN_CSS }))
    expect(presentation.markup).toBe("legacy")
    expect(presentation.styles).toEqual([DESIGN_CSS])
    expect(presentation.slots.card?.classes).toEqual(["quiz-frame", "w-full"])
    expect(presentation.slots.group?.classes).toEqual(["quiz-answers"])
    expect(presentation.slots.answer?.classes).not.toContain("activity-option")
    expect(presentation.slots.feedbackIcon?.classes).toEqual(["mr-2"])
    expect(presentation.slots.validationMark?.classes).toEqual([])
  })

  it("AC-5: drops Studio's own legacy and book theme blocks", () => {
    expect(captured(page()).styles).toEqual([])
    const book = captured(page({ book: true }))
    expect(book.markup).toBe("book")
    expect(book.styles).toEqual([])
  })

  it("AC-5: rewrites a [data-section-id] scope root to #simple-main", () => {
    const presentation = captured(page({ css: `[data-section-id="qz001"] .quiz-frame { padding: 4px; }` }))
    expect(presentation.styles[0]).toContain("#simple-main .quiz-frame")
    expect(presentation.styles[0]).not.toContain("qz001")
  })

  it("AC-5: accepts the SPEC-0031 context label and keeps its classes as the context slot", () => {
    const presentation = captured(page({
      css: DESIGN_CSS,
      edit: (html) => html.replace("<p\n                        id=\"qz001-question-label\"", '<p class="quiz-context text-sm uppercase" data-id="qz001_ctx">Rocks</p><p\n                        id="qz001-question-label"'),
    }))
    expect(presentation.slots.context?.classes).toEqual(["text-sm", "uppercase"])
  })

  it.each([
    ["an added wrapper element", (html: string) => html.replace('<header class="text-center">', '<div><header class="text-center">').replace("</header>", "</header></div>"), "markup-changed"],
    ["an added attribute", (html: string) => html.replace('<header class="text-center">', '<header class="text-center" title="Quiz">'), "attribute-added"],
    ["text outside the slots", (html: string) => html.replace('<header class="text-center">', '<header class="text-center">Choose one'), "text-outside-slots"],
    ["answers that differ", (html: string) => html.replace('data-activity-item="qz001_o1"\n', 'data-activity-item="qz001_o1"\n').replace(/(<label\s+class="[^"]*)("[\s\S]*?qz001_o1)/, "$1 correct-one$2"), "answers-differ"],
  ])("AC-5: refuses a design with %s", (_name, edit, reason) => {
    const result = capture(page({ css: DESIGN_CSS, edit }))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe(reason)
  })

  it.each([
    ["an unscoped selector", "body { color: red }", "css-outside-quiz"],
    ["#simple-mainx", "#simple-mainx p { color: red }", "css-outside-quiz"],
    ["a sibling combinator", "#simple-main ~ * { color: red }", "css-selector-not-allowed"],
    [":is()", ":is(body, #simple-main) { color: red }", "css-outside-quiz"],
    ["nesting", "#simple-main { body & { color: red } }", "css-selector-not-allowed"],
    [":nth-child", "#simple-main label:nth-child(2) { color: red }", "css-selector-not-allowed"],
    ["an attribute selector", '#simple-main [value$="_o1"] { color: red }', "css-selector-not-allowed"],
    ["content: attr()", "#simple-main p::before { content: attr(data-correct-answers) }", "css-value-not-allowed"],
    ["a list-style string", '#simple-main ul { list-style-type: "B" }', "css-value-not-allowed"],
    ["url()", "#simple-main .x { background: url(https://example.com/x.png) }", "css-value-not-allowed"],
    ["@import", '@import "x.css";', "css-at-rule-not-allowed"],
    ["@keyframes", "@keyframes fade { from { opacity: 0 } }", "css-at-rule-not-allowed"],
    ["@counter-style", "@counter-style x { symbols: A B }", "css-at-rule-not-allowed"],
  ])("AC-5: refuses CSS with %s", (_name, css, reason) => {
    const result = capture(page({ css }))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe(reason)
  })

  it("AC-5: refuses the same values in an inline style", () => {
    const result = capture(page({ css: DESIGN_CSS, edit: (html) => html.replace('class="text-center"', 'class="text-center" style="background: url(x.png)"') }))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe("inline-style-not-allowed")
  })

  it("AC-5: refuses Tailwind utilities that show text or load files", () => {
    expect(isAllowedQuizClass("before:content-['Lava']")).toBe(false)
    expect(isAllowedQuizClass("bg-[url(x.png)]")).toBe(false)
    expect(isAllowedQuizClass("w-[34rem]")).toBe(true)
    expect(isAllowedQuizClass("md:grid-cols-3")).toBe(true)
  })

  it("reads whether the page asks to keep its design", () => {
    const html = page({ css: DESIGN_CSS, edit: (h) => h.replace('id="simple-main"', 'id="simple-main" data-adt-presentation="keep"') })
    expect(capture(html).requested).toBe(true)
  })
})

describe("SPEC-0030 selector grammar (D4.3)", () => {
  it.each([
    "#simple-main",
    "#simple-main .a > .b span",
    "#simple-main .activity-option:hover",
    "#simple-main:focus-within .x::before",
    '[data-section-id="qz001"] .x',
  ])("accepts %s", (selector) => {
    expect(checkQuizSelector(selector, "qz001").ok).toBe(true)
  })

  it.each([
    '[data-section-id="qz002"] .x',
    "#simple-main + p",
    "#simple-main #other",
    "#simple-main .x:first-child",
    "#simple-main .x:not(.y)",
  ])("refuses %s", (selector) => {
    expect(checkQuizSelector(selector, "qz001").ok).toBe(false)
  })

  it("allows content only empty or a counter", () => {
    expect(checkQuizCss('#simple-main p::before { content: "" }', "qz001").ok).toBe(true)
    expect(checkQuizCss('#simple-main p::before { content: "Lava" }', "qz001").ok).toBe(false)
    expect(checkInlineStyle("color: red; padding: 4px").ok).toBe(true)
    expect(checkInlineStyle("color: red } body { color: blue").ok).toBe(false)
  })
})

describe("SPEC-0030 render (D5, D7, D10)", () => {
  it("AC-1: renders exactly as before without a design", () => {
    expect(renderQuizHtml(quiz, "qz001", undefined, null, null)).toBe(renderQuizHtml(quiz, "qz001", undefined, null))
    const style = { palette: DEFAULT_QUIZ_PALETTE }
    expect(renderQuizHtml(quiz, "qz001", undefined, style, undefined)).toBe(renderQuizHtml(quiz, "qz001", undefined, style))
  })

  it("AC-8: renders the kept classes and CSS on Studio's markup, with current content in current order", () => {
    const presentation = captured(page({ css: DESIGN_CSS }))
    const reordered = { ...quiz, question: "Which rock flows?", options: [quiz.options[2], quiz.options[1], quiz.options[0]], answerIndex: 1 } as Quiz
    const html = renderQuizHtml(reordered, "qz001", undefined, null, presentation)
    expect(html).toContain("<style data-adt-imported-quiz-presentation>")
    expect(html).toContain("grid-template-columns: repeat(3, 1fr)")
    expect(html).toContain('class="quiz-frame w-full"')
    expect(html).toContain('data-adt-presentation="keep"')
    expect(html).toContain("Which rock flows?")
    expect(html).not.toContain("Which rock is molten?")
    expect(html.indexOf("Slate")).toBeLessThan(html.indexOf("Granite"))
    // Functional classes and accessibility attributes stay Studio's.
    expect(html).toMatch(/class="activity-option /)
    expect(html).toContain('role="group"')
    expect(html).toContain('aria-live="polite"')
    expect(html).toContain('class="sr-only"')
  })

  it("AC-6: refuses a hand-edited stored design and renders Studio's theme", () => {
    const presentation = captured(page({ css: DESIGN_CSS }))
    const tampered = { ...presentation, styles: ["body { background: red }"] }
    expect(resolveQuizPresentation(tampered)).toEqual({ presentation: null, refusal: "css-outside-quiz" })
    expect(renderQuizHtml(quiz, "qz001", undefined, null, tampered)).toBe(renderQuizHtml(quiz, "qz001", undefined, null))
    const script = { ...presentation, slots: { ...presentation.slots, card: { classes: ['x"><script>alert(1)</script>'] } } }
    expect(resolveQuizPresentation(script).presentation).toBeNull()
    expect(resolveQuizPresentation({ ...presentation, mode: "studio" })).toEqual({ presentation: null, refusal: null })
  })
})
