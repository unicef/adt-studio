// @vitest-environment jsdom
import React from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { setupI18n } from "@lingui/core"
import { I18nProvider } from "@lingui/react"
import { afterEach, expect, it, vi } from "vitest"
import { PublishErrorNotice } from "@/components/pipeline/stages/publish/PublishErrorNotice"
import { useBookPublishRun } from "./use-book-publication"

// Vitest doesn't apply the Studio's Lingui macro transform. The plain-text notices
// still go through the real Lingui runtime.
vi.mock("@lingui/react/macro", async () => {
  const { Trans } = await import("@lingui/react")
  return {
    Trans: ({ children }: { children: string }) => <Trans id={children} message={children} />,
  }
})
vi.mock("@lingui/core/macro", () => ({
  msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }),
}))
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => <a href={to}>{children}</a>,
}))
vi.mock("./use-publish-run-notice", () => ({ notifyPublishRunStarted: vi.fn() }))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

async function openSharing(response: Response) {
  vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockImplementation(async (_url, options) =>
    options?.method === "POST" ? response : Response.json({ run: null }),
  ))
  const i18n = setupI18n({ messages: { en: {} } })
  i18n.activate("en")
  const client = new QueryClient()
  function Sharing() {
    const publish = useBookPublishRun("raven")
    return (
      <>
        <button onClick={() => publish.publish()}>Start sharing</button>
        {publish.failure && <PublishErrorNotice failure={publish.failure} />}
      </>
    )
  }
  render(
    <QueryClientProvider client={client}>
      <I18nProvider i18n={i18n}><Sharing /></I18nProvider>
    </QueryClientProvider>,
  )
}

it("shows a sign-in action for a reconnect_required event", async () => {
  const detail = "The Cloudflare login was cleared"
  await openSharing(new Response(
    `event: error\ndata: ${JSON.stringify({ type: "error", code: "reconnect_required", message: detail, step_id: "upload" })}\n\n`,
    { headers: { "Content-Type": "text/event-stream" } },
  ))
  fireEvent.click(screen.getByRole("button", { name: "Start sharing" }))

  const notice = await screen.findByTestId("publish-error-reconnect_required")
  expect(notice.textContent).toContain("You're no longer signed in to Cloudflare")
  expect(notice.textContent).toContain("Sign in to Cloudflare again in Settings, then try sharing this book.")
  expect(notice.textContent).not.toContain("usually temporary")
  expect(notice.textContent).not.toContain(detail)
  expect(screen.getByRole("link", { name: "Sign in again" }).getAttribute("href")).toBe("/settings/publishing")
})

it("continues to show the fallback and diagnostic for an unknown response", async () => {
  await openSharing(Response.json({ code: "other_error", error: "Unexpected error detail" }, { status: 500 }))
  fireEvent.click(screen.getByRole("button", { name: "Start sharing" }))

  const notice = await screen.findByTestId("publish-error-unknown")
  expect(notice.textContent).toContain("Sharing couldn't finish")
  expect(notice.textContent).toContain("Unexpected error detail")
})

it("keeps the settings action for an outdated sharing service", async () => {
  await openSharing(Response.json({ code: "worker_outdated" }, { status: 409 }))
  fireEvent.click(screen.getByRole("button", { name: "Start sharing" }))

  expect(await screen.findByText("Your sharing service needs an update first")).toBeTruthy()
  expect(screen.getByRole("link", { name: "Install the update" }).getAttribute("href")).toBe("/settings/publishing")
})
