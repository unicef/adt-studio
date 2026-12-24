// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query"
import type { ElementAudioPageView } from "@/api/client"

const calls = vi.hoisted(() => ({
  getElementAudio: vi.fn(),
  updateElementAudio: vi.fn(),
  getTextCatalog: vi.fn(),
  versionPicker: vi.fn(),
}))

const translate = (strings: TemplateStringsArray, ...values: unknown[]) =>
  strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "")

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: translate }),
}))

vi.mock("@/api/client", () => ({
  api: {
    getElementAudio: calls.getElementAudio,
    updateElementAudio: calls.updateElementAudio,
    getTextCatalog: calls.getTextCatalog,
  },
  apiErrorCode: (error: unknown) =>
    (error as { code?: string | null } | null)?.code ?? null,
}))

vi.mock("@/components/pipeline/components/VersionPicker", () => ({
  VersionPicker: (props: unknown) => {
    calls.versionPicker(props)
    return <div data-testid="version-picker" />
  },
}))

const { api } = await import("@/api/client")
const { AudioSection } = await import("./AudioSection")
const { ElementProvider } = await import("../element-context")

let client: QueryClient

function Providers({ children }: { children: React.ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <ElementProvider
        value={{
          dataId: "pg001_im001",
          classes: [],
          onClassesChange: vi.fn(),
          deviceView: "desktop",
          bookLabel: "book",
        }}
      >
        {children}
      </ElementProvider>
    </QueryClientProvider>
  )
}

function view(entries: ElementAudioPageView["entries"]): ElementAudioPageView {
  return { pageId: "pg001", versions: { pg001: 1 }, entries }
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  calls.getElementAudio.mockReset()
  calls.updateElementAudio.mockReset()
  calls.getTextCatalog.mockReset()
  calls.versionPicker.mockReset()
  calls.getTextCatalog.mockResolvedValue(null)
})

afterEach(cleanup)

describe("AudioSection (SPEC-0014)", () => {
  it("AC-1: loads the authored script, saves a new value and reports completion", async () => {
    calls.getElementAudio.mockResolvedValue(
      view([{ nodeId: "pg001_im001", text: "Mago", sourcePageId: "pg001" }]),
    )
    calls.updateElementAudio.mockResolvedValue(
      view([{ nodeId: "pg001_im001", text: "Maga", sourcePageId: "pg001" }]),
    )

    render(<AudioSection dataId="pg001_im001" pageId="pg001" />, { wrapper: Providers })

    const textarea = await screen.findByLabelText("Element audio script")
    expect((textarea as HTMLTextAreaElement).value).toBe("Mago")
    expect(calls.versionPicker).toHaveBeenCalledWith(
      expect.objectContaining({
        step: "element-audio",
        itemId: "pg001",
        currentVersion: 1,
        bookLabel: "book",
      }),
    )

    fireEvent.change(textarea, { target: { value: "Maga" } })
    fireEvent.click(screen.getByRole("button", { name: /Save/ }))

    await waitFor(() => {
      expect(calls.updateElementAudio).toHaveBeenCalledWith("book", "pg001", {
        versions: { pg001: 1 },
        entries: [{ nodeId: "pg001_im001", text: "Maga", sourcePageId: "pg001" }],
      })
    })
    await screen.findByText("Saved")
  })

  it("AC-1: authors a new entry under the current page", async () => {
    calls.getElementAudio.mockResolvedValue({ pageId: "pg001", versions: {}, entries: [] })
    calls.updateElementAudio.mockResolvedValue(
      view([{ nodeId: "pg001_im001", text: "Nuevo", sourcePageId: "pg001" }]),
    )

    render(<AudioSection dataId="pg001_im001" pageId="pg001" />, { wrapper: Providers })

    const textarea = await screen.findByLabelText("Element audio script")
    fireEvent.change(textarea, { target: { value: "Nuevo" } })
    fireEvent.click(screen.getByRole("button", { name: /Save/ }))

    await waitFor(() => {
      expect(calls.updateElementAudio).toHaveBeenCalledWith("book", "pg001", {
        versions: {},
        entries: [{ nodeId: "pg001_im001", text: "Nuevo", sourcePageId: "pg001" }],
      })
    })
  })

  it("AC-1: surfaces a save conflict and reloads the stored row on Load again", async () => {
    calls.getElementAudio.mockResolvedValue(
      view([{ nodeId: "pg001_im001", text: "Mago", sourcePageId: "pg001" }]),
    )
    calls.updateElementAudio.mockRejectedValue(
      Object.assign(new Error("Element audio changed. Refresh before saving."), {
        status: 409,
        code: "element-audio-conflict",
      }),
    )

    render(<AudioSection dataId="pg001_im001" pageId="pg001" />, { wrapper: Providers })

    const textarea = await screen.findByLabelText("Element audio script")
    fireEvent.change(textarea, { target: { value: "Maga" } })
    fireEvent.click(screen.getByRole("button", { name: /Save/ }))

    await screen.findByText("Audio changed since it was loaded. Loading it again replaces what you typed.")
    expect((textarea as HTMLTextAreaElement).value).toBe("Maga")

    calls.getElementAudio.mockResolvedValueOnce(
      view([{ nodeId: "pg001_im001", text: "Maga (other session)", sourcePageId: "pg001" }]),
    )
    fireEvent.click(screen.getByRole("button", { name: "Load again" }))
    await waitFor(() => expect(calls.getElementAudio).toHaveBeenCalledTimes(2))
    // The conflict path is destructive by design: Load again reloads the stored row.
    expect((textarea as HTMLTextAreaElement).value).toBe("Maga (other session)")
  })

  it("AC-1/AC-26: reloads the stored row on a duplicate-nodeId conflict", async () => {
    calls.getElementAudio.mockResolvedValue(
      view([{ nodeId: "pg001_im001", text: "Mago", sourcePageId: "pg001" }]),
    )
    calls.updateElementAudio.mockRejectedValue(
      Object.assign(
        new Error(
          "Element pg001_im001 is authored under multiple pages (pg001, pg002). Resolve the duplicate before saving.",
        ),
        { status: 409, code: "element-audio-duplicate" },
      ),
    )

    render(<AudioSection dataId="pg001_im001" pageId="pg001" />, { wrapper: Providers })

    const textarea = await screen.findByLabelText("Element audio script")
    fireEvent.change(textarea, { target: { value: "Maga" } })
    fireEvent.click(screen.getByRole("button", { name: /Save/ }))

    await screen.findByText(
      "Element pg001_im001 is authored under multiple pages (pg001, pg002). Resolve the duplicate before saving.",
    )
    calls.getElementAudio.mockResolvedValueOnce(
      view([{ nodeId: "pg001_im001", text: "Mago", sourcePageId: "pg001" }]),
    )
    fireEvent.click(screen.getByRole("button", { name: "Load again" }))
    await waitFor(() => expect(calls.getElementAudio).toHaveBeenCalledTimes(2))
    expect(calls.updateElementAudio).toHaveBeenCalledTimes(1)
    expect((textarea as HTMLTextAreaElement).value).toBe("Mago")
  })

  it("AC-24: shows an id collision without offering a useless reload", async () => {
    calls.getElementAudio.mockResolvedValue(
      view([{ nodeId: "pg001_im001", text: "Mago", sourcePageId: "pg001" }]),
    )
    calls.updateElementAudio.mockRejectedValue(
      Object.assign(
        new Error(
          "Element pg001_im001 cannot use pg001_im001_audio: the id is already rendered on page pg001.",
        ),
        { status: 409, code: "element-audio-id-collision" },
      ),
    )

    render(<AudioSection dataId="pg001_im001" pageId="pg001" />, { wrapper: Providers })

    const textarea = await screen.findByLabelText("Element audio script")
    fireEvent.change(textarea, { target: { value: "Maga" } })
    fireEvent.click(screen.getByRole("button", { name: /Save/ }))

    await screen.findByText(/already rendered on page pg001/)
    expect(screen.queryByRole("button", { name: "Load again" })).toBeNull()
    expect((textarea as HTMLTextAreaElement).value).toBe("Maga")
  })

  it("AC-1: retries a busy-pipeline 409 without reloading or discarding the draft", async () => {
    calls.getElementAudio.mockResolvedValue(
      view([{ nodeId: "pg001_im001", text: "Mago", sourcePageId: "pg001" }]),
    )
    calls.updateElementAudio.mockRejectedValueOnce(
      Object.assign(
        new Error("A pipeline step is running. Keep your draft and retry after it stops."),
        { status: 409 },
      ),
    )
    calls.updateElementAudio.mockResolvedValueOnce(
      view([{ nodeId: "pg001_im001", text: "Maga", sourcePageId: "pg001" }]),
    )

    render(<AudioSection dataId="pg001_im001" pageId="pg001" />, { wrapper: Providers })

    const textarea = await screen.findByLabelText("Element audio script")
    fireEvent.change(textarea, { target: { value: "Maga" } })
    fireEvent.click(screen.getByRole("button", { name: /Save/ }))

    await screen.findByText(
      "A pipeline step is running. Keep your draft and retry after it stops.",
    )
    expect((textarea as HTMLTextAreaElement).value).toBe("Maga")

    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(calls.updateElementAudio).toHaveBeenCalledTimes(2))
    expect((textarea as HTMLTextAreaElement).value).toBe("Maga")
    // The destructive reload path is only for element-audio conflict codes.
    expect(calls.getElementAudio).toHaveBeenCalledTimes(1)
  })

  it("AC-1: retries a non-conflict save without discarding the draft", async () => {
    calls.getElementAudio.mockResolvedValue(
      view([{ nodeId: "pg001_im001", text: "Mago", sourcePageId: "pg001" }]),
    )
    calls.updateElementAudio.mockRejectedValueOnce(new Error("Network down"))
    calls.updateElementAudio.mockResolvedValueOnce(
      view([{ nodeId: "pg001_im001", text: "Maga", sourcePageId: "pg001" }]),
    )

    render(<AudioSection dataId="pg001_im001" pageId="pg001" />, { wrapper: Providers })

    const textarea = await screen.findByLabelText("Element audio script")
    fireEvent.change(textarea, { target: { value: "Maga" } })
    fireEvent.click(screen.getByRole("button", { name: /Save/ }))

    await screen.findByText("Network down")
    expect((textarea as HTMLTextAreaElement).value).toBe("Maga")

    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(calls.updateElementAudio).toHaveBeenCalledTimes(2))
    expect(calls.updateElementAudio).toHaveBeenLastCalledWith("book", "pg001", {
      versions: { pg001: 1 },
      entries: [{ nodeId: "pg001_im001", text: "Maga", sourcePageId: "pg001" }],
    })
    // A network failure must not overwrite what the author typed.
    expect((textarea as HTMLTextAreaElement).value).toBe("Maga")
    // The destructive reload was not used.
    expect(calls.getElementAudio).toHaveBeenCalledTimes(1)
  })

  it("AC-1: discards the draft back to the saved script", async () => {
    calls.getElementAudio.mockResolvedValue(
      view([{ nodeId: "pg001_im001", text: "Mago", sourcePageId: "pg001" }]),
    )

    render(<AudioSection dataId="pg001_im001" pageId="pg001" />, { wrapper: Providers })

    const textarea = await screen.findByLabelText("Element audio script")
    fireEvent.change(textarea, { target: { value: "Maga" } })
    fireEvent.click(screen.getByRole("button", { name: "Discard" }))

    expect((textarea as HTMLTextAreaElement).value).toBe("Mago")
    expect(calls.updateElementAudio).not.toHaveBeenCalled()
  })

  it("AC-1: keeps the draft's base versions when a background refetch advances the row", async () => {
    calls.getElementAudio.mockResolvedValue(
      view([{ nodeId: "pg001_im001", text: "Mago", sourcePageId: "pg001" }]),
    )
    calls.updateElementAudio.mockResolvedValue({
      pageId: "pg001",
      versions: { pg001: 2 },
      entries: [{ nodeId: "pg001_im001", text: "Maga", sourcePageId: "pg001" }],
    })

    render(<AudioSection dataId="pg001_im001" pageId="pg001" />, { wrapper: Providers })

    const textarea = await screen.findByLabelText("Element audio script")
    fireEvent.change(textarea, { target: { value: "Maga" } })

    // Another writer advances the row while the draft is open.
    client.setQueryData(["books", "book", "element-audio", "pg001"], {
      pageId: "pg001",
      versions: { pg001: 2 },
      entries: [{ nodeId: "pg001_im001", text: "Mago", sourcePageId: "pg001" }],
    })

    fireEvent.click(screen.getByRole("button", { name: /Save/ }))

    await waitFor(() => {
      expect(calls.updateElementAudio).toHaveBeenCalledWith("book", "pg001", {
        versions: { pg001: 1 },
        entries: [{ nodeId: "pg001_im001", text: "Maga", sourcePageId: "pg001" }],
      })
    })
  })

  it("AC-1: discards to the latest saved script after a background refetch", async () => {
    calls.getElementAudio.mockResolvedValue(
      view([{ nodeId: "pg001_im001", text: "Mago", sourcePageId: "pg001" }]),
    )

    render(<AudioSection dataId="pg001_im001" pageId="pg001" />, { wrapper: Providers })

    const textarea = await screen.findByLabelText("Element audio script")
    fireEvent.change(textarea, { target: { value: "Maga" } })

    // Another writer advances the row while the draft is open.
    client.setQueryData(["books", "book", "element-audio", "pg001"], {
      pageId: "pg001",
      versions: { pg001: 2 },
      entries: [{ nodeId: "pg001_im001", text: "Hechicero", sourcePageId: "pg001" }],
    })

    fireEvent.click(screen.getByRole("button", { name: "Discard" }))

    // Discarding adopts the newer saved script and row version, so a later
    // save cannot overwrite it with the stale text.
    await waitFor(() => {
      expect((textarea as HTMLTextAreaElement).value).toBe("Hechicero")
    })
    expect(calls.updateElementAudio).not.toHaveBeenCalled()

    calls.updateElementAudio.mockResolvedValue({
      pageId: "pg001",
      versions: { pg001: 3 },
      entries: [{ nodeId: "pg001_im001", text: "Hechicera", sourcePageId: "pg001" }],
    })
    fireEvent.change(textarea, { target: { value: "Hechicera" } })
    fireEvent.click(screen.getByRole("button", { name: /Save/ }))

    await waitFor(() => {
      expect(calls.updateElementAudio).toHaveBeenCalledWith("book", "pg001", {
        versions: { pg001: 2 },
        entries: [{ nodeId: "pg001_im001", text: "Hechicera", sourcePageId: "pg001" }],
      })
    })
  })

  it("AC-1: keeps an unsaved draft when the author inspects another element and returns", async () => {
    calls.getElementAudio.mockResolvedValue(
      view([
        { nodeId: "pg001_im001", text: "Mago", sourcePageId: "pg001" },
        { nodeId: "pg001_im002", text: "Dragón", sourcePageId: "pg001" },
      ]),
    )

    const { rerender } = render(<AudioSection dataId="pg001_im001" pageId="pg001" />, {
      wrapper: Providers,
    })
    const first = await screen.findByLabelText("Element audio script")
    fireEvent.change(first, { target: { value: "Maga" } })

    rerender(<AudioSection dataId="pg001_im002" pageId="pg001" />)
    expect((screen.getByLabelText("Element audio script") as HTMLTextAreaElement).value).toBe(
      "Dragón",
    )

    rerender(<AudioSection dataId="pg001_im001" pageId="pg001" />)
    expect((screen.getByLabelText("Element audio script") as HTMLTextAreaElement).value).toBe(
      "Maga",
    )
  })

  it("AC-1: keeps the draft's base versions across a selection switch after a refetch", async () => {
    calls.getElementAudio.mockResolvedValue(
      view([
        { nodeId: "pg001_im001", text: "Mago", sourcePageId: "pg001" },
        { nodeId: "pg001_im002", text: "Dragón", sourcePageId: "pg001" },
      ]),
    )
    calls.updateElementAudio.mockResolvedValue({
      pageId: "pg001",
      versions: { pg001: 2 },
      entries: [{ nodeId: "pg001_im001", text: "Maga", sourcePageId: "pg001" }],
    })

    const { rerender } = render(<AudioSection dataId="pg001_im001" pageId="pg001" />, {
      wrapper: Providers,
    })
    const first = await screen.findByLabelText("Element audio script")
    fireEvent.change(first, { target: { value: "Maga" } })

    // The row advances while the draft is open.
    client.setQueryData(["books", "book", "element-audio", "pg001"], {
      pageId: "pg001",
      versions: { pg001: 2 },
      entries: [
        { nodeId: "pg001_im001", text: "Mago", sourcePageId: "pg001" },
        { nodeId: "pg001_im002", text: "Dragón", sourcePageId: "pg001" },
      ],
    })

    rerender(<AudioSection dataId="pg001_im002" pageId="pg001" />)
    rerender(<AudioSection dataId="pg001_im001" pageId="pg001" />)

    fireEvent.click(screen.getByRole("button", { name: /Save/ }))
    await waitFor(() => {
      expect(calls.updateElementAudio).toHaveBeenCalledWith("book", "pg001", {
        versions: { pg001: 1 },
        entries: [{ nodeId: "pg001_im001", text: "Maga", sourcePageId: "pg001" }],
      })
    })
  })

  it("AC-16: surfaces a failed Speech Preparation instead of silently dropping the audio", async () => {
    calls.getElementAudio.mockResolvedValue(
      view([
        {
          nodeId: "pg001_im001",
          text: "Mago",
          sourcePageId: "pg001",
          preparationFailure: { reason: "Unsupported symbol" },
        },
      ]),
    )

    render(<AudioSection dataId="pg001_im001" pageId="pg001" />, { wrapper: Providers })

    const badge = await screen.findByText("Preparation failed")
    expect(badge.getAttribute("title")).toBe("Unsupported symbol")
    // The status rides on the element-audio view: no catalog read is needed.
    expect(calls.getTextCatalog).not.toHaveBeenCalled()
  })

  it("AC-1: unlocks the editor after Save even when an invalidated refetch never settles", async () => {
    calls.getElementAudio.mockResolvedValue(
      view([{ nodeId: "pg001_im001", text: "Mago", sourcePageId: "pg001" }]),
    )
    calls.updateElementAudio.mockResolvedValue(
      view([{ nodeId: "pg001_im001", text: "Maga", sourcePageId: "pg001" }]),
    )
    // Another open view observes the catalog (e.g. Languages). It loads once,
    // then its refetch after the save never answers, like a read queued behind
    // a slow API request.
    calls.getTextCatalog
      .mockResolvedValueOnce(null)
      .mockImplementation(() => new Promise(() => {}))

    function CatalogObserver() {
      useQuery({
        queryKey: ["books", "book", "text-catalog"],
        queryFn: () => api.getTextCatalog("book"),
        staleTime: 30_000,
      })
      return null
    }
    render(
      <>
        <CatalogObserver />
        <AudioSection dataId="pg001_im001" pageId="pg001" />
      </>,
      { wrapper: Providers },
    )

    const textarea = (await screen.findByLabelText(
      "Element audio script",
    )) as HTMLTextAreaElement
    await waitFor(() => expect(calls.getTextCatalog).toHaveBeenCalledTimes(1))
    fireEvent.change(textarea, { target: { value: "Maga" } })
    fireEvent.click(screen.getByRole("button", { name: /Save/ }))

    await screen.findByText("Saved")
    await waitFor(() => expect(calls.getTextCatalog).toHaveBeenCalledTimes(2))
    expect(textarea.disabled).toBe(false)
    expect(screen.queryByText("Saving...")).toBeNull()
  })
})
