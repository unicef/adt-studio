// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

vi.mock("@lingui/react/macro", async () => (await import("@/components/parts/testing/linguiMock")).linguiMock)
vi.mock("@lingui/core/macro", async () => (await import("@/components/parts/testing/linguiMock")).linguiCoreMock)
vi.mock("@tanstack/react-router", async (original) => ({ ...(await original<object>()), useRouterState: () => "/pipeline/raven" }))
vi.mock("@/hooks/use-book-run", () => ({ BookRunProvider: ({ children }: { children: React.ReactNode }) => children, useBookRunStatus: () => ({}) }))
vi.mock("@/hooks/use-export-watcher", () => ({ ExportWatcherProvider: ({ children }: { children: React.ReactNode }) => children, useExportWatcherSetup: () => ({}) }))
vi.mock("@/components/publication-feedback/use-new-comment-alerts", () => ({ useNewCommentAlerts: () => undefined }))
vi.mock("@/components/app/screens/pipeline/shared/usePipelineNavigation", () => ({ usePipelineNavigation: () => ({}) }))
vi.mock("@/components/app/screens/pipeline/shared/usePipelineState", () => ({ usePipelineState: () => ({}) }))
vi.mock("@/components/app/screens/pipeline/plugins/PluginDockPills", () => ({ PluginDockPills: () => null }))
vi.mock("@/components/app/screens/pipeline/chrome/WorkspaceTopBar", () => ({ WorkspaceTopBar: () => <p>The top bar</p> }))
vi.mock("@/components/app/screens/pipeline/book-settings/BookSettingsDialog", () => ({ BookSettingsHost: () => null }))
vi.mock("@/components/app/screens/pipeline/preview/surfaces/PreviewHost", () => ({ PreviewHost: () => null }))
vi.mock("@/components/app/screens/pipeline/parts/PartsWindow", () => ({ PartsWindowHost: () => <p>Split & merge window</p> }))

import { PipelineChrome } from "@/components/app/screens/pipeline/chrome/PipelineChrome"
import { PipelineBootSkeleton } from "./BootSkeleton"

vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} })
beforeEach(() => window.history.replaceState(null, "", "/pipeline/raven"))
afterEach(cleanup)

// The loading chrome is replaced by the loaded one: a window opened there would close by itself moments later, and
// count as already seen.
it("leaves the Split & merge window to the loaded book", () => {
  render(<PipelineBootSkeleton />)
  expect(screen.getByText("The top bar")).toBeTruthy()
  expect(screen.queryByText("Split & merge window")).toBeNull()
  cleanup()
  render(<PipelineChrome label="raven">page</PipelineChrome>)
  expect(screen.getByText("Split & merge window")).toBeTruthy()
})
