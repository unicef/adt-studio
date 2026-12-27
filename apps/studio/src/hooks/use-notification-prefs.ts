import { createLocalPrefs } from "./local-prefs"

export const TOAST_POSITIONS = [
  "top-left",
  "top-center",
  "top-right",
  "bottom-left",
  "bottom-center",
  "bottom-right",
] as const

export type ToastPosition = (typeof TOAST_POSITIONS)[number]

export const AUTO_DISMISS_DELAYS = [4, 6, 10] as const

export interface NotificationPrefs {
  position: ToastPosition
  sound: boolean
  autoDismiss: boolean
  autoDelay: number
  /** Whether a native OS notification fires when the desktop window is unfocused. */
  osNotifications: boolean
}

const STORAGE_KEY = "adt.notifications"

const DEFAULTS: NotificationPrefs = {
  position: "bottom-right",
  sound: true,
  autoDismiss: true,
  autoDelay: 4,
  osNotifications: true,
}

const prefs = createLocalPrefs<NotificationPrefs>(STORAGE_KEY, DEFAULTS, (parsed) => ({
  position: TOAST_POSITIONS.includes(parsed.position as ToastPosition) ? (parsed.position as ToastPosition) : DEFAULTS.position,
  sound: typeof parsed.sound === "boolean" ? parsed.sound : DEFAULTS.sound,
  autoDismiss: typeof parsed.autoDismiss === "boolean" ? parsed.autoDismiss : DEFAULTS.autoDismiss,
  autoDelay: AUTO_DISMISS_DELAYS.includes(parsed.autoDelay as (typeof AUTO_DISMISS_DELAYS)[number]) ? (parsed.autoDelay as number) : DEFAULTS.autoDelay,
  osNotifications: typeof parsed.osNotifications === "boolean" ? parsed.osNotifications : DEFAULTS.osNotifications,
}))

export const getNotificationPrefs = prefs.get
export const setNotificationPrefs = prefs.set

export function useNotificationPrefs() {
  return prefs.use()
}
