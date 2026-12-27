// @vitest-environment jsdom
import React from "react"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ProviderDescriptor, ProviderHealthResponse } from "@adt/types"

const localized = (en: string) => ({ en, "pt-BR": en, es: en, fr: en, sq: en, uk: en })

function descriptor(
  id: string,
  overrides: Partial<ProviderDescriptor["manifest"]> = {},
): ProviderDescriptor {
  const manifest = {
    id,
    displayName: id,
    modalities: ["structured-text" as const],
    credentialFields: [
      {
        key: "apiKey",
        kind: "secret" as const,
        label: localized("API key"),
        required: true,
        header: `X-${id}-Key`,
        legacyHeaders: [],
        storageKey: `adt-studio-${id}-key`,
        legacyStorageKeys: [],
      },
    ],
    capabilities: {
      "structured-text": {
        strategies: ["json-schema" as const],
        recursiveSchemas: true,
        imageInput: false,
        temperature: true,
      },
    },
    defaultModels: {},
    ...overrides,
  }
  return {
    manifest,
    configuredOnServer: false,
    fieldStatus: manifest.credentialFields.map((field) => ({
      key: field.key,
      configuredOnServer: false,
    })),
  }
}

const OLLAMA = descriptor("ollama", {
  displayName: "Ollama",
  credentialFields: [
    {
      key: "baseUrl",
      kind: "url",
      label: localized("Base URL"),
      required: false,
      header: "X-ADT-Provider-Ollama-Base-URL",
      legacyHeaders: [],
      storageKey: "adt-studio-ollama-base-url",
      legacyStorageKeys: [],
    },
  ],
})

let providers: ProviderDescriptor[] = []
let health: ProviderHealthResponse = { providerId: "openai", ok: true, code: "ok", modelCount: 3 }
let location: { hash: string; search: { auth?: "api-key" } } = { hash: "", search: {} }

vi.mock("@lingui/core/macro", () => ({
  // `select` keeps its `other` branch, which is the English text.
  select: (_value: string, branches: { other: string }) => branches.other,
  msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({
    id: strings.reduce((text, part, i) => text + part + String(values[i] ?? ""), ""),
  }),
}))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Plural: () => null,
  useLingui: () => ({
    i18n: { locale: "en", _: (descriptor: { id: string }) => descriptor.id },
    // Tagged template, or the descriptor form `t({ comment, message })`.
    t: (strings: TemplateStringsArray | { message: string }, ...values: unknown[]) =>
      "message" in strings
        ? strings.message
        : strings.reduce((text, part, i) => text + part + String(values[i] ?? ""), ""),
  }),
}))
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, search, params }: { children: React.ReactNode; to?: string; search?: { tab?: string }; params?: { label?: string; step?: string } }) => (
    <a data-to={to} data-tab={search?.tab} data-label={params?.label} data-step={params?.step}>{children}</a>
  ),
  useLocation: () => ({ hash: location.hash }),
  useSearch: () => location.search,
}))
const invalidateQueries = vi.fn()
const removeQueries = vi.fn()
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries, removeQueries }),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("@/components/ui/sonner", () => ({ toast }))
/** The providers whose saved key the post-save check reports as refused. */
let rejectedAfterSave: string[] = []
const recheckSavedKeys = vi.fn(async () => rejectedAfterSave)
vi.mock("@/hooks/use-provider-health", () => ({
  providerHealthKey: (providerId: string) => ["provider-health", providerId],
  recheckSavedKeys: (...args: unknown[]) => recheckSavedKeys(...(args as [])),
  useProviderHealth: (providerId: string, _draft: unknown, enabled: boolean) => ({
    data: enabled ? { ...health, providerId } : undefined,
    isFetching: false,
    refetch: vi.fn(),
  }),
}))
const cliLogin = {
  status: null as null | { providerId: string; state: string; url?: string; detail?: string },
  start: vi.fn(),
  cancel: vi.fn(),
  logout: vi.fn(),
  isStarting: false,
  isLoggingOut: false,
}
vi.mock("@/hooks/use-cli-login", () => ({ useCliLogin: () => cliLogin }))
vi.mock("@/hooks/use-provider-credentials", () => ({
  useProviderCredentials: () => ({
    providers,
    credentials,
    credentialValue: (providerId: string, fieldKey: string) =>
      credentials[providerId]?.[fieldKey] ?? "",
    ownCredentials,
    ownCredentialValue: (providerId: string, fieldKey: string) =>
      ownCredentials[providerId]?.[fieldKey] ?? "",
    setCredential,
    isLoading: false,
    error: null,
  }),
}))

const setCredential = vi.fn()
/** Effective values (shared fallbacks applied) and own stored values, per test. */
let credentials: Record<string, Record<string, string>> = {}
let ownCredentials: Record<string, Record<string, string>> = {}

const { ProvidersList } = await import("./ProvidersList")
const { ProviderCardGroups } = await import("./ProviderCardGroups")
const { useProviders } = await import("./useProviders")

/** The expanded card's own region, so collapsed siblings' controls stay out of reach. */
function panelFor(cardKey: string): HTMLElement {
  const toggle = document.querySelector<HTMLElement>(
    `[aria-controls="prov-panel-${cardKey}"][aria-expanded]`,
  )
  const panel = document.getElementById(`prov-panel-${cardKey}`)
  if (!toggle || !panel) throw new Error(`no card for ${cardKey}`)
  fireEvent.click(toggle)
  return panel
}

beforeEach(() => {
  providers = [descriptor("openai", { displayName: "OpenAI" }), OLLAMA]
})

afterEach(() => {
  cleanup()
  location = { hash: "", search: {} }
  setCredential.mockClear()
  invalidateQueries.mockClear()
  removeQueries.mockClear()
  recheckSavedKeys.mockClear()
  toast.success.mockClear()
  toast.error.mockClear()
  rejectedAfterSave = []
  health = { providerId: "openai", ok: true, code: "ok", modelCount: 3 }
  credentials = {}
  ownCredentials = {}
  cliLogin.status = null
  cliLogin.start.mockClear()
  cliLogin.logout.mockClear()
})

const CODEX: ProviderDescriptor = {
  ...descriptor("codex", {
    displayName: "OpenAI Codex",
    credentialFields: [
      {
        key: "apiKey",
        kind: "secret",
        label: localized("API key"),
        required: false,
        header: "X-ADT-Provider-Codex-Key",
        legacyHeaders: [],
        storageKey: "adt-studio-codex-key",
        legacyStorageKeys: [],
      },
    ],
  }),
  supportsCliLogin: true,
}

describe("ProvidersList — CLI sign-in", () => {
  beforeEach(() => {
    providers = [descriptor("openai", { displayName: "OpenAI" }), CODEX]
  })

  it("offers an in-app ChatGPT sign-in when the Codex CLI has no login", () => {
    health = { providerId: "codex", ok: false, code: "not-logged-in" }
    render(<ProvidersList />)
    const panel = panelFor("openai")

    const button = within(panel).getByRole("button", { name: /Sign in with ChatGPT/ })
    fireEvent.click(button)

    expect(cliLogin.start).toHaveBeenCalledTimes(1)
    // The terminal instructions are replaced by the button for a missing login.
    expect(within(panel).queryByText(/codex login/)).toBeNull()
  })

  it("shows the waiting state with a fallback link while the CLI waits for the browser", () => {
    health = { providerId: "codex", ok: false, code: "not-logged-in" }
    cliLogin.status = {
      providerId: "codex",
      state: "pending",
      url: "https://auth.openai.com/oauth/authorize?client_id=x",
    }
    render(<ProvidersList />)
    const panel = panelFor("openai")

    expect(within(panel).getByText(/Finish signing in with ChatGPT/)).toBeTruthy()
    const link = within(panel).getByRole("link", { name: /Use this link/ })
    expect(link.getAttribute("href")).toBe("https://auth.openai.com/oauth/authorize?client_id=x")
    expect(within(panel).queryByRole("button", { name: /Sign in with ChatGPT/ })).toBeNull()
  })

  it("offers to sign out once the CLI login is detected", () => {
    health = { providerId: "codex", ok: true, code: "local-login", detail: "ChatGPT account" }
    render(<ProvidersList />)
    const panel = panelFor("openai")

    fireEvent.click(within(panel).getByRole("button", { name: /Sign out/ }))

    expect(cliLogin.logout).toHaveBeenCalledTimes(1)
    expect(within(panel).queryByRole("button", { name: /Sign in with ChatGPT/ })).toBeNull()
  })

  it("warns that a server-side key outranks the sign-in", () => {
    health = { providerId: "codex", ok: true, code: "ok", detail: "API key" }
    providers = [
      descriptor("openai", { displayName: "OpenAI" }),
      { ...CODEX, fieldStatus: [{ key: "apiKey", configuredOnServer: true }] },
    ]
    render(<ProvidersList />)
    const panel = panelFor("openai")

    expect(within(panel).getByText(/server environment takes precedence/)).toBeTruthy()
    expect(within(panel).getByRole("button", { name: /Sign in with ChatGPT/ })).toBeTruthy()
    expect(within(panel).queryByRole("button", { name: /Sign out/ })).toBeNull()
  })
})

describe("ProvidersList — connect provider link", () => {
  beforeEach(() => {
    providers = [descriptor("openai", { displayName: "OpenAI" }), CODEX]
    health = { providerId: "codex", ok: false, code: "not-logged-in" }
  })

  it("opens the linked card on its API-key field when asked for api-key auth", async () => {
    location = { hash: "settings-provider-openai", search: { auth: "api-key" } }
    render(<ProvidersList />)

    const toggle = document.querySelector('[aria-controls="prov-panel-openai"][aria-expanded]')
    expect(toggle?.getAttribute("aria-expanded")).toBe("true")
    const panel = document.getElementById("prov-panel-openai")!
    const input = within(panel).getByLabelText("API key")
    expect(within(panel).queryByRole("button", { name: /Sign in with ChatGPT/ })).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(input))
  })

  it("keeps the CLI default for a plain anchor link", () => {
    location = { hash: "settings-provider-openai", search: {} }
    render(<ProvidersList />)

    const panel = document.getElementById("prov-panel-openai")!
    expect(within(panel).getByRole("button", { name: /Sign in with ChatGPT/ })).toBeTruthy()
    expect(within(panel).queryByLabelText("API key")).toBeNull()
  })
})

describe("ProvidersList — live manifests", () => {
  it("marks a card whose backend the server does not register", () => {
    render(<ProvidersList />)

    // Google has no descriptor in this fixture.
    expect(screen.getAllByText("Not available on this server").length).toBeGreaterThan(0)
  })

  it("renders the credential fields declared by the live manifest", async () => {
    render(<ProvidersList />)

    const panel = panelFor("ollama")
    await waitFor(() => expect(within(panel).getByLabelText("Base URL")).toBeTruthy())
  })

  it("saves a typed credential under the manifest field key", async () => {
    render(<ProvidersList />)

    const panel = panelFor("openai")
    const input = await waitFor(() => within(panel).getByLabelText("API key"))
    fireEvent.change(input, { target: { value: "sk-live" } })
    fireEvent.click(within(panel).getByRole("button", { name: "Save" }))

    expect(setCredential).toHaveBeenCalledWith("openai", "apiKey", "sk-live")
  })

  it("re-checks the provider's connection after a save", async () => {
    render(<ProvidersList />)

    const panel = panelFor("openai")
    const input = await waitFor(() => within(panel).getByLabelText("API key"))
    fireEvent.change(input, { target: { value: "sk-live" } })
    fireEvent.click(within(panel).getByRole("button", { name: "Save" }))

    expect(recheckSavedKeys).toHaveBeenCalledWith(expect.anything(), ["openai"])
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Provider credentials saved."))
  })

  it("shows the save as busy while it waits for the connection check", async () => {
    let finishCheck: (rejected: string[]) => void = () => {}
    recheckSavedKeys.mockImplementationOnce(() => new Promise((resolve) => { finishCheck = resolve }))
    render(<ProvidersList />)

    const panel = panelFor("openai")
    const input = await waitFor(() => within(panel).getByLabelText("API key"))
    fireEvent.change(input, { target: { value: "sk-live" } })
    fireEvent.click(within(panel).getByRole("button", { name: "Save" }))

    const busy = await waitFor(() => within(panel).getByRole("button", { name: "Checking the connection…" }))
    expect((busy as HTMLButtonElement).disabled).toBe(true)
    expect(busy.getAttribute("aria-busy")).toBe("true")
    await act(async () => finishCheck([]))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Provider credentials saved."))
    expect(within(panel).queryByRole("button", { name: "Checking the connection…" })).toBeNull()
  })

  it("reports a refused key after saving instead of a plain success", async () => {
    rejectedAfterSave = ["openai"]
    render(<ProvidersList />)

    const panel = panelFor("openai")
    const input = await waitFor(() => within(panel).getByLabelText("API key"))
    fireEvent.change(input, { target: { value: "sk-wrong" } })
    fireEvent.click(within(panel).getByRole("button", { name: "Save" }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error.mock.calls[0][0]).toContain("OpenAI rejected this API key")
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("shows a saved key the provider refused as rejected on its card, not as connected", () => {
    ownCredentials = { openai: { apiKey: "sk-wrong" } }
    credentials = { openai: { apiKey: "sk-wrong" } }
    health = { providerId: "openai", ok: false, code: "invalid-credential" }
    render(<ProvidersList />)

    const row = document.querySelector<HTMLElement>('[aria-controls="prov-panel-openai"][aria-expanded]')!
    expect(within(row).getByText("Credentials rejected")).toBeTruthy()
    expect(within(row).queryByText("Authenticated · API key")).toBeNull()
  })

  it("shows a saved key as authenticated once its check passes", () => {
    ownCredentials = { openai: { apiKey: "sk-good" } }
    credentials = { openai: { apiKey: "sk-good" } }
    render(<ProvidersList />)

    const row = document.querySelector<HTMLElement>('[aria-controls="prov-panel-openai"][aria-expanded]')!
    expect(within(row).getByText("Authenticated · API key")).toBeTruthy()
  })

  it("says a credential is missing without probing when nothing is saved", async () => {
    // No key in the browser, on the server or shared: no "Checking…" flash, e.g. right after Remove.
    render(<ProvidersList />)

    const panel = panelFor("openai")
    await waitFor(() => expect(within(panel).getByText("A required credential is missing.")).toBeTruthy())
    expect(within(panel).queryByText("Checking the connection…")).toBeNull()
  })

  it("re-checks the connection after a key is removed", async () => {
    // Settings the server holds may take over from the removed browser key.
    ownCredentials = { openai: { apiKey: "sk-wrong" } }
    credentials = { openai: { apiKey: "sk-wrong" } }
    render(<ProvidersList />)

    const panel = panelFor("openai")
    fireEvent.click(await waitFor(() => within(panel).getByRole("button", { name: "Remove" })))

    expect(setCredential).toHaveBeenCalledWith("openai", "apiKey", "")
    // The form's check of the removed values is dropped, not re-run with them.
    expect(removeQueries).toHaveBeenCalledWith({ queryKey: ["provider-health", "openai", "draft"] })
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["provider-health"] })
  })

  it("warns about a key of an unexpected shape but still lets it be saved", async () => {
    // The pattern is a hint: providers issue new key formats, and the live
    // check after saving is what says whether a key works.
    const openai = descriptor("openai", { displayName: "OpenAI" })
    openai.manifest.credentialFields[0] = {
      ...openai.manifest.credentialFields[0],
      placeholder: "sk-...",
      pattern: "^sk-(?!ant-)[A-Za-z0-9_-]+$",
    }
    providers = [openai, OLLAMA]
    render(<ProvidersList />)

    const panel = panelFor("openai")
    const input = await waitFor(() => within(panel).getByLabelText("API key"))
    fireEvent.change(input, { target: { value: "sk-ant-api03-abc" } })

    expect(
      within(panel).getByText("This doesn't look like an API key for OpenAI. OpenAI keys usually start with sk-..."),
    ).toBeTruthy()
    expect(within(panel).getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(false)

    fireEvent.change(input, { target: { value: "sk-proj-abc123" } })
    expect(within(panel).queryByText(/doesn't look like/)).toBeNull()
    expect(within(panel).getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(false)
  })

  it("doesn't warn about a saved key the user hasn't changed", async () => {
    // Only edited fields are validated: a key saved before the pattern existed
    // must not show a warning every time the card is opened.
    const openai = descriptor("openai", { displayName: "OpenAI" })
    openai.manifest.credentialFields[0] = {
      ...openai.manifest.credentialFields[0],
      placeholder: "sk-...",
      pattern: "^sk-(?!ant-)[A-Za-z0-9_-]+$",
    }
    providers = [openai, OLLAMA]
    credentials = { openai: { apiKey: "legacy-key" } }
    ownCredentials = { openai: { apiKey: "legacy-key" } }
    render(<ProvidersList />)

    const panel = panelFor("openai")
    const input = await waitFor(() => within(panel).getByLabelText("API key"))
    expect(within(panel).queryByText(/doesn't look like/)).toBeNull()

    fireEvent.change(input, { target: { value: "legacy-key-2" } })
    expect(within(panel).getByText(/doesn't look like an API key for OpenAI/)).toBeTruthy()
  })

  it("blocks the save when a url field fails client validation", async () => {
    render(<ProvidersList />)

    const panel = panelFor("ollama")
    const input = await waitFor(() => within(panel).getByLabelText("Base URL"))
    fireEvent.change(input, { target: { value: "not-a-url" } })

    expect(within(panel).getByText("Enter a valid HTTP or HTTPS URL.")).toBeTruthy()
    expect(within(panel).getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true)
  })

  it("shows the live health verdict for a probed backend", async () => {
    health = { providerId: "ollama", ok: false, code: "unreachable" }
    render(<ProvidersList />)

    const panel = panelFor("ollama")
    await waitFor(() =>
      expect(within(panel).getByText("The provider could not be reached.")).toBeTruthy(),
    )
  })

  it("tells a shared-key card whose key it is using and who else reads the source", async () => {
    const google = descriptor("google", { displayName: "Google" })
    const gemini = descriptor("gemini", {
      displayName: "Gemini Speech",
      modalities: ["tts"],
      capabilities: {
        tts: { formats: ["wav"], voices: [], languages: [], instructions: true, rateLimitMode: "fixed" },
      },
      credentialFields: [
        {
          ...descriptor("gemini").manifest.credentialFields[0],
          sharedWith: { providerId: "google", fieldKey: "apiKey" },
        },
      ],
    })
    providers = [google, gemini]
    ownCredentials = { google: { apiKey: "AIza-google" } }
    credentials = { google: { apiKey: "AIza-google" }, gemini: { apiKey: "AIza-google" } }
    render(<ProvidersList />)

    const geminiPanel = panelFor("gemini")
    await waitFor(() =>
      expect(
        within(geminiPanel).getByText(
          "Using the Google API key. Enter a key here only to use a different one.",
        ),
      ).toBeTruthy(),
    )
    // Nothing is stored for Gemini Speech itself, so there is nothing to remove.
    expect(within(geminiPanel).queryByRole("button", { name: "Remove" })).toBeNull()

    const googlePanel = panelFor("google")
    expect(
      within(googlePanel).getByText("Also used by Gemini Speech unless that provider has its own key."),
    ).toBeTruthy()
  })
})

describe("ProviderCardGroups — Assign models", () => {
  it("opens the global model defaults from Settings → AI providers", async () => {
    render(<ProvidersList />)
    const panel = panelFor("openai")
    const link = await waitFor(() => within(panel).getByText("Assign models").closest("a")!)
    expect(link.getAttribute("data-to")).toBe("/settings/models")
  })

  it("opens the book's Models tab from a book's API keys screen", async () => {
    function BookCards() {
      return <ProviderCardGroups store={useProviders()} openId="openai" onToggle={() => {}} bookLabel="demo-book" />
    }
    render(<BookCards />)
    const panel = document.getElementById("prov-panel-openai")!
    const link = await waitFor(() => within(panel).getByText("Assign models").closest("a")!)
    expect(link.getAttribute("data-to")).toBe("/books/$label/$step/settings")
    expect(link.getAttribute("data-label")).toBe("demo-book")
    expect(link.getAttribute("data-step")).toBe("book")
    expect(link.getAttribute("data-tab")).toBe("models")
  })
})
