// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { useActiveConfig } from "@/hooks/use-debug"
import { usePersistConfig } from "@/hooks/use-persist-config"
import { useSavedBefore } from "@/hooks/config-draft"
import { SettingsRemountProvider } from "@/hooks/use-settings-remount"

const state = vi.hoisted(() => ({ config: {} as Record<string, unknown>, put: vi.fn() }))
vi.mock("@lingui/core/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).coreMacro)
vi.mock("@lingui/react/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).reactMacro)
vi.mock("@/api/client", () => ({
  api: {
    getBookConfig: async () => ({ config: state.config }),
    getActiveConfig: async () => ({ merged: { glossary_amount: "standard", ...state.config } }),
    getBook: async () => ({ pageCount: 12 }),
    updateBookConfig: state.put,
  },
}))

/** Stands for a start page: it reads and saves through the same hooks as on the page. */
vi.mock("@/components/app/screens/pipeline/steps/landing/GlossaryLanding", () => ({
  GlossaryLanding: function StartPage({ bookLabel }: { bookLabel: string }) {
    const { data } = useActiveConfig(bookLabel)
    const persist = usePersistConfig(bookLabel)
    const before = useSavedBefore(bookLabel)("glossary_amount")
    return (
      <>
        <p data-testid="amount">{String((data?.merged as Record<string, unknown> | undefined)?.glossary_amount)}</p>
        <p data-testid="before">{before ? String(before.value) : "same"}</p>
        {["standard", "concise"].map((value) => <button key={value} onClick={() => persist({ glossary_amount: value })}>{value}</button>)}
      </>
    )
  },
}))
for (const name of ["Captions", "Extract", "Language", "Quizzes", "Sectioning", "Speech", "Storyboard", "Toc"]) {
  vi.doMock(`@/components/app/screens/pipeline/steps/landing/${name}Landing`, () => ({ [`${name}Landing`]: () => null }))
}

const { FloatingSaveProvider, useFloatingSaveFooter } = await import("@/components/pipeline/components/floating-save")
const { SettingsDirtyTabsProvider } = await import("@/hooks/use-settings-dirty-tabs")
const { MainChoices } = await import("./MainChoices")

function Footer() {
  const footer = useFloatingSaveFooter()
  return <button disabled={!footer.dirty} onClick={() => void footer.save()}>Save</button>
}

beforeEach(() => {
  state.config = { toc_mode: "generate" }
  state.put.mockReset().mockImplementation(async (_label: string, config: Record<string, unknown>) => {
    state.config = config
    return { config }
  })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FloatingSaveProvider hideBar>
        <SettingsDirtyTabsProvider>
          <SettingsRemountProvider value={() => {}}>
            <MainChoices label="book" slug="glossary" />
            <Footer />
          </SettingsRemountProvider>
        </SettingsDirtyTabsProvider>
      </FloatingSaveProvider>
    </QueryClientProvider>,
  )
})
afterEach(cleanup)

const text = (id: string) => screen.getByTestId(id).textContent
const save = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement

it("holds a start page's change back until Save, and says what it was", async () => {
  fireEvent.click(await screen.findByRole("button", { name: "concise" }))
  expect(text("amount")).toBe("concise")
  expect(text("before")).toBe("standard")
  expect(state.put).not.toHaveBeenCalled()
  // Another tab, or another window, saved something meanwhile: it is kept.
  state.config = { ...state.config, language: "pt" }
  fireEvent.click(save())
  await waitFor(() => expect(state.put).toHaveBeenCalled())
  expect(state.put.mock.calls[0][1]).toEqual({ toc_mode: "generate", language: "pt", glossary_amount: "concise" })
  await waitFor(() => expect(text("before")).toBe("same"))
  expect(save().disabled).toBe(true)
})

it("has nothing to save once a setting is put back", async () => {
  fireEvent.click(await screen.findByRole("button", { name: "concise" }))
  expect(save().disabled).toBe(false)
  fireEvent.click(screen.getByRole("button", { name: "standard" }))
  expect(save().disabled).toBe(true)
})
