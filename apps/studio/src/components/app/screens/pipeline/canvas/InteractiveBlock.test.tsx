// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

vi.mock("@lingui/react/macro", () => ({ Trans: () => null, useLingui: () => ({ t: (parts: TemplateStringsArray) => parts.join("") }) }))
vi.mock("./framePainted", () => ({ framePainted: () => Promise.resolve() }))
vi.mock("./iframeKeyBridge", () => ({ bridgeIframeKeys: () => () => {} }))
const { InteractiveBlock } = await import("./InteractiveBlock")
afterEach(cleanup)

const block = (src: string, drawnLater: boolean) => <InteractiveBlock src={src} frameTitle="Activity" frameWidth={800} frameHeight={600} displayWidth={400} drawnLater={drawnLater} />
const frameOf = (view: ReturnType<typeof render>) => view.container.querySelector("iframe")!
const waiting = (view: ReturnType<typeof render>) => !!view.container.querySelector("[data-skeleton]")
const load = (view: ReturnType<typeof render>) =>
  act(async () => {
    fireEvent.load(frameOf(view))
  })
const tell = (view: ReturnType<typeof render>, height: number) =>
  act(async () => {
    window.dispatchEvent(new MessageEvent("message", { source: frameOf(view).contentWindow, data: { type: "adt-preview:height", height } }))
  })

it("keeps the placeholder until a script has drawn the content, also the next time it opens", async () => {
  for (let time = 0; time < 2; time++) {
    const view = render(block("/steps.html", true))
    await load(view)
    expect(waiting(view)).toBe(true)
    await tell(view, 40)
    expect(waiting(view)).toBe(true)
    await tell(view, 500)
    expect(waiting(view)).toBe(false)
    view.unmount()
  }
})

it("shows a page seen before as soon as it has loaded", async () => {
  const first = render(block("/page.html", false))
  await load(first)
  await tell(first, 500)
  first.unmount()
  const again = render(block("/page.html", false))
  expect(waiting(again)).toBe(true)
  await load(again)
  expect(waiting(again)).toBe(false)
})

it("doesn't show the next version early because the one before it was slow", async () => {
  vi.useFakeTimers()
  try {
    const view = render(block("/steps.html?v=1", true))
    await load(view)
    await tell(view, 500)
    view.rerender(block("/steps.html?v=2", true))
    await act(async () => vi.advanceTimersByTime(14_000))
    // Its bare text comes first, then nothing, until the script has drawn the activity.
    await tell(view, 480)
    await act(async () => vi.advanceTimersByTime(200))
    await tell(view, 80)
    await load(view)
    await act(async () => vi.advanceTimersByTime(2_000))
    expect(waiting(view)).toBe(true)
    await tell(view, 500)
    expect(waiting(view)).toBe(false)
    // One that never tells its height shows in the end.
    view.rerender(block("/steps.html?v=3", true))
    await load(view)
    expect(waiting(view)).toBe(true)
    await act(async () => vi.advanceTimersByTime(15_000))
    expect(waiting(view)).toBe(false)
  } finally {
    vi.useRealTimers()
  }
})
