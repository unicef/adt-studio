// @vitest-environment jsdom
import React, { useState, type ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { StoryboardConsent, StoryboardRevertStatus, StoryboardVersionEntry, type StoryboardClassification } from "@adt/types"

const translate = (strings: TemplateStringsArray, ...values: unknown[]) =>
  strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "")
const calls = vi.hoisted(() => ({ restore: vi.fn(), history: vi.fn(), status: vi.fn(), restored: vi.fn(), toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@lingui/core", () => ({ i18n: { _: (descriptor: { message: string }) => descriptor.message } }))
vi.mock("@lingui/core/macro", () => ({ msg: (s: TemplateStringsArray, ...v: unknown[]) => ({ message: translate(s, ...v) }) }))
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: ReactNode }) => <>{children}</>, useLingui: () => ({ t: translate, i18n: { locale: "en", _: (d: { message: string }) => d.message } }) }))
vi.mock("@/api/client", () => {
  class ApiError extends Error {
    constructor(message: string, readonly status: number, readonly code: string | null = null) { super(message) }
  }
  return { ApiError, api: { restoreVersion: calls.restore, getVersionHistory: calls.history, getStoryboardRevertStatus: calls.status } }
})
vi.mock("@/components/ui/sonner", () => ({ toast: calls.toast }))
vi.mock("./floating-save", () => ({ useFloatingSave: () => {}, PendingChip: ({ children }: { children: ReactNode }) => <>{children}</> }))
const { VersionPicker } = await import("./VersionPicker")
const { useVersionRestoreBusy, EditorBusyBoundary } = await import("./version-restore")
const { ApiError } = await import("@/api/client")

// Canonical shared-schema fixtures. A protection page is the selected version
// the server read for this page; availability is consistent with its history.
const receipt = (c: string) => c.repeat(64)
type Availability = Pick<StoryboardRevertStatus, "generatedVersion" | "unavailable">
const SAFE: Availability = { generatedVersion: 1, unavailable: null }
const NONE: Availability = { generatedVersion: null, unavailable: "none" }
const UNSAFE: Availability = { generatedVersion: null, unavailable: "unsafe" }
const protectedPage = (pageId: string, renderingVersion: number, classification: StoryboardClassification = "manual") => ({
  pageId, pageNumber: pageId === "pg001" ? 7 : 8, exists: true, classification, renderingVersion,
  sourceVersion: 4, treeVersion: 0, activityVersion: 0, sectionIds: [`${pageId}_s1`], receipt: receipt("a"), contentReceipt: receipt("b"),
})
const revertStatus = (availability: Availability, page?: ReturnType<typeof protectedPage>) => StoryboardRevertStatus.parse({
  ...availability,
  ...(page ? { protection: { targetLayout: "reflowable", layoutSwitch: false, inputReceipt: receipt("c"), configurationReceipt: receipt("d"), pages: [page], workCount: 0 } } : {}),
})
const history = (rows: [number, StoryboardClassification?][]) => ({
  versions: rows.map(([version, storyboardClassification]) => StoryboardVersionEntry.parse({ version, data: {}, ...(storyboardClassification ? { storyboardClassification } : {}) })),
})
/** v3 edited (current), v2 edited, v1 generated: the last generated version is v1. */
const EDITED_AFTER_GENERATED = history([[3, "manual"], [2, "manual"], [1, "ai"]])
const expectedConsent = (pageId: string, renderingVersion: number) => StoryboardConsent.parse({
  action: "restore", inputReceipt: receipt("c"), pages: [protectedPage(pageId, renderingVersion)], sectionIds: [],
})
/** The selected version the mounted owner currently shows (the server's view). */
let selected = 3
function serve(availability: Availability, rows = EDITED_AFTER_GENERATED) {
  calls.history.mockResolvedValue(rows)
  calls.status.mockImplementation(async (_book: string, pageId: string, flag?: boolean) =>
    flag ? revertStatus(availability, protectedPage(pageId, selected)) : revertStatus(availability))
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b })
  return { promise, resolve, reject }
}
const flagged = () => calls.status.mock.calls.filter(call => call[2] === true)

let client: QueryClient
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} })
  calls.restore.mockResolvedValue({ node: "web-rendering", itemId: "pg001", version: 1 })
  serve(SAFE)
})
afterEach(() => { cleanup(); client?.clear(); vi.unstubAllGlobals() })

function Owner({ book = "book", page = "pg001", current = 3, saving = false, initialDraft = "" }: { book?: string; page?: string; current?: number; saving?: boolean; initialDraft?: string }) {
  selected = current
  const { restoring, restoringRef, onRestoringChange } = useVersionRestoreBusy(`${book}:${page}`)
  const [draft, setDraft] = useState(initialDraft)
  return <EditorBusyBoundary busy={restoring}>
    <input aria-label="Draft" value={draft} onChange={event => { if (!restoringRef.current) setDraft(event.target.value) }} />
    <VersionPicker step="web-rendering" itemId={page} bookLabel={book} currentVersion={current}
      saving={saving || restoring} dirty={!!draft} onRestoringChange={onRestoringChange}
      onRestored={() => { calls.restored(); setDraft("") }} onDiscard={() => setDraft("")}
      renderPreview={() => null} />
  </EditorBusyBoundary>
}
const wrapper = ({ children }: { children: ReactNode }) => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}
async function openMenu(current = 3) {
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`^v\\s*${current}$`) }))
  await screen.findByText("Version history")
}
const revertAction = () => screen.findByRole("button", { name: "Revert to last generated version" })
async function openRevertDialog() {
  await openMenu()
  fireEvent.click(await revertAction())
  return screen.findByRole("dialog")
}
const row = (version: number) => screen.getByRole("button", { name: new RegExp(`^v\\s*${version}(?!\\d)`) })

it("labels versions only from the server classification: edited, generated, and none for unknown or merge-invalidated", async () => {
  serve(NONE, history([[5, "manual"], [4, "manual"], [3, "ai"], [2], [1, "merge-invalidated"]]))
  render(<Owner current={5} />, { wrapper })
  await openMenu(5)
  expect(row(4).textContent).toContain("edited")
  expect(row(3).textContent).toContain("generated")
  for (const version of [2, 1]) expect(row(version).textContent).not.toMatch(/edited|generated/)
})

it("safe revert opens the existing dialog with the server page number and posts the chosen target, base and page-local consent", async () => {
  render(<Owner />, { wrapper })
  const dialog = await openRevertDialog()
  expect(within(dialog).getByText("Revert manual edits on page 7?")).toBeTruthy()
  expect(within(dialog).getByText("This restores the last generated version of this page. Your edited version stays in history. Other pages keep their edits. This page can be regenerated again.")).toBeTruthy()
  expect(flagged()).toEqual([["book", "pg001", true]])
  expect(calls.restore).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole("button", { name: "Revert manual edits" }))
  await vi.waitFor(() => expect(calls.restored).toHaveBeenCalledTimes(1))
  expect(calls.restore).toHaveBeenCalledTimes(1)
  expect(calls.restore).toHaveBeenCalledWith("book", "web-rendering", "pg001", 1, 3, expectedConsent("pg001", 3))
  expect(StoryboardConsent.parse(calls.restore.mock.calls[0][5])).toEqual(calls.restore.mock.calls[0][5])
  expect(calls.toast.success).toHaveBeenCalledWith("Restored to v1")
})

it("cancel posts nothing", async () => {
  render(<Owner />, { wrapper })
  const dialog = await openRevertDialog()
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  expect(calls.restore).not.toHaveBeenCalled()
})

it("no earlier generated version hides the action with no replacement sentence", async () => {
  serve(NONE, history([[3, "manual"], [2], [1]]))
  render(<Owner />, { wrapper })
  await openMenu()
  await vi.waitFor(() => expect(calls.status).toHaveBeenCalledWith("book", "pg001"))
  expect(screen.queryByRole("button", { name: "Revert to last generated version" })).toBeNull()
  expect(screen.queryByText(/Earlier generated versions exist/)).toBeNull()
  expect(screen.queryByText(/No earlier AI-generated version/)).toBeNull()
})

it("unsafe generated history shows the action unavailable with the exact copy", async () => {
  serve(UNSAFE)
  render(<Owner />, { wrapper })
  await openMenu()
  const action = await revertAction() as HTMLButtonElement
  expect(action.disabled).toBe(true)
  expect(screen.getByText("Earlier generated versions exist, but none can be safely restored with this page’s current sections and layout.")).toBeTruthy()
  expect(screen.queryByText(/No earlier AI-generated version/)).toBeNull()
  fireEvent.click(action)
  expect(flagged()).toEqual([])
  expect(screen.queryByRole("dialog", { name: /Revert manual edits on page/ })).toBeNull()
})

it.each([
  ["safe", SAFE, EDITED_AFTER_GENERATED, 2],
  ["none (ordinary unknown row)", NONE, history([[3, "manual"], [2], [1]]), 2],
  ["unsafe (server decides the historical target)", UNSAFE, EDITED_AFTER_GENERATED, 1],
] as const)("a row restore with %s availability still posts the exact row with a fresh snapshot", async (_name, availability, rows, target) => {
  serve(availability, rows)
  render(<Owner />, { wrapper })
  await openMenu()
  fireEvent.click(row(target))
  await vi.waitFor(() => expect(calls.restored).toHaveBeenCalledTimes(1))
  expect(flagged()).toHaveLength(1)
  expect(calls.restore).toHaveBeenCalledWith("book", "web-rendering", "pg001", target, 3, expectedConsent("pg001", 3))
  expect(screen.queryByRole("dialog")).toBeNull()
})

it("a safe stale historical generated target is not rejected by the client", async () => {
  // Source/tree freshness differs from the target's era; only the server judges it.
  calls.status.mockImplementation(async (_book: string, pageId: string, flag?: boolean) =>
    revertStatus(SAFE, flag ? { ...protectedPage(pageId, 3), sourceVersion: 9, treeVersion: 5 } : undefined))
  render(<Owner />, { wrapper })
  const dialog = await openRevertDialog()
  fireEvent.click(within(dialog).getByRole("button", { name: "Revert manual edits" }))
  await vi.waitFor(() => expect(calls.restore).toHaveBeenCalledTimes(1))
  expect(calls.restore.mock.calls[0].slice(3, 5)).toEqual([1, 3])
  expect(calls.restore.mock.calls[0][5].pages[0]).toMatchObject({ sourceVersion: 9, treeVersion: 5 })
})

it("Go to latest and compare restore both obtain the snapshot and keep their chosen target", async () => {
  serve(NONE, history([[3], [2], [1]]))
  const view = render(<Owner current={2} />, { wrapper })
  await openMenu(2)
  fireEvent.click(screen.getByRole("button", { name: "Go to latest" }))
  await vi.waitFor(() => expect(calls.restored).toHaveBeenCalledTimes(1))
  expect(calls.restore).toHaveBeenLastCalledWith("book", "web-rendering", "pg001", 3, 2, expectedConsent("pg001", 2))
  view.rerender(<Owner current={3} />)
  await openMenu(3)
  fireEvent.click(screen.getByRole("button", { name: "Compare versions" }))
  fireEvent.click(await screen.findByRole("button", { name: "Use version 2" }))
  await vi.waitFor(() => expect(calls.restored).toHaveBeenCalledTimes(2))
  expect(calls.restore).toHaveBeenLastCalledWith("book", "web-rendering", "pg001", 2, 3, expectedConsent("pg001", 3))
  expect(flagged()).toHaveLength(2)
})

it("a dirty draft blocks row and revert restores before any snapshot or POST", async () => {
  render(<Owner initialDraft="Unsaved edit" />, { wrapper })
  await openMenu()
  fireEvent.click(await revertAction())
  await openMenu()
  fireEvent.click(row(1))
  expect(calls.toast.error).toHaveBeenCalledWith("Save or discard your edits first")
  expect(flagged()).toEqual([])
  expect(calls.restore).not.toHaveBeenCalled()
  expect((screen.getByLabelText("Draft") as HTMLInputElement).value).toBe("Unsaved edit")
})

it("a failed snapshot read posts nothing", async () => {
  calls.status.mockImplementation(async (_book: string, _page: string, flag?: boolean) => {
    if (flag) throw new Error("offline")
    return revertStatus(SAFE)
  })
  render(<Owner />, { wrapper })
  await openMenu()
  fireEvent.click(await revertAction())
  await vi.waitFor(() => expect(calls.toast.error).toHaveBeenCalledWith("Couldn't restore v1. Please try again."))
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(calls.restore).not.toHaveBeenCalled()
})

it("a snapshot for a different selected version posts nothing", async () => {
  calls.status.mockImplementation(async (_book: string, pageId: string, flag?: boolean) => revertStatus(SAFE, flag ? protectedPage(pageId, 4) : undefined))
  render(<Owner />, { wrapper })
  await openMenu()
  fireEvent.click(await revertAction())
  await vi.waitFor(() => expect(calls.toast.error).toHaveBeenCalledWith("Couldn't restore v1. Please try again."))
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(calls.restore).not.toHaveBeenCalled()
})

it.each([
  ["a version conflict", new ApiError("The saved content changed.", 409, "VERSION_CONFLICT"), "Couldn't restore v1. Please try again."],
  ["an unsafe restore", new ApiError("STORYBOARD_RESTORE_UNSAFE: The matching layout is unavailable.", 409), "This saved Storyboard version cannot be safely restored with this page’s current sections and layout."],
])("HTTP 409 for %s keeps the editor state and never acknowledges", async (_name, error, message) => {
  calls.restore.mockRejectedValue(error)
  render(<Owner />, { wrapper })
  const dialog = await openRevertDialog()
  fireEvent.click(within(dialog).getByRole("button", { name: "Revert manual edits" }))
  await vi.waitFor(() => expect(calls.toast.error).toHaveBeenCalledWith(message))
  expect(calls.restored).not.toHaveBeenCalled()
  const input = screen.getByLabelText("Draft") as HTMLInputElement
  expect(input.matches(":disabled")).toBe(false)
  fireEvent.change(input, { target: { value: "Still editable" } })
  expect(input.value).toBe("Still editable")
})

it.each([
  ["the selected version", { current: 4 }],
  ["the book", { book: "other" }],
  ["the page", { page: "pg002" }],
  ["saving", { saving: true }],
])("a change of %s while the snapshot is read posts nothing", async (_name, change) => {
  const pending = deferred<StoryboardRevertStatus>()
  calls.status.mockImplementation((_book: string, _page: string, flag?: boolean) => flag ? pending.promise : Promise.resolve(revertStatus(SAFE)))
  const view = render(<Owner />, { wrapper })
  await openMenu()
  fireEvent.click(await revertAction())
  view.rerender(<Owner {...change} />)
  await act(async () => pending.resolve(revertStatus(SAFE, protectedPage("pg001", 3))))
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(calls.restore).not.toHaveBeenCalled()
  expect(calls.toast.error).not.toHaveBeenCalled()
})

it.each([
  ["the selected version", { current: 4 }],
  ["the book", { book: "other" }],
  ["the page", { page: "pg002" }],
])("a change of %s during confirmation posts nothing", async (_name, change) => {
  const view = render(<Owner />, { wrapper })
  await openRevertDialog()
  view.rerender(<Owner {...change} />)
  const confirm = screen.queryByRole("button", { name: "Revert manual edits" })
  if (confirm) fireEvent.click(confirm)
  await act(async () => {})
  expect(calls.restore).not.toHaveBeenCalled()
  expect(calls.restored).not.toHaveBeenCalled()
})

it("a draft started during confirmation is kept and nothing is posted", async () => {
  render(<Owner />, { wrapper })
  const dialog = await openRevertDialog()
  fireEvent.change(screen.getByLabelText("Draft"), { target: { value: "New draft" } })
  fireEvent.click(within(dialog).getByRole("button", { name: "Revert manual edits" }))
  await act(async () => {})
  expect(calls.restore).not.toHaveBeenCalled()
  expect((screen.getByLabelText("Draft") as HTMLInputElement).value).toBe("New draft")
})

it("a late snapshot for an older selection never replaces a newer selected target", async () => {
  const older = deferred<StoryboardRevertStatus>(), newer = deferred<StoryboardRevertStatus>()
  const queue = [older, newer]
  calls.status.mockImplementation((_book: string, _page: string, flag?: boolean) => flag ? queue.shift()!.promise : Promise.resolve(revertStatus(SAFE)))
  const view = render(<Owner />, { wrapper })
  await openMenu()
  fireEvent.click(row(1))
  // Leaving and returning to the page abandons the older request.
  view.rerender(<Owner page="pg002" />)
  view.rerender(<Owner page="pg001" />)
  await openMenu()
  fireEvent.click(row(2))
  await act(async () => newer.resolve(revertStatus(SAFE, protectedPage("pg001", 3))))
  await vi.waitFor(() => expect(calls.restored).toHaveBeenCalledTimes(1))
  await act(async () => older.resolve(revertStatus(SAFE, protectedPage("pg001", 3))))
  expect(calls.restore).toHaveBeenCalledTimes(1)
  expect(calls.restore).toHaveBeenCalledWith("book", "web-rendering", "pg001", 2, 3, expectedConsent("pg001", 3))
})

it("a late availability response from an earlier open never overwrites the current menu", async () => {
  const late = deferred<StoryboardRevertStatus>()
  calls.status.mockReturnValueOnce(late.promise).mockResolvedValue(revertStatus(NONE))
  render(<Owner />, { wrapper })
  await openMenu()
  fireEvent.click(screen.getByRole("button", { name: /^v\s*3$/ }))
  await openMenu()
  await vi.waitFor(() => expect(calls.status).toHaveBeenCalledTimes(2))
  await act(async () => late.resolve(revertStatus(SAFE)))
  expect(screen.queryByRole("button", { name: "Revert to last generated version" })).toBeNull()
})

// A changed-and-restored value is still a newer editor lifetime.
it.each(["version", "draft"])("does not reuse a pending snapshot after %s A to B to A", async kind => {
  const pending = deferred<StoryboardRevertStatus>()
  calls.status.mockImplementation((_book: string, _page: string, flag?: boolean) => flag ? pending.promise : Promise.resolve(revertStatus(SAFE)))
  const view = render(<Owner />, { wrapper })
  await openMenu()
  fireEvent.click(await revertAction())
  if (kind === "version") {
    view.rerender(<Owner current={4} />)
    view.rerender(<Owner current={3} />)
  } else {
    fireEvent.change(screen.getByLabelText("Draft"), { target: { value: "Intervening draft" } })
    fireEvent.change(screen.getByLabelText("Draft"), { target: { value: "" } })
  }
  await act(async () => pending.resolve(revertStatus(SAFE, protectedPage("pg001", 3))))
  expect(screen.queryByRole("dialog", { name: /Revert manual edits on page/ })).toBeNull()
  expect(calls.restore).not.toHaveBeenCalled()
})

// The operation's own lock and its refresh to the target are not a newer lifetime.
it.each([
  ["moves only to the restored target", [1], true],
  ["changes to another version", [4], false],
  ["changes and returns (A to B to A)", [4, 3], false],
] as const)("a held accepted restore acknowledges only if the selection %s", async (_name, selections, acknowledged) => {
  const held = deferred<unknown>()
  calls.restore.mockReturnValue(held.promise)
  const view = render(<Owner />, { wrapper })
  const dialog = await openRevertDialog()
  fireEvent.click(within(dialog).getByRole("button", { name: "Revert manual edits" }))
  await vi.waitFor(() => expect(calls.restore).toHaveBeenCalledTimes(1))
  for (const current of selections) view.rerender(<Owner current={current} />)
  await act(async () => held.resolve({ node: "web-rendering", itemId: "pg001", version: 1 }))
  // The lock is released either way and the trigger returns.
  await screen.findByRole("button", { name: /^v\s*\d+$/ })
  expect(calls.restored).toHaveBeenCalledTimes(acknowledged ? 1 : 0)
  expect(calls.toast.success).toHaveBeenCalledTimes(acknowledged ? 1 : 0)
  expect((screen.getByLabelText("Draft") as HTMLInputElement).matches(":disabled")).toBe(false)
})

it("does not show an older restore refusal after the selected version changes", async () => {
  const held = deferred<unknown>()
  calls.restore.mockReturnValue(held.promise)
  const view = render(<Owner />, { wrapper })
  const dialog = await openRevertDialog()
  fireEvent.click(within(dialog).getByRole("button", { name: "Revert manual edits" }))
  await vi.waitFor(() => expect(calls.restore).toHaveBeenCalledTimes(1))
  view.rerender(<Owner current={4} />)
  await act(async () => held.reject(new ApiError("Original refusal", 409, "STORYBOARD_RESTORE_UNSAFE")))
  expect(calls.toast.error).not.toHaveBeenCalled()
  expect(calls.restored).not.toHaveBeenCalled()
  expect((screen.getByLabelText("Draft") as HTMLInputElement).matches(":disabled")).toBe(false)
})

it("does not show an older snapshot error on a newer selected version", async () => {
  const pending = deferred<StoryboardRevertStatus>()
  calls.status.mockImplementation((_book: string, _page: string, flag?: boolean) => flag ? pending.promise : Promise.resolve(revertStatus(SAFE)))
  const view = render(<Owner />, { wrapper })
  await openMenu()
  fireEvent.click(await revertAction())
  view.rerender(<Owner current={4} />)
  await act(async () => pending.reject(new Error("Older snapshot failed")))
  expect(calls.toast.error).not.toHaveBeenCalled()
  expect(calls.restore).not.toHaveBeenCalled()
})
