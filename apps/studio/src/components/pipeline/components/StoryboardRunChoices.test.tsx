// @vitest-environment jsdom
import React from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import type { StoryboardProtectionSnapshot } from "@adt/types"
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
import { StoryboardRunChoices } from "./StoryboardRunChoices"
const page = (pageId: string, pageNumber: number, classification: "manual" | "unknown") => ({ pageId, pageNumber, classification, exists: true, renderingVersion: 1, sourceVersion: 1, treeVersion: 0, activityVersion: 0, sectionIds: [], receipt: "a".repeat(64), contentReceipt: "b".repeat(64) })
const snapshot = (): StoryboardProtectionSnapshot => ({ targetLayout: "fixed", layoutSwitch: false, inputReceipt: "c".repeat(64), configurationReceipt: "d".repeat(64), pages: [page("p1", 1, "manual"), page("p2", 2, "unknown")], workCount: 0 })
afterEach(cleanup)
it("shows protected groups with controlled, initially unticked choices and no implicit selection", () => {
  const onManual = vi.fn(), onLegacy = vi.fn()
  render(<StoryboardRunChoices snapshot={snapshot()} manual={false} legacy={false} onManual={onManual} onLegacy={onLegacy} />)
  const choices = screen.getAllByRole("checkbox") as HTMLInputElement[]
  expect(choices.every(choice => !choice.checked)).toBe(true)
  expect(screen.getByText("No pages will be regenerated with these choices.")).toBeTruthy()
  expect(onManual).not.toHaveBeenCalled(); expect(onLegacy).not.toHaveBeenCalled()
  fireEvent.click(screen.getByLabelText("Also regenerate pages edited manually"))
  expect(onManual).toHaveBeenCalledExactlyOnceWith(true)
  fireEvent.click(screen.getByLabelText("Also regenerate pages made before edits were tracked"))
  expect(onLegacy).toHaveBeenCalledExactlyOnceWith(true)
})
it("shows the approved layout disclosure and complete group counts without choices", () => {
  const onManual = vi.fn(), onLegacy = vi.fn()
  render(<StoryboardRunChoices snapshot={{ ...snapshot(), layoutSwitch: true }} manual={true} legacy={true} onManual={onManual} onLegacy={onLegacy} />)
  expect(screen.queryByRole("checkbox")).toBeNull()
  expect(screen.getByText(/Switching layout rebuilds every page/)).toBeTruthy()
  expect(screen.getByText("Translations, Easy Read and speech for page text will need to be generated again. Image captions are kept.")).toBeTruthy()
  expect(screen.getByText(/Pages edited manually: 1/)).toBeTruthy()
  expect(screen.getByText(/Pages made before edits were tracked: 1/)).toBeTruthy()
  expect(onManual).not.toHaveBeenCalled(); expect(onLegacy).not.toHaveBeenCalled()
})
it("shows zero work without a checkbox hint when no protected groups exist", () => {
  render(<StoryboardRunChoices snapshot={{ ...snapshot(), pages: [] }} manual={false} legacy={false} onManual={vi.fn()} onLegacy={vi.fn()} />)
  expect(screen.getByText("No pages will be regenerated with these choices.")).toBeTruthy()
  expect(screen.queryByText("Tick a box above to regenerate those pages.")).toBeNull()
})
