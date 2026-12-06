/**
 * Checks for an imported quiz's kept design (SPEC-0030, D4).
 *
 * A kept design is CSS scoped to the quiz section plus classes and inline
 * styles for the elements of Studio's own quiz markup. These checks make sure
 * it can't show text, load anything or style anything outside the quiz. They
 * run when a design is captured and again on every render, because a book is a
 * shareable folder and a stored row may have been edited by hand.
 */
import postcss, { type AtRule, type ChildNode, type Declaration, type Rule } from "postcss"
import {
  QuizPresentation,
  type QuizPresentationRefusal,
} from "@adt/types"

/**
 * Classes Studio or the reader runtime always writes. They are never part of a
 * kept design: capture drops them and render always adds them back.
 */
export const FUNCTIONAL_QUIZ_CLASSES: ReadonlySet<string> = new Set([
  "activity-option",
  "option-text",
  "feedback-container",
  "feedback-icon",
  "feedback-text",
  "validation-mark",
  "quiz-context",
  "hidden",
  "sr-only",
  // Runtime state classes (activity-quiz.ts), never authored.
  "selected-option",
  "bg-green-50",
  "bg-red-50",
])

/**
 * Written before the kept CSS on every quiz with a design (D7): the visible
 * focus outline and the selected-answer state of Studio's own theme, scoped to
 * the quiz. The kept CSS comes after and can restyle both.
 */
export const QUIZ_PRESENTATION_BASE_CSS = `#simple-main .activity-option:focus,
#simple-main .activity-option:focus-within {
    outline: 3px solid #2563eb;
    outline-offset: 2px;
}
#simple-main .activity-option.selected-option {
    border-width: 4px;
}
#simple-main .activity-option.selected-option .option-text {
    font-weight: 600;
}`

export type QuizPresentationCheck = { ok: true } | { ok: false; reason: QuizPresentationRefusal; detail?: string }

const OK: QuizPresentationCheck = { ok: true }
const refuse = (reason: QuizPresentationRefusal, detail?: string): QuizPresentationCheck => ({ ok: false, reason, ...(detail ? { detail } : {}) })

const ALLOWED_AT_RULES = new Set(["media", "supports", "container"])
const ALLOWED_PSEUDO_CLASSES = new Set(["hover", "focus", "focus-visible", "focus-within", "active", "checked", "disabled"])
const ALLOWED_PSEUDO_ELEMENTS = new Set(["before", "after"])
const FORBIDDEN_PROPERTIES = new Set(["behavior", "-moz-binding"])
/** Functions that load a resource or read text from the page. */
const FORBIDDEN_FUNCTION = /(?:^|[^\w-])(?:attr|url|image-set|-webkit-image-set|image|element|cross-fade|expression|src|paint)\s*\(/i
const CONTENT_ALLOWED = /^\s*(?:""|''|none|normal)\s*(?:!important)?\s*$/i
/** Positions that take the quiz out of its frame and can cover the reader. */
const FORBIDDEN_POSITION = /^\s*(?:fixed|sticky)\b/i
const SCOPE_ROOT = /^(?:#simple-main(?![\w-])|\[\s*data-section-id\s*=\s*(?:"([^"]*)"|'([^']*)'|([\w-]+))\s*\])/

/** A value may not hold strings, escapes or markup, nor any loading function. */
function checkValue(prop: string, value: string): QuizPresentationCheck {
  const name = prop.trim().toLowerCase()
  if (FORBIDDEN_PROPERTIES.has(name)) return refuse("css-value-not-allowed", prop)
  if (/[\\<>]/.test(value)) return refuse("css-value-not-allowed", `${prop}: ${value}`)
  if (FORBIDDEN_FUNCTION.test(value)) return refuse("css-value-not-allowed", `${prop}: ${value}`)
  if (name === "position" && FORBIDDEN_POSITION.test(value)) return refuse("css-value-not-allowed", `${prop}: ${value}`)
  if (name === "content") {
    return CONTENT_ALLOWED.test(value) ? OK : refuse("css-value-not-allowed", `${prop}: ${value}`)
  }
  if (/["']/.test(value)) return refuse("css-value-not-allowed", `${prop}: ${value}`)
  return OK
}

/**
 * One selector, by allowlist: it starts at the quiz section (`#simple-main` or
 * `[data-section-id="<quizId>"]`), then only descendant or child combinators,
 * type and class selectors, and a few state pseudo-classes. No attribute
 * selectors, ids, sibling combinators or position pseudo-classes: answers can
 * be reordered and identities are Studio's.
 */
export function checkQuizSelector(selector: string, quizId: string): QuizPresentationCheck {
  let rest = selector.trim()
  const root = SCOPE_ROOT.exec(rest)
  if (!root) return refuse("css-outside-quiz", selector)
  const rootQuizId = root[1] ?? root[2] ?? root[3]
  if (rootQuizId !== undefined && rootQuizId !== quizId) return refuse("css-outside-quiz", selector)
  rest = rest.slice(root[0].length)
  // The root's own compound may carry classes or state, e.g. `#simple-main:hover`.
  let expectCompound = false
  while (rest.length > 0) {
    if (expectCompound) {
      const compound = /^(?:\*|[a-zA-Z][a-zA-Z0-9-]*)?((?:\.-?[_a-zA-Z][\w-]*)*)((?::{1,2}[a-z-]+)*)/.exec(rest)
      if (!compound || compound[0].length === 0) return refuse("css-selector-not-allowed", selector)
      const pseudo = compound[2].match(/::?[a-z-]+/g) ?? []
      for (const part of pseudo) {
        if (part.startsWith("::") ? !ALLOWED_PSEUDO_ELEMENTS.has(part.slice(2)) : !ALLOWED_PSEUDO_CLASSES.has(part.slice(1))) {
          return refuse("css-selector-not-allowed", selector)
        }
      }
      rest = rest.slice(compound[0].length)
      expectCompound = false
      continue
    }
    const tail = /^((?:\.-?[_a-zA-Z][\w-]*)*)((?::{1,2}[a-z-]+)*)/.exec(rest)
    // Classes and states belong to the elements after the root, not the root.
    if (tail && tail[0].length > 0 && rest.length === selector.trim().length - root[0].length) {
      return refuse("css-selector-not-allowed", selector)
    }
    if (tail && tail[0].length > 0) {
      for (const part of tail[2].match(/::?[a-z-]+/g) ?? []) {
        if (part.startsWith("::") ? !ALLOWED_PSEUDO_ELEMENTS.has(part.slice(2)) : !ALLOWED_PSEUDO_CLASSES.has(part.slice(1))) {
          return refuse("css-selector-not-allowed", selector)
        }
      }
      rest = rest.slice(tail[0].length)
      continue
    }
    const combinator = /^\s*>\s*|^\s+/.exec(rest)
    if (!combinator) return refuse("css-selector-not-allowed", selector)
    rest = rest.slice(combinator[0].length)
    expectCompound = true
  }
  return expectCompound ? refuse("css-selector-not-allowed", selector) : OK
}

function checkNodes(nodes: ChildNode[], quizId: string, depth: number): QuizPresentationCheck {
  for (const node of nodes) {
    if (node.type === "comment") continue
    if (node.type === "atrule") {
      const atRule = node as AtRule
      if (!ALLOWED_AT_RULES.has(atRule.name.toLowerCase()) || depth > 4) {
        return refuse("css-at-rule-not-allowed", `@${atRule.name}`)
      }
      if (/[\\<>"']/.test(atRule.params) || FORBIDDEN_FUNCTION.test(atRule.params)) {
        return refuse("css-at-rule-not-allowed", `@${atRule.name} ${atRule.params}`)
      }
      const inner = checkNodes(atRule.nodes ?? [], quizId, depth + 1)
      if (!inner.ok) return inner
      continue
    }
    if (node.type === "decl") return refuse("css-outside-quiz", (node as Declaration).prop)
    const rule = node as Rule
    for (const selector of rule.selectors) {
      const checked = checkQuizSelector(selector, quizId)
      if (!checked.ok) return checked
    }
    for (const child of rule.nodes ?? []) {
      if (child.type === "comment") continue
      // Nested rules or at-rules inside a rule: CSS nesting can escape the scope.
      if (child.type !== "decl") return refuse("css-selector-not-allowed", "nested rule")
      const decl = child as Declaration
      const checked = checkValue(decl.prop, decl.value)
      if (!checked.ok) return checked
    }
  }
  return OK
}

/** Check one kept stylesheet (D4.3, D4.4). */
export function checkQuizCss(css: string, quizId: string): QuizPresentationCheck {
  if (/<\/?style|<!--|-->/i.test(css)) return refuse("css-unparsable")
  let root: postcss.Root
  try {
    root = postcss.parse(css)
  } catch {
    return refuse("css-unparsable")
  }
  return checkNodes(root.nodes, quizId, 0)
}

/** Check a slot's inline `style` with the same value rules as the CSS. */
export function checkInlineStyle(style: string): QuizPresentationCheck {
  if (/[{}<>\\]/.test(style)) return refuse("inline-style-not-allowed", style)
  let root: postcss.Root
  try {
    root = postcss.parse(`x{${style}}`)
  } catch {
    return refuse("inline-style-not-allowed", style)
  }
  const rule = root.nodes[0] as Rule | undefined
  if (root.nodes.length !== 1 || !rule || rule.type !== "rule") return refuse("inline-style-not-allowed", style)
  for (const child of rule.nodes ?? []) {
    if (child.type === "comment") continue
    if (child.type !== "decl") return refuse("inline-style-not-allowed", style)
    const checked = checkValue(child.prop, child.value)
    if (!checked.ok) return refuse("inline-style-not-allowed", style)
  }
  return OK
}

/**
 * A class name a design may carry. Tailwind compiles whatever class names the
 * page holds, so this also refuses utilities that would show text or load a
 * resource: `content-[…]`, arbitrary values with quotes, `url(` or `attr(`.
 */
const ALLOWED_CLASS_VARIANTS = new Set([
  "sm", "md", "lg", "xl", "2xl",
  "hover", "focus", "focus-visible", "focus-within", "active", "disabled",
  "before", "after",
])

export function isAllowedQuizClass(name: string): boolean {
  if (name.length > 200 || !/^[\w:\-/[\].#%(),!]+$/.test(name)) return false
  const parts = name.split(":")
  const utility = parts.pop()!.replace(/^!/, "").replace(/!$/, "")
  // Only plain responsive and state variants: an arbitrary variant (`[&_…]:`)
  // or `data-*:`, `has-*:`, `first:`, `group-*:` … compiles to the attribute,
  // sibling and position selectors the CSS rules refuse (D4.3).
  if (!parts.every((variant) => ALLOWED_CLASS_VARIANTS.has(variant))) return false
  // Arbitrary properties (`[content:…]`, `[position:fixed]`) escape every value check.
  if (utility.startsWith("[") || utility.startsWith("-[")) return false
  if (/^-?content-|counter/i.test(utility)) return false
  if (/^(?:fixed|sticky)$/.test(utility)) return false
  if (FORBIDDEN_FUNCTION.test(utility.replace(/\[/g, " ["))) return false
  if (/["'\\]/.test(utility)) return false
  return true
}

/** Rewrite a `[data-section-id="<quizId>"]` scope root to `#simple-main`, so a
 * kept design names no quiz id and can move to a regenerated quiz unchanged. */
export function normalizeQuizCssScope(css: string, quizId: string): string {
  const root = postcss.parse(css)
  root.walkComments((comment) => { comment.remove() })
  root.walkRules((rule) => {
    rule.selectors = rule.selectors.map((selector) => {
      const trimmed = selector.trim()
      const match = SCOPE_ROOT.exec(trimmed)
      if (!match || match[0].startsWith("#")) return selector
      const id = match[1] ?? match[2] ?? match[3]
      return id === quizId ? `#simple-main${trimmed.slice(match[0].length)}` : selector
    })
  })
  return root.toString()
}

/**
 * Validate a stored design before it is rendered (D5). Returns the design when
 * it can be used, or the reason it can't.
 */
export function resolveQuizPresentation(
  data: unknown,
): { presentation: QuizPresentation | null; refusal: QuizPresentationRefusal | null } {
  if (data === null || data === undefined) return { presentation: null, refusal: null }
  const parsed = QuizPresentation.safeParse(data)
  if (!parsed.success) return { presentation: null, refusal: "css-unparsable" }
  const presentation = parsed.data
  if (presentation.mode !== "imported") return { presentation: null, refusal: null }
  for (const slot of Object.values(presentation.slots)) {
    if (!slot) continue
    if (!slot.classes.every(isAllowedQuizClass)) return { presentation: null, refusal: "css-value-not-allowed" }
    if (slot.style !== undefined) {
      const checked = checkInlineStyle(slot.style)
      if (!checked.ok) return { presentation: null, refusal: checked.reason }
    }
  }
  for (const css of presentation.styles) {
    // Stored CSS is scoped to `#simple-main` only (normalized on capture).
    const checked = checkQuizCss(css, "\u0000")
    if (!checked.ok) return { presentation: null, refusal: checked.reason }
  }
  return { presentation, refusal: null }
}
