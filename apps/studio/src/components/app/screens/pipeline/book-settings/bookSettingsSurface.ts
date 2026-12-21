import { useRouterState, type AnyRouter } from "@tanstack/react-router"
import { settingsOpener } from "../settings/StepSettingsDialog/settingsOpener"
import { resolveBookSettingsSection } from "./sections"

/** The search key that holds the open Book settings section; like `preview`, it sits on whatever step is open. */
export const BOOK_SETTINGS_PARAM = "book-settings"

function setParam(router: AnyRouter, section: string | null, options: { replace: boolean; hash?: string; force?: boolean }) {
  return router.navigate({
    to: router.state.location.pathname,
    search: (previous: Record<string, unknown>) => {
      const next = { ...previous }
      if (section === null) delete next[BOOK_SETTINGS_PARAM]
      else next[BOOK_SETTINGS_PARAM] = section
      return next
    },
    replace: options.replace,
    hash: options.hash,
    ignoreBlocker: options.force,
  } as never)
}

let opener: HTMLElement | null = null

/** Where focus returns when the window closes. Read at the click: the menu it opens from is gone when the window mounts. */
export const bookSettingsOpener = () => opener

/** Opens the Book settings window over the step on screen, which stays mounted: nothing reloads. */
export function openBookSettingsSurface(router: AnyRouter, section: string, anchor?: string) {
  opener = settingsOpener(document.activeElement)
  void setParam(router, resolveBookSettingsSection(section), { replace: false, hash: anchor })
}

/** Sections replace each other in history: Back leaves the window instead of walking its sections. */
export function showBookSettingsSection(router: AnyRouter, section: string, anchor?: string) {
  void setParam(router, section, { replace: true, hash: anchor })
}

/** `force` skips the unsaved-changes question (Cancel already dropped the edits). */
export function closeBookSettingsSurface(router: AnyRouter, { force = false }: { force?: boolean } = {}) {
  void setParam(router, null, { replace: true, force })
}

export function useOpenBookSettingsSection(): string | null {
  return useRouterState({
    select: (state) => {
      const value = (state.location.search as Record<string, unknown>)[BOOK_SETTINGS_PARAM]
      return typeof value === "string" && value ? resolveBookSettingsSection(value) : null
    },
  })
}
