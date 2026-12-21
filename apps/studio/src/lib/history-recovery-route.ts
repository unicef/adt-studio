import { settingsLinkFrom } from "@/components/app/screens/pipeline/book-settings/settingsFrom"

/**
 * Where "Inspect history" opens for a book: the History recovery section of the new pipeline's
 * Book settings when the user is in the new pipeline, else the classic book settings tab.
 */
export function historyRecoveryRoute(label: string, pathname = currentPathname()) {
  return pathname.startsWith("/pipeline/")
    ? ({ to: "/pipeline/$label/settings/$section", params: { label, section: "history" }, search: settingsLinkFrom(pathname.split("/")[3] ?? "") } as const)
    : ({ to: "/books/$label/$step/settings", params: { label, step: "book" }, search: { tab: "history" } } as const)
}

function currentPathname(): string {
  return typeof window === "undefined" ? "" : window.location.pathname
}
