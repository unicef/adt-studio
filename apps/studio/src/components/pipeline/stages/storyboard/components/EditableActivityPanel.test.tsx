// @vitest-environment jsdom
import React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { EditableActivity } from "@adt/types"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

const mocks = vi.hoisted(() => ({
  save: vi.fn().mockResolvedValue({ version: 2 }),
}))

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useLingui: () => ({
    t(strings: TemplateStringsArray, ...values: unknown[]) {
      return strings.reduce(
        (result, part, index) => result + part + (index < values.length ? String(values[index]) : ""),
        "",
      )
    },
  }),
}))

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock("@/api/client", () => ({ BASE_URL: "", ApiError: class ApiError extends Error {} }))

vi.mock("@/hooks/use-api-key", () => ({
  useApiKey: () => ({
    apiKey: "",
    anthropicKey: "",
    googleKey: "",
    customBaseUrl: "",
    customApiKey: "",
    geminiKey: "",
  }),
  useBookStructuredTextAvailability: () => false,
}))

vi.mock("@/hooks/use-editable-activities", () => ({
  useSaveEditableActivities: () => ({
    mutateAsync: mocks.save,
    isPending: false,
  }),
  useGenerateActivityFeedback: () => ({
    mutate: vi.fn(),
    isPending: false,
  }),
}))

vi.mock("./ReplaceFromBookDialog", () => ({ ReplaceFromBookDialog: () => null }))
vi.mock("./style-editor/controls/ColorPicker", () => ({ ColorPicker: () => null }))
vi.mock("./style-editor/controls/Select", () => ({ Select: () => null }))

import { toast } from "sonner"
import { FloatingSaveProvider } from "@/components/pipeline/components/floating-save"
import { EditableActivityPanel } from "./EditableActivityPanel"

afterEach(() => {
  cleanup()
  mocks.save.mockClear()
  vi.mocked(toast.error).mockClear()
})

const activity: EditableActivity = {
  kind: "open-ended",
  sectionType: "activity_open_ended_answer",
  enabled: true,
  steps: [{ id: "step-1", prompt: { text: "Original question" }, multiline: true }],
}

describe("EditableActivityPanel", () => {
  it("registers draft edits with the shared unsaved-changes save system", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}><FloatingSaveProvider>
        <EditableActivityPanel
          open
          onClose={vi.fn()}
          bookLabel="book"
          pageId="page-1"
          sectionIndex={0}
          activity={activity}
          version={1}
          activities={{ "0": activity }}
          paletteAccent="#2563EB"
        />
      </FloatingSaveProvider></QueryClientProvider>,
    )

    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()

    fireEvent.change(screen.getByPlaceholderText("Title"), {
      target: { value: "Unsaved title" },
    })

    const sharedSave = await screen.findByRole("button", { name: "Save" })
    fireEvent.click(sharedSave)

    await waitFor(() => {
      expect(mocks.save).toHaveBeenCalledWith({
        activities: { "0": expect.objectContaining({ title: { text: "Unsaved title" } }) },
        baseVersion: 1,
      })
    })
  })

  it("reports a failed save in its toast only, not again in the save bar", async () => {
    mocks.save.mockRejectedValueOnce(new Error("Disk is full"))
    render(
      <QueryClientProvider client={new QueryClient()}><FloatingSaveProvider>
        <EditableActivityPanel
          open
          onClose={vi.fn()}
          bookLabel="book"
          pageId="page-1"
          sectionIndex={0}
          activity={activity}
          version={1}
          activities={{ "0": activity }}
          paletteAccent="#2563EB"
        />
      </FloatingSaveProvider></QueryClientProvider>,
    )
    fireEvent.change(screen.getByPlaceholderText("Title"), {
      target: { value: "Unsaved title" },
    })
    fireEvent.click(await screen.findByRole("button", { name: "Save" }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Disk is full"))
    // Let the bar's own rejection handler run before checking it stayed quiet.
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(/Save failed/)).toBeNull()
  })
})
