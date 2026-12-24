// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react"
import { forwardRef, useEffect, useImperativeHandle, useRef, type ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }),
}))
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ prefetchQuery: vi.fn() }) }))
vi.mock("@/hooks/use-pages", () => ({
  pageQueryOptions: vi.fn(),
  usePage: () => ({ data: { rendering: { sections: [{ sectionIndex: 0, html: "<main></main>" }] } } }),
}))
vi.mock("@/components/app/screens/pipeline/canvas/framePainted", () => ({ framePainted: () => Promise.resolve() }))
vi.mock("@/components/pipeline/stages/storyboard/components/BookPreviewFrame", () => ({
  BookPreviewFrame: forwardRef(function Frame({ onContentReady }: { onContentReady: () => void }, ref) {
    const frame = useRef<HTMLIFrameElement>(null)
    useImperativeHandle(ref, () => ({
      getDocument: () => frame.current?.contentDocument ?? null,
      getIframeRect: () => ({ left: 0, top: 0, width: 1024, height: 600 }),
    }))
    useEffect(() => {
      const doc = frame.current?.contentDocument
      if (doc) doc.body.innerHTML = '<main style="overflow:visible"><p data-id="t1">Words</p><img></main>'
      onContentReady()
    }, [])
    return <iframe ref={frame} />
  }),
}))
const { BuiltPage } = await import("./BuiltPage")

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it("measures the frames again when a slow picture arrives", async () => {
  vi.stubGlobal("CSS", { escape: (value: string) => value })
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} })
  const page = { pageId: "pg1", pageNumber: 1, hasRendering: true, sections: [] }
  const { container } = render(<BuiltPage label="book" page={page as never} ids={["t1"]} tones={new Map([["t1", "plain"]])} selectedId={null} onPick={() => {}} />)
  const doc = container.querySelector("iframe")?.contentDocument as Document
  const text = doc.querySelector('[data-id="t1"]') as Element
  const place = (top: number) => {
    const rect = { left: 10, top, width: 50, height: 20 } as DOMRect
    text.getBoundingClientRect = () => rect
    ;(doc.defaultView as unknown as typeof globalThis).Range.prototype.getClientRects = () => [rect] as unknown as DOMRectList
  }
  const top = () => container.querySelector<HTMLElement>("[data-frame-id=t1]")?.style.top
  place(6)
  // The last of the timed measures is over: only the picture's own load can move the frame now.
  await act(() => new Promise((resolve) => setTimeout(resolve, 700)))
  const early = top()
  place(300)
  await act(async () => void doc.querySelector("img")?.dispatchEvent(new Event("load")))
  expect(early).toBeTruthy()
  expect(top()).not.toBe(early)
})
