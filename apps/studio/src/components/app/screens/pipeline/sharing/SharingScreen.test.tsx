// @vitest-environment jsdom
import { useState, type ReactNode } from "react"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { BookPublicationStatus, PublishProgressEvent, PublishStreamOptions } from "@/api/client"
import type { SharingTab } from "./sharingStage"

/* Every answer of the sharing service is made up here: nothing leaves this file. */
const api = vi.hoisted(() => ({
  getBookPublication: vi.fn(),
  publishBook: vi.fn(),
  publishBookVersion: vi.fn(),
  revokeBookPublication: vi.fn(),
  resumeBookPublication: vi.fn(),
  setBookPublicationExpiry: vi.fn(),
  setBookPublicationAccessCode: vi.fn(),
  setBookPublicationComments: vi.fn(),
  getCloudflareConnection: vi.fn(),
  getBook: vi.fn(),
  getPages: vi.fn(),
  getQuizzes: vi.fn(),
  getPublicationReaders: vi.fn(),
  getPublicationComments: vi.fn(),
  createPublicationComment: vi.fn(),
  resolvePublicationComment: vi.fn(),
  getPublishRun: vi.fn(),
  cancelPublishRun: vi.fn(),
  listPublishRuns: vi.fn(),
}))
const shown = vi.hoisted(() => ({ pages: [] as unknown[] }))
const MockApiError = vi.hoisted(
  () =>
    class extends Error {
      constructor(
        message: string,
        readonly status: number,
        readonly code: string | null = null,
      ) {
        super(message)
      }
    },
)
vi.mock("@/api/client", () => ({
  api,
  getBookCoverUrl: (label: string) => `/api/books/${label}/cover`,
  BASE_URL: "/api",
  ApiError: MockApiError,
  apiErrorCode: (error: unknown) => (error instanceof MockApiError ? error.code : null),
}))
vi.mock("@lingui/core/macro", async () => (await import("./linguiMock")).coreMacro)
vi.mock("@lingui/react/macro", async () => (await import("./linguiMock")).reactMacro)
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, params, className }: { children: ReactNode; to: string; params?: Record<string, string>; className?: string }) => (
    <a className={className} href={Object.entries(params ?? {}).reduce((path, [key, value]) => path.replace(`$${key}`, value), to)}>
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
}))
vi.mock("@/hooks/use-export-features", () => ({
  useAllProjectFeatures: () => ({ toggleable: { glossary: true, readAloud: true, quizzes: true, signLanguage: false }, present: {} }),
}))
vi.mock("@/components/app/lab/chrome", () => ({ useChromeRoot: () => ({}) }))
vi.mock("@/components/app/screens/pipeline/chrome/PipelineChrome", () => ({ TopBar: () => null }))
vi.mock("@/components/app/screens/pipeline/shared/usePipelineState", () => ({ usePipelineState: () => ({ pages: shown.pages }) }))
vi.mock("@/components/app/screens/pipeline/steps/shared/bookpage/BuiltPage", () => ({ BuiltPage: ({ page }: { page: { pageId: string } }) => <div data-testid="built-page">{page.pageId}</div> }))
vi.mock("@/components/app/screens/pipeline/steps/shared/pagebypage/useRoomy", () => ({ useRoomy: () => true }))
vi.mock("./comments/PagePins", () => ({ PagePins: () => null }))

const { SharingScreen } = await import("./SharingScreen")

const URL = "https://sharing.example.test/p/made-up-link"
const DAY = 86_400_000
const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString()

const none = (more: Partial<BookPublicationStatus> = {}): BookPublicationStatus => ({ connected: true, record: null, publication: null, url: null, worker_reachable: true, has_access_code: false, ...more })

interface Shared {
  code?: string | null
  gated?: boolean
  expires?: string | null
  revoked?: string | null
  comments?: boolean
  edited?: boolean
}
function shared({ code = "TEST42", gated = code !== null, expires = null, revoked = null, comments = true, edited = false }: Shared = {}, more: Partial<BookPublicationStatus> = {}): BookPublicationStatus {
  const dates = { created_at: "2026-07-20T10:00:00.000Z", expires_at: expires, revoked_at: revoked }
  return {
    connected: true,
    worker_reachable: true,
    url: URL,
    has_access_code: gated,
    content_revision: edited ? "r2" : "r1",
    record: {
      ...dates,
      access_code: code,
      has_access_code: gated,
      token: "made-up-link",
      base_url: "https://sharing.example.test",
      worker_url: "https://sharing.example.test",
      features: { comments },
      versions: [{ version: 2, published_at: "2026-08-01T09:30:00.000Z", page_count: 3, content_revision: "r1" }],
    },
    publication: { ...dates, token: "made-up-link", title: "Raven and the Sun", book_label: "raven", current_version: 2, comments },
    ...more,
  } as BookPublicationStatus
}

const page = (n: number, more: object = {}) => ({ pageId: `pg00${n}`, pageNumber: n, hasRendering: true, sectionCount: 1, prunedSections: [], sectionIds: [`pg00${n}_sec001`], sections: [{ sectionId: `pg00${n}_sec001` }], isDiscarded: false, ...more })
const comment = (id: string, n: number, more: object = {}) => ({
  id,
  token: "made-up-link",
  version: 2,
  page_section_id: `pg00${n}_sec001`,
  parent_id: null,
  session_id: `s-${id}`,
  author_name: `Reader ${id}`,
  author_color: "#0091ff",
  body: `words of ${id}`,
  anchor: null,
  resolved_at: null,
  edited_at: null,
  deleted_at: null,
  created_at: "2026-08-02T10:00:00.000Z",
  ...more,
})

function show(tab: SharingTab = "link") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  function Screen() {
    const [at, setAt] = useState(tab)
    return <SharingScreen label="raven" tab={at} onTab={setAt} />
  }
  return render(
    <QueryClientProvider client={client}>
      <Screen />
    </QueryClientProvider>,
  )
}
const button = (name: string | RegExp, within_: HTMLElement = document.body) => within(within_).getByRole("button", { name })
const at = (id: string) => screen.findByTestId(id)

/** Starts a share the test drives by hand. */
function stream(mock: typeof api.publishBook) {
  const run = { emit: (_event: PublishProgressEvent) => {} }
  mock.mockImplementation((_label: string, options: PublishStreamOptions) => {
    run.emit = (event) => act(() => options.onEvent(event))
    return new Promise<void>(() => {})
  })
  return run
}

beforeAll(() => {
  const Observer = class { observe() {} unobserve() {} disconnect() {} }
  vi.stubGlobal("ResizeObserver", Observer)
  vi.stubGlobal("IntersectionObserver", Observer)
  vi.stubGlobal("CSS", { escape: (value: string) => value })
  Element.prototype.scrollIntoView = () => {}
})
beforeEach(() => {
  api.getPublishRun.mockResolvedValue({ run: null })
  api.cancelPublishRun.mockResolvedValue({ cancelled: true })
  api.listPublishRuns.mockResolvedValue({ runs: [] })
  api.getBook.mockResolvedValue({ label: "raven", title: "Raven and the Sun" })
  api.getPages.mockResolvedValue([page(1), page(2)])
  api.getQuizzes.mockResolvedValue({ quizzes: null })
  api.getPublicationReaders.mockResolvedValue({ readers: [], total: 0 })
  api.getPublicationComments.mockResolvedValue({ comments: [] })
  api.getCloudflareConnection.mockResolvedValue({ connected: true, worker_version: "1", latest_version: "1", upgrade_available: false, worker_reachable: true })
  shown.pages = [page(1), page(2)]
  Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn(() => Promise.resolve()) }, configurable: true })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("before there is a link", () => {
  it("asks for an account first, and leads to Settings", async () => {
    api.getBookPublication.mockResolvedValue(none({ connected: false }))
    show()
    const panel = await at("sharing-not-connected")
    expect(within(panel).getByRole("link", { name: "Set up sharing" }).getAttribute("href")).toBe("/settings/publishing")
    expect(screen.getByTestId("sharing-reader-view").dataset.mode).toBe("waiting")
    expect(screen.queryByRole("tablist")).toBeNull()
  })

  it("shares with the answers on screen", async () => {
    api.getBookPublication.mockResolvedValue(none())
    stream(api.publishBook)
    show()
    await at("sharing-setup")
    expect(screen.getByTestId("sharing-reader-view").textContent).toContain("Access code")
    const code = (screen.getByTestId("sharing-code-input") as HTMLInputElement).value
    expect(code).toMatch(/^\S{4,12}$/)
    expect(screen.queryByRole("switch", { name: "Sign language" })).toBeNull()
    fireEvent.click(screen.getByRole("switch", { name: "Quizzes" }))
    fireEvent.click(screen.getByRole("radio", { name: "30 days" }))
    fireEvent.click(screen.getByTestId("sharing-start"))
    const [label, options] = api.publishBook.mock.calls[0]
    expect([label, options.accessCode, options.features.quizzes]).toEqual(["raven", code, false])
    expect(Math.round((Date.parse(options.expiresAt) - Date.now()) / DAY)).toBe(30)
  })

  it("draws the reader's view from the answers", async () => {
    api.getBookPublication.mockResolvedValue(none())
    show()
    await at("sharing-setup")
    fireEvent.click(screen.getByRole("radio", { name: "Anyone with the link" }))
    expect(screen.queryByTestId("sharing-code-input")).toBeNull()
    expect(screen.getByTestId("sharing-reader-view").textContent).toContain("The book opens straight away")
    fireEvent.click(screen.getByRole("switch", { name: "Let readers comment and see each other" }))
    expect(screen.getByTestId("sharing-reader-view").textContent).toContain("Type your name to start")
  })

  it("doesn't share with a code that is too short", async () => {
    api.getBookPublication.mockResolvedValue(none())
    show()
    await at("sharing-setup")
    fireEvent.change(screen.getByTestId("sharing-code-input"), { target: { value: "ab" } })
    expect(screen.getByTestId("sharing-code-input").getAttribute("aria-invalid")).toBe("true")
    expect((screen.getByTestId("sharing-start") as HTMLButtonElement).disabled).toBe(true)
  })

  it("says before starting that nothing is built", async () => {
    api.getBookPublication.mockResolvedValue(none())
    api.getPages.mockResolvedValue([page(1, { hasRendering: false })])
    show()
    const note = await at("sharing-nothing-yet")
    expect(within(note).getByRole("link", { name: "Open Storyboard" }).getAttribute("href")).toBe("/pipeline/raven")
    expect((screen.getByTestId("sharing-start") as HTMLButtonElement).disabled).toBe(true)
  })

  it("keeps the server's own words off the screen when the book can't be checked", async () => {
    api.getBookPublication.mockRejectedValue(new MockApiError("ECONNREFUSED 127.0.0.1", 500))
    show()
    const note = await at("sharing-check-failed")
    expect(document.body.textContent).not.toContain("ECONNREFUSED")
    api.getBookPublication.mockResolvedValue(none())
    fireEvent.click(button("Try again", note))
    await at("sharing-setup")
  })
})

describe("putting it online", () => {
  it("doesn't offer to share again when the link can't be read right after a share that worked", async () => {
    const run = await start()
    api.getBookPublication.mockRejectedValue(new Error("no answer"))
    run.emit({ type: "complete", publication: shared().publication!, version: { version: 2, page_manifest: [], created_at: "2026-08-01T09:30:00.000Z" }, url: URL } as PublishProgressEvent)
    const note = await at("sharing-check-failed")
    expect(screen.queryByTestId("sharing-setup")).toBeNull()
    api.getBookPublication.mockResolvedValue(shared())
    fireEvent.click(button("Try again", note))
    await at("sharing-live")
  })

  const start = async () => {
    api.getBookPublication.mockResolvedValue(none())
    const run = stream(api.publishBook)
    show()
    await at("sharing-setup")
    fireEvent.click(screen.getByTestId("sharing-start"))
    run.emit({ type: "step", id: "export", number: 1, label: "Export", status: "done" })
    run.emit({ type: "step", id: "upload", number: 3, label: "Upload", status: "running", done: 40, total: 100, unit: "files" })
    return run
  }

  it("says how far it is and which step it is on", async () => {
    await start()
    const panel = screen.getByTestId("sharing-run")
    expect(panel.querySelector("[aria-current=step]")?.textContent).toContain("Sending it to your Cloudflare account")
    expect(within(panel).getByRole("progressbar").getAttribute("aria-valuetext")).toContain("40 of 100")
  })

  it("asks before it stops, then hands the same answers back", async () => {
    await start()
    fireEvent.click(button("Stop"))
    expect(api.cancelPublishRun).not.toHaveBeenCalled()
    fireEvent.click(button("Stop", screen.getByTestId("publish-cancel")))
    expect(api.cancelPublishRun).toHaveBeenCalledWith("raven")
    await at("sharing-setup")
    expect((screen.getByTestId("sharing-code-input") as HTMLInputElement).value).toBe(api.publishBook.mock.calls[0][1].accessCode)
  })

  it("says a failure in plain words, and tries again with the same answers", async () => {
    const run = await start()
    run.emit({ type: "error", code: "upload_failed", message: "HTTP 503 from worker", step_id: "upload" } as PublishProgressEvent)
    const panel = screen.getByTestId("sharing-failed")
    expect(within(panel).getByRole("alert").textContent).toBeTruthy()
    expect(document.body.textContent).not.toContain("503")
    expect(panel.querySelector("[data-step-state=error]")?.textContent).toContain("Sending it")
    const { accessCode } = api.publishBook.mock.calls[0][1]
    fireEvent.click(button("Try again", panel))
    expect(api.publishBook.mock.calls[1][1].accessCode).toBe(accessCode)
  })

  it("ends on the link, and says so", async () => {
    const run = await start()
    api.getBookPublication.mockResolvedValue(shared())
    run.emit({ type: "complete", publication: shared().publication!, version: { version: 2, page_manifest: [], created_at: "2026-08-01T09:30:00.000Z" }, url: URL } as PublishProgressEvent)
    expect((await at("sharing-just-shared")).textContent).toContain("Your book is online")
    expect(screen.getByTestId("sharing-address").textContent).toBe(URL.replace("https://", ""))
  })

  it("picks up a share that was already going", async () => {
    api.getBookPublication.mockResolvedValue(none())
    api.getPublishRun.mockResolvedValue({
      run: { label: "raven", kind: "publish", status: "running", step_states: ["done", "done", "running", "pending"], active_step: 3, progress: null, failure: null, result: null, started_at: new Date().toISOString() },
    })
    show()
    expect((await at("sharing-run")).textContent).toContain("Step 3 of 4")
  })
})

describe("the link is open", () => {
  it("says readers have the latest edits", async () => {
    api.getBookPublication.mockResolvedValue(shared())
    show()
    expect((await at("sharing-up-to-date")).textContent).toContain("Up to date")
    expect(screen.getByTestId("sharing-state").textContent).toBe("Live")
    expect(screen.getByTestId("sharing-message").textContent).toContain("TEST42")
  })

  it("sends the newer edits, and keeps the link when that fails", async () => {
    api.getBookPublication.mockResolvedValue(shared({ edited: true }))
    const run = stream(api.publishBookVersion)
    show()
    const note = await at("sharing-newer-edits")
    expect(note.textContent).toContain("Readers don't see your latest edits")
    fireEvent.click(button("Update link", note))
    expect(screen.getByTestId("sharing-run")).toBeTruthy()
    run.emit({ type: "error", code: "upload_failed", message: "x", step_id: "upload" } as PublishProgressEvent)
    fireEvent.click(button("Back to the link", screen.getByTestId("sharing-failed")))
    await at("sharing-newer-edits")
  })

  it("asks before it makes a new code", async () => {
    api.getBookPublication.mockResolvedValue(shared())
    api.setBookPublicationAccessCode.mockResolvedValue({ publication: shared().publication })
    show()
    await at("sharing-live")
    fireEvent.click(button("New code"))
    const ask = screen.getByRole("group", { name: "Make a new code?" })
    expect(document.activeElement).toBe(button("Keep this one", ask))
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    expect(screen.queryByRole("group", { name: "Make a new code?" })).toBeNull()
    expect(api.setBookPublicationAccessCode).not.toHaveBeenCalled()
    fireEvent.click(button("New code"))
    fireEvent.click(button("Generate new code"))
    await waitFor(() => expect(api.setBookPublicationAccessCode).toHaveBeenCalledWith("raven", expect.stringMatching(/^\S{4,12}$/)))
    expect(await screen.findByText(/That's the new code/)).toBeTruthy()
  })

  it("says so when a change doesn't go through", async () => {
    api.getBookPublication.mockResolvedValue(shared())
    api.setBookPublicationAccessCode.mockRejectedValue(new MockApiError("D1_ERROR", 502))
    show()
    await at("sharing-live")
    fireEvent.click(button("New code"))
    fireEvent.click(button("Generate new code"))
    expect((await screen.findByRole("alert")).textContent).toContain("nothing changed")
    expect(document.body.textContent).not.toContain("D1_ERROR")
  })

  it("doesn't show a code set on another computer, and offers a new one", async () => {
    api.getBookPublication.mockResolvedValue(shared({ code: null, gated: true }))
    show()
    expect((await at("sharing-live")).textContent).toContain("it was set on another computer")
    expect(screen.queryByTestId("sharing-code")).toBeNull()
  })

  it("asks before it stops sharing, with the safe answer beside it", async () => {
    api.getBookPublication.mockResolvedValue(shared())
    api.revokeBookPublication.mockResolvedValue({ publication: shared().publication })
    show()
    await at("sharing-live")
    fireEvent.click(button("Link settings"))
    fireEvent.click(button("Stop sharing…", await at("sharing-link-settings")))
    const dialog = await at("revoke-dialog")
    expect(button("Keep sharing", dialog)).toBeTruthy()
    expect(api.revokeBookPublication).not.toHaveBeenCalled()
    api.getBookPublication.mockResolvedValue(shared({ revoked: "2026-08-02T12:00:00.000Z" }))
    fireEvent.click(button("Stop sharing", dialog))
    await at("sharing-stopped")
    await waitFor(() => expect(screen.queryByTestId("revoke-dialog")).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(button("More about this link")))
  })

  it("gives the focus back to what opened the settings, also by way of the question about stopping", async () => {
    api.getBookPublication.mockResolvedValue(shared())
    show()
    await at("sharing-live")
    const opener = button("Link settings")
    opener.focus()
    fireEvent.click(opener)
    fireEvent.keyDown(await at("sharing-link-settings"), { key: "Escape" })
    await waitFor(() => expect(screen.queryByTestId("sharing-link-settings")).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(opener))
    fireEvent.click(opener)
    fireEvent.click(button("Stop sharing…", await at("sharing-link-settings")))
    const dialog = await at("revoke-dialog")
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true))
    fireEvent.click(button("Keep sharing", dialog))
    await waitFor(() => expect(screen.queryByTestId("revoke-dialog")).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(opener))
  })
})

describe("link settings", () => {
  const open = async (state: Shared = {}) => {
    api.getBookPublication.mockResolvedValue(shared(state))
    show()
    await at("sharing-live")
    fireEvent.click(button("Link settings"))
    return at("sharing-link-settings")
  }

  it("saves an end date only when asked to", async () => {
    api.setBookPublicationExpiry.mockResolvedValue({ publication: shared().publication })
    const dialog = await open()
    fireEvent.click(within(dialog).getByRole("radio", { name: "30 days" }))
    expect(api.setBookPublicationExpiry).not.toHaveBeenCalled()
    fireEvent.click(button(/^Save: until/, dialog))
    await waitFor(() => expect(api.setBookPublicationExpiry).toHaveBeenCalledTimes(1))
    expect(Math.round((Date.parse(api.setBookPublicationExpiry.mock.calls[0][1]) - Date.now()) / DAY)).toBe(30)
    expect(await within(dialog).findByText("End date saved.")).toBeTruthy()
  })

  it("says the end date is saved only once the service has it, and never when it failed", async () => {
    let fail = (_error: Error) => {}
    api.setBookPublicationExpiry.mockImplementation(() => new Promise((_done, reject) => { fail = reject }))
    const dialog = await open()
    fireEvent.click(within(dialog).getByRole("radio", { name: "30 days" }))
    fireEvent.click(button(/^Save: until/, dialog))
    expect(within(dialog).queryByText("End date saved.")).toBeNull()
    await waitFor(() => expect(api.setBookPublicationExpiry).toHaveBeenCalledTimes(1))
    await act(async () => fail(new Error("no answer")))
    await waitFor(() => expect((button(/^Save: until/, dialog) as HTMLButtonElement).disabled).toBe(false))
    expect(within(dialog).queryByText("End date saved.")).toBeNull()
  })

  it("asks before it opens the book to anyone", async () => {
    api.setBookPublicationAccessCode.mockResolvedValue({ publication: shared().publication })
    const dialog = await open()
    fireEvent.click(button("Remove code", dialog))
    expect(api.setBookPublicationAccessCode).not.toHaveBeenCalled()
    fireEvent.click(button("Remove the code", dialog))
    await waitFor(() => expect(api.setBookPublicationAccessCode).toHaveBeenCalledWith("raven", null))
  })

  it("asks before a change of the comments carries unshared edits along", async () => {
    api.setBookPublicationComments.mockResolvedValue({ publication: shared().publication })
    stream(api.publishBookVersion)
    const dialog = await open({ edited: true })
    fireEvent.click(within(dialog).getByRole("switch", { name: "Let readers comment and see each other" }))
    expect(api.setBookPublicationComments).not.toHaveBeenCalled()
    fireEvent.click(button("Change and send", dialog))
    await waitFor(() => expect(api.setBookPublicationComments).toHaveBeenCalledWith("raven", false))
    await waitFor(() => expect(api.publishBookVersion).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByTestId("sharing-link-settings")).toBeNull())
  })
})

describe("the link is off", () => {
  const stopped = () => shared({ revoked: "2026-08-02T12:00:00.000Z" })

  it("turns the same link back on", async () => {
    api.getBookPublication.mockResolvedValue(stopped())
    api.resumeBookPublication.mockResolvedValue({ publication: shared().publication })
    show()
    await at("sharing-stopped")
    expect([screen.getByTestId("sharing-state").textContent, screen.getByTestId("sharing-reader-view").dataset.mode]).toEqual(["Stopped", "off"])
    expect(screen.queryByRole("button", { name: "Link settings" })).toBeNull()
    api.getBookPublication.mockResolvedValue(shared())
    fireEvent.click(screen.getByTestId("sharing-resume"))
    await at("sharing-live")
  })

  it("says so in plain words when resuming fails", async () => {
    api.getBookPublication.mockResolvedValue(stopped())
    api.resumeBookPublication.mockRejectedValue(new MockApiError("worker said 500", 500))
    show()
    await at("sharing-stopped")
    fireEvent.click(screen.getByTestId("sharing-resume"))
    expect((await at("sharing-resume-failed")).textContent).toContain("the link is still off")
    expect(document.body.textContent).not.toContain("worker said")
  })

  it("offers a new link, with a way back to the old one", async () => {
    api.getBookPublication.mockResolvedValue(stopped())
    show()
    await at("sharing-stopped")
    fireEvent.click(button("Share again"))
    expect((await at("sharing-setup")).textContent).toContain("Readers will need the new link")
    fireEvent.click(button("Back to the link you had"))
    await at("sharing-stopped")
  })

  it("extends a link that reached its end date", async () => {
    api.getBookPublication.mockResolvedValue(shared({ expires: "2026-08-02T12:00:00.000Z" }))
    api.setBookPublicationExpiry.mockResolvedValue({ publication: shared().publication })
    show()
    await at("sharing-ended")
    expect(screen.getByTestId("sharing-state").textContent).toBe("Ended")
    api.getBookPublication.mockResolvedValue(shared({ expires: inDays(30) }))
    fireEvent.click(screen.getByTestId("sharing-extend"))
    expect((await at("sharing-live")).textContent).toContain("Ends in 30 days")
  })
})

describe("the sharing service", () => {
  it("isn't answering: nothing can change until it does", async () => {
    api.getBookPublication.mockResolvedValue(shared({}, { worker_reachable: false }))
    show()
    await at("sharing-not-answering")
    expect((button("New code") as HTMLButtonElement).disabled).toBe(true)
  })

  it("is managed from another computer", async () => {
    api.getBookPublication.mockResolvedValue(shared({}, { worker_reachable: false, worker_rejected: true }))
    show()
    const note = await at("sharing-managed-elsewhere")
    expect(within(note).getByRole("link", { name: "Reconnect in Settings" }).getAttribute("href")).toBe("/settings/publishing")
    expect(screen.queryByTestId("sharing-not-answering")).toBeNull()
  })

  it("isn't connected here, though the link still works for readers", async () => {
    api.getBookPublication.mockResolvedValue(shared({}, { connected: false, worker_reachable: false }))
    show()
    expect((await at("sharing-disconnected")).textContent).toContain("Readers still reach the link")
  })
})

describe("comments", () => {
  const three = [comment("a", 1), comment("b", 2), comment("c", 2, { resolved_at: "2026-08-03T10:00:00.000Z" })]
  const open = async (comments: unknown[] = three) => {
    api.getBookPublication.mockResolvedValue(shared())
    api.getPublicationComments.mockResolvedValue({ comments })
    show("comments")
    return at("sharing-comments")
  }

  it("shows the first page that waits, its comment and where to fix it", async () => {
    const tab = await open()
    expect(screen.getByRole("tab", { name: "Comments, 2 waiting on you" }).getAttribute("aria-selected")).toBe("true")
    expect(within(tab).getByTestId("built-page").textContent).toBe("pg001")
    const card = within(tab).getByRole("article", { name: "Comment by Reader a" })
    expect(within(card).getByRole("link", { name: "Fix in Storyboard" }).getAttribute("href")).toBe("/pipeline/raven/pages/pg001")
  })

  it("follows a comment picked in the list to its page", async () => {
    const tab = await open()
    fireEvent.click(within(screen.getByRole("region", { name: "Comments in the book" })).getByRole("button", { name: /words of b/ }))
    expect(within(tab).getByTestId("built-page").textContent).toBe("pg002")
    expect(within(tab).getByRole("article", { name: "Comment by Reader b" })).toBeTruthy()
  })

  it("resolves with a way to take it back, and stays on the page", async () => {
    const tab = await open()
    fireEvent.click(button("Resolve", tab))
    expect(within(tab).getByTestId("built-page").textContent).toBe("pg001")
    expect(screen.getByRole("tab", { name: "Comments, 1 waiting on you" })).toBeTruthy()
    fireEvent.click(button("Undo", tab))
    expect(screen.getByRole("tab", { name: "Comments, 2 waiting on you" })).toBeTruthy()
    expect(api.resolvePublicationComment).not.toHaveBeenCalled()
  })

  it("says when there are none, and when they can't be reached", async () => {
    api.getBookPublication.mockResolvedValue(shared())
    show("comments")
    expect(await screen.findByText("No comments yet")).toBeTruthy()
    cleanup()
    api.getPublicationComments.mockRejectedValue(new MockApiError("fetch failed", 502))
    show("comments")
    expect(await screen.findByText("Can't reach the comments")).toBeTruthy()
    expect(document.body.textContent).not.toContain("fetch failed")
  })
})

describe("readers", () => {
  it("lists who joined, the last first", async () => {
    api.getBookPublication.mockResolvedValue(shared())
    const reader = (name: string, joined_at: string, comment_count: number) => ({ id: name, name, color: "#0091ff", joined_at, comment_count, last_comment_at: null })
    api.getPublicationReaders.mockResolvedValue({ readers: [reader("Reader one", "2026-08-01T10:00:00.000Z", 0), reader("Reader two", "2026-08-05T10:00:00.000Z", 3)], total: 2 })
    show("readers")
    const table = await screen.findByRole("table")
    expect(within(table).getAllByRole("rowheader").map((cell) => cell.textContent?.slice(1))).toEqual(["Reader two", "Reader one"])
    fireEvent.keyDown(screen.getByRole("tab", { name: /Readers/ }), { key: "ArrowLeft" })
    expect(screen.getByRole("tab", { name: /Comments/ }).getAttribute("aria-selected")).toBe("true")
  })

  it("says when nobody has joined yet", async () => {
    api.getBookPublication.mockResolvedValue(shared())
    show("readers")
    expect(await screen.findByText("Nobody has joined yet")).toBeTruthy()
  })
})
