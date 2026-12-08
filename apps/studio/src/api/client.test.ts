// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

// Lingui macros are not compiled and no locale is active in this test
// project; the fallback error message is the only translation these reach.
vi.mock("@lingui/core/macro", () => ({
  msg: (strings: TemplateStringsArray, ...values: unknown[]) =>
    ({ id: strings.reduce((out, part, i) => out + part + (i < values.length ? String(values[i]) : ""), "") }),
}))
vi.mock("@lingui/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@lingui/core")>()
  return { ...actual, i18n: { ...actual.i18n, _: (descriptor: { id: string }) => descriptor.id } }
})

vi.mock("@/lib/utils", () => ({
  isElectron: vi.fn(() => false),
}))

import { isElectron } from "@/lib/utils"
import {
  api,
  ApiError,
  cancelProviderCliLogin,
  getProviderHealth,
  logoutProviderCli,
  resolveBaseUrl,
  startProviderCliLogin,
} from "./client.js"

const mockedIsElectron = vi.mocked(isElectron)

describe("resolveBaseUrl", () => {
  beforeEach(() => {
    mockedIsElectron.mockReturnValue(false)
  })

  it("returns relative /api in browser dev mode", () => {
    expect(resolveBaseUrl({ protocol: "http:", hostname: "localhost" })).toBe("/api")
  })

  it("returns relative /api for standard browser origins", () => {
    expect(resolveBaseUrl({ protocol: "https:", hostname: "example.com" })).toBe("/api")
  })

  describe("when running in Electron", () => {
    beforeEach(() => {
      mockedIsElectron.mockReturnValue(true)
    })

    afterEach(() => {
      delete (window as { api?: unknown }).api
    })

    it("targets the loopback address the API binds to, using window.api.apiPort", () => {
      ;(window as { api: { apiPort: number } }).api = { apiPort: 5421 }
      expect(resolveBaseUrl()).toBe("http://127.0.0.1:5421/api")
    })

    it("ignores location and uses the Electron port", () => {
      ;(window as { api: { apiPort: number } }).api = { apiPort: 5421 }
      expect(resolveBaseUrl({ protocol: "https:", hostname: "example.com" })).toBe(
        "http://127.0.0.1:5421/api",
      )
    })

    it("reflects the current apiPort on each call", () => {
      ;(window as { api: { apiPort: number } }).api = { apiPort: 9000 }
      expect(resolveBaseUrl()).toBe("http://127.0.0.1:9000/api")
      ;(window as { api: { apiPort: number } }).api = { apiPort: 9001 }
      expect(resolveBaseUrl()).toBe("http://127.0.0.1:9001/api")
    })

    it("falls back to /api when the Electron bridge is not available", () => {
      delete (window as { api?: unknown }).api
      expect(resolveBaseUrl({ protocol: "http:", hostname: "localhost" })).toBe("/api")
    })
  })
})

describe("CLI sign-in requests", () => {
  it("adds the required action header to every state-changing request", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      new Response(JSON.stringify({ providerId: "codex", state: "idle" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    )

    await startProviderCliLogin("codex")
    await cancelProviderCliLogin("codex")
    await logoutProviderCli("codex")

    expect(fetchSpy).toHaveBeenCalledTimes(3)
    for (const [, init] of fetchSpy.mock.calls) {
      expect(new Headers(init?.headers).get("X-ADT-CLI-Action")).toBe("1")
    }
  })
})

describe("provider credential headers", () => {
  afterEach(() => {
    window.localStorage.clear()
    vi.restoreAllMocks()
  })

  it("sends only the keys the browser stores — never a borrowed shared one", async () => {
    const field = (id: string, header: string) => ({
      key: "apiKey",
      kind: "secret" as const,
      label: { en: "API key", "pt-BR": "k", es: "k", fr: "k", sq: "k", uk: "k" },
      required: true,
      header,
      legacyHeaders: [],
      storageKey: `adt-studio-${id}-key`,
      legacyStorageKeys: [],
    })
    const providers = [
      {
        manifest: {
          id: "google",
          displayName: "Google",
          modalities: ["structured-text"],
          credentialFields: [field("google", "X-Google-API-Key")],
          capabilities: {
            "structured-text": {
              strategies: ["json-mode"],
              recursiveSchemas: false,
              imageInput: false,
              temperature: true,
            },
          },
          defaultModels: {},
        },
        configuredOnServer: false,
        fieldStatus: [{ key: "apiKey", configuredOnServer: false }],
      },
      {
        manifest: {
          id: "gemini",
          displayName: "Gemini Speech",
          modalities: ["tts"],
          credentialFields: [
            {
              ...field("gemini", "X-Gemini-API-Key"),
              sharedWith: { providerId: "google", fieldKey: "apiKey" },
            },
          ],
          capabilities: {
            tts: { formats: ["wav"], voices: [], languages: [], instructions: true, rateLimitMode: "fixed" },
          },
          defaultModels: {},
        },
        configuredOnServer: false,
        fieldStatus: [{ key: "apiKey", configuredOnServer: false }],
      },
    ]
    window.localStorage.setItem("adt-studio-google-key", "AIza-google")

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input)
      const body = url.endsWith("/providers")
        ? { providers, defaults: {} }
        : { providerId: "gemini", ok: true, code: "ok" }
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    })

    await getProviderHealth("gemini")

    const healthCall = fetchSpy.mock.calls.find(([input]) => String(input).includes("/health"))
    expect(healthCall).toBeDefined()
    const headers = new Headers(healthCall?.[1]?.headers)
    expect(headers.get("X-Google-API-Key")).toBe("AIza-google")
    // The API resolves `sharedWith` itself; a borrowed key must not arrive
    // disguised as Gemini's own, or it would outrank a server-side Gemini key.
    expect(headers.get("X-Gemini-API-Key")).toBeNull()
  })
})

it("retains upstream structured codes and SPEC-0002 conflict status in the same ApiError", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "Changed elsewhere", code: "VERSION_CONFLICT" }), { status: 409, headers: { "Content-Type": "application/json" } })))
  try {
    const error = await api.getPages("conflict-fixture").catch(error => error)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 409, code: "VERSION_CONFLICT", message: "The saved content changed. Your draft is retained. Refresh and review the current versions before retrying." })
  } finally { vi.unstubAllGlobals() }
})

// F15: a proxy's HTML error page is not shown as the error message.
it("replaces an HTML error page with the status message and keeps the status", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html><body><h1>502 Bad Gateway</h1></body></html>", { status: 502 })))
  try {
    const error = await api.getPages("proxy-fixture").catch(error => error)
    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(502)
    expect(error.message).not.toContain("<html")
  } finally { vi.unstubAllGlobals() }
})


it("sends only the admitted endpoint fields from a merge continuation", async () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async url => new Response(JSON.stringify(String(url).endsWith("/providers") ? { providers: [], defaults: {} } : { taskId: "test", status: "submitted" }), { status: 200, headers: { "Content-Type": "application/json" } }))
  const continuation = { pageId: "p1", sectionIds: ["p1_sec001"], origin: { kind: "merge-render" as const, scope: "section" as const }, consent: { action: "merge-render" as const, inputReceipt: "a".repeat(64), pages: [], sectionIds: ["p1_sec001"], operationId: "99bec1b9-9598-4f6a-8e29-46a7fbf67773" } }
  await api.reRenderPage("book", "p1", "", 0, undefined, continuation)
  const call = fetchSpy.mock.calls.find(([url]) => String(url).includes("/re-render"))!
  expect(JSON.parse(String(call[1]?.body))).toEqual({ origin: continuation.origin, consent: continuation.consent })
  fetchSpy.mockRestore()
})


it("AC-27h: deliberate Storyboard counts carry provider configuration while background polling stays unchanged", async () => {
  vi.resetModules()
  const { api: isolatedApi } = await import("./client.js")
  window.localStorage.setItem("adt-studio-google-key", "fixture-count-only")
  const providers = [{ manifest: { id: "google", credentialFields: [{ key: "apiKey", kind: "secret", header: "X-Google-API-Key",
    legacyHeaders: [], storageKey: "adt-studio-google-key", legacyStorageKeys: [] }] } }]
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async input => new Response(JSON.stringify(
    String(input).endsWith("/providers") ? { providers, defaults: {} } : { storyboardProtection: null }),
  { status: 200, headers: { "Content-Type": "application/json" } }))
  try {
    await isolatedApi.getStepStatus("count-fixture")
    const polled = fetchSpy.mock.calls.find(([url]) => String(url).endsWith("/step-status"))!
    expect(new Headers(polled[1]?.headers).get("X-Google-API-Key")).toBeNull()
    await isolatedApi.getStepStatus("count-fixture", undefined, true)
    const deliberate = fetchSpy.mock.calls.find(([url]) => String(url).endsWith("/step-status?storyboardProtection=true"))!
    expect(new Headers(deliberate[1]?.headers).get("X-Google-API-Key")).toBe("fixture-count-only")
    expect(String(deliberate[0])).not.toContain("fixture-count-only")
    expect(deliberate[1]?.body).toBeUndefined()
    await isolatedApi.previewStoryboardSettings("count-fixture", {})
    const preview = fetchSpy.mock.calls.find(([url]) => String(url).endsWith("/storyboard-protection"))!
    expect(new Headers(preview[1]?.headers).get("X-Google-API-Key")).toBe("fixture-count-only")
  } finally { fetchSpy.mockRestore(); window.localStorage.removeItem("adt-studio-google-key") }
})

it("SB-AC-6.3: serializes typed and automatic rendering instructions separately without a legacy prompt", async () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async url => new Response(JSON.stringify(String(url).endsWith("/providers") ? { providers: [], defaults: {} } : { taskId: "test", status: "submitted" }), { status: 200, headers: { "Content-Type": "application/json" } }))
  try {
    const origin = { kind: "section-rerender" as const, scope: "section" as const, userInstruction: "Make this shorter", automaticInstruction: "Keep saved styles" }
    await api.reRenderPage("book", "p1", "", 0, undefined, { origin, targetSectionId: "p1_sec001" })
    const call = fetchSpy.mock.calls.find(([url]) => String(url).includes("/re-render"))!
    expect(JSON.parse(String(call[1]?.body))).toEqual({ origin, targetSectionId: "p1_sec001" })
  } finally { fetchSpy.mockRestore() }

})


describe("same-run page resume error mapping", () => {
  afterEach(() => vi.unstubAllGlobals())
  it("uses the existing localized preservation message for a refused admission", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => new Response(JSON.stringify({ code: "STORYBOARD_INPUT_CHANGED", error: "STORYBOARD_INPUT_CHANGED: Saved content changed" }), { status: 409, headers: { "Content-Type": "application/json" } })))
    await expect(api.resumePages("fixture", ["p1"])).rejects.toMatchObject({ status: 409, code: "STORYBOARD_INPUT_CHANGED" })
    await expect(api.resumePages("fixture", ["p1"])).rejects.toThrow("Storyboard inputs changed or the requested scope is incompatible with this layout. Refresh the saved content and render the affected pages again.")
  })
})
