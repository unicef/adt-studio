// @vitest-environment jsdom
import React from "react"
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { PromptModelsResponse } from "@adt/types"

/** The custom prompt models in Settings → Prompts (SPEC-0011 S): the real hook,
 * notice, dialog and screen controller over a small in-memory server. */

vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings[0] }) }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useLingui: () => ({
    i18n: { locale: "en", _: (descriptor: { id: string }) => descriptor.id },
    t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, i) => text + String(values[i - 1]) + part),
  }),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("@/components/ui/sonner", () => ({ toast }))

const h = vi.hoisted(() => {
  class ApiError extends Error {
    constructor(message: string, readonly status: number, readonly code: string | null = null, readonly details?: unknown) { super(message) }
  }
  const api = {
    listPromptModels: vi.fn(), updatePromptModels: vi.fn(), initializePromptModels: vi.fn(),
    listPrompts: vi.fn(), getPrompt: vi.fn(), updatePrompt: vi.fn(), resetPrompt: vi.fn(), getDefaultModel: vi.fn(),
  }
  return { ApiError, api }
})
const { ApiError, api } = h
vi.mock("@/api/client", () => ({
  api: h.api, ApiError: h.ApiError,
  apiErrorCode: (error: unknown) => (error instanceof h.ApiError ? error.code : null),
}))

const { PromptModelActionsDialog } = await import("./PromptModelActionsDialog")
const { PromptModelsNotice } = await import("./PromptModelsNotice")
const { usePromptModelRegistrations } = await import("./usePromptModelRegistrations")
const { useGlobalPrompts } = await import("@/components/app/screens/settings/globalPrompts")

const NEW = "ollama:new", OLD = "ollama:old"
let server: PromptModelsResponse
let calls: string[]
const healthy = (models: string[], revision = "r1"): PromptModelsResponse =>
  ({ models, registrationRevision: revision, registrationState: "user", complete: true, legacyChange: null, initialization: null })
const conflict = () => new ApiError("conflict", 409, "SETTINGS_CONFLICT", { registrations: server })

beforeEach(() => {
  server = healthy([OLD]); calls = []
  api.listPromptModels.mockImplementation(async () => structuredClone(server))
  api.updatePromptModels.mockImplementation(async (models: string[], revision: string, settle?: unknown) => {
    calls.push("register")
    if (revision !== server.registrationRevision) throw conflict()
    server = { ...server, models, registrationRevision: `${revision}+`, registrationState: "user", ...(settle ? { legacyChange: null } : {}) }
    return structuredClone(server)
  })
  api.initializePromptModels.mockImplementation(async () => { server = { ...server, registrationRevision: "r1", initialization: null }; return structuredClone(server) })
  api.listPrompts.mockImplementation(async () => ({ prompts: [{ name: "one", variants: [] }, { name: "two", variants: [] }] }))
  api.getPrompt.mockImplementation(async (name: string) => ({ name, content: `${name} text`, resolvedName: name }))
  api.updatePrompt.mockImplementation(async (name: string) => { calls.push(`create ${name}`); return { name, content: "" } })
  api.resetPrompt.mockImplementation(async (name: string) => { calls.push(`reset ${name}`); return { name, content: "" } })
  api.getDefaultModel.mockImplementation(async () => ({ model: "openai:gpt-6.1-sol" }))
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

function wrapper({ children }: { children: React.ReactNode }) {
  const [client] = React.useState(() => new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }))
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}
function Screen({ model = NEW }: { model?: string }) {
  const registrations = usePromptModelRegistrations()
  return (
    <>
      <PromptModelsNotice registrations={registrations} />
      <div data-testid="models">{registrations.data?.models.join(",") ?? "?"}</div>
      <PromptModelActionsDialog
        modelGroups={[{ provider: "ollama", models: ["new", "old"] }]}
        registrations={registrations}
        promptSummaries={[{ name: "one", variants: [] }, { name: "two", variants: [] }]}
        selectedModel={model}
        onModelSelected={() => {}}
      />
    </>
  )
}
async function openDialog(model?: string) {
  render(<Screen model={model} />, { wrapper })
  await waitFor(() => expect(screen.getByTestId("models").textContent).not.toBe("?"))
  fireEvent.click(screen.getByRole("button", { name: /Models/ }))
}
const createFiles = () => fireEvent.click(screen.getByRole("button", { name: /Create files/ }))
const lastError = () => toast.error.mock.calls.at(-1)!

describe("Create files", () => {
  it("registers the model first, with the loaded list and revision", async () => {
    await openDialog(); createFiles()
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(calls).toEqual(["register", "create one", "create two"])
    expect(api.updatePromptModels).toHaveBeenCalledWith([NEW, OLD], "r1")
  })

  it("a conflict creates nothing, keeps the dialog and its model, and shows the current list", async () => {
    await openDialog()
    server = healthy([OLD, "ollama:elsewhere"], "r2")
    createFiles()
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(lastError()[0]).toMatch(/changed in another window/)
    expect(calls).toEqual(["register"])
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toContain("new")
    await waitFor(() => expect(screen.getByTestId("models").textContent).toBe(`${OLD},ollama:elsewhere`))
    createFiles() // The user's own retry, on the list now shown.
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(server.models).toEqual(["ollama:elsewhere", NEW, OLD])
  })

  it("a failed file keeps the model listed and says so; a retry does not save the list again", async () => {
    await openDialog()
    api.updatePrompt.mockRejectedValueOnce(new Error("disk full"))
    createFiles()
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(lastError()).toEqual(["disk full", { description: expect.stringMatching(/ollama:new stays in the list/) }])
    await waitFor(() => expect(screen.getByTestId("models").textContent).toContain(NEW))
    createFiles()
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(api.updatePromptModels).toHaveBeenCalledTimes(1)
  })

  it("a save stopped by a history copy after the older list was recorded keeps the recovery steps on screen", async () => {
    await openDialog()
    api.updatePromptModels.mockRejectedValueOnce(new ApiError("not saved", 500, "SETTINGS_NOT_SAVED",
      { registrations: server, historyCopy: { file: "/books/history/1.json", folder: "/books/settings", revision: 1 } }))
    createFiles()
    await waitFor(() => expect(lastError()[0]).toMatch(/existing list is still used and was recorded/))
    const steps = screen.getByRole("alert").textContent
    expect(steps).toMatch(/back up the whole folder \/books\/settings\..*move every history file numbered 1 or higher/)
    expect(steps).not.toMatch(/nothing was changed/i)
    expect(calls).toEqual([])
    createFiles()
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByRole("alert", { hidden: true })).toBeNull())
  })

  it("without a usable set-up, offers it in the dialog and does not continue by itself", async () => {
    server = { ...healthy([OLD]), registrationRevision: null, initialization: { reason: "root-missing" } }
    await openDialog(); createFiles()
    await waitFor(() => expect(lastError()[0]).toMatch(/aren't set up/))
    expect(calls).toEqual([])
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
    expect(calls).toEqual([])
    createFiles()
    await waitFor(() => expect(calls).toEqual(["register", "create one", "create two"]))
  })

  it("sends nothing while the list could not be loaded", async () => {
    api.listPromptModels.mockRejectedValue(new ApiError("unreadable settings", 500, "SETTINGS_UNREADABLE"))
    render(<Screen />, { wrapper })
    expect((await screen.findByRole("alert")).textContent).toContain("unreadable settings")
    fireEvent.click(screen.getByRole("button", { name: /Models/, hidden: true })); createFiles()
    await waitFor(() => expect(lastError()[0]).toMatch(/hasn't loaded/))
    expect(calls).toEqual([])
  })
})

describe("the notice", () => {
  const show = async () => { render(<Screen />, { wrapper }); await waitFor(() => expect(screen.getByTestId("models").textContent).not.toBe("?")) }

  it("is absent while all is well", async () => {
    await show()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.queryByRole("status")).toBeNull()
  })

  it.each([
    ["Keep current list", [OLD], "keep-current"],
    ["Use the other list", ["ollama:other"], "use-other"],
  ])("%s names the file that was shown", async (button, models, legacyAction) => {
    server = { ...server, legacyChange: { status: "changed", sha256: "a".repeat(64), models: ["ollama:other"] } }
    await show()
    expect(screen.getByRole("status").textContent).toContain("ollama:other")
    fireEvent.click(screen.getByRole("button", { name: button }))
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull())
    expect(api.updatePromptModels).toHaveBeenCalledWith(models, "r1", { settleLegacy: "a".repeat(64), legacyAction })
  })

  it("offers only what can work for an unusable changed file", async () => {
    server = { ...server, legacyChange: { status: "malformed", sha256: "a".repeat(64) } }
    await show()
    expect(screen.getByRole("button", { name: "Keep current list" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Use the other list" })).toBeNull()
    cleanup()
    server = { ...server, legacyChange: { status: "unreadable" } }
    await show()
    expect(screen.getByRole("status").textContent).toMatch(/can't be read/)
    expect(screen.queryByRole("button", { name: "Keep current list" })).toBeNull()
  })

  it("shows a failed set-up once, names the damaged record, and reports a Retry that did not help", async () => {
    server = { ...server, registrationRevision: null, initialization: { reason: "root-damaged", file: "/books/x.json" } }
    await show()
    expect(screen.getByRole("alert").textContent).toContain("/books/x.json")
    api.initializePromptModels.mockRejectedValueOnce(new ApiError("no", 500, "SETTINGS_ROOT_UNAVAILABLE"))
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    await waitFor(() => expect(lastError()[0]).toMatch(/failed again/))
    cleanup()
    server = { ...healthy([]), registrationState: "absent", complete: false, legacyChange: { status: "malformed", sha256: "a".repeat(64) }, initialization: { reason: "legacy-malformed" } }
    await show()
    expect(screen.getAllByRole("alert")).toHaveLength(1)
    expect(screen.queryByRole("status")).toBeNull()
  })
})

describe("the Settings → Prompts controller", () => {
  const controller = async () => {
    const { result } = renderHook(() => useGlobalPrompts(), { wrapper })
    await waitFor(() => expect(result.current.registrations.data).toBeTruthy())
    return result
  }
  const attempt = async (run: () => Promise<unknown>) => { await act(async () => { await run().catch(() => {}) }) }

  it("Create from template registers before it writes the prompt", async () => {
    const result = await controller()
    await attempt(() => result.current.createPromptFromTemplate("one", OLD, NEW))
    expect(calls).toEqual(["register", "create one"])
    server = { ...server, registrationRevision: "elsewhere" }; calls = []
    await attempt(() => result.current.createPromptFromTemplate("one", OLD, "ollama:third"))
    expect(calls).toEqual(["register"])
  })

  it("Delete checks the list, resets, then saves with the checked revision", async () => {
    const result = await controller()
    await attempt(() => result.current.deleteModel(OLD, ["one", "two"]))
    expect(calls).toEqual(["reset one", "reset two", "register"])
    expect(api.updatePromptModels).toHaveBeenCalledWith([], "r1")
    expect(toast.success).toHaveBeenCalled()
  })

  it.each([
    ["the list changed since it was shown", () => { server = healthy([OLD, NEW], "r2") }, /nothing was deleted/],
    ["the set-up is gone", () => { server = { ...server, registrationRevision: null, initialization: { reason: "root-missing" } } }, /nothing was deleted/],
    ["the list cannot be read", () => { api.listPromptModels.mockRejectedValue(new ApiError("no", 500, "SETTINGS_UNREADABLE")) }, /nothing was changed/],
  ])("Delete resets nothing when %s", async (_name, arrange, message) => {
    const result = await controller(); arrange()
    await attempt(() => result.current.deleteModel(OLD, ["one"]))
    expect(calls).toEqual([])
    expect(lastError()[0]).toMatch(message)
  })

  it("Delete of a model that is not listed needs no save", async () => {
    const result = await controller()
    server = healthy([], "r2")
    await attempt(() => result.current.deleteModel(OLD, ["one"]))
    expect(calls).toEqual(["reset one"])
  })

  it("a change during the resets is not forced through, and the result is told", async () => {
    const result = await controller()
    api.resetPrompt.mockImplementationOnce(async (name: string) => { calls.push(`reset ${name}`); server = healthy([OLD, NEW], "r2"); return { name, content: "" } })
    await attempt(() => result.current.deleteModel(OLD, ["one"]))
    expect(calls).toEqual(["reset one", "register"])
    expect(lastError()[0]).toMatch(/were reset: one\. ollama:old is still in the list/)
    expect(server.models).toEqual([OLD, NEW])
    await waitFor(() => expect(result.current.registrations.data?.registrationRevision).toBe("r2"))
    api.updatePromptModels.mockRejectedValueOnce(new ApiError("unknown", 500, "SETTINGS_OUTCOME_UNKNOWN"))
    await attempt(() => result.current.deleteModel(OLD, ["one"]))
    expect(lastError()[0]).toMatch(/isn't certain/)
    expect(lastError()[0]).not.toMatch(/still in the list/)
  })
})
