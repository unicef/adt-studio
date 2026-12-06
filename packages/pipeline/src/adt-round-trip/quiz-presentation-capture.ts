/**
 * Read an imported quiz page's design (SPEC-0030, D2 and D4).
 *
 * The page's quiz `<section>` must have the elements of Studio's own quiz
 * markup (legacy or book theme), in the same nesting, with only `class` and
 * `style` changed. What is kept is those classes and inline styles, slot by
 * slot, plus the page's own `<style>` blocks minus Studio's theme block. The
 * question, answers, identities and answer key are never read from here: they
 * come from the quiz entity and the catalog at render time.
 */
import { DomUtils, parseDocument } from "htmlparser2"
import {
  QUIZ_PRESENTATION_KEEP_ATTRIBUTE,
  type Quiz,
  type QuizMarkup,
  type QuizPresentation,
  type QuizPresentationRefusal,
  type QuizSlot,
  type QuizSlotDesign,
} from "@adt/types"

import { DEFAULT_QUIZ_PALETTE } from "../quiz-palette.js"
import { renderQuizHtml } from "../packaging/web.js"
import {
  FUNCTIONAL_QUIZ_CLASSES,
  QUIZ_PRESENTATION_BASE_CSS,
  checkInlineStyle,
  checkQuizCss,
  isAllowedQuizClass,
  normalizeQuizCssScope,
} from "./quiz-presentation.js"

type Element = NonNullable<ReturnType<typeof DomUtils.findOne>>

export type QuizPresentationCapture =
  | { ok: true; presentation: QuizPresentation; requested: boolean }
  | { ok: false; reason: QuizPresentationRefusal; detail?: string; requested: boolean }

/** Attributes whose value Studio writes from the quiz's content; their names
 * are compared, never their values, and none of them is kept. */
const IGNORED_ATTRIBUTES = new Set(["class", "style", "data-explanation", "data-explanation-id", QUIZ_PRESENTATION_KEEP_ATTRIBUTE])

const isTag = (node: unknown): node is Element =>
  typeof node === "object" && node !== null && (node as Element).type === "tag"
const children = (element: Element): Element[] => element.children.filter(isTag)
const classesOf = (element: Element): string[] => (element.attribs.class ?? "").split(/\s+/).filter(Boolean)

function normalizeCss(css: string): string {
  return css.replace(/\s+/g, " ").trim()
}

function styleTextOf(element: Element): string {
  return element.children.map((child: Element["children"][number]) => ("data" in child ? String(child.data) : "")).join("")
}

/** The two theme blocks Studio writes on quiz pages, normalized for matching.
 * The book block varies by palette, so its `--quiz-*` values are blanked. */
let themeBlocks: { legacy: string; book: string } | null = null
function studioThemeBlocks(): { legacy: string; book: string } {
  themeBlocks ??= computeStudioThemeBlocks()
  return themeBlocks
}

function computeStudioThemeBlocks(): { legacy: string; book: string } {
  const dummy = dummyQuiz("qz001")
  const styleOf = (html: string) => {
    const doc = parseDocument(html)
    const style = DomUtils.findOne((el) => el.name === "style", doc.children, true)
    return style ? styleTextOf(style) : ""
  }
  return {
    legacy: normalizeCss(styleOf(renderQuizHtml(dummy, "qz001", undefined, null))),
    book: blankPalette(normalizeCss(styleOf(renderQuizHtml(dummy, "qz001", undefined, { palette: DEFAULT_QUIZ_PALETTE })))),
  }
}

function blankPalette(css: string): string {
  return css.replace(/(--quiz-[\w-]+):\s*[^;]+;/g, "$1:;")
}

function isStudioThemeBlock(css: string, blocks: { legacy: string; book: string }): boolean {
  const normalized = normalizeCss(css)
  return normalized === blocks.legacy || blankPalette(normalized) === blocks.book
}

function dummyQuiz(quizId: string): Quiz {
  return {
    quizId,
    quizIndex: 0,
    afterPageId: "pg001",
    pageIds: ["pg001"],
    question: "q",
    options: [0, 1, 2].map((index) => ({ text: `o${index}`, explanation: "" })),
    answerIndex: 0,
    reasoning: "",
  } as Quiz
}

/** Which slot an element of Studio's quiz markup is, from its place and its
 * stable attributes (never from theme classes). */
function slotOf(element: Element, quizId: string): QuizSlot | null {
  const parent = element.parent && isTag(element.parent) ? element.parent : null
  const grandparent = parent?.parent && isTag(parent.parent) ? parent.parent : null
  const dataId = element.attribs["data-id"]
  if (element.name === "section") return "section"
  if (parent?.name === "section") return "outer"
  if (grandparent?.name === "section") return "card"
  if (element.name === "header") return "header"
  if (dataId === `${quizId}_ctx`) return "context"
  if (dataId === `${quizId}_que`) return "question"
  if (element.attribs.role === "group") return "group"
  if (element.name === "label") return "answer"
  if (element.attribs["data-submit-target"] !== undefined) return "submitTarget"
  if (children(element).some((child) => child.attribs["data-submit-target"] !== undefined)) return "submitArea"
  if (parent?.name === "label" && element.name === "span" && dataId) return "answerText"
  if (parent?.name === "label" && element.name === "div") return "feedback"
  if (parent?.name === "label" && element.name === "span") return "validationMark"
  if (parent?.name === "div" && grandparent?.name === "label" && element.name === "span") {
    return element.attribs["aria-hidden"] === "true" ? "feedbackIcon" : "feedbackText"
  }
  if (element.name === "div" && parent && slotOf(parent, quizId) === "card"
    && DomUtils.findOne((el) => el.attribs?.role === "group", element.children, true)) return "body"
  return null
}

function attributeNames(element: Element): string {
  return Object.keys(element.attribs).filter((name) => !IGNORED_ATTRIBUTES.has(name)).sort().join(" ")
}

const TEXT_SLOTS: ReadonlySet<QuizSlot> = new Set(["question", "answerText", "context"])

interface Walk {
  slots: Map<string, QuizSlotDesign>
  answers: Array<Map<QuizSlot, string>>
  refusal: { reason: QuizPresentationRefusal; detail?: string } | null
}

function designOf(element: Element): QuizSlotDesign {
  const classes = classesOf(element).filter((name) => !FUNCTIONAL_QUIZ_CLASSES.has(name))
  const style = element.attribs.style?.trim()
  return { classes, ...(style ? { style } : {}) }
}

/** Walk Studio's reference markup and the imported section side by side. */
function compare(reference: Element, imported: Element, quizId: string, walk: Walk, answer: Map<QuizSlot, string> | null): void {
  if (walk.refusal) return
  if (reference.name !== imported.name) {
    walk.refusal = { reason: "markup-changed", detail: `<${imported.name}> where Studio has <${reference.name}>` }
    return
  }
  if (attributeNames(reference) !== attributeNames(imported)) {
    walk.refusal = { reason: "attribute-added", detail: `<${imported.name}>: ${attributeNames(imported)}` }
    return
  }
  const slot = slotOf(reference, quizId)
  // Only text in the question, answer and context slots; it comes from the
  // catalog at render time and is never read from here.
  if (!slot || !TEXT_SLOTS.has(slot)) {
    for (const child of imported.children) {
      if (child.type === "text" && child.data.trim()) {
        walk.refusal = { reason: "text-outside-slots", detail: child.data.trim().slice(0, 80) }
        return
      }
    }
  }
  let currentAnswer = answer
  if (slot === "answer") {
    currentAnswer = new Map()
    walk.answers.push(currentAnswer)
  }
  if (slot) {
    const design = designOf(imported)
    if (currentAnswer) currentAnswer.set(slot, JSON.stringify(design))
    if (!walk.slots.has(slot)) walk.slots.set(slot, design)
  }
  const referenceChildren = children(reference)
  const importedChildren = children(imported)
  if (referenceChildren.length !== importedChildren.length) {
    walk.refusal = { reason: "markup-changed", detail: `<${imported.name}> has ${importedChildren.length} elements where Studio has ${referenceChildren.length}` }
    return
  }
  referenceChildren.forEach((child, index) => compare(child, importedChildren[index], quizId, walk, currentAnswer))
}

function findQuizSection(root: Element[] | ReturnType<typeof parseDocument>["children"], quizId: string): Element | null {
  return DomUtils.findOne(
    (el) => el.name === "section"
      && el.attribs["data-section-type"] === "activity_quiz"
      && (el.attribs["data-section-id"] === quizId || el.attribs["data-id"] === quizId),
    root,
    true,
  )
}

/**
 * Read a quiz page's design, or the reason it can't be kept.
 * `requested` is true when the page asks to keep it (`data-adt-presentation`).
 */
export function captureQuizPresentation(
  html: string,
  quizId: string,
  context: { source: QuizPresentation["source"]; anchor: QuizPresentation["anchor"] },
): QuizPresentationCapture {
  const doc = parseDocument(html)
  const section = findQuizSection(doc.children, quizId)
  if (!section) return { ok: false, reason: "no-quiz-section", requested: false }
  const requested = section.attribs[QUIZ_PRESENTATION_KEEP_ATTRIBUTE] === "keep"
  const fail = (reason: QuizPresentationRefusal, detail?: string): QuizPresentationCapture =>
    ({ ok: false, reason, ...(detail ? { detail } : {}), requested })

  // Style blocks: those in <main> (or <body>) outside <head>, plus any inside
  // the section, which are taken out before the markup is compared.
  const container = DomUtils.findOne((el) => el.name === "main", doc.children, true)
    ?? DomUtils.findOne((el) => el.name === "body", doc.children, true)
  const styleElements = DomUtils.findAll((el) => el.name === "style", container ? [container] : doc.children)
  const blocks = studioThemeBlocks()
  const styles: string[] = []
  for (const element of styleElements) {
    let css = styleTextOf(element)
    // A design Studio exported starts with Studio's own base rules (D7); they
    // are written again on render, so they are not part of the design.
    if (css.trim().startsWith(QUIZ_PRESENTATION_BASE_CSS)) css = css.trim().slice(QUIZ_PRESENTATION_BASE_CSS.length)
    const insideSection = DomUtils.findOne((el) => el === element, section.children, true) !== null
    if (insideSection) DomUtils.removeElement(element)
    if (!css.trim() || isStudioThemeBlock(css, blocks)) continue
    const checked = checkQuizCss(css, quizId)
    if (!checked.ok) return fail(checked.reason, checked.detail)
    // Comments are dropped: one could carry old question or answer text.
    styles.push(normalizeQuizCssScope(css, quizId).trim())
  }

  // The optional context label (SPEC-0031) is the one extra element allowed:
  // `[data-id="<quizId>_ctx"]` in the header, before the question.
  let contextDesign: QuizSlotDesign | null = null
  const header = DomUtils.findOne((el) => el.name === "header", section.children, true)
  if (header) {
    const label = children(header).find((el) => el.attribs["data-id"] === `${quizId}_ctx`)
    const question = children(header).findIndex((el) => el.attribs["data-id"] === `${quizId}_que`)
    if (label) {
      if (children(header).indexOf(label) > question || children(label).length > 0) return fail("markup-changed", "context label")
      contextDesign = designOf(label)
      DomUtils.removeElement(label)
    }
  }

  const answerCount = DomUtils.findAll((el) => el.name === "label", section.children).length
  const reference = (markup: QuizMarkup): Element => {
    const quiz = dummyQuiz(quizId)
    const html = renderQuizHtml({ ...quiz, options: quiz.options.slice(0, Math.max(answerCount, 1)) } as Quiz, quizId, undefined, markup === "book" ? { palette: DEFAULT_QUIZ_PALETTE } : null)
    return findQuizSection(parseDocument(html).children, quizId)!
  }

  let walk: Walk | null = null
  let markup: QuizMarkup = "legacy"
  for (const candidate of ["legacy", "book"] as const) {
    const attempt: Walk = { slots: new Map(), answers: [], refusal: null }
    compare(reference(candidate), section, quizId, attempt, null)
    if (!attempt.refusal || !walk) {
      walk = attempt
      markup = candidate
    }
    if (!attempt.refusal) break
  }
  if (!walk) return fail("markup-changed")
  if (walk.refusal) return fail(walk.refusal.reason, walk.refusal.detail)
  if (answerCount !== 3) return fail("markup-changed", `${answerCount} answers`)

  // All three answers must look the same, or a class could mark the old answer.
  const [first, ...rest] = walk.answers.map((answer) => JSON.stringify([...answer.entries()]))
  if (rest.some((answer) => answer !== first)) return fail("answers-differ")

  const slots: QuizPresentation["slots"] = {}
  for (const [slot, design] of walk.slots) {
    if (!design.classes.every(isAllowedQuizClass)) return fail("css-value-not-allowed", design.classes.join(" "))
    if (design.style) {
      const checked = checkInlineStyle(design.style)
      if (!checked.ok) return fail(checked.reason, checked.detail)
    }
    slots[slot as QuizSlot] = design
  }
  if (contextDesign) {
    if (!contextDesign.classes.every(isAllowedQuizClass)) return fail("css-value-not-allowed", contextDesign.classes.join(" "))
    if (contextDesign.style) {
      const checked = checkInlineStyle(contextDesign.style)
      if (!checked.ok) return fail(checked.reason, checked.detail)
    }
    slots.context = contextDesign
  }

  return {
    ok: true,
    requested,
    presentation: {
      mode: "imported",
      markup,
      slots,
      styles,
      source: context.source,
      anchor: context.anchor,
    },
  }
}

/** Whether a kept design differs from what Studio's own theme would render:
 * an unedited Studio export has nothing worth keeping. */
export function quizPresentationDiffersFromStudio(presentation: QuizPresentation, quizId: string): boolean {
  if (presentation.styles.length > 0) return true
  const capturedFromStudio = captureQuizPresentation(
    renderQuizHtml(dummyQuiz(quizId), quizId, undefined, presentation.markup === "book" ? { palette: DEFAULT_QUIZ_PALETTE } : null),
    quizId,
    { source: presentation.source, anchor: presentation.anchor },
  )
  if (!capturedFromStudio.ok) return true
  return JSON.stringify(capturedFromStudio.presentation.slots) !== JSON.stringify(presentation.slots)
}
