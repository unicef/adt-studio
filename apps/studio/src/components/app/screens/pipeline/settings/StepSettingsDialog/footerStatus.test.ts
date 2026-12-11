import { describe, expect, it } from "vitest"
import { footerStatusKind, isEditEvent } from "./footerStatus"

describe("footerStatusKind", () => {
  it("keeps a failed save visible while the form is still dirty", () => {
    expect(footerStatusKind({ status: "failed", saving: false, dirty: true })).toBe("failed")
  })
  it("says unsaved changes once the failure is cleared and the form is dirty", () => {
    expect(footerStatusKind({ status: "idle", saving: false, dirty: true })).toBe("unsaved")
  })
  it("shows saving and restoring over everything else", () => {
    expect(footerStatusKind({ status: "failed", saving: true, dirty: true })).toBe("saving")
    expect(footerStatusKind({ status: "restoring", saving: false, dirty: true })).toBe("restoring")
  })
  it("says saved only when nothing is pending", () => {
    expect(footerStatusKind({ status: "saved", saving: false, dirty: false })).toBe("saved")
    expect(footerStatusKind({ status: "saved", saving: false, dirty: true })).toBe("unsaved")
    expect(footerStatusKind({ status: "idle", saving: false, dirty: false })).toBeNull()
  })
})

describe("isEditEvent", () => {
  it("counts typing and value changes", () => {
    expect(isEditEvent({ type: "input", target: null })).toBe(true)
    expect(isEditEvent({ type: "change", target: null })).toBe(true)
  })
  it("counts a click on an option or a switch, not on any button", () => {
    const target = (match: boolean) => ({ closest: (selector: string) => (match && selector.includes("[role=option]") ? {} : null) }) as unknown as EventTarget
    expect(isEditEvent({ type: "click", target: target(true) })).toBe(true)
    expect(isEditEvent({ type: "click", target: target(false) })).toBe(false)
  })
})
