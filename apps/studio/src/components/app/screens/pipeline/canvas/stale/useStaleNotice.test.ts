// @vitest-environment jsdom
import { renderHook } from "@testing-library/react"
import { expect, it } from "vitest"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { useStaleNotice } from "./useStaleNotice"

const page = (pageId: string, sectionType: string) => ({ pageId, sections: [{ sectionType }] }) as unknown as PipelinePage

it("leaves the pages with a custom activity out of the rebuild, which would remove its script", () => {
  const pages = [page("p1", "text"), page("p2", "activity_custom"), page("p3", "activity_quiz"), page("p4", "text")]
  const { result } = renderHook(() =>
    useStaleNotice({ pages, page: pages[1], staleness: { outdatedPageIds: new Set(["p1", "p2", "p3"]) } as never, rerun: {} as never, rebuild: { rebuilding: new Set() } as never, onSelectPage: () => {} }),
  )
  expect(result.current.outdatedIds).toEqual(["p1", "p2", "p3"])
  expect(result.current.rebuildIds).toEqual(["p1", "p3"])
})
