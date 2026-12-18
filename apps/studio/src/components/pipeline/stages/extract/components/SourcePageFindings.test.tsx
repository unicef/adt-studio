// @vitest-environment jsdom
import React from "react"
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, render } from "@testing-library/react"
import type { SourceFinding } from "@adt/types"

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useLingui: () => ({ i18n: { locale: "en", _: (descriptor: { id?: string }) => descriptor.id ?? "", number: (value: number) => String(value) } }),
}))
vi.mock("@lingui/core/macro", () => ({
  msg(strings: TemplateStringsArray | { message: string }, ...values: unknown[]) {
    if (!Array.isArray(strings)) return { id: (strings as { message: string }).message }
    return { id: (strings as TemplateStringsArray).reduce((text, part, index) => text + part + (index < values.length ? String(values[index]) : ""), "") }
  },
  plural: (count: number, forms: { one: string; other: string }) => (count === 1 ? forms.one : forms.other).replace("#", String(count)),
}))

const { SourcePageFindings } = await import("./SourcePageFindings")
const { SOURCE_FINDING_MESSAGES } = await import("@/lib/source-assessment-messages")
afterEach(cleanup)

const finding = (over: Partial<SourceFinding> & Pick<SourceFinding, "kind">): SourceFinding => ({
  id: over.kind, severity: "warning", pageIds: ["pg004"], params: {}, evidence: [], recommendation: { type: "action", action: "none" }, ...over,
})

it("lists what the assessment found on the page, most severe first, with the images of this page each finding names", () => {
  const { container } = render(
    <SourcePageFindings
      pageId="pg004"
      findings={[
        finding({ kind: "page-geometry", severity: "info" }),
        finding({
          kind: "raster-overlay-split", severity: "warning", params: { pairs: 1, hidden: 1, mode: "off" },
          evidence: [
            { pageId: "pg004", imageId: "pg004_im002" }, { pageId: "pg004", imageId: "pg004_im003" },
            // Named twice, on another page, and without an image: each image of this page is listed once.
            { pageId: "pg004", imageId: "pg004_im002" }, { pageId: "pg009", imageId: "pg009_im001" }, { pageId: "pg004" },
          ],
        }),
        finding({ kind: "text-layer-empty", severity: "critical", params: { count: 3, total: 10 } }),
      ]}
    />,
  )

  expect(container.querySelector("h3")?.textContent).toBe("Source findings (3)")
  const rows = [...container.querySelectorAll<HTMLElement>("li[data-source-finding]")]
  expect(rows.map((row) => row.dataset.sourceFinding)).toEqual(["text-layer-empty", "raster-overlay-split", "page-geometry"])
  const overlay = rows[1]
  expect(overlay.textContent).toContain("Warning")
  expect(overlay.textContent).toContain((SOURCE_FINDING_MESSAGES["raster-overlay-split"].title as { id: string }).id)
  expect([...overlay.querySelectorAll("code")].map((code) => code.textContent)).toEqual(["pg004_im002", "pg004_im003"])
  // A sentence from the messages map, and no image line for a finding that names none.
  expect(rows[0].querySelector("p")?.textContent?.length).toBeGreaterThan(10)
  expect(rows[0].querySelector("code")).toBeNull()
  expect(rows[0].textContent).not.toContain("Images:")
})

it("renders nothing for a page without findings, or when the server sends none", () => {
  expect(render(<SourcePageFindings pageId="pg004" findings={[]} />).container.innerHTML).toBe("")
  expect(render(<SourcePageFindings pageId="pg004" findings={undefined} />).container.innerHTML).toBe("")
})
