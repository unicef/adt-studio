// @vitest-environment jsdom
import React from "react"
import { afterEach, expect, it } from "vitest"
import { cleanup, render } from "@testing-library/react"
import { PageGroup } from "./PageGroup"

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
afterEach(cleanup)

it("draws the page header as a white band with a hairline at rest, not only once it sticks (board card 10)", () => {
  const { container } = render(
    <PageGroup anchor="pg003" thumb={<span />} title="Page 3">
      <p>items</p>
    </PageGroup>,
  )
  const head = container.querySelector("[data-pbp-head]")!
  expect(head.className).toContain("bg-[color:var(--pbp-surface)]")
  const resting = [...head.querySelectorAll(":scope > span")].filter((el) => !el.hasAttribute("data-pbp-shadow") && el.className.includes("bg-border"))
  expect(resting).toHaveLength(1)
  expect(head.querySelector("[data-pbp-shadow]")!.className).not.toContain("bg-border")
})
