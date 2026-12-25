// @vitest-environment jsdom
import React, { type ComponentProps } from "react"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((out, text, i) => out + text + (values[i] ?? ""), "") }) }))
vi.mock("@/lib/section-constants", () => ({ getSectionTypeLabel: (value: string) => value, getSectionTypeDescription: () => "" }))
vi.mock("./SectionActionsDropdown", () => ({ SectionActionsDropdown: () => null }))
vi.mock("./ActivityAnswersEditor", () => ({ ActivityAnswersEditor: () => null }))
vi.mock("@/components/section-tree-editor/SectionTreeEditor", () => ({ SectionTreeEditor: () => null }))
import { SectionEditPanel } from "./SectionEditPanel"
afterEach(cleanup)
function props(): ComponentProps<typeof SectionEditPanel> {
  const noop = vi.fn()
  return { open: true, onClose: noop, section: { sectionId: "p1_sec001", sectionType: "text", pageNumber: 1, isPruned: false, nodes: [], backgroundColor: "white", textColor: "black" }, sectionIndex: 0, sectionCount: 1, bookLabel: "book", onChangeSectionType: noop, onToggleSectionPruned: noop, onSectionChange: noop, onLeafTextEdited: noop, onLeafDuplicated: noop, onLeafDeleted: noop, onStructuralChange: noop, onMergeSection: noop, onCloneSection: noop, onDeleteSection: noop, onRerender: noop, onAddImage: noop, onUpdateAnswer: noop, versionPickerNode: null, merging: false, cloning: false, deleting: false, saving: false, rerendering: false, dirty: false, renderingDirty: false, hasStructuredTextProvider: true }
}
it.each(["manual", "unknown"] as const)("SB-AC-6.1: uses the existing box and button as the only consent for %s pages", async classification => {
  const input = props(); render(<SectionEditPanel {...input} storyboardClassification={classification} />)
  fireEvent.click(screen.getByTitle("Re-render this section"))
  const text = classification === "manual" ? "This page has manual edits. Only this section will be replaced. The current version stays in history." : "This page may have manual edits. Only this section will be replaced. The current version stays in history."
  expect(screen.getByText(text)).toBeTruthy()
  // The same anchored box is now a non-modal Popover so it can avoid viewport clipping.
  // There is no second confirmation surface.
  expect(screen.getAllByRole("dialog")).toHaveLength(1)
  expect(screen.getByRole("dialog").contains(screen.getByText(text))).toBe(true)
  fireEvent.change(screen.getByPlaceholderText("Optional instructions for the LLM..."), { target: { value: "  keep the heading  " } })
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Re-render" })))
  expect(input.onRerender).toHaveBeenCalledExactlyOnceWith("keep the heading")
  expect(screen.queryByText(text)).toBeNull()
})
it("keeps the existing box cancellable while preparing and ignores a cancelled submission's late completion", async () => {
  let finish!: () => void
  const pending = new Promise<void>(resolve => { finish = resolve })
  const input = props()
  input.onRerender = vi.fn(() => pending)
  render(<SectionEditPanel {...input} storyboardClassification="manual" />)
  fireEvent.click(screen.getByTitle("Re-render this section"))
  fireEvent.click(screen.getByRole("button", { name: "Re-render" }))
  expect((screen.getByRole("button", { name: "Re-render" }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
  fireEvent.click(screen.getByTitle("Re-render this section"))
  await act(async () => finish())
  expect(screen.getByRole("textbox")).toBeTruthy()
  expect(input.onRerender).toHaveBeenCalledTimes(1)
})
it("SB-AC-5; SB-AC-6.1: keeps replacement disabled without a verified receipt and clears typed text across owners", () => {
  const input = props()
  const view = render(<SectionEditPanel {...input} rerenderBoxOpen replacementReady={false} />)
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "old page instruction" } })
  expect((screen.getByRole("button", { name: "Re-render" }) as HTMLButtonElement).disabled).toBe(true)
  view.rerender(<SectionEditPanel {...input} bookLabel="other" rerenderBoxOpen replacementReady={false} />)
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("")
  expect(input.onRerender).not.toHaveBeenCalled()
})
it.each(["custom", "fixed"])("SB-AC-6.9: does not enable unsupported %s replacement", kind => {
  const input = props()
  if (kind === "custom") input.section.sectionType = "activity_custom_quiz"
  render(<SectionEditPanel {...input} fixedLayout={kind === "fixed"} rerenderBoxOpen />)
  expect((screen.getByRole("button", { name: "Re-render" }) as HTMLButtonElement).disabled).toBe(true)
})

it("SB-AC-6.1: closing the editor hides its portaled replacement box without submitting", () => {
  const input = props()
  const view = render(<SectionEditPanel {...input} rerenderBoxOpen storyboardClassification="manual" />)
  expect(screen.getByRole("textbox")).toBeTruthy()
  view.rerender(<SectionEditPanel {...input} open={false} rerenderBoxOpen storyboardClassification="manual" />)
  expect(screen.queryByRole("textbox")).toBeNull()
  expect(input.onRerender).not.toHaveBeenCalled()
})
