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
import { StoryboardSave, type StoryboardSaveInput } from "@adt/types"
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
  // Explicit observation may first read the provider manifests (cached per
  // session); the book requests and their payloads are what these pin.
  const bookCalls = (fetch: ReturnType<typeof vi.fn>) => fetch.mock.calls.filter(([url]) => !String(url).endsWith("/providers"))
  const answering = (body: unknown) => vi.fn().mockImplementation(async (url: string) => ({ ok: true, json: async () => String(url).endsWith("/providers") ? { providers: [], defaults: {} } : body }))
  it("uses the exact aggregate draft/config and separate confirmation receipts on POST and PUT", async () => {
    const fetch = answering({ config: {}, activeConfig: { merged: {}, hasBookOverride: true } })
    vi.stubGlobal("fetch", fetch)
    const draft = { config: { styleguide: "new" }, prompts: [{ name: "web_generation_html", modelId: null, content: "new" }], templates: [] }
    const confirmation = { kind: "stage" as const, beforeInputReceipt: "1".repeat(64), configurationReceipt: "2".repeat(64), draftReceipt: "3".repeat(64), prospectiveEffectiveInputsDigest: "4".repeat(64), pages: [] }
    await api.previewStoryboardSettingsDraft("book", draft, confirmation)
    expect(bookCalls(fetch)[0][0]).toBe("/api/books/book/storyboard-protection")
    expect(JSON.parse(bookCalls(fetch)[0][1].body)).toEqual({ config: draft.config, storyboardSettingsDraft: draft, storyboardSettingsConfirmation: confirmation })
    await api.updateBookConfigWithReceipt("book", draft.config, draft, confirmation)
    expect(JSON.parse(bookCalls(fetch)[1][1].body)).toEqual({ config: draft.config, includeEffectiveConfig: true, storyboardSettingsDraft: draft, storyboardSettingsConfirmation: confirmation })
  })
  it("keeps ordinary Save and current-stage preparation payloads unchanged", async () => {
    const fetch = answering({})
    vi.stubGlobal("fetch", fetch)
    await api.updateBookConfigWithReceipt("book", { styleguide: "saved" })
    expect(JSON.parse(bookCalls(fetch)[0][1].body)).toEqual({ config: { styleguide: "saved" }, includeEffectiveConfig: true })
    await api.prepareStoryboardContext("book", { kind: "stage" })
    expect(JSON.parse(bookCalls(fetch)[1][1].body)).toEqual({ intent: { kind: "stage" } })
  })
})

describe("Storyboard observation provider identity (R6)", () => {
  const customManifest = {
    manifest: {
      id: "custom", displayName: "Custom", modalities: ["structured-text"], defaultModels: {},
      capabilities: { "structured-text": { strategies: ["json-mode"], recursiveSchemas: true, imageInput: false, temperature: true } },
      credentialFields: [
        { key: "baseUrl", kind: "url", label: { en: "u", "pt-BR": "u", es: "u", fr: "u", sq: "u", uk: "u" }, required: true, header: "X-Custom-Base-URL", legacyHeaders: [], storageKey: "adt-studio-custom-base-url", legacyStorageKeys: [] },
        { key: "apiKey", kind: "secret", label: { en: "k", "pt-BR": "k", es: "k", fr: "k", sq: "k", uk: "k" }, required: false, header: "X-Custom-API-Key", legacyHeaders: [], storageKey: "adt-studio-custom-api-key", legacyStorageKeys: [] },
      ],
    },
    configuredOnServer: false,
    fieldStatus: [{ key: "baseUrl", configuredOnServer: false }, { key: "apiKey", configuredOnServer: false }],
  }
  const draft = { config: { styleguide: "new" }, prompts: [], templates: [] }
  let fetch: ReturnType<typeof vi.fn>
  beforeEach(() => {
    vi.resetModules()
    window.localStorage.setItem("adt-studio-custom-base-url", "https://endpoint-a.example.test/v1")
    window.localStorage.setItem("adt-studio-custom-api-key", "sk-synthetic-r6")
    fetch = vi.fn().mockImplementation(async (url: string) => new Response(JSON.stringify(String(url).endsWith("/providers") ? { providers: [customManifest], defaults: {} } : {}), { status: 200 }))
    vi.stubGlobal("fetch", fetch)
  })
  afterEach(() => { window.localStorage.clear(); vi.unstubAllGlobals(); vi.resetModules() })
  const credentialHeaders = (init?: RequestInit) => { const h = new Headers(init?.headers); return [h.get("X-Custom-Base-URL"), h.get("X-Custom-API-Key")] }

  it("plain polling and ordinary saves never discover or send credentials, even with a cold manifest cache", async () => {
    const { api: cold } = await import("./client")
    await cold.getStepStatus("book")
    await cold.updateBookConfigWithReceipt("book", { styleguide: "saved" })
    await cold.updateBookConfig("book", { styleguide: "saved" })
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(["/api/books/book/step-status", "/api/books/book/config", "/api/books/book/config"])
    for (const [, init] of fetch.mock.calls) expect(credentialHeaders(init)).toEqual([null, null])
  })

  it("explicit observation and aggregate Settings Save send the browser's own manifest-keyed identity with unchanged payloads", async () => {
    const { api: client } = await import("./client")
    const signal = new AbortController().signal
    await client.getStepStatus("book", signal, true)
    await client.prepareStoryboardContext("book", { kind: "stage" }, signal)
    await client.previewStoryboardSettingsDraft("book", draft, undefined, signal)
    await client.updateBookConfigWithReceipt("book", draft.config, draft)
    const calls = fetch.mock.calls.filter(([url]) => !String(url).endsWith("/providers"))
    expect(fetch.mock.calls.filter(([url]) => String(url).endsWith("/providers"))).toHaveLength(1)
    expect(calls.map(([url, init]) => [url, init.method ?? "GET", init.body ? JSON.parse(init.body) : undefined, init.signal])).toEqual([
      ["/api/books/book/step-status?storyboardProtection=true", "GET", undefined, signal],
      ["/api/books/book/storyboard-protection", "POST", { intent: { kind: "stage" } }, signal],
      ["/api/books/book/storyboard-protection", "POST", { config: draft.config, storyboardSettingsDraft: draft }, signal],
      ["/api/books/book/config", "PUT", { config: draft.config, includeEffectiveConfig: true, storyboardSettingsDraft: draft }, undefined],
    ])
    for (const [url, init] of calls) {
      expect(credentialHeaders(init)).toEqual(["https://endpoint-a.example.test/v1", "sk-synthetic-r6"])
      expect(String(url) + (init.body ?? "")).not.toContain("sk-synthetic-r6")
    }
  })
})

describe("Storyboard safe restore transport", () => {
  afterEach(() => vi.unstubAllGlobals())
  const answering = (body: unknown) => vi.fn().mockImplementation(async () => new Response(JSON.stringify(body), { status: 200 }))
  const consent = {
    action: "restore" as const, inputReceipt: "c".repeat(64), sectionIds: [],
    pages: [{ pageId: "pg001", pageNumber: 7, exists: true, classification: "manual" as const, renderingVersion: 3, sourceVersion: 4, treeVersion: 0, activityVersion: 0, sectionIds: ["pg001_s1"], receipt: "a".repeat(64), contentReceipt: "b".repeat(64) }],
  }

  it("reads revert availability without and with the explicit page-local snapshot flag, sending no credentials", async () => {
    const fetch = answering({ generatedVersion: null, unavailable: "none" })
    vi.stubGlobal("fetch", fetch)
    await api.getStoryboardRevertStatus("book", "pg001")
    await api.getStoryboardRevertStatus("book", "pg001", true)
    expect(fetch.mock.calls.map(([url, init]) => [url, init?.method ?? "GET", init?.body])).toEqual([
      ["/api/books/book/pages/pg001/storyboard-revert", "GET", undefined],
      ["/api/books/book/pages/pg001/storyboard-revert?storyboardProtection=true", "GET", undefined],
    ])
    for (const [, init] of fetch.mock.calls) expect(init.headers).toEqual({})
  })

  it("keeps the old restore body for existing callers and adds only the optional consent", async () => {
    const fetch = answering({ node: "web-rendering", itemId: "pg001", version: 1 })
    vi.stubGlobal("fetch", fetch)
    await api.restoreVersion("book", "page-sectioning", "pg001", 1, 2)
    await api.restoreVersion("book", "web-rendering", "pg001", 1, 3, consent)
    expect(fetch.mock.calls.map(([url, init]) => [url, init.method, JSON.parse(init.body)])).toEqual([
      ["/api/books/book/versions/page-sectioning/pg001/restore", "POST", { version: 1, baseVersion: 2 }],
      ["/api/books/book/versions/web-rendering/pg001/restore", "POST", { version: 1, baseVersion: 3, storyboardConsent: consent }],
    ])
    expect(fetch.mock.calls[0][1].body).toBe(JSON.stringify({ version: 1, baseVersion: 2 }))
  })
})

describe("Storyboard source-text mirror transport", () => {
  afterEach(() => vi.unstubAllGlobals())
  const answering = () => vi.fn().mockImplementation(async () => new Response(JSON.stringify({}), { status: 200 }))
  const sectioning = { reasoning: "r", sections: [] }
  const command: StoryboardSaveInput = { sectioning, baseVersion: 4, renderingBaseVersion: 7, sourceTextMirror: true }

  it("sends the mirror command with source and both bases, never HTML, and keeps the ordinary body exact", async () => {
    const fetch = answering()
    vi.stubGlobal("fetch", fetch)
    await api.saveStoryboard("book", "pg001", command)
    const ordinary: StoryboardSaveInput = { rendering: { sections: [{ sectionIndex: 0, sectionType: "text_only", reasoning: "r", html: "<p>x</p>" }] }, sectioning, renderingInSync: true, baseVersion: 4, renderingBaseVersion: 7 }
    // Both bodies are valid requests under the shared server schema.
    expect([StoryboardSave.safeParse(command).success, StoryboardSave.safeParse(ordinary).success]).toEqual([true, true])
    expect(StoryboardSave.safeParse({ ...command, rendering: ordinary.rendering }).success).toBe(false)
    await api.saveStoryboard("book", "pg001", ordinary)
    expect(fetch.mock.calls.map(([url, init]) => [url, init.method])).toEqual([
      ["/api/books/book/pages/pg001/storyboard", "PUT"],
      ["/api/books/book/pages/pg001/storyboard", "PUT"],
    ])
    expect(fetch.mock.calls[0][1].body).toBe(JSON.stringify({ sectioning, baseVersion: 4, renderingBaseVersion: 7, sourceTextMirror: true }))
    expect(fetch.mock.calls[0][1].body).not.toContain("rendering\"")
    expect(fetch.mock.calls[1][1].body).toBe(JSON.stringify(ordinary))
  })
})

describe("Storyboard page Resume/Retry transport", () => {
  const manifest = {
    manifest: {
      id: "custom", displayName: "Custom", modalities: ["structured-text"], defaultModels: {},
      capabilities: { "structured-text": { strategies: ["json-mode"], recursiveSchemas: true, imageInput: false, temperature: true } },
      credentialFields: [
        { key: "apiKey", kind: "secret", label: { en: "k", "pt-BR": "k", es: "k", fr: "k", sq: "k", uk: "k" }, required: false, header: "X-Custom-API-Key", legacyHeaders: [], storageKey: "adt-studio-custom-api-key", legacyStorageKeys: [] },
      ],
    },
    configuredOnServer: false,
    fieldStatus: [{ key: "apiKey", configuredOnServer: false }],
  }
  const receipt = (c: string) => c.repeat(64)
  const page = (pageId: string, classification: "ai" | "manual", r: string) => ({ pageId, pageNumber: Number(pageId.slice(2)), exists: true, classification, renderingVersion: 3, sourceVersion: 2, treeVersion: 1, activityVersion: 0, sectionIds: [`${pageId}_sec001`], receipt: receipt(r), contentReceipt: receipt(String.fromCharCode(r.charCodeAt(0) + 1)) })
  const idle = {
    ok: true, restored: ["pg001"], fromStage: "storyboard", toStage: "storyboard",
    storyboardProtection: {
      targetLayout: "reflowable", layoutSwitch: false, inputReceipt: receipt("1"), configurationReceipt: receipt("2"), workCount: 0,
      pages: [page("pg001", "ai", "a")], workPageIds: [],
      workProjection: { work: [], manual: [], unknown: [], workCount: 0, replacementWork: { manual: [], unknown: [] } },
    },
  }
  let fetch: ReturnType<typeof vi.fn>
  const answer = (body: unknown, status = 200) => {
    fetch = vi.fn().mockImplementation(async (url: string) => new Response(JSON.stringify(String(url).endsWith("/providers") ? { providers: [manifest], defaults: {} } : body), { status: String(url).endsWith("/providers") ? 200 : status }))
    vi.stubGlobal("fetch", fetch)
  }
  const bookCalls = () => fetch.mock.calls.filter(([url]) => !String(url).endsWith("/providers"))
  const providerCalls = () => fetch.mock.calls.filter(([url]) => String(url).endsWith("/providers"))
  beforeEach(() => { vi.resetModules(); window.localStorage.setItem("adt-studio-custom-api-key", "sk-synthetic-retry") })
  afterEach(() => { window.localStorage.clear(); vi.unstubAllGlobals(); vi.resetModules() })

  it("plain active Resume posts exactly { pageIds }, discovers no credentials and returns exactly { ok: true }", async () => {
    answer({ ok: true })
    const { api: client } = await import("./client")
    await expect(client.resumePages("book", ["pg001"])).resolves.toEqual({ ok: true })
    expect(providerCalls()).toHaveLength(0)
    expect(bookCalls()).toHaveLength(1)
    const [url, init] = bookCalls()[0]
    expect([url, init.method, JSON.parse(init.body)]).toEqual(["/api/books/book/stages/resume-pages", "POST", { pageIds: ["pg001"] }])
    expect(new Headers(init.headers).get("X-Custom-API-Key")).toBeNull()
  })

  it("explicit Retry sends retry:true with the browser's own provider identity and returns the validated idle plan", async () => {
    answer(idle)
    const { api: client } = await import("./client")
    const signal = new AbortController().signal
    await expect(client.resumePages("book", ["pg001"], { retry: true, signal })).resolves.toEqual(idle)
    expect(providerCalls()).toHaveLength(1)
    const [, init] = bookCalls()[0]
    expect(JSON.parse(init.body)).toEqual({ pageIds: ["pg001"], retry: true })
    expect(init.signal).toBe(signal)
    expect(new Headers(init.headers).get("X-Custom-API-Key")).toBe("sk-synthetic-retry")
    expect(init.body).not.toContain("sk-synthetic-retry")
  })

  it("explicit Retry carries the original stage consent unchanged", async () => {
    answer(idle)
    const { api: client } = await import("./client")
    const storyboardConsent = { action: "stage" as const, inputReceipt: receipt("1"), configurationReceipt: receipt("2"), pages: [page("pg001", "manual", "c")], sectionIds: [] }
    await client.resumePages("book", ["pg001"], { retry: true, storyboardConsent })
    expect(JSON.parse(bookCalls()[0][1].body)).toEqual({ pageIds: ["pg001"], retry: true, storyboardConsent })
  })

  it("refuses consent without retry, or a non-stage consent, before any request", async () => {
    answer(idle)
    const { api: client, ApiError: Err } = await import("./client")
    const storyboardConsent = { action: "stage" as const, inputReceipt: receipt("1"), pages: [], sectionIds: [] }
    await expect(client.resumePages("book", ["pg001"], { storyboardConsent })).rejects.toBeInstanceOf(Err)
    await expect(client.resumePages("book", ["pg001"], { retry: true, storyboardConsent: { ...storyboardConsent, action: "section" } })).rejects.toBeInstanceOf(Err)
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    ["the old idle wire without a protection snapshot", { ok: true, restored: ["pg001"], fromStage: "storyboard", toStage: "storyboard" }],
    ["an active reply with extra fields", { ok: true, restored: [] }],
    ["a malformed stage name", { ...idle, fromStage: "nope" }],
  ])("rejects %s through the translated client error", async (_name, body) => {
    answer(body)
    const { api: client, ApiError: Err } = await import("./client")
    const failure = await client.resumePages("book", ["pg001"], { retry: true }).catch(error => error)
    expect(failure).toBeInstanceOf(Err)
    expect(failure).toMatchObject({ message: "Could not retry the page.", status: 502, code: "bad-reply" })
  })

  it("maps a refusal through the shared request error, never the raw JSON body", async () => {
    answer({ error: "Pages can be retried once the current run ends" }, 409)
    const { api: client, ApiError: Err } = await import("./client")
    const failure = await client.resumePages("book", ["pg001"], { retry: true }).catch(error => error)
    expect(failure).toBeInstanceOf(Err)
    expect(failure.status).toBe(409)
    expect(failure.message).toBe("Pages can be retried once the current run ends")
    expect(failure.message).not.toContain("{")
  })
})
