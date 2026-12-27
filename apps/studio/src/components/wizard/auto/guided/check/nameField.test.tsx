// @vitest-environment jsdom
import React from "react"
import { act, cleanup, render } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { i18n } from "@lingui/core"
import { defaultWizardValues, useAppForm } from "@/components/wizard/core/wizardForm"
import { useCreate } from "./nameField"

// The macros aren't compiled under vitest.
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }), t: (strings: TemplateStringsArray) => strings.join("") }))
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children?: unknown }) => children, useLingui: () => ({ t: (s: TemplateStringsArray) => s.join("") }) }))
const books = vi.hoisted(() => ({ data: undefined as { label: string }[] | undefined }))
vi.mock("@/hooks/use-books", () => ({ useBooks: () => ({ data: books.data, isError: false }) }))

beforeAll(() => i18n.loadAndActivate({ locale: "en", messages: {} }))
afterEach(cleanup)

let create: ReturnType<typeof useCreate>
function Press({ onCreate, armed }: { onCreate: () => void; armed: boolean }) {
  create = useCreate(onCreate, armed)
  return null
}
function Harness({ onCreate, armed = true }: { onCreate: () => void; armed?: boolean }) {
  const f = useAppForm({ defaultValues: { ...defaultWizardValues, label: "my-book" } })
  return (
    <f.AppForm>
      <Press onCreate={onCreate} armed={armed} />
    </f.AppForm>
  )
}

describe("useCreate", () => {
  it("sets the book up once the library has loaded when pressed before it did", async () => {
    books.data = undefined
    const onCreate = vi.fn()
    const { rerender } = render(<Harness onCreate={onCreate} />)
    act(() => create.press())
    expect(onCreate).not.toHaveBeenCalled()
    expect(create.waiting).toBe(true)
    books.data = [{ label: "other" }]
    rerender(<Harness onCreate={onCreate} />)
    await act(async () => {})
    expect(onCreate).toHaveBeenCalledTimes(1)
  })

  it("drops a held press when the person leaves the name screen before the library loads", async () => {
    books.data = undefined
    const onCreate = vi.fn()
    const { rerender } = render(<Harness onCreate={onCreate} />)
    act(() => create.press())
    rerender(<Harness onCreate={onCreate} armed={false} />)
    books.data = [{ label: "other" }]
    rerender(<Harness onCreate={onCreate} armed={false} />)
    rerender(<Harness onCreate={onCreate} />)
    await act(async () => {})
    expect(onCreate).not.toHaveBeenCalled()
    expect(create.waiting).toBe(false)
  })

  it("shows the name error instead when the library turns out to hold that name", async () => {
    books.data = undefined
    const onCreate = vi.fn()
    const { rerender } = render(<Harness onCreate={onCreate} />)
    act(() => create.press())
    books.data = [{ label: "my-book" }]
    rerender(<Harness onCreate={onCreate} />)
    await act(async () => {})
    expect(onCreate).not.toHaveBeenCalled()
  })
})
