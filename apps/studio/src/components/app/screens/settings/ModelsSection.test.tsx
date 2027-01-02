// @vitest-environment jsdom
import React from "react"
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ProviderDescriptor } from "@adt/types"

const SAVED_LLM = "openai:gpt-5.3"
const SAVED_IMAGE = "openai:gpt-image-2"

const localized = (en: string) => ({ en, "pt-BR": en, es: en, fr: en, sq: en, uk: en })

function descriptor(
  id: string,
  modalities: ProviderDescriptor["manifest"]["modalities"],
): ProviderDescriptor {
  return {
    manifest: {
      id,
      displayName: id,
      modalities,
      credentialFields: [
        {
          key: "apiKey",
          kind: "secret",
          label: localized("API key"),
          required: true,
          header: `X-${id}-Key`,
          legacyHeaders: [],
          storageKey: `adt-studio-${id}-key`,
          legacyStorageKeys: [],
        },
      ],
      capabilities: Object.fromEntries(
        modalities.map((modality) => [
          modality,
          modality === "structured-text"
            ? { strategies: ["json-schema"], recursiveSchemas: true, imageInput: false, temperature: true }
            : modality === "image"
              ? { generate: true, edit: true, sizes: [], mimeTypes: [] }
              : { tools: true, streaming: true },
        ]),
      ) as ProviderDescriptor["manifest"]["capabilities"],
      defaultModels: {},
    },
    configuredOnServer: false,
    fieldStatus: [{ key: "apiKey", configuredOnServer: false }],
  }
}

const PROVIDERS = [
  descriptor("openai", ["structured-text", "agent", "image"]),
  descriptor("anthropic", ["structured-text", "agent"]),
]
PROVIDERS[0].manifest.capabilities["structured-text"]!.reasoningEfforts = [
  { models: "gpt-5.*", efforts: ["low", "medium", "high"], default: "medium" },
]

const G1 = ["default_model", "setup_assistant_model", "default_reasoning_effort", "default_image_generation_model", "default_speech_generation_model"] as const
/** The committed Settings choices every G1 read carries. */
const choices = () => ({
  revision: apiState.revision,
  fields: Object.fromEntries(G1.map((field) => [field, apiState.chosen.includes(field)
    ? { state: "user", value: null, changedAt: apiState.revision }
    : { state: "absent", changedAt: 0 }])),
  tasks: Object.fromEntries(["metadata", "page_sectioning", "glossary", "book_outline"].map((id) => [id, Object.fromEntries(
    ["model", "reasoning_effort"].map((key) => [key, apiState.taskChosen.includes(`tasks.${id}.${key}`)
      ? { state: "user", value: null, changedAt: apiState.revision }
      : { state: "absent", changedAt: 0 }]),
  )])),
  strategies: Object.fromEntries(Object.entries(apiState.strategyChosen).map(([name, paths]) => [name, Object.fromEntries(
    (["model", "reasoning_effort"] as const).map((key) => [key, key in paths
      ? { state: "user", value: paths[key], changedAt: apiState.revision }
      : { state: "absent", changedAt: 0 }]),
  )])),
})
class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null) { super(message) }
}
const updateDefaultModel = vi.fn(async (model: string, _expectedRevision: number) => {
  if (apiState.conflict) {
    // Another window committed a different default model first.
    apiState.defaultModel = "openai:gpt-5.4"
    apiState.revision = 4
    throw new ApiError("SETTINGS_CONFLICT", 409, "SETTINGS_CONFLICT")
  }
  return { model, choices: choices() }
})
const resetModelChoices = vi.fn(async (_fields: string[], _expectedRevision: number) => choices())
const taskModelsResponse = () => ({
  choices: choices(),
  unavailableStrategies: apiState.unavailable.map((name) => ({ name, ...choices().strategies[name] })),
  defaultModel: apiState.defaultModel,
  defaultReasoningEffort: null,
  tasks: [
    { id: "metadata", kind: "step", configKey: "metadata", step: "metadata", prompts: ["metadata_extraction"], model: null, reasoningEffort: apiState.metadataEffort, inheritsFrom: [] },
    { id: "page_sectioning", kind: "step", configKey: "page_sectioning", step: "page-sectioning", prompts: ["page_sectioning"], model: null, reasoningEffort: null, inheritsFrom: [] },
    { id: "glossary", kind: "step", configKey: "glossary", step: "glossary", prompts: ["glossary"], model: null, reasoningEffort: null, inheritsFrom: ["page_sectioning"] },
    { id: "book_outline", kind: "step", configKey: "book_outline", step: "book-outline", prompts: ["book_outline"], model: apiState.outlineModel, reasoningEffort: null, inheritsFrom: [] },
    { id: "render_strategies.llm", kind: "render-strategy", configKey: "llm", prompts: ["web_generation_html"], model: "openai:gpt-5.4", reasoningEffort: apiState.renderingEffort, inheritsFrom: [] },
  ],
})
const updateTaskModel = vi.fn(async (_id: string, _change: Record<string, unknown>, _expectedRevision: number) => {
  if (apiState.taskConflict) {
    // Another window committed another task's choice first.
    apiState.revision = 4
    apiState.outlineModel = "openai:gpt-5.4"
    throw new ApiError("SETTINGS_CONFLICT", 409, "SETTINGS_CONFLICT")
  }
  return taskModelsResponse()
})
const apiState: {
  defaultModel: string
  promptModels: string[]
  prompts: Array<{ name: string; variants: string[] }>
  renderingEffort: string | null
  metadataEffort: string | null
  revision: number
  chosen: string[]
  taskChosen: string[]
  conflict: boolean
  taskConflict: boolean
  outlineModel: string | null
  strategyChosen: Record<string, { model?: string | null; reasoning_effort?: string | null }>
  unavailable: string[]
} = { strategyChosen: {}, unavailable: [], outlineModel: null, defaultModel: SAVED_LLM, promptModels: [SAVED_LLM], prompts: [], renderingEffort: null, metadataEffort: null, revision: 3, chosen: [], taskChosen: [], conflict: false, taskConflict: false }

vi.mock("@lingui/core/macro", () => ({
  msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({
    id: strings.reduce((text, part, i) => text + part + String(values[i] ?? ""), ""),
  }),
}))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Plural: () => null,
  useLingui: () => ({
    i18n: { locale: "en", _: (descriptor: { id: string }) => descriptor.id },
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, i) => text + part + String(values[i] ?? ""), ""),
  }),
}))
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({
  getStepLabelI18n: (name: string) => name,
  getStageLabelI18n: (name: string) => name,
}))
vi.mock("@/components/ui/sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/hooks/use-discovered-models", () => ({
  useDiscoveredModelIds: () => ["anthropic:claude-from-discovery"],
}))
vi.mock("@/hooks/use-provider-credentials", () => ({
  useProviderCredentials: () => ({ providers: PROVIDERS, credentials: {}, defaults: {} }),
}))
vi.mock("@/api/client", () => ({
  apiErrorCode: (error: unknown) => (error instanceof ApiError ? error.code : null),
  api: {
    getDefaultModel: async () => ({ model: apiState.defaultModel, choices: choices() }),
    getSetupAssistantModel: async () => ({ model: null, defaultModel: apiState.defaultModel, choices: choices() }),
    getModelChoices: async () => choices(),
    resetModelChoices,
    listPromptModels: async () => ({ models: apiState.promptModels }),
    listPrompts: async () => ({ prompts: apiState.prompts }),
    getSpecializedModelDefaults: async () => ({
      imageGeneration: SAVED_IMAGE,
      speechGeneration: "gpt-4o-mini-tts",
      choices: choices(),
    }),
    updateDefaultModel,
    updateSpecializedModelDefaults: async (value: unknown) => value,
    getTaskModels: async () => taskModelsResponse(),
    updateTaskModel,
  },
}))

const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query")
const { FloatingSaveProvider } = await import("@/components/pipeline/components/floating-save")
const { ModelsSection } = await import("./ModelsSection")
const { useTaskModelDrafts } = await import("./taskModels/useTaskModelDrafts")

const byId = (id: string) => document.getElementById(id) as HTMLInputElement
const defaultLlmInput = () => byId("app-default-model")
const imageInput = () => byId("app-image-generation-model")
const saveButton = () => screen.getByRole("button", { name: "Save" })
const searchInput = () => screen.getByRole("searchbox", { name: "Search tasks, prompts or models" })

/**
 * Both settings queries have to land before typing — until they do, the drafts
 * still follow whatever the server last returned.
 */
async function renderLoaded() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <FloatingSaveProvider>
        <ModelsSection />
      </FloatingSaveProvider>
    </QueryClientProvider>,
  )
  await waitFor(() => expect(defaultLlmInput().value).toBe(SAVED_LLM))
  await waitFor(() => expect(imageInput().value).toBe(SAVED_IMAGE))
  await waitFor(() => expect(byId("task-model-metadata")).toBeTruthy())
}

beforeEach(() => {
  updateDefaultModel.mockClear()
  updateTaskModel.mockClear()
  resetModelChoices.mockClear()
  apiState.revision = 3
  apiState.chosen = []
  apiState.taskChosen = []
  apiState.conflict = false
  apiState.taskConflict = false
  apiState.outlineModel = null
  apiState.strategyChosen = {}
  apiState.unavailable = []
  apiState.defaultModel = SAVED_LLM
  apiState.promptModels = [SAVED_LLM]
  apiState.prompts = []
  apiState.renderingEffort = null
  apiState.metadataEffort = null
})

afterEach(cleanup)

describe("ModelsSection — provider-aware model defaults", () => {
  it("saves a qualified model id for a registered provider", async () => {
    await renderLoaded()

    fireEvent.change(defaultLlmInput(), { target: { value: "anthropic:claude-opus-4" } })
    await waitFor(() => expect(saveButton().hasAttribute("disabled")).toBe(false))
    fireEvent.click(saveButton())

    // The Save carries the revision the screen loaded.
    await waitFor(() =>
      expect(updateDefaultModel).toHaveBeenCalledWith("anthropic:claude-opus-4", 3),
    )
  })

  it("keeps the draft when the save conflicts with a change made elsewhere", async () => {
    apiState.conflict = true
    await renderLoaded()

    fireEvent.change(defaultLlmInput(), { target: { value: "anthropic:claude-opus-4" } })
    await waitFor(() => expect(saveButton().hasAttribute("disabled")).toBe(false))
    fireEvent.click(saveButton())

    await waitFor(() => expect(updateDefaultModel).toHaveBeenCalled())
    const { toast } = await import("@/components/ui/sonner")
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
      "These settings were changed in another window or app. Your changes are kept; review the current values and save again.",
    ))
    expect(defaultLlmInput().value).toBe("anthropic:claude-opus-4")
    // The committed value and revision are re-read beside the kept edit; saving
    // again sends the new revision and the same draft.
    apiState.conflict = false
    fireEvent.click(saveButton())
    await waitFor(() => expect(updateDefaultModel).toHaveBeenLastCalledWith("anthropic:claude-opus-4", 4))
  })

  it("offers the shipped default only for a field holding the user's choice", async () => {
    await renderLoaded()
    expect(screen.queryByRole("button", { name: "Use the shipped default for Default LLM" })).toBeNull()
    cleanup()

    apiState.chosen = ["default_model", "default_image_generation_model"]
    await renderLoaded()
    const reset = await screen.findByRole("button", { name: "Use the shipped default for Default LLM" })
    expect(screen.getByRole("button", { name: "Use the shipped default for Image generation and editing" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Use the shipped default for Speech generation" })).toBeNull()
    fireEvent.click(reset)
    // Only the chosen fields of the row are reset, with the loaded revision.
    await waitFor(() => expect(resetModelChoices).toHaveBeenCalledWith(["default_model"], 3))
  })

  it("blocks the save and explains when the provider is not registered", async () => {
    await renderLoaded()

    fireEvent.change(defaultLlmInput(), { target: { value: "mistral:large" } })

    await waitFor(() =>
      expect(
        screen.getByText(
          'Provider "mistral" is not registered. Add its API keys in Settings or choose another model.',
        ),
      ).toBeTruthy(),
    )
    expect(saveButton().hasAttribute("disabled")).toBe(true)
    expect(updateDefaultModel).not.toHaveBeenCalled()
  })

  it("blocks the save when the provider does not declare the modality", async () => {
    await renderLoaded()

    fireEvent.change(imageInput(), { target: { value: "anthropic:claude-opus-4" } })

    await waitFor(() =>
      expect(
        screen.getByText('Provider "anthropic" does not support image generation.'),
      ).toBeTruthy(),
    )
    expect(saveButton().hasAttribute("disabled")).toBe(true)
  })

  it("offers discovered models in the default LLM picker", async () => {
    await renderLoaded()

    fireEvent.focus(defaultLlmInput())
    fireEvent.change(defaultLlmInput(), { target: { value: "claude-from-discovery" } })

    await waitFor(() =>
      expect(screen.getAllByText(/claude-from-discovery/).length).toBeGreaterThan(0),
    )
  })
})

describe("ModelsSection — task choices (SPEC-0011 S, G2)", () => {
  it("keeps a task draft when its save conflicts, and saves it again with the new revision", async () => {
    apiState.taskConflict = true
    await renderLoaded()
    fireEvent.change(byId("task-model-metadata"), { target: { value: "anthropic:claude-opus-4" } })
    await waitFor(() => expect(saveButton().hasAttribute("disabled")).toBe(false))
    fireEvent.click(saveButton())

    await waitFor(() => expect(updateTaskModel).toHaveBeenCalledWith("metadata", { model: "anthropic:claude-opus-4" }, 3))
    const { toast } = await import("@/components/ui/sonner")
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
      "These settings were changed in another window or app. Your changes are kept; review the current values and save again.",
    ))
    // The refetch after the conflict shows the other window's change on a clean
    // task and does not replace the edit.
    await waitFor(() => expect(byId("task-model-book_outline").value).toBe("openai:gpt-5.4"))
    expect(byId("task-model-metadata").value).toBe("anthropic:claude-opus-4")
    apiState.taskConflict = false
    await waitFor(() => expect(saveButton().hasAttribute("disabled")).toBe(false))
    fireEvent.click(saveButton())
    await waitFor(() => expect(updateTaskModel).toHaveBeenLastCalledWith("metadata", { model: "anthropic:claude-opus-4" }, 4))
  })

  it("offers separate model and effort Resets only for the task paths holding the user's choice", async () => {
    await renderLoaded()
    expect(screen.queryByRole("button", { name: /^Use the shipped (model|reasoning effort) for/ })).toBeNull()
    cleanup()

    apiState.taskChosen = ["tasks.page_sectioning.model", "tasks.book_outline.reasoning_effort"]
    await renderLoaded()
    const modelResets = await screen.findAllByRole("button", { name: /^Use the shipped model for/ })
    const effortResets = screen.getAllByRole("button", { name: /^Use the shipped reasoning effort for/ })
    expect(modelResets).toHaveLength(1)
    expect(effortResets).toHaveLength(1)
    fireEvent.click(modelResets[0])
    // Only that path is reset, with the loaded revision; the other task's effort stays.
    await waitFor(() => expect(resetModelChoices).toHaveBeenCalledWith(["tasks.page_sectioning.model"], 3))
    fireEvent.click(effortResets[0])
    await waitFor(() => expect(resetModelChoices).toHaveBeenLastCalledWith(["tasks.book_outline.reasoning_effort"], 3))
  })

  it("resets a render strategy's model on its own, and lists unavailable strategy choices with a Reset per field", async () => {
    const { toast } = await import("@/components/ui/sonner")
    vi.mocked(toast.success).mockClear()
    apiState.strategyChosen = { llm: { model: "openai:gpt-5.4" }, activity_gone: { model: "openai:gpt-6-luna", reasoning_effort: null } }
    apiState.unavailable = ["activity_gone"]
    await renderLoaded()
    const modelResets = await screen.findAllByRole("button", { name: /^Use the shipped model for/ })
    expect(modelResets).toHaveLength(1)
    expect(screen.queryByRole("button", { name: /^Use the shipped reasoning effort for/ })).toBeNull()
    fireEvent.click(modelResets[0])
    await waitFor(() => expect(resetModelChoices).toHaveBeenCalledWith([{ strategy: "llm", field: "model" }], 3))

    expect(screen.getByText("Unavailable render strategies")).toBeTruthy()
    const unavailable = screen.getByText("activity_gone").closest("tr") as HTMLElement
    expect(unavailable.textContent).toContain("openai:gpt-6-luna")
    expect(unavailable.textContent).toContain("No own effort")
    expect(screen.getByRole("button", { name: "Remove the saved model for activity_gone" })).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Remove the saved reasoning effort for activity_gone" }))
    await waitFor(() => expect(resetModelChoices).toHaveBeenLastCalledWith([{ strategy: "activity_gone", field: "reasoning_effort" }], 3))

    // Nothing shipped comes back for an absent strategy: success and failure report a removal.
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Saved choice removed."))
    expect(vi.mocked(toast.success).mock.calls.filter(([message]) => message === "Shipped default restored.")).toHaveLength(1)
    resetModelChoices.mockRejectedValueOnce(new Error("offline"))
    fireEvent.click(screen.getByRole("button", { name: "Remove the saved model for activity_gone" }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Unable to remove the saved choice.", { description: "offline" }))
  })

  it("finds an unavailable strategy by name or saved model, counted like any other row", async () => {
    apiState.strategyChosen = { activity_gone: { model: "openai:gone-model" } }
    apiState.unavailable = ["activity_gone"]
    await renderLoaded()
    await screen.findByText("activity_gone")
    const search = screen.getByRole("searchbox", { name: "Search tasks, prompts or models" })
    const count = () => search.parentElement?.querySelector("[aria-live]")?.textContent?.replace(/\s+/g, " ")
    for (const query of ["activity_gone", "gone-model"]) {
      fireEvent.change(search, { target: { value: query } })
      // The default LLM, five tasks, this strategy and two specialized defaults.
      expect(count()).toBe("1 of 9")
      expect(screen.getByRole("button", { name: "Remove the saved model for activity_gone" })).toBeTruthy()
      expect(screen.queryByText(/No tasks, prompts or models match/)).toBeNull()
    }
    fireEvent.change(search, { target: { value: "no-such-row" } })
    expect(count()).toBe("0 of 9")
    expect(screen.getByText(/No tasks, prompts or models match/)).toBeTruthy()
    expect(screen.queryByText("Unavailable render strategies")).toBeNull()
  })
})

describe("ModelsSection — model per task", () => {
  it("saves a task override and clears another back to the default", async () => {
    await renderLoaded()
    expect(byId("task-model-metadata").placeholder).toBe(SAVED_LLM)
    expect(byId("task-model-render_strategies-llm").value).toBe("openai:gpt-5.4")

    fireEvent.change(byId("task-model-metadata"), { target: { value: "anthropic:claude-opus-4" } })
    fireEvent.click(screen.getByRole("button", { name: "Use the default LLM for Web Rendering" }))
    await waitFor(() => expect(saveButton().hasAttribute("disabled")).toBe(false))
    fireEvent.click(saveButton())

    await waitFor(() => expect(updateTaskModel).toHaveBeenCalledTimes(2))
    // Each task Save carries the revision the screen loaded (SPEC-0011 S, G2).
    expect(updateTaskModel).toHaveBeenNthCalledWith(1, "metadata", { model: "anthropic:claude-opus-4" }, 3)
    expect(updateTaskModel).toHaveBeenNthCalledWith(2, "render_strategies.llm", { model: null }, 3)
  })
})

describe("ModelsSection — reasoning effort", () => {
  const effortTrigger = (id: string) => document.getElementById(`${id}-effort`) as HTMLElement

  it("shows the inherited effort for the effective model", async () => {
    await renderLoaded()
    expect(effortTrigger("task-model-metadata").textContent).toContain("Default · Medium")
    expect(document.getElementById("app-default-reasoning-effort")?.textContent).toContain("Model default")
  })

  it("marks the effort as unsupported when the task model has no effort setting", async () => {
    await renderLoaded()
    fireEvent.change(byId("task-model-metadata"), { target: { value: "anthropic:claude-opus-4" } })
    await waitFor(() => expect(effortTrigger("task-model-metadata").textContent).toBe("Not supported"))
  })

  it("blocks saving an effort the task model does not support", async () => {
    apiState.renderingEffort = "xhigh"
    await renderLoaded()
    expect(screen.getByText("openai:gpt-5.4 does not support the Extra high effort. Choose another level.")).toBeTruthy()

    fireEvent.change(byId("task-model-metadata"), { target: { value: "anthropic:claude-opus-4" } })
    await waitFor(() => expect(saveButton().hasAttribute("disabled")).toBe(true))
  })

  it("saves a default LLM with no effort setting while a task has a saved effort", async () => {
    apiState.metadataEffort = "low"
    await renderLoaded()
    expect(effortTrigger("task-model-metadata").textContent).toBe("Low")

    fireEvent.change(defaultLlmInput(), { target: { value: "anthropic:claude-opus-4" } })
    await waitFor(() => expect(effortTrigger("task-model-metadata").textContent).toBe("Not supported"))
    expect(screen.queryByText(/does not support a reasoning effort setting/)).toBeNull()
    expect(saveButton().hasAttribute("disabled")).toBe(false)

    fireEvent.click(saveButton())
    await waitFor(() => expect(updateDefaultModel).toHaveBeenCalledWith("anthropic:claude-opus-4", 3))
    // The saved effort stays in the config: nothing is written for the task.
    expect(updateTaskModel).not.toHaveBeenCalled()
  })

  it("shows a saved effort again once the default LLM has an effort setting", async () => {
    apiState.metadataEffort = "low"
    await renderLoaded()
    fireEvent.change(defaultLlmInput(), { target: { value: "anthropic:claude-opus-4" } })
    await waitFor(() => expect(effortTrigger("task-model-metadata").textContent).toBe("Not supported"))

    fireEvent.change(defaultLlmInput(), { target: { value: SAVED_LLM } })
    await waitFor(() => expect(effortTrigger("task-model-metadata").textContent).toBe("Low"))
  })

  it("still blocks an effort set now on a model with no effort setting", () => {
    const data = {
      defaultModel: "anthropic:claude-opus-4",
      defaultReasoningEffort: null,
      tasks: [
        { id: "metadata", kind: "step" as const, configKey: "metadata", prompts: [], model: null, reasoningEffort: "low" as const, inheritsFrom: [] },
      ],
    }
    const state = { data, isLoading: false, isError: false, isSaving: false, save: () => {} }
    const client = new QueryClient()
    const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const { result } = renderHook(() => useTaskModelDrafts("", state), { wrapper })

    expect(result.current.effortOf("metadata")).toMatchObject({ draft: "low", notApplied: true, problem: null })
    expect(result.current.hasUnsupported).toBe(false)
    expect(result.current.changes).toEqual([])

    act(() => result.current.setEffort("metadata", "high"))
    expect(result.current.effortOf("metadata")).toMatchObject({ notApplied: false, problem: "unsupported-model" })
    expect(result.current.hasUnsupported).toBe(true)
  })
})

describe("ModelsSection — inherited models", () => {
  it("shows the model each task really inherits and where it comes from", async () => {
    await renderLoaded()
    expect(byId("task-model-book_outline").placeholder).toBe(SAVED_LLM)
    expect(byId("task-model-glossary").placeholder).toBe(SAVED_LLM)
    expect(screen.queryByText("Inherited from page-sectioning")).toBeNull()

    fireEvent.change(byId("task-model-page_sectioning"), { target: { value: "anthropic:claude-opus-4" } })
    await waitFor(() => expect(byId("task-model-glossary").placeholder).toBe("anthropic:claude-opus-4"))
    expect(screen.getByText("Inherited from page-sectioning")).toBeTruthy()
  })

  it("follows the default model when the outline has no model of its own", async () => {
    await renderLoaded()
    fireEvent.change(defaultLlmInput(), { target: { value: "anthropic:claude-opus-4" } })
    await waitFor(() => expect(byId("task-model-book_outline").placeholder).toBe("anthropic:claude-opus-4"))
  })
})

describe("ModelsSection — search", () => {
  it("filters rows by prompt name and by model", async () => {
    await renderLoaded()

    fireEvent.change(searchInput(), { target: { value: "web_generation" } })
    expect(byId("task-model-render_strategies-llm")).toBeTruthy()
    expect(byId("task-model-metadata")).toBeNull()
    expect(byId("app-default-model")).toBeNull()

    fireEvent.change(searchInput(), { target: { value: "gpt-5.4" } })
    expect(byId("task-model-render_strategies-llm")).toBeTruthy()
    expect(byId("task-model-metadata")).toBeNull()

    fireEvent.change(searchInput(), { target: { value: SAVED_LLM } })
    expect(byId("task-model-metadata")).toBeTruthy()
    expect(byId("app-default-model")).toBeTruthy()
  })

  it("shows an empty state that clears the search", async () => {
    await renderLoaded()

    fireEvent.change(searchInput(), { target: { value: "nothing-matches-this" } })
    expect(screen.getByText("No tasks, prompts or models match “nothing-matches-this”.")).toBeTruthy()

    fireEvent.click(screen.getAllByRole("button", { name: "Clear search" }).at(-1)!)
    expect(searchInput().value).toBe("")
    expect(byId("task-model-metadata")).toBeTruthy()
  })
})

describe("ModelsSection — tuned prompt warning", () => {
  const SOL = "openai:gpt-6.1-sol"
  const shippedSolPrompts = [
    { name: "web_generation_html", variants: ["web_generation_html__openai_gpt_6_1_sol"] },
  ]

  async function renderWithDefault(model: string) {
    apiState.defaultModel = model
    apiState.promptModels = []
    apiState.prompts = shippedSolPrompts
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <FloatingSaveProvider>
          <ModelsSection />
        </FloatingSaveProvider>
      </QueryClientProvider>,
    )
    await waitFor(() => expect(defaultLlmInput().value).toBe(model))
  }

  it("does not ask for new prompts when the model's variants ship in a model folder", async () => {
    await renderWithDefault(SOL)

    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByText("Generate global prompts")).toBeNull()
  })

  it("still asks for new prompts when the model has no tuned variants", async () => {
    await renderWithDefault("anthropic:claude-opus-4")

    expect(await screen.findByText("Generate global prompts")).toBeTruthy()
  })
})

describe("ModelsSection — speech model (i) tooltip", () => {
  beforeEach(() => {
    // An open tooltip positions itself with ResizeObserver, which jsdom lacks.
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver
  })

  const infoButton = () => screen.getByRole("button", { name: "More info" })
  const isOpen = () => infoButton().getAttribute("data-state") !== "closed"
  // A mouse click: Radix closes an open tooltip on pointer down, before the click.
  const mouseClick = () => {
    fireEvent.pointerDown(infoButton())
    fireEvent.click(infoButton())
  }

  it("opens and closes on mouse clicks", async () => {
    await renderLoaded()

    mouseClick()
    await waitFor(() => expect(isOpen()).toBe(true))
    mouseClick()
    await waitFor(() => expect(isOpen()).toBe(false))
  })

  it("toggles on a keyboard click, which has no pointer down", async () => {
    await renderLoaded()

    fireEvent.click(infoButton())
    await waitFor(() => expect(isOpen()).toBe(true))
    fireEvent.click(infoButton())
    await waitFor(() => expect(isOpen()).toBe(false))
  })
})

describe("ModelsSection — OpenAI task models under another provider's default", () => {
  const NOTE = "Tasks set to GPT-6.1 Sol use this model instead while it isn't an OpenAI model."

  it("explains the rule only while the default LLM is not an OpenAI model", async () => {
    await renderLoaded()
    expect(screen.queryByText(NOTE)).toBeNull()
    fireEvent.change(defaultLlmInput(), { target: { value: "anthropic:claude-opus-4" } })
    await waitFor(() => expect(screen.getByText(NOTE)).toBeTruthy())
  })

  it("shows a book on another provider's default following that default, not the global OpenAI pin", () => {
    const task = { kind: "step" as const, prompts: [], reasoningEffort: null, inheritsFrom: [] as string[] }
    const platform = {
      defaultModel: "openai:gpt-6-luna",
      defaultReasoningEffort: null,
      tasks: [
        { ...task, id: "page_sectioning", configKey: "page_sectioning", model: "openai:gpt-6.1-sol" },
        { ...task, id: "glossary", configKey: "glossary", model: null, inheritsFrom: ["page_sectioning"] },
        { ...task, id: "metadata", configKey: "metadata", model: "anthropic:claude-opus-4" },
      ],
    }
    const book = { ...platform, tasks: platform.tasks.map((entry) => ({ ...entry, model: null })) }
    const state = { data: book, inherited: platform, isLoading: false, isError: false, isSaving: false, save: () => {} }
    const client = new QueryClient()
    const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>

    const onClaude = renderHook(() => useTaskModelDrafts("anthropic:claude-sonnet-4-5", state), { wrapper }).result.current
    expect(onClaude.inheritedOf("page_sectioning").model).toBe("anthropic:claude-sonnet-4-5")
    expect(onClaude.inheritedOf("glossary").model).toBe("anthropic:claude-sonnet-4-5")
    expect(onClaude.inheritedOf("metadata").model).toBe("anthropic:claude-opus-4")

    const onOpenAi = renderHook(() => useTaskModelDrafts("", state), { wrapper }).result.current
    expect(onOpenAi.inheritedOf("page_sectioning").model).toBe("openai:gpt-6.1-sol")
  })

  it("keeps a global strategy model the user chose in Settings for a book on another provider's default", () => {
    const strategy = (configKey: string) => ({ id: `render_strategies.${configKey}`, kind: "render-strategy" as const, configKey, prompts: [], reasoningEffort: null, inheritsFrom: [] as string[], model: "openai:gpt-6.1-sol" })
    const platform = {
      defaultModel: "openai:gpt-6-luna",
      defaultReasoningEffort: null,
      tasks: [strategy("activity_chosen"), strategy("activity_shipped")],
    }
    const userSol = { model: { state: "user", value: "openai:gpt-6.1-sol", changedAt: 2 }, reasoning_effort: { state: "absent", changedAt: 0 } }
    const inherited = { ...platform, choices: { revision: 2, fields: choices().fields, strategies: { activity_chosen: userSol } } }
    const book = { ...platform, tasks: platform.tasks.map((entry) => ({ ...entry, model: null })) }
    const state = { data: book, inherited, isLoading: false, isError: false, isSaving: false, save: () => {} } as unknown as Parameters<typeof useTaskModelDrafts>[1]
    const client = new QueryClient()
    const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>

    const onClaude = renderHook(() => useTaskModelDrafts("anthropic:claude-sonnet-4-5", state), { wrapper }).result.current
    expect(onClaude.inheritedOf("render_strategies.activity_chosen").model).toBe("openai:gpt-6.1-sol")
    expect(onClaude.inheritedOf("render_strategies.activity_shipped").model).toBe("anthropic:claude-sonnet-4-5")
    expect(onClaude.unavailable).toEqual([])
    expect(onClaude.choicePathsOf(book.tasks[0])).toBeNull()
  })

  it("drops a global OpenAI pin's effort with the pin under another provider's default", () => {
    const capabilities = PROVIDERS[1].manifest.capabilities["structured-text"]!
    capabilities.reasoningEfforts = [{ models: "claude-.*", efforts: ["low", "medium", "high"], default: "low" }]
    try {
      const task = { kind: "step" as const, prompts: [], inheritsFrom: [] as string[] }
      const platform = {
        defaultModel: "openai:gpt-6-luna",
        defaultReasoningEffort: null,
        tasks: [
          { ...task, id: "page_sectioning", configKey: "page_sectioning", model: "openai:gpt-6.1-sol", reasoningEffort: "high" as const },
          { ...task, id: "metadata", configKey: "metadata", model: "anthropic:claude-opus-4", reasoningEffort: "high" as const },
        ],
      }
      const book = { ...platform, tasks: platform.tasks.map((entry) => ({ ...entry, model: null, reasoningEffort: null })) }
      const state = { data: book, inherited: platform, isLoading: false, isError: false, isSaving: false, save: () => {} }
      const client = new QueryClient()
      const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>

      const onClaude = renderHook(() => useTaskModelDrafts("anthropic:claude-sonnet-4-5", state), { wrapper }).result.current
      expect(onClaude.effortOf("page_sectioning").inherited).toBe("low")
      expect(onClaude.effortOf("metadata").inherited).toBe("high")
    } finally {
      delete capabilities.reasoningEfforts
    }
  })
})
