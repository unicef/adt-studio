import { retryQuery } from "@/lib/query-retry"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { RouterProvider, createBrowserHistory, createRouter } from "@tanstack/react-router"
import { AppBootSkeleton } from "@/components/app/ui/BootSkeleton"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { I18nProvider } from "@lingui/react"
import { i18n } from "@lingui/core"
import { TooltipProvider } from "@/components/ui/tooltip"
import { LiveRegionAnnouncer } from "@/components/a11y/LiveRegionAnnouncer"
import { CloseGuardProvider } from "@/components/close-guard/CloseGuard"
import { usePreviewSettingsListener } from "@/hooks/use-preview-settings-listener"
import { messages as enMessages } from "./locales/en.po"
import { messages as ptBRMessages } from "./locales/pt-BR.po"
import { messages as esMessages } from "./locales/es.po"
import { messages as frMessages } from "./locales/fr.po"
import { messages as sqMessages } from "./locales/sq.po"
import { messages as ukMessages } from "./locales/uk.po"
import { getReleaseChannel } from "@/components/updates/release-banner-utils"
import { initTheme } from "@/lib/theme"
import { appLogoSrc } from "@/hooks/use-app-logo"
import { warmChromeImages } from "@/components/app/ui/warmChromeImages"
import { isElectron } from "@/lib/utils"
import { routeTree } from "./routeTree.gen"
import "./styles/globals.css"
import { LOCALES, activateLocale, getStoredLocale, matchSupportedLocale } from "./i18n/locales"
import type { AppLocale } from "./i18n/locales"
import { routerOrigin } from "./lib/router-origin"
export { LOCALES, type AppLocale } from "./i18n/locales"
import { scan } from "react-scan"

scan({
    enabled: import.meta.env.DEV,
})

// In Electron, match the OS languages against our supported locales for a
// sensible first-launch default. Returns null on the web (no `systemLocales`).
function detectOsLocale(): AppLocale | null {
  const osLocales = window.api?.systemLocales
  if (!osLocales || osLocales.length === 0) return null
  return matchSupportedLocale(osLocales)
}

// Priority: web ?lang override → stored preference → OS language → English.
function detectLocale(): AppLocale {
  const urlLang = new URLSearchParams(window.location.search).get("lang")
  if (urlLang && LOCALES.includes(urlLang as AppLocale)) return urlLang as AppLocale
  return getStoredLocale() ?? detectOsLocale() ?? "en"
}

i18n.load({ en: enMessages, "pt-BR": ptBRMessages, es: esMessages, fr: frMessages, sq: sqMessages, uk: ukMessages })
// activateLocale also sets <html lang> so screen readers use the correct voice.
activateLocale(detectLocale())

const appVersion = window.api?.version
if (appVersion && getReleaseChannel(appVersion) === "beta") {
  document.documentElement.classList.add("beta")
}
// The top bar's logo and the open book's cover start loading now, not when the bar first renders.
warmChromeImages(appLogoSrc(isElectron() ? appVersion : null))

if (import.meta.env.VITE_WORKSPACE_NAME) {
  // eslint-disable-next-line lingui/no-unlocalized-strings -- dev-only tab label; env var is unset in production builds
  document.title = `ADT Studio — ${import.meta.env.VITE_WORKSPACE_NAME}`
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      retry: retryQuery,
    },
  },
})

const router = createRouter({
  routeTree,
  context: { queryClient },
  rewrite: {
    input: ({ url }) => {
      const lang = url.searchParams.get("lang")
      if (lang && LOCALES.includes(lang as AppLocale)) {
        activateLocale(lang as AppLocale)
      }
      url.searchParams.delete("lang")
      return url
    },
    output: ({ url }) => {
      url.searchParams.set("lang", i18n.locale as AppLocale)
      return url
    },
  },
  history: createBrowserHistory(),
  origin: routerOrigin(),
  defaultPreload: "intent",
  defaultPendingComponent: AppBootSkeleton,
  defaultPendingMs: 120,
  defaultPendingMinMs: 300,
})

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router
  }
}

function PreviewSettingsListener(): null {
  usePreviewSettingsListener()
  return null
}

// Apply the user's stored theme and follow the OS while set to "system".
initTheme()

// Dev server: a change that reaches this file (a .po catalog, a module without its own hot-update
// boundary) runs it again, and a second createRoot on the same element freezes the tab. The second
// run reloads the page instead.
const hot = import.meta.hot
if (hot?.data.mounted) window.location.reload()
else {
  if (hot) hot.data.mounted = true
  mount()
}

function mount() {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <I18nProvider i18n={i18n}>
        <QueryClientProvider client={queryClient}>
          <TooltipProvider delayDuration={300}>
            <PreviewSettingsListener />
            <LiveRegionAnnouncer>
              <CloseGuardProvider>
                <RouterProvider router={router} />
              </CloseGuardProvider>
            </LiveRegionAnnouncer>
          </TooltipProvider>
        </QueryClientProvider>
      </I18nProvider>
    </StrictMode>,
  )
}
