// @vitest-environment jsdom
import React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"

const interpolate = (strings: TemplateStringsArray, ...values: unknown[]) => {
  let text = ""
  for (let index = 0; index < strings.length; index += 1) {
    text += strings[index]
    if (index < values.length) text += String(values[index])
  }
  return text
}

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: interpolate, i18n: { _: (d: { id?: string }) => d?.id ?? "" } }),
}))

// The guard is always mounted "blocked" here — the navigation machinery itself
// is not what these tests exercise.
const proceed = vi.fn()
const reset = vi.fn()
const blocker = vi.hoisted(() => ({ shouldBlockFn: null as null | ((args: unknown) => boolean) }))
vi.mock("@tanstack/react-router", () => ({
  useBlocker: (options: { shouldBlockFn: (args: unknown) => boolean }) => { blocker.shouldBlockFn = options.shouldBlockFn; return { status: "blocked", proceed, reset } },
}))

// The floating bar renders the same pending label and Save buttons as the
// dialog; stub it out so assertions can only match the dialog.
vi.mock("./FloatingSaveBar", () => ({ FloatingSaveBar: () => null }))

vi.mock("@/components/close-guard/CloseGuard", () => ({ useCloseIntent: () => {} }))
vi.mock("../pipeline-i18n", () => ({ getStageLabelI18n: (slug: string) => slug }))
vi.mock("../settings-tabs", () => ({
  getSettingsTabLabel: (_stage: string, tabKey: string) => tabKey,
}))

const { FloatingSaveProvider, useFloatingSave } = await import("./floating-save")
const { SettingsDirtyTabsProvider } = await import("@/hooks/use-settings-dirty-tabs")
const { UnsavedChangesGuard } = await import("./UnsavedChangesGuard")

/** A sectioning-style editor entry whose dirty flag the test drives. */
function Editor({ dirty }: { dirty: boolean }) {
  useFloatingSave({
    id: "sectioning:pg002",
    stage: "sectioning",
    resetStages: ["storyboard", "quizzes"],
    dirty,
    saving: false,
    label: <span>1 section edited</span>,
    labelKey: "edited:1",
    onSave: () => {},
    onSaveStay: async () => {},
    onDiscard: () => {},
  })
  return null
}

function mount(dirty: boolean) {
  const view = render(
    <FloatingSaveProvider>
      <SettingsDirtyTabsProvider>
        <Editor dirty={dirty} />
        <UnsavedChangesGuard />
      </SettingsDirtyTabsProvider>
    </FloatingSaveProvider>,
  )
  return view
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("UnsavedChangesGuard", () => {
  it("attributes the dialog to the stage that has pending edits", () => {
    mount(true)

    expect(screen.getByText("sectioning")).toBeTruthy()
    expect(screen.getByText("1 section edited")).toBeTruthy()
    expect(screen.getByRole("button", { name: /save & leave/i })).toBeTruthy()
    expect(screen.queryByText("Heads up")).toBeNull()
    expect(screen.getByText(/review the affected stages/i)).toBeTruthy()
    expect(screen.getByText("storyboard")).toBeTruthy()
    expect(screen.getByText("quizzes")).toBeTruthy()
  })

  it("keeps its content while a save clears the dirty entry mid-flight", async () => {
    // An editor persists, drops its dirty entry, and only then resolves — the
    // navigation resumes after that, so the dialog is briefly open with no
    // entries. It must not degrade into a generic, button-less "Heads up".
    const { rerender } = mount(true)

    await act(async () => {
      rerender(
        <FloatingSaveProvider>
          <SettingsDirtyTabsProvider>
            <Editor dirty={false} />
            <UnsavedChangesGuard />
          </SettingsDirtyTabsProvider>
        </FloatingSaveProvider>,
      )
    })

    expect(screen.queryByText("Heads up")).toBeNull()
    expect(screen.getByText("sectioning")).toBeTruthy()
    expect(screen.getByText("1 section edited")).toBeTruthy()
    expect(screen.getByRole("button", { name: /save & leave/i })).toBeTruthy()
  })

  it("freezes attribution and actions while a multi-entry save settles", async () => {
    function PendingEditor({
      id,
      stage,
      dirty,
      label,
      reruns,
    }: {
      id: string
      stage: "extract" | "sectioning"
      dirty: boolean
      label: string
      reruns?: boolean
    }) {
      useFloatingSave({
        id,
        stage,
        dirty,
        saving: false,
        label: <span>{label}</span>,
        labelKey: label,
        onSaveStay: async () => {},
        onSaveAndRerun: reruns ? () => {} : undefined,
      })
      return null
    }

    const content = (firstDirty: boolean) => (
      <FloatingSaveProvider>
        <SettingsDirtyTabsProvider>
          <PendingEditor
            id="extract-settings"
            stage="extract"
            dirty={firstDirty}
            label="Extract settings"
            reruns
          />
          <PendingEditor
            id="sectioning:pg002"
            stage="sectioning"
            dirty
            label="Sectioning edit"
          />
          <UnsavedChangesGuard />
        </SettingsDirtyTabsProvider>
      </FloatingSaveProvider>
    )

    const { rerender } = render(content(true))
    expect(screen.getByText("extract")).toBeTruthy()
    expect(screen.getByText("Extract settings")).toBeTruthy()
    expect(screen.getByText("Sectioning edit")).toBeTruthy()
    expect(screen.getByRole("button", { name: /save & re-run/i })).toBeTruthy()

    await act(async () => {
      rerender(content(false))
    })

    expect(screen.getByText("extract")).toBeTruthy()
    expect(screen.getByText("Extract settings")).toBeTruthy()
    expect(screen.getByText("Sectioning edit")).toBeTruthy()
    expect(screen.getByRole("button", { name: /save & re-run/i })).toBeTruthy()
    expect(screen.queryByRole("button", { name: /save & leave/i })).toBeNull()
  })

  it("offers Save & Re-run only for surfaces that actually queue a re-run", () => {
    function RerunEditor() {
      useFloatingSave({
        id: "settings:extract",
        stage: "extract",
        dirty: true,
        saving: false,
        onSaveStay: async () => {},
        onSaveAndRerun: async () => {},
      })
      return null
    }
    render(
      <FloatingSaveProvider>
        <SettingsDirtyTabsProvider>
          <RerunEditor />
          <UnsavedChangesGuard />
        </SettingsDirtyTabsProvider>
      </FloatingSaveProvider>,
    )

    expect(screen.getByRole("button", { name: /save & re-run/i })).toBeTruthy()
  })

  // #1206: same-page Storyboard owner links change only the stable sectionId.
  it("blocks a dirty same-page Storyboard owner change, and Discard clears the editor in place", () => {
    const discard = vi.fn()
    function OwnerEditor({ onDiscard }: { onDiscard?: () => void | boolean }) {
      useFloatingSave({ id: "storyboard", stage: "storyboard", dirty: true, saving: false, onSaveStay: async () => {}, onDiscard })
      return null
    }
    const view = render(<FloatingSaveProvider><SettingsDirtyTabsProvider><OwnerEditor onDiscard={discard} /><UnsavedChangesGuard /></SettingsDirtyTabsProvider></FloatingSaveProvider>)
    const at = (step: string, search: Record<string, unknown>) => ({ pathname: `/books/b/${step}/pg001`, params: { label: "b", step, pageId: "pg001" }, search })
    const blocks = (from: Record<string, unknown>, to: Record<string, unknown>, step = "storyboard") => blocker.shouldBlockFn!({ current: at(step, from), next: at(step, to), action: "PUSH" })
    expect(blocks({}, { sectionId: "pg001_sec002" }, "sectioning")).toBe(false)
    expect(blocks({ sectionId: "pg001_sec002" }, { sectionId: "pg001_sec002" })).toBe(false)
    expect(blocks({}, {})).toBe(false)
    expect(blocks({ sectionId: "pg001_sec002", comment: "c1" }, { sectionId: "pg001_sec002" })).toBe(true)
    expect(blocks({}, { sectionId: "pg001_sec002" })).toBe(true)
    view.rerender(<FloatingSaveProvider><SettingsDirtyTabsProvider><OwnerEditor onDiscard={discard} /><UnsavedChangesGuard /></SettingsDirtyTabsProvider></FloatingSaveProvider>)
    fireEvent.click(screen.getByRole("button", { name: /discard & leave/i }))
    expect(discard).toHaveBeenCalledTimes(1)
    expect(proceed).toHaveBeenCalledTimes(1)
    cleanup(); proceed.mockClear(); reset.mockClear()
    // A surface that refuses to discard now (a restore is running): stay, no proceed.
    const refused = () => <FloatingSaveProvider><SettingsDirtyTabsProvider><OwnerEditor onDiscard={() => false} /><UnsavedChangesGuard /></SettingsDirtyTabsProvider></FloatingSaveProvider>
    const refusedView = render(refused())
    expect(blocks({}, { sectionId: "pg001_sec002" })).toBe(true)
    refusedView.rerender(refused())
    fireEvent.click(screen.getByRole("button", { name: /discard & leave/i }))
    expect(proceed).not.toHaveBeenCalled()
    expect(reset).toHaveBeenCalledTimes(1)
    cleanup()
    // A surface that cannot discard in place offers no Discard for an owner change.
    const tree = () => <FloatingSaveProvider><SettingsDirtyTabsProvider><OwnerEditor /><UnsavedChangesGuard /></SettingsDirtyTabsProvider></FloatingSaveProvider>
    const second = render(tree())
    expect(blocks({}, { sectionId: "pg001_sec002" })).toBe(true)
    second.rerender(tree()) // the router re-renders the guard once it blocks
    expect(screen.queryByRole("button", { name: /discard & leave/i })).toBeNull()
    expect(screen.getByRole("button", { name: /stay/i })).toBeTruthy()
  })
})
