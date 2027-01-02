// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { StoryboardDraftsContext, useStoryboardDraft, useStoryboardDrafts } from "./storyboardDrafts"

function Choices({ patch }: { patch: Record<string, unknown> }) {
  useStoryboardDraft("choices", { patch, acknowledge: vi.fn() })
  return null
}
function SettingsTab({ dirty, config }: { dirty: boolean; config: Record<string, unknown> }) {
  useStoryboardDraft("settings", { dirty, draft: { config, prompts: [], templates: [] }, save: vi.fn(), acknowledge: vi.fn() })
  return null
}
function Window({ patch, dirty = false, closed = false }: { patch: Record<string, unknown>; dirty?: boolean; closed?: boolean }) {
  const { value, layout } = useStoryboardDrafts()
  return (
    <StoryboardDraftsContext.Provider value={value}>
      {!closed && <Choices patch={patch} />}
      <SettingsTab dirty={dirty} config={{ default_render_strategy: "ai", language: "pt" }} />
      <p>{JSON.stringify(layout) ?? "no change"}</p>
    </StoryboardDraftsContext.Provider>
  )
}
afterEach(cleanup)

it("tells the window the layout both tabs would save, the main choices last", () => {
  const { rerender } = render(<Window patch={{}} />)
  screen.getByText("no change")
  rerender(<Window patch={{ "style.guide": "x" }} dirty />)
  screen.getByText('{"default_render_strategy":"ai"}')
  rerender(<Window patch={{ default_render_strategy: "fixed" }} dirty />)
  screen.getByText('{"default_render_strategy":"fixed"}')
  rerender(<Window patch={{ default_render_strategy: "fixed" }} closed />)
  screen.getByText("no change")
})
