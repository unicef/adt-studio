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

let press: () => void
function Press({ onCreate }: { onCreate: () => void }) {
  press = useCreate(onCreate)
  return null
}
function Harness({ onCreate }: { onCreate: () => void }) {
  const f = useAppForm({ defaultValues: { ...defaultWizardValues, label: "my-book" } })
  return (
    <f.AppForm>
      <Press onCreate={onCreate} />
    </f.AppForm>
  )
}

describe("useCreate", () => {
  it("sets the book up once the library has loaded when pressed before it did", async () => {
    books.data = undefined
    const onCreate = vi.fn()
    const { rerender } = render(<Harness onCreate={onCreate} />)
    act(() => press())
    expect(onCreate).not.toHaveBeenCalled()
    books.data = [{ label: "other" }]
    rerender(<Harness onCreate={onCreate} />)
    await act(async () => {})
    expect(onCreate).toHaveBeenCalledTimes(1)
  })
})
