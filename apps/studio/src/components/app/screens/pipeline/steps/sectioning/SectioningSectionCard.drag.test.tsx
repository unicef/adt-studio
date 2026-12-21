// @vitest-environment jsdom
import React, { useCallback, useState } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import type { PageSectioningSection } from "@adt/types"

const { tMock } = vi.hoisted(() => ({
  tMock(strings: TemplateStringsArray, ...values: unknown[]) {
    return strings.map((part, i) => part + (i < values.length ? String(values[i]) : "")).join("")
  },
}))
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: tMock }),
  Trans: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}))
vi.mock("@lingui/core/macro", () => ({
  msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ id: tMock(strings, ...values) }),
  plural: (_value: number, cases: { other: string }) => cases.other,
  select: (_value: string, cases: { other: string }) => cases.other,
}))
vi.mock("@/components/ui/select", () => ({
  Select: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectItem: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectValue: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
vi.mock("@/lib/section-constants", () => ({ getSectionTypeLabel: (key: string) => key, getSectionTypeDescription: () => "" }))
vi.mock("@/components/pipeline/stages/storyboard/components/SectionActionsDropdown", () => ({ SectionActionsDropdown: () => null }))

import { SectioningSectionCard } from "./SectioningSectionCard"
import { useSectionDrag } from "./useSectionDrag"

const heading = { nodeId: "heading", role: "heading", text: "Chapter one", isPruned: false }
const sections = [
  { sectionId: "first", sectionType: "text", nodes: [heading] },
  { sectionId: "second", sectionType: "text", nodes: [] },
] as unknown as PageSectioningSection[]

function Page({ onChange }: { onChange: (changed: PageSectioningSection[]) => void }) {
  const [current, setCurrent] = useState(sections)
  const change = useCallback(
    (next: PageSectioningSection | PageSectioningSection[]) => {
      const list = Array.isArray(next) ? next : [next]
      onChange(list)
      setCurrent((prev) => prev.map((section) => list.find((s) => s.sectionId === section.sectionId) ?? section))
    },
    [onChange],
  )
  const pageDrag = useSectionDrag(current, change)
  return (
    <>
      {current.map((section, index) => (
        <SectioningSectionCard
          key={section.sectionId}
          label="bk"
          section={section}
          index={index}
          count={current.length}
          accent="#0ea5e9"
          hasPrevPage={false}
          hasNextPage={false}
          edited={false}
          busy={false}
          structuralDisabled={false}
          dirty={false}
          pageDrag={pageDrag}
          onChange={change}
          onMerge={() => {}}
          onMergeCrossPage={() => {}}
          onRequestMerge={() => {}}
          onRequestSplit={() => {}}
          onRequestClone={() => {}}
          onRequestDelete={() => {}}
        />
      ))}
    </>
  )
}

afterEach(cleanup)

describe("Sectioning page view (today): drag between sections, as develop #1376", () => {
  it("moves an element into another section on the page and hands both sections to the edits together", async () => {
    const onChange = vi.fn()
    render(<Page onChange={onChange} />)
    const [source, destination] = screen.getAllByTestId("section-tree-editor")
    const data = new Map<string, string>()
    const dataTransfer = {
      setData: (type: string, value: string) => data.set(type, value),
      getData: (type: string) => data.get(type),
      get types() { return [...data.keys()] },
    }
    fireEvent.dragStart(within(source).getByTitle("Drag to move"), { dataTransfer })
    const slot = await waitFor(() => {
      const zone = destination.querySelector<HTMLElement>(".relative.h-2")
      expect(zone).toBeTruthy()
      return zone!
    })
    fireEvent.dragOver(slot, { dataTransfer })
    fireEvent.drop(slot, { dataTransfer })

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith([
      { ...sections[0], nodes: [] },
      { ...sections[1], nodes: [heading] },
    ])
    expect(within(source).queryByText(heading.text)).toBeNull()
    expect(within(destination).getByText(heading.text)).toBeTruthy()
  })
})
