// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { SettingsDialogContext, type SettingsDialogApi } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"

const state = vi.hoisted(() => ({ config: {} as Record<string, unknown>, put: vi.fn(), save: async () => {} }))
vi.mock("@lingui/core/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).coreMacro)
vi.mock("@lingui/react/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).reactMacro)

const layouts = {
  story: { render_type: "llm", config: { prompt: "story", temperature: 0.3 } },
  overlay: { render_type: "llm", config: { prompt: "overlay", temperature: 0.7 } },
}
vi.mock("@/api/client", () => ({
  api: {
    getBookConfig: async () => ({ config: state.config }),
    getActiveConfig: async () => ({ merged: { default_render_strategy: "story", render_strategies: layouts, ...state.config } }),
    getTemplates: async () => ({ templates: [] }),
    updateBookConfigWithReceipt: async (...args: unknown[]) => ({ ...(await state.put(...args)), activeConfig: { merged: { default_render_strategy: "story", render_strategies: layouts, ...state.config } } }),
  },
}))
vi.mock("@/hooks/use-stage-settings-bar", () => ({ useStageSettingsBar: (bar: { save: () => Promise<void> }) => { state.save = bar.save; return { content: null, busy: false } } }))
vi.mock("./settings/StoryboardOptions", () => ({
  StoryboardOptions: (props: { temperature: string; onTemperatureChange: (value: string) => void }) => (
    <input aria-label="Creativity" value={props.temperature} onChange={(event) => props.onTemperatureChange(event.target.value)} />
  ),
}))
for (const [path, name] of [["./FontSettings", "FontSettings"], ["./TypographySettings", "TypographySettings"], ["./settings/LayoutTemplatesLevel", "LayoutTemplatesLevel"], ["./settings/ActivityPromptsLevel", "ActivityPromptsLevel"], ["./settings/PictureGenerationLevel", "PictureGenerationLevel"], ["@/components/app/screens/pipeline/settings/StepSettingsDialog/InstructionView", "InstructionView"]]) {
  vi.doMock(path, () => ({ [name]: () => null }))
}

const { SettingsDirtyTabsProvider } = await import("@/hooks/use-settings-dirty-tabs")
const { StoryboardSettings } = await import("./StoryboardSettings")

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const dialog = (unsavedLayout: string | null) => (
  <QueryClientProvider client={client}>
    <SettingsDirtyTabsProvider>
      <SettingsDialogContext.Provider value={{ unsavedLayout, hasChoices: true } as SettingsDialogApi}>
        <StoryboardSettings bookLabel="book" />
      </SettingsDialogContext.Provider>
    </SettingsDirtyTabsProvider>
  </QueryClientProvider>
)

beforeEach(() => {
  client.clear()
  state.config = {}
  state.put.mockReset().mockImplementation(async (_label: string, config: Record<string, unknown>) => ({ config }))
})
afterEach(cleanup)

const creativity = () => screen.getByLabelText("Creativity") as HTMLInputElement

it("shows and saves Creativity for the layout picked on Main choices, before that one is saved", async () => {
  const view = render(dialog(null))
  await waitFor(() => expect(creativity().value).toBe("0.3"))
  view.rerender(dialog("overlay"))
  await waitFor(() => expect(creativity().value).toBe("0.7"))
  fireEvent.change(creativity(), { target: { value: "1.1" } })
  await act(() => state.save())
  const saved = state.put.mock.calls[0][1].render_strategies
  expect(saved.overlay.config.temperature).toBe(1.1)
  expect(saved.story.config.temperature).toBe(0.3)
})

it("goes back to the saved layout's Creativity when the other pick is undone", async () => {
  const view = render(dialog("overlay"))
  await waitFor(() => expect(creativity().value).toBe("0.7"))
  view.rerender(dialog(null))
  await waitFor(() => expect(creativity().value).toBe("0.3"))
})
