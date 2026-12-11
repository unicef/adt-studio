import { createContext, useCallback, useContext } from "react"
import {
  createRootRouteWithContext,
  Outlet,
  useNavigate,
  useRouterState,
  type ErrorComponentProps,
} from "@tanstack/react-router"
import type { QueryClient } from "@tanstack/react-query"
import { AppToaster } from "@/components/AppToaster"
import { ErrorScreen } from "@/components/ErrorScreen"
import type { SettingsSection } from "@/components/settings/settingsSections"
import { UpdateDialogProvider } from "@/components/updates"
import { VariantBar } from "@/components/app/lab/VariantBar"
import { useGlobalRunNotifications } from "@/hooks/use-global-run-notifications"
import { useSharingCloseGuard } from "@/components/close-guard/CloseGuard"
import { useProvisionRunNotice, useProvisionRunning } from "@/hooks/use-provision-run-notice"
import { useAnyShareRunning, usePublishRunNotice } from "@/hooks/use-publish-run-notice"
import { useSharingUpdateNotice } from "@/hooks/use-sharing-update"

const SettingsContext = createContext<{
  openSettings: (section?: SettingsSection) => void
}>({
  openSettings: () => {},
})

export function useSettingsDialog() {
  return useContext(SettingsContext)
}

function RootErrorComponent({ error, reset }: ErrorComponentProps) {
  return <ErrorScreen variant="app" error={error} reset={reset} />
}

export interface RouterContext {
  queryClient: QueryClient
}

export const Route = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  errorComponent: RootErrorComponent,
})

function RootLayout() {
  const navigate = useNavigate()
  const ownsLandmarks = useRouterState({ select: (state) => state.location.pathname.startsWith("/pipeline/") })
  const Content = ownsLandmarks ? "div" : "main"
  useGlobalRunNotifications()
  useProvisionRunNotice()
  usePublishRunNotice()
  const shareRunning = useAnyShareRunning()
  const setupRunning = useProvisionRunning()
  useSharingCloseGuard(shareRunning || setupRunning)
  useSharingUpdateNotice()
  const openSettings = useCallback(
    (section: SettingsSection = "default-model") => {
      if (section === "api-keys") void navigate({ to: "/settings/providers" })
      else if (section === "prompts") void navigate({ to: "/settings/prompts" })
      else void navigate({ to: "/settings/models" })
    },
    [navigate],
  )

  return (
    <SettingsContext value={{ openSettings }}>
      <UpdateDialogProvider>
        <div className="flex h-screen flex-col bg-background text-foreground">
          <Content className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <Outlet />
          </Content>
          <AppToaster />
          <VariantBar />
        </div>
      </UpdateDialogProvider>
    </SettingsContext>
  )
}
