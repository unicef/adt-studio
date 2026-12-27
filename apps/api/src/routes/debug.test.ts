import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import fs from "node:fs"
import path from "node:path"
import os from "node:os"
import { createServer } from "node:http"
import { Hono } from "hono"
import { z } from "zod"
import { createAcceptedCacheSession, createLLMModel } from "@adt/llm"
import { createBookStorage } from "@adt/storage"
import { openBookDb } from "@adt/storage"
import type { AccessibilityAssessmentOutput } from "@adt/types"
import { errorHandler } from "../middleware/error-handler.js"
import { createDebugRoutes } from "./debug.js"
import { LlmLogOperationAcceptance, STORYBOARD_GENERATION_EVIDENCE_NODE, StoryboardGenerationEvidence } from "@adt/types"

// CLIENT-BRIDGE only: the reviewed test-only Lingui macro initialization of the settings client bridge
// (the Studio client imports `msg`; the debug routes do not use Lingui).
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ id: strings.reduce((out, text, i) => out + text + (values[i] ?? ""), "") }) }))

describe("Debug routes", () => {
  let tmpDir: string
  let app: Hono
  const label = "test-book"

  function seedLlmLogs(dbPath: string) {
    const db = openBookDb(dbPath)
    try {
      // Insert LLM log entries with known data
      const entries = [
        {
          step: "page-sectioning",
          item_id: `${label}_p1`,
          data: {
            promptName: "classify-text",
            modelId: "gpt-4o",
            cacheHit: false,
            success: true,
            durationMs: 1200,
            usage: { inputTokens: 500, outputTokens: 200 },
            validationErrors: [],
          },
        },
        {
          step: "page-sectioning",
          item_id: `${label}_p2`,
          data: {
            promptName: "classify-text",
            modelId: "gpt-4o",
            cacheHit: true,
            success: true,
            durationMs: 50,
            usage: { inputTokens: 500, outputTokens: 200 },
          },
        },
        {
          step: "page-sectioning",
          item_id: `${label}_p1`,
          data: {
            promptName: "section-page",
            modelId: "gpt-4o",
            cacheHit: false,
            success: false,
            durationMs: 2000,
            usage: { inputTokens: 1000, outputTokens: 500 },
            validationErrors: ["Invalid section type"],
          },
        },
        {
          step: "metadata",
          item_id: "book",
          data: {
            promptName: "extract-metadata",
            modelId: "gpt-4o",
            cacheHit: false,
            success: true,
            durationMs: 3000,
            usage: { inputTokens: 2000, outputTokens: 300 },
          },
        },
      ]

      for (const entry of entries) {
        db.run(
          "INSERT INTO llm_log (timestamp, step, item_id, data) VALUES (?, ?, ?, ?)",
          [new Date().toISOString(), entry.step, entry.item_id, JSON.stringify(entry.data)]
        )
      }
    } finally {
      db.close()
    }
  }

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "debug-routes-"))

    // Create a book with extracted pages
    const storage = createBookStorage(label, tmpDir)
    try {
      storage.putExtractedPage({
        pageId: `${label}_p1`,
        pageNumber: 1,
        text: "Page one text",
        pageImage: {
          imageId: `${label}_p1_page`,
          buffer: Buffer.from("fake-png"),
          format: "png" as const,
          hash: "abc123",
          width: 800,
          height: 600,
        },
        images: [],
      })
      storage.putExtractedPage({
        pageId: `${label}_p2`,
        pageNumber: 2,
        text: "Page two text",
        pageImage: {
          imageId: `${label}_p2_page`,
          buffer: Buffer.from("fake-png-2"),
          format: "png" as const,
          hash: "def456",
          width: 800,
          height: 600,
        },
        images: [],
      })

      // Add node_data with multiple versions
      storage.putNodeData("page-sectioning", `${label}_p1`, { version: "v1" })
      storage.putNodeData("page-sectioning", `${label}_p1`, { version: "v2" })
      storage.putNodeData("page-sectioning", `${label}_p1`, { version: "v3" })
      const assessment: AccessibilityAssessmentOutput = {
        generatedAt: "2026-03-09T00:00:00.000Z",
        tool: "axe-core",
        runOnlyTags: ["wcag2a"],
        disabledRules: ["color-contrast"],
        summary: {
          pageCount: 1,
          pagesWithViolations: 1,
          pagesWithErrors: 0,
          violationCount: 1,
          incompleteCount: 0,
        },
        pages: [
          {
            pageId: `${label}_p1`,
            sectionId: `${label}_p1_sec001`,
            href: "index.html",
            pageNumber: 1,
            title: "Page One",
            violationCount: 1,
            incompleteCount: 0,
            passCount: 3,
            inapplicableCount: 1,
            violations: [
              {
                id: "image-alt",
                impact: "critical",
                description: "Images must have alternate text",
                help: "Add alternate text to image",
                helpUrl: "https://example.com/image-alt",
                tags: ["wcag2a"],
                nodes: [{ target: ["img"] }],
              },
            ],
            incomplete: [],
          },
        ],
      }
      storage.putNodeData("accessibility-assessment", "book", assessment)
    } finally {
      storage.close()
    }

    // Seed LLM logs
    const dbPath = path.join(tmpDir, label, `${label}.db`)
    seedLlmLogs(dbPath)

    const routes = createDebugRoutes(tmpDir, tmpDir)
    app = new Hono()
    app.onError(errorHandler)
    app.route("/api", routes)
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it("projects immutable current-process diagnostics without relabeling or writing log history", async () => {
    const before = await (await app.request(`/api/books/${label}/debug/llm-logs`)).json()
    expect(before).not.toHaveProperty("currentStoryboardReviewReuse")
    const diagnostic = { scope: "current-process" as const, capability: { reusable: false as const,
      reason: "custom-application-code-without-identity" as const } }
    const projected = new Hono().route("/api", createDebugRoutes(tmpDir, path.join(tmpDir, "prompts"), undefined, diagnostic))
    for (const query of ["", `?itemId=${label}_p1`, "?itemId=missing"]) {
      const original = await (await app.request(`/api/books/${label}/debug/llm-logs${query}`)).json()
      const response = await (await projected.request(`/api/books/${label}/debug/llm-logs${query}`)).json()
      expect(response).toEqual({ ...original, currentStoryboardReviewReuse: diagnostic })
    }
    expect(await (await app.request(`/api/books/${label}/debug/llm-logs`)).json()).toEqual(before)
    expect(() => createDebugRoutes(tmpDir, "prompts", undefined, { ...diagnostic, secret: "not allowed" } as never)).toThrow()
    const originalProjection = structuredClone(diagnostic)
    Object.assign(diagnostic.capability, { reason: "mutated-after-construction" })
    expect((await (await projected.request(`/api/books/${label}/debug/llm-logs`)).json()).currentStoryboardReviewReuse).toEqual(originalProjection)

    for (const identityKind of ["shipped-bytes", "supplied-custom"] as const) {
      const capability = { scope: "current-process" as const, capability: { reusable: true as const, identityKind } }
      const identified = new Hono().route("/api", createDebugRoutes(tmpDir, "prompts", undefined, capability))
      expect((await (await identified.request(`/api/books/${label}/debug/llm-logs`)).json()).currentStoryboardReviewReuse).toEqual(capability)
    }
  })

  it("projects redacted outside declarations on empty filtered logs without changing history", async () => {
    const diagnostic = { scope: "current-process" as const, capability: {
      reusable: false as const, reason: "declared-sources-outside-application" as const,
      excludedDeclarations: [{ entryStylesheet: "web-assets/styles/custom.css", sourceOrdinal: 3 }],
      outputDifference: "unused-class-rules-and-theme-variables-omitted" as const,
    } }
    const original = await (await app.request(`/api/books/${label}/debug/llm-logs?itemId=missing`)).json()
    const projected = new Hono().route("/api", createDebugRoutes(tmpDir, "prompts", undefined, diagnostic))
    const expected = structuredClone(diagnostic)
    diagnostic.capability.excludedDeclarations[0].entryStylesheet = "/private/secret.css"
    expect(await (await projected.request(`/api/books/${label}/debug/llm-logs?itemId=missing`)).json())
      .toEqual({ ...original, currentStoryboardReviewReuse: expected })
    expect(await (await app.request(`/api/books/${label}/debug/llm-logs?itemId=missing`)).json()).toEqual(original)
    expect(() => createDebugRoutes(tmpDir, "prompts", undefined, diagnostic)).toThrow()
  })

  describe("GET /api/books/:label/debug/llm-logs", () => {
    it("returns paginated logs with total count", async () => {
      const res = await app.request(`/api/books/${label}/debug/llm-logs`)
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.total).toBe(4)
      expect(body.logs).toHaveLength(4)
      // Newest first
      expect(body.logs[0].step).toBe("metadata")
    })

    it("filters by step", async () => {
      const res = await app.request(
        `/api/books/${label}/debug/llm-logs?step=page-sectioning`
      )
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.total).toBe(3)
      expect(body.logs).toHaveLength(3)
      for (const log of body.logs) {
        expect(log.step).toBe("page-sectioning")
      }
    })

    it("filters by itemId", async () => {
      const res = await app.request(
        `/api/books/${label}/debug/llm-logs?itemId=${label}_p1`
      )
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.total).toBe(2)
    })

    it("respects limit and offset", async () => {
      const res = await app.request(
        `/api/books/${label}/debug/llm-logs?limit=2&offset=1`
      )
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.total).toBe(4)
      expect(body.logs).toHaveLength(2)
    })

    it("clamps limit to 200", async () => {
      const res = await app.request(
        `/api/books/${label}/debug/llm-logs?limit=999`
      )
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.logs.length).toBeLessThanOrEqual(200)
    })

    it("returns 404 for nonexistent book", async () => {
      const res = await app.request("/api/books/no-such-book/debug/llm-logs")
      expect(res.status).toBe(404)
    })

    it("CLIENT-BRIDGE: the real Studio client getLlmLogs receives the canonical operationAcceptance sibling beside unchanged stored data", async () => {
      // Serialization seed only (not a guarded publication): one attempt whose cache records an
      // operation, and a schema-valid evidence row at the writer's exact [pageId, renderingVersion] key.
      const operationId = "3063e59c-901b-4617-af23-dd1bc886483d", pageId = `${label}_p1`
      const dbPath = path.join(tmpDir, label, `${label}.db`)
      const storage = createBookStorage(label, tmpDir)
      try {
        for (const renderingVersion of [5, 2]) storage.putNodeData(STORYBOARD_GENERATION_EVIDENCE_NODE, JSON.stringify([pageId, renderingVersion]),
          StoryboardGenerationEvidence.parse({ version: 1, pageId, renderingVersion, operationId, freshSections: [] }))
      } finally { storage.close() }
      const attempt = { promptName: "render_page", modelId: "fixture", cacheHit: false, success: false, error: "Candidate failed", durationMs: 9,
        messages: [], params: { cache: { operationId, acceptance: "pending" } } }
      const seed = openBookDb(dbPath)
      try { seed.run("INSERT INTO llm_log (timestamp, step, item_id, data) VALUES (?, ?, ?, ?)", [new Date().toISOString(), "web-rendering", pageId, JSON.stringify(attempt)]) }
      finally { seed.close() }
      const stored = () => { const db = openBookDb(dbPath); try { return { log: db.all("SELECT * FROM llm_log ORDER BY id"), nodes: db.all("SELECT * FROM node_data ORDER BY node, item_id, version"), current: db.all("SELECT * FROM node_current ORDER BY node, item_id") } } finally { db.close() } }
      const before = stored()
      // The fetch shim sends only the client's /api requests to this mounted Hono app and records them; anything else fails.
      const sent: Array<{ method: string; path: string; headers: Record<string, string>; status: number; response: string }> = []
      vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost")
        if (url.hostname !== "localhost" || !url.pathname.startsWith("/api/")) throw new Error(`Unexpected request ${url.href}`)
        const response = await app.request(`${url.pathname}${url.search}`, init)
        sent.push({ method: init?.method ?? "GET", path: `${url.pathname}${url.search}`, headers: Object.fromEntries(new Headers(init?.headers).entries()), status: response.status, response: await response.clone().text() })
        return response
      })
      try {
        const { api } = await import("../../../studio/src/api/client.js")
        const all = await api.getLlmLogs(label)
        const filtered = await api.getLlmLogs(label, { itemId: pageId })
        // The client returns the server's actual JSON unchanged.
        expect([all, filtered]).toEqual(sent.map(request => JSON.parse(request.response)))
        expect(sent.map(request => [request.method, request.path, request.status, request.headers])).toEqual([
          ["GET", `/api/books/${label}/debug/llm-logs`, 200, {}], ["GET", `/api/books/${label}/debug/llm-logs?itemId=${pageId}`, 200, {}]])
        for (const body of [all, filtered]) {
          const [attemptRow, ...others] = body.logs
          // Sibling beside data: canonical, sorted saved rendering versions, stored attempt data byte-equal.
          expect(LlmLogOperationAcceptance.parse(attemptRow.operationAcceptance)).toEqual({ scope: "operation", operationId, pageId, renderingVersions: [2, 5] })
          expect(attemptRow.data).toEqual(attempt)
          expect(attemptRow.data).not.toHaveProperty("operationAcceptance")
          // Rows without an operation or evidence get no invented sibling.
          for (const other of others) expect(other).not.toHaveProperty("operationAcceptance")
        }
        expect(all.logs).toHaveLength(5)
        expect(stored()).toEqual(before)
      } finally { vi.unstubAllGlobals() }
    })
  })

  describe("GET /api/books/:label/debug/stats", () => {
    it("returns aggregated stats by step", async () => {
      const res = await app.request(`/api/books/${label}/debug/stats`)
      expect(res.status).toBe(200)
      const body = await res.json()

      expect(body.steps).toBeDefined()
      expect(Array.isArray(body.steps)).toBe(true)
      expect(body.totals).toBeDefined()

      // Check total counts
      expect(body.totals.calls).toBe(4)
      expect(body.totals.cacheHits).toBe(1)

      // Check step-level data
      const textStep = body.steps.find(
        (s: { step: string }) => s.step === "page-sectioning"
      )
      expect(textStep).toBeDefined()
      expect(textStep.calls).toBe(3)
      expect(textStep.cacheHits).toBe(1)
      expect(textStep.errorCount).toBe(1)
      expect(body.totals.errorCount).toBe(1)
    })

    it("counts a cancelled call as a call, not an error", async () => {
      const cancelledLabel = "cancelled-call"
      const storage = createBookStorage(cancelledLabel, tmpDir)
      storage.close()
      const db = openBookDb(path.join(tmpDir, cancelledLabel, `${cancelledLabel}.db`))
      try {
        const data = { promptName: "p", modelId: "m", cacheHit: false, success: false, cancelled: true, durationMs: 400, validationErrors: ["Cancelled: aborted"] }
        db.run("INSERT INTO llm_log (timestamp, step, item_id, data) VALUES (?, ?, ?, ?)", [new Date().toISOString(), "page-sectioning", "pg001", JSON.stringify(data)])
      } finally {
        db.close()
      }
      const body = await (await app.request(`/api/books/${cancelledLabel}/debug/stats`)).json()
      expect(body.totals.calls).toBe(1)
      expect(body.totals.errorCount).toBe(0)
    })

    it("does not count no-audio TTS rows as calls, cache misses, or latency samples", async () => {
      // A punctuation-only entry never reaches the provider, so counting it
      // would understate the tts cache-hit rate and skew average latency.
      const skippedLabel = "tts-skipped"
      const storage = createBookStorage(skippedLabel, tmpDir)
      storage.close()
      const db = openBookDb(path.join(tmpDir, skippedLabel, `${skippedLabel}.db`))
      try {
        const rows = [
          { promptName: "tts-azure", modelId: "azure/azure-tts", cacheHit: false, success: true, durationMs: 900 },
          { promptName: "tts-azure", modelId: "azure/azure-tts", cacheHit: false, success: true, durationMs: 0, skippedReason: "no-speakable-text" },
        ]
        for (const data of rows) {
          db.run(
            "INSERT INTO llm_log (timestamp, step, item_id, data) VALUES (?, ?, ?, ?)",
            [new Date().toISOString(), "tts", "pg001_t001", JSON.stringify(data)]
          )
        }
      } finally {
        db.close()
      }

      const res = await app.request(`/api/books/${skippedLabel}/debug/stats`)
      expect(res.status).toBe(200)
      const body = await res.json()
      const ttsStep = body.steps.find((s: { step: string }) => s.step === "tts")
      expect(ttsStep.calls).toBe(1)
      expect(ttsStep.cacheMisses).toBe(1)
      expect(ttsStep.avgDurationMs).toBe(900)
      expect(body.totals.calls).toBe(1)

      // The row still has to be inspectable — it explains the missing audio.
      const logsRes = await app.request(`/api/books/${skippedLabel}/debug/llm-logs`)
      const logs = await logsRes.json()
      expect(logs.logs).toHaveLength(2)
      expect(
        logs.logs.some(
          (row: { data: { skippedReason?: string } }) =>
            row.data.skippedReason === "no-speakable-text"
        )
      ).toBe(true)
    })

    // SPEC-0001 AC-28: rows come from the real client and real SQLite log writer.
    // Only the provider is a local OpenAI-compatible listener.
    it("excludes an actual cancelled-before-retry event from calls, latency and errors while real failed attempts stay counted", async () => {
      const eventLabel = "backoff-cancelled"
      const storage = createBookStorage(eventLabel, tmpDir)
      const controller = new AbortController()
      let requests = 0
      const listener = createServer(async (request, response) => {
        for await (const chunk of request) void chunk
        requests++
        if (requests === 1) {
          // A schema-valid response the caller's validator rejects: real usage/cost.
          response.writeHead(200, { "Content-Type": "application/json" })
          response.end(JSON.stringify({ id: "fixture", object: "chat.completion", created: 0, model: "fixture",
            choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify({ ok: false }) } }],
            usage: { prompt_tokens: 5, completion_tokens: 8, total_tokens: 13 } }))
          return
        }
        // Transient provider failure; the run is cancelled during its backoff.
        setTimeout(() => controller.abort(new Error("stop during backoff")), 20)
        response.writeHead(503, { "Content-Type": "application/json" })
        response.end(JSON.stringify({ error: { message: "temporarily unavailable", type: "server_error" } }))
      })
      await new Promise<void>(resolve => listener.listen(0, "127.0.0.1", resolve))
      try {
        const address = listener.address()
        if (!address || typeof address === "string") throw new Error("Missing listener")
        const session = createAcceptedCacheSession({ policy: "ordinary", cacheDir: path.join(tmpDir, eventLabel, ".cache"), accepted: { read: () => undefined } })
        const model = createLLMModel({ modelId: "custom:fixture", providerCredentials: { custom: { baseUrl: `http://127.0.0.1:${address.port}/v1` } },
          cacheAccess: session.cache, logLevel: "silent", onLog: entry => storage.appendLlmLog(entry) })
        await expect(model.generateObject({ schema: z.object({ ok: z.boolean() }), messages: [{ role: "user", content: "fixture" }],
          signal: controller.signal, maxRetries: 2, validate: (value: unknown) => (value as { ok: boolean }).ok ? { valid: true, errors: [] } : { valid: false, errors: ["not ok"] },
          log: { taskType: "web-rendering", pageId: "p1", promptName: "fixture" } })).rejects.toThrow("stop during backoff")
      } finally {
        storage.close()
        listener.closeAllConnections()
        await new Promise<void>(resolve => listener.close(() => resolve()))
      }
      expect(requests).toBe(2)

      const logs = await (await app.request(`/api/books/${eventLabel}/debug/llm-logs`)).json()
      const stored = (logs.logs as Array<{ data: Record<string, unknown> }>).map(row => row.data).reverse()
      expect(stored).toHaveLength(3)
      expect(stored[0]).toMatchObject({ success: false, validationErrors: ["not ok"], usage: { inputTokens: 5, outputTokens: 8 } })
      expect(stored[1]).toMatchObject({ success: false, errorCount: 1 })
      expect(stored[1]).not.toHaveProperty("skippedReason")
      expect(stored[2]).toMatchObject({ success: false, cancelled: true, skippedReason: "cancelled-before-retry", errorCount: 0,
        usage: { inputTokens: 0, outputTokens: 0 }, params: { event: "retry-backoff-cancelled", providerCall: false, publication: "cancelled" } })

      const body = await (await app.request(`/api/books/${eventLabel}/debug/stats`)).json()
      const step = body.steps.find((s: { step: string }) => s.step === "web-rendering")
      const providerDurations = stored.slice(0, 2).map(row => row.durationMs as number)
      expect(step).toMatchObject({ calls: 2, cacheHits: 0, cacheMisses: 2, errorCount: 2, skipped: 1, inputTokens: 5, outputTokens: 8,
        avgDurationMs: Math.round((providerDurations[0] + providerDurations[1]) / 2) })
      expect(body.totals).toMatchObject({ calls: 2, errorCount: 2, skipped: 1, inputTokens: 5, outputTokens: 8 })
    })

    it("returns null pipeline run timing", async () => {
      const res = await app.request(`/api/books/${label}/debug/stats`)
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.pipelineRun).toBeNull()
    })

    it("returns 404 for nonexistent book", async () => {
      const res = await app.request("/api/books/no-such-book/debug/stats")
      expect(res.status).toBe(404)
    })
  })

  describe("GET /api/books/:label/debug/accessibility", () => {
    it("returns the latest accessibility assessment", async () => {
      const res = await app.request(`/api/books/${label}/debug/accessibility`)
      expect(res.status).toBe(200)
      const body = await res.json()

      expect(body.version).toBe(1)
      expect(body.assessment).toBeDefined()
      expect(body.assessment.tool).toBe("axe-core")
      expect(body.assessment.summary.violationCount).toBe(1)
      expect(body.assessment.pages[0].violations[0].id).toBe("image-alt")
    })

    it("returns null when no accessibility assessment exists", async () => {
      const emptyLabel = "no-accessibility"
      const storage = createBookStorage(emptyLabel, tmpDir)
      storage.close()

      const res = await app.request(`/api/books/${emptyLabel}/debug/accessibility`)
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ version: null, assessment: null })
    })

    it("hides invalidated assessment history until its retained version is restored", async () => {
      const storage = createBookStorage(label, tmpDir)
      try {
        storage.clearNodesByType(["accessibility-assessment"])
        const cleared = await app.request(`/api/books/${label}/debug/accessibility`)
        expect(cleared.status).toBe(200)
        expect(await cleared.json()).toEqual({ version: null, assessment: null })
        expect(storage.getAllNodeVersions("accessibility-assessment", "book")).toHaveLength(2)

        expect(storage.setCurrentNodeVersion("accessibility-assessment", "book", 1)).toBe(true)
        const restored = await app.request(`/api/books/${label}/debug/accessibility`)
        expect(restored.status).toBe(200)
        expect(await restored.json()).toMatchObject({
          version: 1,
          assessment: { summary: { violationCount: 1 } },
        })
      } finally {
        storage.close()
      }
    })

    it("returns 404 for nonexistent book", async () => {
      const res = await app.request("/api/books/no-such-book/debug/accessibility")
      expect(res.status).toBe(404)
    })
  })

  describe("GET /api/books/:label/debug/versions/:node/:itemId", () => {
    it("returns version list without data by default", async () => {
      const res = await app.request(
        `/api/books/${label}/debug/versions/page-sectioning/${label}_p1`
      )
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.versions).toHaveLength(3)
      // Newest first
      expect(body.versions[0].version).toBe(3)
      expect(body.versions[0].data).toBeUndefined()
    })

    it("includes data when includeData=true", async () => {
      const res = await app.request(
        `/api/books/${label}/debug/versions/page-sectioning/${label}_p1?includeData=true`
      )
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.versions).toHaveLength(3)
      expect(body.versions[0].data).toBeDefined()
      expect(body.versions[0].data.version).toBe("v3")
    })

    it("returns empty list for unknown node/item", async () => {
      const res = await app.request(
        `/api/books/${label}/debug/versions/unknown-node/unknown-item`
      )
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.versions).toHaveLength(0)
    })

    it("returns 404 for nonexistent book", async () => {
      const res = await app.request(
        "/api/books/no-such-book/debug/versions/page-sectioning/p1"
      )
      expect(res.status).toBe(404)
    })
  })

  describe("GET /api/books/:label/debug/llm-image/:hash", () => {
    it("returns file-backed debug screenshot by hash", async () => {
      const storage = createBookStorage(label, tmpDir)
      try {
        storage.putDebugImage("aaaaaaaaaaaaaaaa", Buffer.from("debug-png-bytes"))
      } finally {
        storage.close()
      }

      const res = await app.request(
        `/api/books/${label}/debug/llm-image/aaaaaaaaaaaaaaaa`
      )
      expect(res.status).toBe(200)
      expect(res.headers.get("content-type")).toContain("image/png")
      const body = Buffer.from(await res.arrayBuffer())
      expect(body.toString("utf-8")).toBe("debug-png-bytes")
    })
  })
})
