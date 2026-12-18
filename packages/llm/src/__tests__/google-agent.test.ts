import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { runAgentLoop, type RunAgentLoopOptions } from "../agent-loop.js"
import { defineAgentTool } from "../ports/index.js"
import { googleProvider } from "../providers/google/index.js"
import { createProviderRegistry } from "../registry.js"

const registry = createProviderRegistry().register(googleProvider).freeze()
const credentials = { google: { apiKey: "google-secret" } }
const usageMetadata = { promptTokenCount: 5, candidatesTokenCount: 7, totalTokenCount: 12 }
const fetchMock = vi.fn<typeof fetch>()
let cacheDir: string

interface Part {
  text?: string
  functionCall?: { name: string; args: unknown }
  thoughtSignature?: string
}

function geminiResponse(parts: Part[]): Response {
  return Response.json({
    candidates: [{ content: { role: "model", parts }, finishReason: "STOP" }],
    usageMetadata,
  })
}

function pageTextCall(pageId: string, thoughtSignature?: string): Part {
  return {
    functionCall: { name: "get_page_text", args: { pageId } },
    ...(thoughtSignature ? { thoughtSignature } : {}),
  }
}

function respondWith(...responses: Part[][]) {
  for (const parts of responses) {
    fetchMock.mockImplementationOnce(async () => geminiResponse(parts))
  }
}

/** The `model` turns Gemini was sent on the given request (0-based). */
function modelParts(requestIndex: number): Part[] {
  const body = JSON.parse(fetchMock.mock.calls[requestIndex]![1]!.body as string)
  return (body.contents as Array<{ role: string; parts: Part[] }>)
    .filter((content) => content.role === "model")
    .flatMap((content) => content.parts)
}

function run(options: Partial<RunAgentLoopOptions> = {}) {
  return runAgentLoop({
    registry,
    credentials,
    modelId: "google:gemini-3.1-pro-preview",
    system: "You read pages.",
    prompt: "Summarise page 1.",
    tools: {
      get_page_text: defineAgentTool({
        description: "Returns the text of a page",
        parameters: z.object({ pageId: z.string() }),
        execute: ({ pageId }: { pageId: string }) => ({ text: `text of ${pageId}` }),
      }),
    },
    logLevel: "silent",
    ...options,
  })
}

beforeEach(() => {
  cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "google-agent-"))
  vi.stubEnv("GOOGLE_API_KEY", "")
  vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "")
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  fs.rmSync(cacheDir, { recursive: true, force: true })
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("Google agent backend thought signatures (#999)", () => {
  it("sends the signature back with the function call on the second turn", async () => {
    respondWith([pageTextCall("p1", "sig-p1")], [{ text: "Page 1 is about frogs." }])

    const result = await run()

    expect(result.text).toBe("Page 1 is about frogs.")
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(modelParts(0)).toEqual([])
    expect(modelParts(1)).toEqual([
      { functionCall: { name: "get_page_text", args: { pageId: "p1" } }, thoughtSignature: "sig-p1" },
    ])
    expect(result.turns[0]!.toolCalls[0]!.providerMetadata).toEqual({
      google: { thoughtSignature: "sig-p1" },
    })
  })

  it("keeps each signature on its own call across turns and parallel calls", async () => {
    respondWith(
      // Gemini signs only the first of a set of parallel calls.
      [pageTextCall("p1", "sig-a"), pageTextCall("p2")],
      [{ text: "Checking one more." }, pageTextCall("p3", "sig-b")],
      [{ text: "Done." }],
    )

    await run()

    expect(modelParts(2)).toEqual([
      { functionCall: { name: "get_page_text", args: { pageId: "p1" } }, thoughtSignature: "sig-a" },
      { functionCall: { name: "get_page_text", args: { pageId: "p2" } } },
      { text: "Checking one more." },
      { functionCall: { name: "get_page_text", args: { pageId: "p3" } }, thoughtSignature: "sig-b" },
    ])
  })

  it("replays the signature when the first turn comes from the cache", async () => {
    respondWith([pageTextCall("p1", "sig-p1")], [{ text: "First answer." }])
    await run({ cacheDir })

    // Same first turn (cache hit), but the tool now returns something else, so
    // the second turn misses the cache and must go out with the stored signature.
    respondWith([{ text: "Second answer." }])
    const result = await run({
      cacheDir,
      tools: {
        get_page_text: defineAgentTool({
          description: "Returns the text of a page",
          parameters: z.object({ pageId: z.string() }),
          execute: () => ({ text: "edited text" }),
        }),
      },
    })

    expect(result.turns.map((turn) => turn.cacheHit)).toEqual([true, false])
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(modelParts(2)).toEqual([
      { functionCall: { name: "get_page_text", args: { pageId: "p1" } }, thoughtSignature: "sig-p1" },
    ])
  })

  it("leaves the request untouched for models that issue no signature", async () => {
    respondWith([pageTextCall("p1")], [{ text: "Done." }])

    const result = await run()

    expect(modelParts(1)).toEqual([
      { functionCall: { name: "get_page_text", args: { pageId: "p1" } } },
    ])
    expect(result.turns[0]!.toolCalls[0]).not.toHaveProperty("providerMetadata")
  })
})
