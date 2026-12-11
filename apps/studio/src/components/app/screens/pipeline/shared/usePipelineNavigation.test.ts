// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, renderHook } from "@testing-library/react"

const navigate = vi.fn()
let search: Record<string, unknown> = {}
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigate,
  useRouter: () => ({ state: { location: { search } } }),
}))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }) }))
vi.mock("@/components/app/lab/variants", () => ({ getVariant: () => "current" }))
vi.mock("@/components/app/screens/pipeline/preview/surfaces/previewSurface", () => ({ openPreviewSurface: vi.fn() }))

const { leaveStageSearch, usePipelineNavigation } = await import("./usePipelineNavigation")

afterEach(() => {
  cleanup()
  navigate.mockReset()
  search = {}
})

describe("usePipelineNavigation — moving between stages", () => {
  it("opens the next stage on its main view, without the page open in the stage being left", () => {
    search = { page: "pg009", sel: "x", scope: "look", filter: "look" }
    const { result } = renderHook(() => usePipelineNavigation("book"))
    result.current.openStep("sectioning")
    expect(navigate).toHaveBeenCalledTimes(1)
    const call = navigate.mock.calls[0]?.[0] as { to: string; params: unknown; search: (previous: Record<string, unknown>) => Record<string, unknown> }
    expect(call.to).toBe("/pipeline/$label/$step")
    expect(call.params).toEqual({ label: "book", step: "sectioning" })
    expect(call.search(search)).toEqual({})
  })

  it("keeps the search that is not about the stage on screen (language, lab flags)", () => {
    expect(leaveStageSearch({ page: "pg009", sel: "x", scope: "look", filter: "look", lang: "pt-BR", toolbar: "0" })).toEqual({ lang: "pt-BR", toolbar: "0" })
  })

  it("ignores slugs that are not stages", () => {
    const { result } = renderHook(() => usePipelineNavigation("book"))
    result.current.openStep("not-a-stage")
    expect(navigate).not.toHaveBeenCalled()
  })

  it("opens the storyboard on its overview, not on the page open in the stage being left", () => {
    search = { page: "pg009" }
    const { result } = renderHook(() => usePipelineNavigation("book"))
    result.current.openWorkspace()
    expect(navigate).toHaveBeenCalledWith({ to: "/pipeline/$label", params: { label: "book" } })
  })

  it("a page link still opens that page", () => {
    const { result } = renderHook(() => usePipelineNavigation("book"))
    result.current.openPage("pg009")
    expect(navigate).toHaveBeenCalledWith({ to: "/pipeline/$label/pages/$pageId", params: { label: "book", pageId: "pg009" }, replace: true })
  })
})
