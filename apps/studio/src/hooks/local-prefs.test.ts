// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest"

async function load<M>(key: string, saved: string | undefined, path: string): Promise<M> {
  localStorage.clear()
  if (saved !== undefined) localStorage.setItem(key, saved)
  vi.resetModules()
  return (await import(/* @vite-ignore */ path)) as M
}

type Library = typeof import("./use-library-prefs")
type Notifications = typeof import("./use-notification-prefs")

describe("prefs saved through createLocalPrefs", () => {
  beforeEach(() => localStorage.clear())

  it("loads saved library prefs", async () => {
    const m = await load<Library>("adt.library", JSON.stringify({ sort: "title", group: "attention", view: "list" }), "./use-library-prefs")
    expect(m.getLibraryPrefs()).toEqual({ sort: "title", group: "attention", view: "list" })
  })

  it("replaces a bad library field with its default and keeps the rest", async () => {
    const m = await load<Library>("adt.library", JSON.stringify({ sort: "colour", view: "list" }), "./use-library-prefs")
    expect(m.getLibraryPrefs()).toEqual({ sort: "recent", group: "none", view: "list" })
  })

  it("loads saved notification prefs", async () => {
    const saved = { position: "top-left", sound: false, autoDismiss: false, autoDelay: 10, osNotifications: false }
    const m = await load<Notifications>("adt.notifications", JSON.stringify(saved), "./use-notification-prefs")
    expect(m.getNotificationPrefs()).toEqual(saved)
  })

  it("falls back to the notification defaults when the saved value isn't JSON", async () => {
    const m = await load<Notifications>("adt.notifications", "{oops", "./use-notification-prefs")
    expect(m.getNotificationPrefs()).toEqual({ position: "bottom-right", sound: true, autoDismiss: true, autoDelay: 4, osNotifications: true })
  })

  it("saves a change and keeps the other fields", async () => {
    const m = await load<Notifications>("adt.notifications", undefined, "./use-notification-prefs")
    m.setNotificationPrefs({ sound: false })
    expect(JSON.parse(localStorage.getItem("adt.notifications") ?? "{}")).toMatchObject({ sound: false, position: "bottom-right" })
  })
})
