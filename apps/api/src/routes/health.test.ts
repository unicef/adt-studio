import { describe, it, expect } from "vitest"
import app from "../app.js"

describe("GET /api/health", () => {
  it("returns 200 with status ok", async () => {
    const res = await app.request("/api/health")
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({ status: "ok" })
  })
})

describe("the assembled app", () => {
  it("serves the source assessment route (SPEC-0021)", async () => {
    // A book that cannot exist: the route's own 404, not the router's.
    const res = await app.request("/api/books/no-such-book-for-the-route-test/source-assessment")
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: "Book not found: no-such-book-for-the-route-test" })
  })
})
