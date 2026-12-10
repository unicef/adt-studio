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

import { i18n } from "@lingui/core"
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

it("refuses a cross-page merge with a localized error when the adjacent page is gone (#1044)", async () => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify([{ pageId: "pg001" }]), { status: 200, headers: { "Content-Type": "application/json" } }))
  vi.stubGlobal("fetch", fetchMock)
  const translate = vi.spyOn(i18n, "_")
  try {
    await expect(api.mergeSectionCrossPage("book", "pg001", 0, "next", 3)).rejects.toThrow("Adjacent page no longer exists")
    expect(translate).toHaveBeenCalledWith({ id: "Adjacent page no longer exists" })
    // Only the page list was read: no merge request reached the server.
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls.some(([url, init]) => String(url).includes("merge-cross-page") || (init as RequestInit | undefined)?.method === "POST")).toBe(false)
  } finally {
    translate.mockRestore()
    vi.unstubAllGlobals()
  }
})
