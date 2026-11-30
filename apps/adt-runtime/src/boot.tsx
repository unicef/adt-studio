// First, before any module can append a <style> to <head> — see page-head.ts.
import "@/features/navigation/lib/page-head"
import "@/styles/globals.css"

import React from "react"
import { createRoot, type Root } from "react-dom/client"
import { Provider as JotaiProvider, getDefaultStore } from "jotai"
import { ChromeRoot } from "@/app/ChromeRoot"
import { NavRoot } from "@/app/NavRoot"
import { ChromeErrorBoundary } from "@/app/ChromeErrorBoundary"
import { subscribeReaderSourcePreview } from "@/features/reader-source/preview"
import {
  bootRuntime,
  subscribeLanguageChanges,
  subscribePreviewSettings,
} from "@/app/lifecycle"
import { subscribeSoftNavHistory } from "@/features/navigation/lib/page-swap"
import { subscribeReaderUiPreview } from "@/features/reader-ui/runtime/reader-ui"
import { describeInitError, showErrorToast, showMainContent } from "@/shared/lib/errors"

const sharedStore = getDefaultStore()

declare global {
  interface Window {
    __adtRuntime?: {
      booted: boolean
      chromeRoot?: Root
      navRoot?: Root
      unsubscribe?: () => void
    }
  }
}

function ensureContainer(id: string): HTMLElement | null {
  const existing = document.getElementById(id)
  if (existing) return existing
  const el = document.createElement("div")
  el.id = id
  el.className = "relative z-10"
  document.body.appendChild(el)
  return el
}

function mount(): void {
  if (window.__adtRuntime?.booted) return
  const interfaceContainer = ensureContainer("interface-container")
  const navContainer = ensureContainer("nav-container")
  if (!interfaceContainer || !navContainer) return

  interfaceContainer.style.zIndex = "60"
  navContainer.style.zIndex = "50"

  // Opt in before React mounts: the prefetcher must know this reader owns
  // navigation even while boot is still fetching its manifests.
  const unsubSoftNav = subscribeSoftNavHistory()
  const unsubReaderPreview = subscribeReaderSourcePreview()

  const chromeRoot = createRoot(interfaceContainer)
  chromeRoot.render(
    <React.StrictMode>
      <JotaiProvider store={sharedStore}>
        <ChromeErrorBoundary>
          <ChromeRoot />
        </ChromeErrorBoundary>
      </JotaiProvider>
    </React.StrictMode>,
  )

  const navRoot = createRoot(navContainer)
  navRoot.render(
    <React.StrictMode>
      <JotaiProvider store={sharedStore}>
        <ChromeErrorBoundary>
          <NavRoot />
        </ChromeErrorBoundary>
      </JotaiProvider>
    </React.StrictMode>,
  )

  const runtime = {
    booted: true,
    chromeRoot,
    navRoot,
    unsubscribe: () => {
      unsubSoftNav()
      unsubReaderPreview()
    },
  }
  window.__adtRuntime = runtime

  // Async boot — load config + translations + manifests, then signal
  // language-change subscription so the sidebar selector triggers reloads.
  void bootRuntime()
    .then(() => {
      if (window.__adtRuntime !== runtime) return
      const unsubLanguage = subscribeLanguageChanges()
      const unsubPreview = subscribePreviewSettings()
      // After boot, so a live draft from the Studio Reader step lands on top
      // of the packaged config instead of being overwritten by it.
      const unsubReaderUi = subscribeReaderUiPreview()
      runtime.unsubscribe = () => {
        unsubLanguage()
        unsubPreview()
        unsubReaderUi()
        unsubSoftNav()
        unsubReaderPreview()
      }
    })
    .catch((err) => {
      console.error("ADT runtime boot failed", err)
      showErrorToast(describeInitError(err))
      showMainContent()
    })
}

function teardown(): void {
  if (!window.__adtRuntime) return
  try {
    window.__adtRuntime.unsubscribe?.()
    window.__adtRuntime.chromeRoot?.unmount()
    window.__adtRuntime.navRoot?.unmount()
  } catch (err) {
    console.warn("ADT runtime teardown error", err)
  }
  window.__adtRuntime = undefined
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount, { once: true })
  } else {
    mount()
  }
  window.addEventListener("beforeunload", teardown)
}
