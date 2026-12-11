import { describe, expect, it } from "vitest"
import { pickPageStatus } from "./pageStatusPriority"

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
