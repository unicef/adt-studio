// @vitest-environment jsdom
import React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { StyleEditorPanel } from "./StyleEditorPanel"

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: React.ReactNode }) => children,
  useLingui: () => ({
    t(strings: TemplateStringsArray | { message: string }, ...values: unknown[]) {
      if ("message" in strings) return strings.message
      return strings.reduce(
        (text, part, index) => text + part + (index < values.length ? String(values[index]) : ""),
        ""
      )
    },
  }),
}))

vi.mock("@lingui/core/macro", () => ({
  msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({
    message: strings.reduce(
      (text, part, index) => text + part + (index < values.length ? String(values[index]) : ""),
      ""
    ),
  }),
}))

vi.mock("@lingui/react", () => ({
  Trans: ({ children }: { children: React.ReactNode }) => children,
  useLingui: () => {
    const translate = (message: { id?: string } | string) =>
      typeof message === "string" ? message : (message.id ?? "")
    return {
      _: translate,
      i18n: { _: translate },
    t(strings: TemplateStringsArray, ...values: unknown[]) {
      return strings.reduce(
        (text, part, index) => text + part + (index < values.length ? String(values[index]) : ""),
        ""
      )
    },
    }
  },
}))

vi.mock("./sections/AudioSection", () => ({
  AudioSection: () => <div>Element audio</div>,
}))

afterEach(cleanup)

describe("StyleEditorPanel inherited prune (#596)", () => {
  it("shows a disabled explanation instead of removing the inherited prune control", () => {
    const { container } = render(
      <StyleEditorPanel
        open
        onClose={vi.fn()}
        selectedDataId="hidden-child"
        selectedTagName="p"
        elementClasses={[]}
        elementProps={{
          isImage: false,
          isContainer: false,
          isPruned: true,
          ancestorPruned: true,
        }}
        onClassesChange={vi.fn()}
        deviceView="desktop"
      />
    )

    const toggle = container.querySelector("header button[disabled]")
    expect(toggle).not.toBeNull()
    expect((toggle as HTMLButtonElement).disabled).toBe(true)
    expect(toggle?.parentElement?.getAttribute("title")).toBe(toggle?.getAttribute("aria-label"))
  })

  it("AC-23: does not offer element audio for a pruned image", () => {
    const { container } = render(
      <StyleEditorPanel
        open
        onClose={vi.fn()}
        selectedDataId="pg001_im001"
        selectedTagName="img"
        elementClasses={[]}
        elementProps={{
          isImage: true,
          isContainer: false,
          isPruned: true,
        }}
        onClassesChange={vi.fn()}
        deviceView="desktop"
        pageId="pg001"
        isFixedLayout
      />
    )

    expect(container.textContent).not.toContain("Element audio")
  })

  it("AC-1: offers element audio for a rendered image", () => {
    const { container } = render(
      <StyleEditorPanel
        open
        onClose={vi.fn()}
        selectedDataId="pg001_im001"
        selectedTagName="img"
        elementClasses={[]}
        elementProps={{
          isImage: true,
          isContainer: false,
          isPruned: false,
        }}
        onClassesChange={vi.fn()}
        deviceView="desktop"
        pageId="pg001"
        isFixedLayout
      />
    )

    expect(container.textContent).toContain("Element audio")
  })
})

describe("StyleEditorPanel exact rotation (#891)", () => {
  it("edits the selected breakpoint and reads its saved angle before a quarter turn", () => {
    const onClassesChange = vi.fn()
    const panel = (classes: string[]) => (
      <StyleEditorPanel
        open
        onClose={vi.fn()}
        selectedDataId="heading"
        selectedTagName="p"
        elementClasses={classes}
        elementProps={{ isImage: false, isContainer: false, isPruned: false }}
        onClassesChange={onClassesChange}
        deviceView="mobile"
      />
    )
    const original = ["rotate-45", "font-bold"]
    const view = render(panel(original))
    const angle = () => screen.getByRole("textbox", { name: "Rotate" }) as HTMLInputElement
    expect(angle().value).toBe("45")
    vi.useFakeTimers()
    try {
      fireEvent.focus(angle())
      fireEvent.change(angle(), { target: { value: "-" } })
      act(() => { vi.advanceTimersByTime(500) })
      expect(angle().value).toBe("-")
      expect(onClassesChange).not.toHaveBeenCalled()
      fireEvent.blur(angle())
      expect(angle().value).toBe("45")

      fireEvent.focus(angle())
      for (const value of ["-", "-2", "-2.", "-2.5"]) {
        fireEvent.change(angle(), { target: { value } })
        act(() => { vi.advanceTimersByTime(500) })
        expect(angle().value).toBe(value)
      }
    } finally {
      vi.useRealTimers()
    }
    fireEvent.blur(angle())
    const saved = [...original, "max-sm:rotate-[357.5deg]"]
    expect(onClassesChange).toHaveBeenLastCalledWith("heading", saved)

    view.rerender(panel(saved))
    expect(angle().value).toBe("357.5")
    fireEvent.click(screen.getByRole("button", { name: "Rotate 90° clockwise" }))
    expect(onClassesChange).toHaveBeenLastCalledWith("heading", [...original, "max-sm:rotate-[87.5deg]"])

    fireEvent.change(angle(), { target: { value: "0" } })
    fireEvent.blur(angle())
    expect(onClassesChange).toHaveBeenLastCalledWith("heading", [...original, "max-sm:rotate-0"])
  })
})
