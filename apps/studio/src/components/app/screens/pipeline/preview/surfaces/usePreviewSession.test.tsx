// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react"
import { expect, it, vi } from "vitest"

vi.mock("@lingui/core/macro", () => ({ msg: (s: TemplateStringsArray) => ({ message: s.join("") }) }))
vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({}) }))
vi.mock("@/hooks/use-adt-pages", () => ({ useAdtPages: () => ({ data: [{ section_id: "pg002_sec001", href: "pg002_sec001.html" }] }) }))
vi.mock("@/components/app/screens/pipeline/shared/usePipelineState", () => ({
  usePipelineState: () => ({ pages: [{ pageId: "pg002", pageNumber: 2, sections: [{ sectionId: "pg002_sec001" }] }] }),
}))
vi.mock("../usePreviewSource", () => ({
  usePreviewSource: () => ({ pkg: { status: "ready" }, src: "https://reader.example/api/books/b/adt/v-1/" }),
}))
const { usePreviewSession } = await import("./usePreviewSession")

// In the desktop app the book is on another origin: its address can't be read, only what the reader announces.
it("follows the page the reader announces from another origin", () => {
  const { result } = renderHook(() => usePreviewSession("b", { sectionId: null, href: null }))
  const reader = window
  result.current.frameRef.current = { contentWindow: reader } as unknown as HTMLIFrameElement
  expect(result.current.page).toBeNull()

  const page = { sectionId: "pg002_sec001", href: "/api/books/b/adt/v-1/pg002_sec001.html", title: "Two", hasImages: true, hasActivity: false, signLanguageEnabled: false }
  act(() => {
    window.dispatchEvent(new MessageEvent("message", { data: { type: "adt-preview/page", page }, source: reader, origin: "https://reader.example" }))
  })
  expect(result.current.page?.pageNumber).toBe(2)
  expect(result.current.liveSectionId).toBe("pg002_sec001")
  expect(result.current.bridgePage).toMatchObject({ title: "Two", hasImages: true })

  // Another size opens the same page, and so does the browser.
  act(() => result.current.setViewport("tablet"))
  expect(result.current.frameSrc).toBe("https://reader.example/api/books/b/adt/v-1/pg002_sec001.html")
  const opened = vi.spyOn(window, "open").mockReturnValue(null)
  result.current.openInBrowser()
  expect(opened).toHaveBeenCalledWith("https://reader.example/api/books/b/adt/v-1/pg002_sec001.html", "_blank", "noopener")
})
