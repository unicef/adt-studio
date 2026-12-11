import { describe, expect, it } from "vitest"
import { legendStatuses } from "./legendStatuses"

describe("legendStatuses", () => {
  it("is empty when no page shows a mark or was edited", () => {
    expect(legendStatuses([])).toEqual([])
    expect(legendStatuses([{}, { status: undefined, edited: false }])).toEqual([])
  })

  it("lists just the pencil when only edits exist", () => {
    expect(legendStatuses([{ edited: true }, {}])).toEqual(["edited"])
  })

  it("follows the status priority, whatever the page order, and ends with the pencil", () => {
    const entries = [{ status: "waiting" as const }, { status: "failed" as const, edited: true }, { status: "now" as const }, { status: "failed" as const }]
    expect(legendStatuses(entries)).toEqual(["failed", "now", "waiting", "edited"])
  })
})
