import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import { getDefaultStore } from "jotai";
import { initializeShortcutExperiment, saveShortcutVariant, shortcutVariantAtom } from "./shortcut-experiment";

let dom: JSDOM;

beforeEach(() => {
  dom = new JSDOM("", { url: "http://localhost/activity.html" });
  vi.stubGlobal("window", dom.window);
});

afterEach(() => {
  getDefaultStore().set(shortcutVariantAtom, null);
  dom.window.close();
  vi.unstubAllGlobals();
});

it("leaves normal readers unchanged without an experiment selection", () => {
  initializeShortcutExperiment();
  expect(getDefaultStore().get(shortcutVariantAtom)).toBeNull();
});

it.each(["dock", "bar", "inline"] as const)("restores %s from the URL and across page navigation", (variant) => {
  window.history.replaceState({ page: 1 }, "", `?activity-controls=${variant}`);
  initializeShortcutExperiment();
  expect(getDefaultStore().get(shortcutVariantAtom)).toBe(variant);
  expect(window.history.state).toEqual({ page: 1 });
  window.history.replaceState(null, "", "/next.html");
  initializeShortcutExperiment();
  expect(getDefaultStore().get(shortcutVariantAtom)).toBe(variant);
  expect(new URL(window.location.href).searchParams.get("activity-controls")).toBe(variant);
});

it("rejects unknown variant identifiers", () => {
  window.history.replaceState(null, "", "?activity-controls=unknown");
  initializeShortcutExperiment();
  expect(getDefaultStore().get(shortcutVariantAtom)).toBeNull();
});

it("saves a new choice without discarding other query parameters or history state", () => {
  window.history.replaceState({ page: 2 }, "", "?language=es#response");
  saveShortcutVariant("bar");
  expect(new URL(window.location.href).searchParams.get("language")).toBe("es");
  expect(window.location.hash).toBe("#response");
  expect(window.history.state).toEqual({ page: 2 });
  initializeShortcutExperiment();
  expect(getDefaultStore().get(shortcutVariantAtom)).toBe("bar");
});
