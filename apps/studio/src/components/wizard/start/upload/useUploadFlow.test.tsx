// @vitest-environment jsdom
import React, { useEffect } from "react"
import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { defaultWizardValues, useAppForm, useWizardForm } from "@/components/wizard/core/wizardForm"
import { useUploadFlow } from "./useUploadFlow"

vi.mock("@/hooks/use-books", () => ({ useBooks: () => ({ data: [] }) }))
vi.mock("@/components/ui/file-drop-overlay", () => ({ useFileDropZone: () => ({ overlay: null }) }))
vi.mock("@/components/wizard/core/pdf/usePageThumb", () => ({ usePageThumb: () => null }))
vi.mock("@/components/wizard/core/pdf/pdfMetadata", () => ({ getCachedPdfPageCount: () => 12, getPdfPageCount: async () => 12 }))
vi.mock("@/components/wizard/core/fields/bookName", () => ({ suggestLabel: () => "book", suggestUniqueLabel: () => "book" }))

afterEach(cleanup)

const pdf = (name: string) => new File(["%PDF"], name, { type: "application/pdf" })

let form: ReturnType<typeof useWizardForm>
function Flow({ active = true }: { active?: boolean }) {
  useUploadFlow({ active })
  form = useWizardForm()
  const [v, setV] = React.useState("")
  useEffect(() => {
    const show = () => setV(`${form.state.values.editingLanguage}|${form.state.values.outputLanguages.join(",")}`)
    show()
    const sub = form.store.subscribe(show)
    return () => (typeof sub === "function" ? sub() : sub.unsubscribe())
  }, [])
  return <output data-testid="lang">{v}</output>
}
function Harness({ active = true }: { active?: boolean }) {
  const f = useAppForm({ defaultValues: { ...defaultWizardValues } })
  return (
    <f.AppForm>
      <Flow active={active} />
    </f.AppForm>
  )
}

describe("useUploadFlow", () => {
  it("drops the language picked for one PDF when another replaces it", () => {
    render(<Harness />)
    act(() => form.setFieldValue("file", pdf("a.pdf")))
    act(() => {
      form.setFieldValue("editingLanguage", "pt-BR")
      form.setFieldValue("outputLanguages", ["pt-BR"])
    })
    expect(screen.getByTestId("lang").textContent).toBe("pt-BR|pt-BR")
    act(() => form.setFieldValue("file", pdf("b.pdf")))
    expect(screen.getByTestId("lang").textContent).toBe("|")
  })

  it("keeps a language picked before the first PDF", () => {
    render(<Harness />)
    act(() => form.setFieldValue("editingLanguage", "fr"))
    act(() => form.setFieldValue("file", pdf("a.pdf")))
    expect(screen.getByTestId("lang").textContent).toBe("fr|")
  })

  it("leaves the picks alone while the wizard is open over it, so a PDF changed there keeps them, as from the start screen", () => {
    const { rerender } = render(<Harness />)
    act(() => form.setFieldValue("file", pdf("a.pdf")))
    act(() => {
      form.setFieldValue("editingLanguage", "pt-BR")
      form.setFieldValue("outputLanguages", ["pt-BR"])
      form.setFieldValue("scope", "range")
      form.setFieldValue("startPage", "2")
      form.setFieldValue("endPage", "5")
    })
    rerender(<Harness active={false} />)
    act(() => form.setFieldValue("file", pdf("b.pdf")))
    expect(screen.getByTestId("lang").textContent).toBe("pt-BR|pt-BR")
    expect(form.state.values.scope).toBe("range")
    rerender(<Harness />)
    expect(screen.getByTestId("lang").textContent).toBe("pt-BR|pt-BR")
    expect(form.state.values.scope).toBe("range")
  })
})
