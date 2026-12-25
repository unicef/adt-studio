// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"

const state = vi.hoisted(() => ({
  blocked: false,
  proceed: vi.fn(),
  reset: vi.fn(),
}))
const interpolate = (strings: TemplateStringsArray, ...values: unknown[]) =>
  strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "")
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: interpolate, i18n: { _: (d: { id?: string }) => d?.id ?? "" } }),
}))
vi.mock("@tanstack/react-router", () => ({
  useBlocker: () => ({ status: state.blocked ? "blocked" : "idle", proceed: state.proceed, reset: state.reset }),
}))
vi.mock("@/components/close-guard/CloseGuard", () => ({ useCloseIntent: () => {} }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (slug: string) => slug }))
vi.mock("@/components/pipeline/settings-tabs", () => ({ getSettingsTabLabel: (_stage: string, tab: string) => tab }))

const { FloatingSaveProvider, markSaveFailureReported, reportedBySurface, useFloatingSave } =
  await import("@/components/pipeline/components/floating-save")
const { SettingsDirtyTabsProvider } = await import("@/hooks/use-settings-dirty-tabs")
const { UnsavedChangesGuard } = await import("@/components/pipeline/components/UnsavedChangesGuard")

type Entry = Parameters<typeof useFloatingSave>[0]

function Surface({ entry }: { entry: Entry }) {
  useFloatingSave(entry)
  return null
}

function tree(entries: Entry[]) {
  return (
    <FloatingSaveProvider>
      <SettingsDirtyTabsProvider>
        {entries.map((entry) => <Surface key={entry.id} entry={entry} />)}
        <UnsavedChangesGuard />
      </SettingsDirtyTabsProvider>
    </FloatingSaveProvider>
  )
}

const surface = (id: string, overrides: Partial<Entry> = {}): Entry => ({
  id,
  dirty: true,
  saving: false,
  stage: "storyboard",
  onSave: async () => {},
  onDiscard: () => {},
  ...overrides,
})

const failing = (message: string) => () => Promise.reject(new Error(message))
const button = (name: string, within_: HTMLElement = document.body) =>
  within(within_).getByRole("button", { name }) as HTMLButtonElement

beforeEach(() => {
  vi.clearAllMocks()
  state.blocked = false
})
afterEach(cleanup)

describe("the save bar's failure message", () => {
  it("shows a failed save when several surfaces are unsaved, and Discard clears it", async () => {
    const saved = vi.fn(async () => {})
    render(tree([
      surface("a", { onSave: failing("Disk is full") }),
      surface("b", { onSave: saved }),
    ]))
    fireEvent.click(await screen.findByRole("button", { name: "Save" }))

    expect((await screen.findByRole("alert")).textContent).toBe("Save failed: Disk is full")
    // One surface failing does not stop the others from saving.
    expect(saved).toHaveBeenCalledTimes(1)

    fireEvent.click(button("Discard"))
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
  })

  it("drops the message once nothing is unsaved", async () => {
    const entry = surface("a", { onSave: failing("Disk is full") })
    const view = render(tree([entry]))
    fireEvent.click(await screen.findByRole("button", { name: "Save" }))
    await screen.findByRole("alert")

    // The edits go away without a save or a Discard (for example a refetch
    // that matches the draft). Later edits must not inherit the old failure.
    view.rerender(tree([{ ...entry, dirty: false }]))
    view.rerender(tree([{ ...entry, dirty: true }]))

    await screen.findByRole("button", { name: "Save" })
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("adds no message when the surface already reported the failure", async () => {
    const save = vi.fn(() => reportedBySurface(failing("Version conflict")()))
    render(tree([surface("a", { onSave: save })]))
    fireEvent.click(await screen.findByRole("button", { name: "Save" }))

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    await Promise.resolve()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("with several surfaces, shows the failure no surface reported", async () => {
    render(tree([
      surface("a", { onSave: () => Promise.reject(markSaveFailureReported(new Error("Version conflict"))) }),
      surface("b", { onSave: failing("Disk is full") }),
    ]))
    fireEvent.click(await screen.findByRole("button", { name: "Save" }))

    expect((await screen.findByRole("alert")).textContent).toBe("Save failed: Disk is full")
  })
})

describe("the unsaved-changes dialog's failure message", () => {
  beforeEach(() => { state.blocked = true })

  it("shows a failure the surface already reported, because that report is behind the dialog", async () => {
    render(tree([
      surface("a", { onSaveStay: () => reportedBySurface(failing("Version conflict")()) }),
    ]))
    const dialog = await screen.findByRole("alertdialog")
    fireEvent.click(button("Save & leave", dialog))

    expect((await within(dialog).findByRole("alert")).textContent).toBe("Save failed: Version conflict")
    expect(state.proceed).not.toHaveBeenCalled()
  })

  it("clears the message on Discard & leave", async () => {
    render(tree([surface("a", { onSaveStay: failing("Disk is full") })]))
    const dialog = await screen.findByRole("alertdialog")
    fireEvent.click(button("Save & leave", dialog))
    await within(dialog).findByRole("alert")

    fireEvent.click(button("Discard & leave", dialog))
    expect(state.proceed).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
  })

  it("clears the message when the dialog is closed", async () => {
    render(tree([surface("a", { onSaveStay: failing("Disk is full") })]))
    const dialog = await screen.findByRole("alertdialog")
    fireEvent.click(button("Save & leave", dialog))
    await within(dialog).findByRole("alert")

    fireEvent.click(button("Stay", dialog))
    expect(state.reset).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
  })
})

describe("the save bar's primary button", () => {
  const isPrimary = (el: HTMLElement) => el.className.includes("bg-green-600")

  it("is Save & Re-run when the re-run is available", async () => {
    render(tree([surface("a", { onSaveAndRerun: () => {} })]))
    expect(isPrimary(await screen.findByRole("button", { name: "Save & Re-run" }))).toBe(true)
    expect(isPrimary(button("Save"))).toBe(false)
  })

  it("is Save when the re-run is disabled", async () => {
    render(tree([
      surface("a", { onSaveAndRerun: () => {}, rerunDisabledReason: "Run Extract first." }),
    ]))
    const rerun = await screen.findByRole("button", { name: "Save & Re-run" }) as HTMLButtonElement
    expect(rerun.disabled).toBe(true)
    expect(isPrimary(rerun)).toBe(false)
    expect(isPrimary(button("Save"))).toBe(true)
  })

  it("stays Save & Re-run when it is disabled and there is no plain Save", async () => {
    render(tree([
      surface("a", { onSave: undefined, onSaveAndRerun: () => {}, rerunDisabledReason: "Add an API key to re-run" }),
    ]))
    expect(isPrimary(await screen.findByRole("button", { name: "Save & Re-run" }))).toBe(true)
  })
})
