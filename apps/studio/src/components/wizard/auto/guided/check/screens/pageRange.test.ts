import { describe, expect, it } from "vitest"
import { orderedRange, settleRange } from "./pageRange"

type Form = Parameters<typeof settleRange>[0]

describe("orderedRange", () => {
  it("puts a To typed below From in order", () => {
    expect(orderedRange("5", "3", 20)).toEqual({ start: 3, end: 5, scope: "range" })
  })
  it("keeps a range already in order", () => {
    expect(orderedRange("2", "9", 20)).toEqual({ start: 2, end: 9, scope: "range" })
  })
  it("clamps ends past the PDF", () => {
    expect(orderedRange("0", "99", 20)).toEqual({ start: 1, end: 20, scope: "whole" })
  })
  it("reads an empty end as the book's first or last page", () => {
    expect(orderedRange("", "", 12)).toEqual({ start: 1, end: 12, scope: "whole" })
    expect(orderedRange("4", "", 12)).toEqual({ start: 4, end: 12, scope: "range" })
  })
  it("a single page is a range", () => {
    expect(orderedRange("7", "7", 12)).toEqual({ start: 7, end: 7, scope: "range" })
  })
})

describe("settleRange", () => {
  type Values = { scope: string; startPage: string; endPage: string }
  const formWith = (initial: Values) => {
    const values = { ...initial }
    const form = { state: { values }, setFieldValue: (field: keyof Values, value: string) => void (values[field] = value) }
    return { form: form as unknown as Form, values }
  }
  it("orders a reversed range in the form", () => {
    const { form, values } = formWith({ scope: "range", startPage: "5", endPage: "3" })
    settleRange(form, 20)
    expect(values).toEqual({ scope: "range", startPage: "3", endPage: "5" })
  })
  it("turns a range covering every page into the whole book", () => {
    const { form, values } = formWith({ scope: "range", startPage: "20", endPage: "1" })
    settleRange(form, 20)
    expect(values.scope).toBe("whole")
  })
  it("leaves a split alone", () => {
    const { form, values } = formWith({ scope: "split", startPage: "5", endPage: "3" })
    settleRange(form, 20)
    expect(values).toEqual({ scope: "split", startPage: "5", endPage: "3" })
  })
})
