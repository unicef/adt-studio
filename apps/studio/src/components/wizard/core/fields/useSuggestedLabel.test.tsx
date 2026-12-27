// @vitest-environment jsdom
import React from "react"
import { act, cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { defaultWizardValues, useAppForm, useWizardForm } from "@/components/wizard/core/wizardForm"
import { useSuggestedLabel } from "./useSuggestedLabel"

let books: { label: string }[] | undefined
vi.mock("@/hooks/use-books", () => ({ useBooks: () => ({ data: books }) }))

afterEach(cleanup)

const pdf = (name: string) => new File(["%PDF"], name, { type: "application/pdf" })

let form: ReturnType<typeof useWizardForm>
let suggest: (f: File) => void
function Probe() {
  form = useWizardForm()
  suggest = useSuggestedLabel()
  return null
}
function Host() {
  const f = useAppForm({ defaultValues: defaultWizardValues })
  return <f.AppForm><Probe /></f.AppForm>
}
const pick = (name: string) => act(() => {
  const file = pdf(name)
  form.setFieldValue("file", file)
  suggest(file)
})

describe("useSuggestedLabel", () => {
  it("checks a PDF picked before the library loaded again once it loads", () => {
    books = undefined
    const { rerender } = render(<Host />)
    pick("story.pdf")
    expect(form.state.values.label).toBe("story")
    books = [{ label: "story" }]
    rerender(<Host />)
    expect(form.state.values.label).toBe("story-2")
  })

  it("keeps a name the person changed before the library loaded", () => {
    books = undefined
    const { rerender } = render(<Host />)
    pick("story.pdf")
    act(() => form.setFieldValue("label", "my-story"))
    books = [{ label: "my-story" }]
    rerender(<Host />)
    expect(form.state.values.label).toBe("my-story")
  })

  it("checks a pick against the library loaded since the hook last rendered", () => {
    books = undefined
    const { rerender } = render(<Host />)
    const stale = suggest
    books = [{ label: "story" }]
    rerender(<Host />)
    act(() => {
      const file = pdf("story.pdf")
      form.setFieldValue("file", file)
      stale(file)
    })
    expect(form.state.values.label).toBe("story-2")
  })

  it("doesn't rename once the library is loaded, even when the book itself joins it", () => {
    books = []
    const { rerender } = render(<Host />)
    pick("story.pdf")
    books = [{ label: "story" }]
    rerender(<Host />)
    expect(form.state.values.label).toBe("story")
  })
})
