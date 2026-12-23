// @vitest-environment jsdom
import React from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, describe, expect, it, vi } from "vitest"

let pathname = "/"
let status: ElectronUpdateStatus
const installOnQuit = vi.fn()

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }) }))
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useRouterState: ({ select }) => select({ location: { pathname } }),
}))
vi.mock("@/hooks/use-update-status", () => ({ useUpdateStatus: () => ({ status, installOnQuit }) }))
vi.mock("@/hooks/use-preview-build", () => ({
  usePreviewBuild: () => ({ status: null, acknowledge: vi.fn() }),
  previewBuildNoticeKey: () => null,
}))
vi.mock("./UpdateDialog", () => ({ UpdateDialog: () => null }))
vi.mock("./UpdateToast", () => ({ UpdateToast: () => <div data-testid="toast" /> }))
vi.mock("./ReleaseCoverBanner", () => ({ ReleaseCoverBanner: () => null }))
vi.mock("./beta/BetaVersionsView", () => ({ BetaVersionsView: () => <div data-testid="library" /> }))

const { UpdateDialogProvider } = await import("./UpdateDialogProvider")
const { VersionsSection } = await import("../app/screens/settings/VersionsSection")
const { PreviewBuildBanner } = await import("../app/screens/settings/PreviewBuildBanner")

function mount() {
  const client = new QueryClient()
  function page(versions: boolean) {
    pathname = versions ? "/settings/versions" : "/"
    return (
      <QueryClientProvider client={client}>
        <UpdateDialogProvider>{versions && <VersionsSection />}</UpdateDialogProvider>
      </QueryClientProvider>
    )
  }
  const view = render(page(true))
  return (versions: boolean) => view.rerender(page(versions))
}

afterEach(() => {
  cleanup()
  delete (window as { api?: unknown }).api
})

describe("Versions navigation", () => {
  const version = "0.8.0-beta.2"

  it("keeps a manual download out of the corner card through completion and cancellation", () => {
    status = { phase: "downloading", version, offered: false, percent: 10, bytesPerSecond: 1, transferred: 1, total: 10 }
    const navigate = mount()
    navigate(false)
    expect(screen.queryByTestId("toast")).toBeNull()
    for (const phase of ["available", "downloaded"] as const) {
      status = { phase, version, offered: false }
      navigate(false)
      expect(screen.queryByTestId("toast")).toBeNull()
    }
    status = { phase: "downloaded", version, offered: true }
    navigate(false)
    expect(screen.getByTestId("toast")).toBeTruthy()
  })

  it.each([
    ["darwin", "manual", "Install later", /Return here to install it/],
    ["win32", "on-quit", "Install on quit", /installs when you quit/],
  ] as const)("restores the deferred library on %s", (platform, deferred, label, message) => {
    window.api = { platform } as typeof window.api
    status = { phase: "downloaded", version, offered: true }
    installOnQuit.mockResolvedValue(undefined)
    const navigate = mount()
    fireEvent.click(screen.getByRole("button", { name: label }))
    expect(installOnQuit).toHaveBeenCalled()
    status = { ...status, deferred }
    navigate(false)
    expect(screen.queryByTestId("toast")).toBeNull()
    navigate(true)
    expect(screen.getByTestId("library")).toBeTruthy()
    expect(screen.getByText(message)).toBeTruthy()
    expect(screen.queryByText("Restart and install")).toBeNull()
  })

  it("only offers a merged preview's confirmed beta, even when another beta is newer", () => {
    const merged = {
      version: "0.8.0-beta-pr-905",
      pullRequest: { number: 905, url: "https://github.com/unicef/adt-studio/pull/905" },
      state: "merged" as const,
      latestBeta: "0.8.0-beta.3",
    }
    const onSwitch = vi.fn()
    const view = render(<PreviewBuildBanner status={merged} onSwitch={onSwitch} />)
    expect(screen.queryByRole("button", { name: /Switch to/ })).toBeNull()
    view.rerender(<PreviewBuildBanner status={{ ...merged, shippedIn: version }} onSwitch={onSwitch} />)
    fireEvent.click(screen.getByRole("button", { name: /Switch to/ }))
    expect(onSwitch).toHaveBeenCalledWith(version)
  })
})
