// @vitest-environment jsdom
import React from "react"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { i18n } from "@lingui/core"
import { formatter } from "@lingui/format-po"
import { I18nProvider } from "@lingui/react"
import { afterEach, beforeAll, expect, it, vi } from "vitest"
import { PublishErrorNotice } from "@/components/pipeline/stages/publish/PublishErrorNotice"
import enCatalog from "@/locales/en.po?raw"
import ptBrCatalog from "@/locales/pt-BR.po?raw"
import ukCatalog from "@/locales/uk.po?raw"
import { useBookPublishRun } from "./use-book-publication"

// Vitest doesn't apply the Studio's Lingui macro transform. The plain-text notices
// still go through the real Lingui runtime with translations from the checked-in catalog.
vi.mock("@lingui/react/macro", async () => {
  const { Trans } = await import("@lingui/react")
  return {
    Trans: ({ children }: { children: string }) => <Trans id={children} message={children} />,
  }
})
vi.mock("@lingui/core/macro", () => ({
  msg: (strings: TemplateStringsArray) => ({ id: strings.join(""), message: strings.join("") }),
}))
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => <a href={to}>{children}</a>,
}))
vi.mock("./use-publish-run-notice", () => ({ notifyPublishRunStarted: vi.fn() }))

const initialI18n = { locale: i18n.locale, locales: i18n.locales, messages: i18n.messages }
const catalogs = { en: enCatalog, "pt-BR": ptBrCatalog, uk: ukCatalog }

beforeAll(async () => {
  for (const [locale, source] of Object.entries(catalogs)) {
    const catalog = await formatter({ explicitIdAsDefault: true }).parse(source, {
      locale, sourceLocale: "en", filename: `${locale}.po`,
    })
    i18n.load(locale, Object.fromEntries(Object.entries(catalog).flatMap(([id, { translation }]) =>
      translation ? [[id, translation]] : [],
    )))
  }
})

afterEach(() => {
  cleanup()
  i18n.loadAndActivate(initialI18n)
  vi.unstubAllGlobals()
})

function openSharing(response: Response, locale: keyof typeof catalogs = "en") {
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (_url, options) =>
    options?.method === "POST" ? response : Response.json({ run: null }),
  )
  vi.stubGlobal("fetch", fetchMock)
  i18n.activate(locale)
  const client = new QueryClient()
  function Sharing() {
    const publish = useBookPublishRun("raven")
    return (
      <>
        <button onClick={() => publish.publish()}>Start sharing</button>
        <button onClick={publish.update}>Update site</button>
        {publish.failure && <PublishErrorNotice failure={publish.failure} />}
      </>
    )
  }
  render(
    <QueryClientProvider client={client}>
      <I18nProvider i18n={i18n}><Sharing /></I18nProvider>
    </QueryClientProvider>,
  )
  return fetchMock
}

it.each([
  { button: "Start sharing", endpoint: "/api/books/raven/publication" },
  { button: "Update site", endpoint: "/api/books/raven/publication/versions" },
])("shows a sign-in action after $button fails with reconnect_required", async ({ button, endpoint }) => {
  const detail = "The Cloudflare login was cleared"
  const fetchMock = openSharing(new Response(
    `event: error\ndata: ${JSON.stringify({ type: "error", code: "reconnect_required", message: detail, step_id: "upload" })}\n\n`,
    { headers: { "Content-Type": "text/event-stream" } },
  ))
  fireEvent.click(screen.getByRole("button", { name: button }))

  const notice = await screen.findByTestId("publish-error-reconnect_required")
  expect(fetchMock).toHaveBeenCalledWith(endpoint, expect.objectContaining({ method: "POST" }))
  expect(notice.textContent).toContain("You're no longer signed in to Cloudflare")
  expect(notice.textContent).toContain("Sign in to Cloudflare again in Settings, then try again.")
  expect(notice.textContent).not.toContain("usually temporary")
  expect(notice.textContent).not.toContain(detail)
  expect(screen.getByRole("link", { name: "Sign in again" }).getAttribute("href")).toBe("/settings/publishing")
})

it("shows localized BOOK_BUSY guidance and updates it when the language changes", async () => {
  const detail = "BOOK_BUSY: This book has an active writer"
  openSharing(
    Response.json({ code: "BOOK_BUSY", error: detail }, { status: 409 }),
    "pt-BR",
  )
  fireEvent.click(screen.getByRole("button", { name: "Start sharing" }))

  const notice = await screen.findByTestId("publish-error-book_busy")
  expect(notice.textContent).toContain("Este livro está ocupado")
  expect(notice.textContent).toContain("Conclua qualquer trabalho em andamento")
  expect(notice.textContent).toContain("feche outros aplicativos de livros")
  expect(notice.textContent).toContain("acesse Biblioteca, selecione este livro e escolha Recuperar uma cópia")
  expect(notice.textContent).not.toContain(detail)

  act(() => i18n.activate("uk"))

  expect(notice.textContent).toContain("Ця книга зайнята")
  expect(notice.textContent).toContain("Завершіть усю поточну роботу")
  expect(notice.textContent).toContain("закрийте інші програми, які працюють із книгами")
  expect(notice.textContent).toContain("перейдіть до бібліотеки, виберіть цю книгу та натисніть «Відновити копію»")
  expect(notice.textContent).not.toContain(detail)
})

it("continues to show the fallback and diagnostic for an unknown response", async () => {
  openSharing(Response.json({ code: "other_error", error: "Unexpected error detail" }, { status: 500 }))
  fireEvent.click(screen.getByRole("button", { name: "Start sharing" }))

  const notice = await screen.findByTestId("publish-error-unknown")
  expect(notice.textContent).toContain("Sharing couldn't finish")
  expect(notice.textContent).toContain("Unexpected error detail")
})

it("keeps the settings action for an outdated sharing service", async () => {
  openSharing(Response.json({ code: "worker_outdated" }, { status: 409 }))
  fireEvent.click(screen.getByRole("button", { name: "Start sharing" }))

  expect(await screen.findByText("Your sharing service needs an update first")).toBeTruthy()
  expect(screen.getByRole("link", { name: "Install the update" }).getAttribute("href")).toBe("/settings/publishing")
})
