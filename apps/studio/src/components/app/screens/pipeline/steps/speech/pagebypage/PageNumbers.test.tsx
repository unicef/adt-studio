// @vitest-environment jsdom
import { useState } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import type { SpeechRow } from "../speechRows"

vi.mock("@lingui/core/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).coreMacro)
vi.mock("@lingui/react/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).reactMacro)
const { PageNumbersQuestion, usePageNumbers } = await import("./PageNumbers")

afterEach(cleanup)

const texts: Record<string, string> = { pg001_a: "12", pg001_b: "Once upon a time", pg002_a: "13", pg002_b: "2024" }

function Screen({ before = [] as string[], log }: { before?: string[]; log?: (ids: ReadonlySet<string>) => void }) {
  const [excludedIdSet, setIds] = useState<ReadonlySet<string>>(new Set(before))
  log?.(excludedIdSet)
  const rows = Object.entries(texts).map(([id, baseText]) => ({ id, baseText, state: excludedIdSet.has(id) ? "muted" : "missing" })) as unknown as SpeechRow[]
  const numbers = usePageNumbers(rows, {
    excludedIdSet,
    muteMany: (ids) => setIds((now) => new Set([...now, ...ids])),
    unmuteMany: (ids) => setIds((now) => new Set([...now].filter((id) => !ids.includes(id)))),
  })
  return (
    <>
      <button onClick={() => { numbers.readAgain("pg001_a"); setIds((now) => new Set([...now].filter((id) => id !== "pg001_a"))) }}>Read 12</button>
      <PageNumbersQuestion numbers={numbers} seeing={false} onSee={() => {}} onMute={numbers.mute} disabled={false} disabledReason="" />
    </>
  )
}

it("mutes every clip that looks like a page number, and Undo reads only those again", () => {
  let ids: ReadonlySet<string> = new Set()
  render(<Screen before={["pg001_b"]} log={(now) => (ids = now)} />)
  fireEvent.click(screen.getByRole("button", { name: "Don't read 2 aloud" }))
  expect([...ids].sort()).toEqual(["pg001_a", "pg001_b", "pg002_a"])
  expect(screen.getByText("2 numbers won't be read aloud")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Undo" }))
  // The one the person had skipped before stays skipped.
  expect([...ids]).toEqual(["pg001_b"])
  expect(screen.getByRole("button", { name: "Don't read 2 aloud" })).toBeTruthy()
})

it("stops asking once the person keeps them", () => {
  render(<Screen />)
  fireEvent.click(screen.getByRole("button", { name: "Keep them" }))
  expect(screen.queryByText("Page numbers will be read aloud")).toBeNull()
})

it("doesn't ask again about a number the person asked to read, and keeps Undo for the others", () => {
  let ids: ReadonlySet<string> = new Set()
  render(<Screen log={(now) => (ids = now)} />)
  fireEvent.click(screen.getByRole("button", { name: "Don't read 2 aloud" }))
  fireEvent.click(screen.getByRole("button", { name: "Read 12" }))
  expect(screen.getByText("1 number won't be read aloud")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Undo" }))
  expect([...ids]).toEqual([])
  expect(screen.getByRole("button", { name: "Don't read it aloud" })).toBeTruthy()
})
