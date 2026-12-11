import { describe, expect, it } from "vitest"
import { missingStatus, pickPageStatus } from "./pageStatusPriority"

describe("pickPageStatus", () => {
  it("shows nothing when the page is done", () => {
    expect(pickPageStatus()).toBeUndefined()
    expect(pickPageStatus(null, undefined, false)).toBeUndefined()
  })

  it("keeps one mark, in the order Failed › Not all done › Now › Waiting", () => {
    expect(pickPageStatus("waiting", "now")).toBe("now")
    expect(pickPageStatus("now", "partial", "waiting")).toBe("partial")
    expect(pickPageStatus("partial", "failed")).toBe("failed")
    expect(pickPageStatus("waiting")).toBe("waiting")
  })
})

describe("missingStatus", () => {
  it("waits while a run goes and is partial once it stops", () => {
    expect(missingStatus(true)).toBe("waiting")
    expect(missingStatus(false)).toBe("partial")
  })
})
