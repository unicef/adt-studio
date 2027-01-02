// @vitest-environment jsdom
import React from "react"
import { renderHook, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { describe, expect, it, vi } from "vitest"

/**
 * A book's Models table reads the global pins as written and applies its own
 * default LLM to them, so a book on an OpenAI default under a Claude global
 * default still shows the Sol pins that run.
 */

const task = { kind: "step" as const, prompts: [], reasoningEffort: null, inheritsFrom: [] as string[] }
const sectioning = { ...task, id: "page_sectioning", configKey: "page_sectioning" }
const asWritten = [{ ...sectioning, model: "openai:gpt-6.1-sol", reasoningEffort: "medium" as const }]
const absent = { state: "absent" as const, changedAt: 0 }
const platform: Record<string, unknown> = {
  defaultModel: "anthropic:claude-sonnet-4-5",
  defaultReasoningEffort: null,
  // What the global default lets run: the Sol pin is dropped under Claude.
  tasks: [{ ...sectioning, model: null, reasoningEffort: null }],
  configuredTasks: asWritten,
}
let bookConfig: Record<string, unknown> = {}
/** The global choices snapshot: a Sol pin the user chose in Settings (SPEC-0011 S, G2). */
const chosenSol = {
  revision: 2,
  fields: {},
  tasks: { page_sectioning: { model: { state: "user" as const, value: "openai:gpt-6.1-sol", changedAt: 2 }, reasoning_effort: absent } },
}

vi.mock("@lingui/core/macro", () => ({
  msg: (strings: TemplateStringsArray) => ({ id: strings[0] }),
}))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Plural: () => null,
  useLingui: () => ({
    i18n: { locale: "en", _: (descriptor: { id: string }) => descriptor.id },
    t: (strings: TemplateStringsArray) => strings[0],
  }),
}))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({
  getStepLabelI18n: (name: string) => name,
  getStageLabelI18n: (name: string) => name,
}))
vi.mock("@/api/client", () => ({
  api: {
    getTaskModels: async () => platform,
    getSpecializedModelDefaults: async () => ({ imageGeneration: "gpt-image-2", speechGeneration: "gpt-4o-mini-tts" }),
  },
}))
vi.mock("@/hooks/use-book-config", () => ({
  useBookConfig: () => ({ data: { config: bookConfig }, isLoading: false, isError: false }),
  useUpdateBookConfig: () => ({ mutateAsync: vi.fn() }),
}))
vi.mock("@/hooks/use-provider-credentials", () => ({ useProviderCredentials: () => ({ providers: [] }) }))
vi.mock("@/hooks/use-discovered-models", () => ({ useDiscoveredModelIds: () => [] }))
vi.mock("@/components/ui/sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const { useBookModelSettings } = await import("./useBookModelSettings")

function renderSettings(config: Record<string, unknown>) {
  bookConfig = config
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return renderHook(() => useBookModelSettings("book"), { wrapper })
}

describe("useBookModelSettings — inherited models", () => {
  it("shows the global Sol pin that runs for a book with its own OpenAI default", async () => {
    const { result } = renderSettings({ default_model: "openai:gpt-6-luna" })
    await waitFor(() => expect(result.current.tasks.tasks.length).toBeGreaterThan(0))
    expect(result.current.tasks.inheritedOf("page_sectioning")).toEqual({
      model: "openai:gpt-6.1-sol",
      source: { kind: "platform" },
    })
  })

  it("follows the default for a book on the global Claude default", async () => {
    const { result } = renderSettings({})
    await waitFor(() => expect(result.current.tasks.tasks.length).toBeGreaterThan(0))
    expect(result.current.tasks.inheritedOf("page_sectioning").model).toBe("anthropic:claude-sonnet-4-5")
  })

  it("keeps a Sol pin the user chose in Settings under the Claude default, as the pipeline runs it", async () => {
    platform.choices = chosenSol
    try {
      const { result } = renderSettings({})
      await waitFor(() => expect(result.current.tasks.tasks.length).toBeGreaterThan(0))
      expect(result.current.tasks.inheritedOf("page_sectioning")).toEqual({ model: "openai:gpt-6.1-sol", source: { kind: "platform" } })
      // A book's screen offers no Settings Reset: its task pins are the book's own.
      expect(result.current.tasks.choicePathsOf(result.current.tasks.tasks[0])).toBeNull()
    } finally {
      delete platform.choices
    }
  })
})
