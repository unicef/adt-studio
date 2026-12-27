// @vitest-environment jsdom
import React from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
const state = vi.hoisted(() => ({ save: vi.fn(), queue: vi.fn(), navigate: vi.fn(), action: null as null | (() => Promise<void>) }))
vi.mock("@lingui/react/macro", () => ({ Trans: ({children}: {children: React.ReactNode}) => <>{children}</>, useLingui: () => ({ t: (s: TemplateStringsArray) => s.join("") }) }))
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => state.navigate }))
vi.mock("@/components/pipeline/components/floating-save", () => ({ useFloatingSave: (options: { onSaveAndRerun: () => Promise<void> }) => { state.action = options.onSaveAndRerun } }))
vi.mock("./use-settings-dirty-tabs", () => ({ useRegisterDirtyTabs: () => {} }))
vi.mock("./use-book-run", () => ({ useBookRun: () => ({ queueRun: state.queue, isRunning: false }) }))
vi.mock("./use-api-key", () => ({ useApiKey: () => ({ apiKey: "" }), useBookStructuredTextAvailability: () => true }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (stage: string) => stage }))
import { useStageSettingsBar } from "./use-stage-settings-bar"
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals() })
it("keeps actual Storyboard Settings Save-before-run outside current-protection minting", async () => {
  const fetch = vi.fn(); vi.stubGlobal("fetch", fetch)
  const order: string[] = []
  state.save.mockImplementation(async () => { order.push("save") })
  state.queue.mockImplementation(() => { order.push("run") })
  function Settings() {
    const bar = useStageSettingsBar({ stage: "storyboard", bookLabel: "book", dirty: true, dirtyTabs: [], saving: false, save: state.save })
    return <><button onClick={() => { void state.action?.() }}>Save & Re-run</button>{bar.content}</>
  }
  const client = new QueryClient()
  try {
    render(<QueryClientProvider client={client}><Settings /></QueryClientProvider>)
    fireEvent.click(screen.getByRole("button", { name: "Save & Re-run" }))
    await waitFor(() => expect(state.queue).toHaveBeenCalledTimes(1))
    expect(order).toEqual(["save", "run"])
    expect(fetch).not.toHaveBeenCalled()
    expect(state.queue).toHaveBeenCalledWith({ fromStage: "storyboard", toStage: "storyboard", apiKey: "" })
    expect(screen.queryByRole("dialog")).toBeNull()
  } finally { client.clear() }
})
