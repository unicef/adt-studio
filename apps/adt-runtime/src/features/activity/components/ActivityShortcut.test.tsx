import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createStore, Provider } from "jotai";
import { ActivityShortcut } from "./ActivityShortcut";

let dom: JSDOM;
let root: Root;

beforeEach(() => {
  dom = new JSDOM('<body><main><div id="activity-inline-actions" tabindex="-1"><button>Submit</button></div></main><div id="root"></div></body>', {
    url: "http://localhost",
    pretendToBeVisual: true,
  });
  for (const key of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "MutationObserver", "getComputedStyle"] as const) {
    vi.stubGlobal(key, dom.window[key]);
  }
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  dom.window.HTMLElement.prototype.scrollIntoView = vi.fn();
  root = createRoot(document.getElementById("root")!);
});

afterEach(async () => {
  await act(async () => root.unmount());
  dom.window.close();
  vi.unstubAllGlobals();
});

it.each([true, false])("focuses the inline controls without validating (Submit enabled: %s)", (enabled) => {
  const target = document.getElementById("activity-inline-actions")!;
  const submit = target.querySelector("button")!;
  submit.disabled = !enabled;
  const validate = vi.fn();
  submit.addEventListener("click", validate);
  act(() => root.render(<Provider store={createStore()}><ActivityShortcut /></Provider>));
  const shortcut = document.querySelector<HTMLButtonElement>("#root button")!;
  expect(shortcut.getAttribute("aria-label")).toBe("Go to Submit");
  expect(shortcut.getAttribute("aria-controls")).toBe(target.id);
  act(() => shortcut.click());
  expect(document.activeElement).toBe(enabled ? submit : target);
  expect(target.scrollIntoView).toHaveBeenCalledOnce();
  expect(validate).not.toHaveBeenCalled();
});
