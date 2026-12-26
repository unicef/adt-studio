import { atom, getDefaultStore } from "jotai";
import { ephemeralAtom } from "@/shared/state/persist";

export const SHORTCUT_VARIANTS = ["dock", "bar", "inline", "edge"] as const;
export const shortcutVariantAtom = ephemeralAtom<(typeof SHORTCUT_VARIANTS)[number] | null>(null);
export const dockShortcutVariantAtom = atom((get) => {
  const variant = get(shortcutVariantAtom);
  return variant === "dock" || variant === "bar" ? variant : null;
});
export const actionsBelowViewportAtom = ephemeralAtom(false);

export function initializeShortcutExperiment(): void {
  const requested = new URL(window.location.href).searchParams.get("activity-controls");
  let saved: string | null = null;
  try {
    saved = window.sessionStorage.getItem("activity-controls");
  } catch {}
  const variant = SHORTCUT_VARIANTS.find((value) => value === (requested ?? saved)) ?? null;
  getDefaultStore().set(shortcutVariantAtom, variant);
  if (variant) saveShortcutVariant(variant);
}

export function saveShortcutVariant(variant: (typeof SHORTCUT_VARIANTS)[number]): void {
  const url = new URL(window.location.href);
  url.searchParams.set("activity-controls", variant);
  window.history.replaceState(window.history.state, "", url);
  try {
    window.sessionStorage.setItem("activity-controls", variant);
  } catch {}
}
