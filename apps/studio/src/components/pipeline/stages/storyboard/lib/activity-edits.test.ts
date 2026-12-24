// @vitest-environment jsdom
import { expect, it } from "vitest"
import { changedActivityTexts, withActivityAnswers, withActivityText } from "./activity-edits"

if (typeof CSS === "undefined") Object.assign(globalThis, { CSS: { escape: (value: string) => value } })
const leaf = (nodeId: string, text: string) => ({ nodeId, role: "paragraph", text, isPruned: false })

it("puts a text on the page, but never over parts of the activity", () => {
  expect(withActivityText('<p data-id="a">Old</p>', "a", "New")).toBe('<p data-id="a">New</p>')
  expect(withActivityText('<p data-id="a">Old <input></p>', "a", "New")).toBeNull()
  expect(withActivityText('<p data-id="a">Old</p>', "b", "New")).toBeNull()
})

it("keeps the answers that were not changed", () => {
  expect(withActivityAnswers({ sectionType: "activity_multiple_choice", html: "<p/>", answers: { a: true, b: false } }, { b: true })).toEqual({ html: "<p/>", answers: { a: true, b: true } })
})

it("finds the texts changed before the panel opened, on the page or only in the section", () => {
  const saved = { html: '<p data-id="a">One</p><p data-id="b">Two <input></p>', nodes: [leaf("a", "One"), leaf("b", "Two [[blank:item-1]]")] }
  expect(changedActivityTexts(saved, saved)).toEqual({})
  expect(changedActivityTexts(saved, { html: saved.html.replace("One", "Uno"), nodes: [leaf("a", "One"), leaf("b", "Dos [[blank:item-1]]")] })).toEqual({ a: "Uno", b: "Dos [[blank:item-1]]" })
})
