import { describe, expect, it } from "vitest"
import { ApiError } from "@/api/client"
import { retryQuery } from "./query-retry"

describe("retryQuery", () => {
  it("never retries unreadable book history", () => {
    expect(retryQuery(0, new ApiError("Saved book history is unreadable.", 409, "HISTORY_REPAIR_REQUIRED"))).toBe(false)
    expect(retryQuery(0, new ApiError("stale", 409, "HISTORY_RECOVERY_STALE"))).toBe(false)
  })

  it("retries any other failed read once", () => {
    expect(retryQuery(0, new ApiError("busy", 409, "BOOK_BUSY"))).toBe(true)
    expect(retryQuery(0, new Error("network"))).toBe(true)
    expect(retryQuery(1, new Error("network"))).toBe(false)
  })
})
