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

it("forwards safe input-change details through the existing HTTP error mapper", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: "STORYBOARD_INPUT_CHANGED", error: "private diagnostic", details: { kind: "global-prompt-ambiguous", promptName: "render_page" } }), { status: 409 })))
  try {
    await expect(api.getStepStatus("book")).rejects.toThrow("GLOBAL prompt render_page")
  } finally { vi.unstubAllGlobals() }
})

it.each(["exportAdt", "exportScorm"] as const)("maps safe diagnostic details on desktop %s errors", async method => {
  const previous = Object.getOwnPropertyDescriptor(window, "api")
  vi.resetModules()
  const utils = await import("@/lib/utils")
  vi.mocked(utils.isElectron).mockReturnValue(true)
  Object.defineProperty(window, "api", { configurable: true, value: { apiPort: 3001 } })
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: "STORYBOARD_INPUT_CHANGED", error: "private diagnostic", details: { kind: "global-prompt-ambiguous", promptName: "render_page" } }), { status: 409 })))
  try {
    const { api: desktopApi } = await import("./client")
    await expect(desktopApi[method]("book")).rejects.toThrow("GLOBAL prompt render_page")
  } finally {
    if (previous) Object.defineProperty(window, "api", previous)
    else Reflect.deleteProperty(window, "api")
    vi.mocked(utils.isElectron).mockReturnValue(false)
    vi.unstubAllGlobals(); vi.resetModules()
  }
})

describe("prospective Storyboard Settings transport", () => {
  afterEach(() => vi.unstubAllGlobals())
  it("uses the exact aggregate draft/config and separate confirmation receipts on POST and PUT", async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ config: {}, activeConfig: { merged: {}, hasBookOverride: true } }) })
    vi.stubGlobal("fetch", fetch)
    const draft = { config: { styleguide: "new" }, prompts: [{ name: "web_generation_html", modelId: null, content: "new" }], templates: [] }
    const confirmation = { kind: "stage" as const, beforeInputReceipt: "1".repeat(64), configurationReceipt: "2".repeat(64), draftReceipt: "3".repeat(64), prospectiveEffectiveInputsDigest: "4".repeat(64), pages: [] }
    await api.previewStoryboardSettingsDraft("book", draft, confirmation)
    expect(fetch.mock.calls[0][0]).toBe("/api/books/book/storyboard-protection")
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ config: draft.config, storyboardSettingsDraft: draft, storyboardSettingsConfirmation: confirmation })
    await api.updateBookConfigWithReceipt("book", draft.config, draft, confirmation)
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ config: draft.config, includeEffectiveConfig: true, storyboardSettingsDraft: draft, storyboardSettingsConfirmation: confirmation })
  })
  it("keeps ordinary Save and current-stage preparation payloads unchanged", async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
    vi.stubGlobal("fetch", fetch)
    await api.updateBookConfigWithReceipt("book", { styleguide: "saved" })
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ config: { styleguide: "saved" }, includeEffectiveConfig: true })
    await api.prepareStoryboardContext("book", { kind: "stage" })
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ intent: { kind: "stage" } })
  })
})
