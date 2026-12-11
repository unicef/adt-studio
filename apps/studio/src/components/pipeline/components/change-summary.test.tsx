// @vitest-environment jsdom
import React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render } from "@testing-library/react"

/** Every descriptor `t` receives, so the test can check the plural messages carry their context. */
const descriptors: Array<{ message: string; context?: string }> = []

vi.mock("@lingui/core/macro", () => ({
  // Stands in for the compiled ICU message: English one/other, with `#` as the count.
  plural: (n: number, forms: { one: string; other: string }) =>
    (n === 1 ? forms.one : forms.other).replace("#", String(n)),
}))

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    // The merged hook also takes `{ one, other }` nouns, chosen with the locale's plural rules.
    i18n: { locale: "en" },
    t(first: TemplateStringsArray | { message: string; context?: string }, ...values: unknown[]) {
      if (!Array.isArray(first) && typeof first === "object" && "message" in first) {
        descriptors.push(first)
        return first.message
      }
      const strings = first as TemplateStringsArray
      return strings.reduce((acc, part, i) => acc + part + (i < values.length ? String(values[i]) : ""), "")
    },
  }),
}))

vi.mock("./floating-save", () => ({
  PendingChip: ({ children }: { children: React.ReactNode }) => <span data-testid="chip">{children}</span>,
}))

const { usePendingChanges } = await import("./change-summary")
type Options = Parameters<typeof usePendingChanges<Item>>[0]

interface Item {
  id: string
  text: string
  pruned?: boolean
}

function Label(props: Options) {
  return <>{usePendingChanges(props).label}</>
}

function chips(props: Options): string[] {
  const { getAllByTestId } = render(<Label {...props} />)
  return getAllByTestId("chip").map((chip) => chip.textContent ?? "")
}

const base = {
  keyOf: (item: Item) => item.id,
  isEqual: (a: Item, b: Item) => a.text === b.text && !!a.pruned === !!b.pruned,
}

afterEach(() => {
  cleanup()
  descriptors.length = 0
})

describe("usePendingChanges chips", () => {
  it("puts the count inside one plural message per noun, followed by the verb", () => {
    const prev = [
      { id: "a", text: "a" },
      { id: "b", text: "b" },
      { id: "c", text: "c" },
      { id: "d", text: "d" },
    ]
    const next = [
      { id: "a", text: "A" },
      { id: "b", text: "B" },
      { id: "c", text: "C" },
      { id: "d", text: "d", pruned: true },
    ]
    expect(
      chips({
        ...base,
        prev,
        next,
        noun: "term",
        classifyChanged: (before, after) => (after.pruned && !before.pruned ? "pruned" : "edited"),
      }),
    ).toEqual(["3 terms edited", "1 term pruned"])
    // The count is never glued to a bare English singular/plural word: the plural message
    // holds it, so each locale picks its own forms (uk: one/few/many/other).
    expect(descriptors).toContainEqual({ message: "3 terms", context: "pending changes" })
    expect(descriptors).toContainEqual({ message: "1 term", context: "pending changes" })
  })

  it.each([
    ["entry", "1 entry added"],
    ["section", "1 section added"],
    ["image", "1 image added"],
    ["quiz", "1 quiz added"],
    ["translation", "1 translation added"],
  ] as const)("names %s through its own plural message", (noun, expected) => {
    expect(chips({ ...base, prev: [], next: [{ id: "x", text: "x" }], noun })).toEqual([expected])
    expect(descriptors.every((d) => d.context === "pending changes")).toBe(true)
  })
})
