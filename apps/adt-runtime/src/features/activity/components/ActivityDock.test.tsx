import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createStore, Provider } from "jotai";
import { ActivityDock } from "./ActivityDock";
import { TooltipProvider } from "@/shared/ui/tooltip";
import { DockContext } from "@/features/dock/context/dock-context";
import {
  activityModeAtom,
  submitEnabledAtom,
  submitStateAtom,
  submitVisibleAtom,
  validateHandlerAtom,
} from "@/features/activity/state/activity.atoms";
import { pageEpochAtom } from "@/features/navigation/state/nav.atoms";
import { embedModeAtom } from "@/shared/state/ui.atoms";
import { translationsAtom } from "@/features/language/state/language.atoms";

const viewport = vi.hoisted(() => ({ mobile: true }));
vi.mock("@/shared/hooks/use-is-mobile", () => ({
  useIsMobile: () => viewport.mobile,
}));

let dom: JSDOM;
let root: Root;
let store: ReturnType<typeof createStore>;
let reportIntersection: IntersectionObserverCallback;
let observedTarget: Element;
let disconnect: ReturnType<typeof vi.fn>;

beforeEach(() => {
  dom = new JSDOM("<body><main><textarea></textarea><p>Feedback</p></main><div id='nav-container'></div></body>", {
    url: "http://localhost",
    pretendToBeVisual: true,
  });
  for (const key of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "MutationObserver", "getComputedStyle"] as const) {
    vi.stubGlobal(key, dom.window[key]);
  }
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  disconnect = vi.fn();
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: IntersectionObserverCallback) {
      reportIntersection = callback;
    }
    observe(element: Element) {
      observedTarget = element;
    }
    disconnect = disconnect;
  });
  dom.window.HTMLElement.prototype.scrollIntoView = vi.fn();
  viewport.mobile = true;
  store = createStore();
  store.set(activityModeAtom, true);
  store.set(submitEnabledAtom, true);
  store.set(translationsAtom, { "submit-text": "Submit" });
  root = createRoot(document.getElementById("nav-container")!);
});

afterEach(async () => {
  await act(async () => root.unmount());
  dom.window.close();
  vi.unstubAllGlobals();
});

function renderDock(shouldHide = false, isTop = false) {
  act(() => {
    root.render(
      <Provider store={store}>
        <TooltipProvider>
          <DockContext.Provider value={{
            ref: { current: null },
            popoverSide: isTop ? "bottom" : "top",
            isCompact: false,
            isTop,
            shouldHide,
            isSpread: false,
          }}>
            <ActivityDock />
          </DockContext.Provider>
        </TooltipProvider>
      </Provider>,
    );
  });
}

it.each([false, true])("places mobile Submit after activity content even when the dock is hidden (%s)", (isTop) => {
  const validate = vi.fn();
  store.set(validateHandlerAtom, () => validate);
  renderDock(true, isTop);
  const main = document.querySelector("main")!;
  const button = main.querySelector("button")!;
  expect(button.disabled).toBe(false);
  expect(main.lastElementChild?.contains(button)).toBe(true);
  expect(document.getElementById("nav-container")!.querySelector("button")).toBeNull();
  expect(document.body.hasAttribute("data-activity-dock")).toBe(false);
  expect(button.closest(".fixed, .opacity-0, .pointer-events-none")).toBeNull();
  button.focus();
  expect(document.activeElement).toBe(button);
  expect(button.scrollIntoView).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
  act(() => button.click());
  expect(validate).toHaveBeenCalledOnce();
});

it("does not scroll Submit when pointer focus is not focus-visible", () => {
  renderDock();
  const button = document.querySelector<HTMLButtonElement>("main button")!;
  vi.spyOn(button, "matches").mockReturnValue(false);
  button.focus();
  expect(document.activeElement).toBe(button);
  expect(button.scrollIntoView).not.toHaveBeenCalled();
});

it("moves mobile controls into the replacement main after soft navigation", () => {
  renderDock();
  const previous = document.querySelector("main")!;
  const next = document.createElement("main");
  previous.replaceWith(next);
  act(() => store.set(pageEpochAtom, 1));
  expect(next.querySelector("button")).not.toBeNull();
  expect(previous.querySelector("button")).toBeNull();
});

it("does not add controls when the activity hides Submit", () => {
  store.set(submitVisibleAtom, false);
  renderDock();
  expect(document.querySelector("button")).toBeNull();
});

it("preserves the desktop floating control and its reserved space", () => {
  viewport.mobile = false;
  renderDock();
  expect(document.querySelector("main button")).toBeNull();
  expect(document.querySelector("#nav-container .fixed button")).not.toBeNull();
  expect(document.body.getAttribute("data-activity-dock")).toBe("bottom");
});

it("keeps embed Next hidden on mobile", () => {
  store.set(embedModeAtom, true);
  store.set(submitStateAtom, "next");
  renderDock();
  expect(document.querySelector("button")).toBeNull();
});

it("removes the floating dock reservation when resizing to mobile", () => {
  viewport.mobile = false;
  renderDock();
  viewport.mobile = true;
  renderDock();
  expect(document.body.hasAttribute("data-activity-dock")).toBe(false);
  expect(document.querySelector("main button")).not.toBeNull();
  expect(document.querySelector("#nav-container .fixed")).toBeNull();
});

function reportButtonPosition(top: number, isIntersecting: boolean) {
  document.querySelector("main button")!.getBoundingClientRect = () => ({
    top,
    bottom: top + 50,
  } as DOMRect);
  act(() => reportIntersection([{
    target: observedTarget,
    isIntersecting,
    boundingClientRect: { top },
    rootBounds: { bottom: 640 },
  } as IntersectionObserverEntry], {} as IntersectionObserver));
}

it("shows an icon-only shortcut on the right only while Submit is below the viewport", () => {
  renderDock();
  expect(observedTarget).toBe(document.querySelector("main")!.lastElementChild);
  reportButtonPosition(900, false);
  const shortcut = document.querySelector<HTMLButtonElement>("#nav-container button")!;
  expect(shortcut.getAttribute("aria-label")).toBe("Go to activity controls");
  expect(shortcut.textContent).toBe("");
  expect(shortcut.querySelector("svg")).not.toBeNull();
  expect(shortcut.classList.contains("right-3")).toBe(true);
  reportButtonPosition(500, true);
  expect(document.querySelector("#nav-container button")).toBeNull();
  reportButtonPosition(-100, false);
  expect(document.querySelector("#nav-container button")).toBeNull();
});

it.each(["window", "nested"])("shows the shortcut again on %s scroll without another intersection notification", (source) => {
  renderDock();
  reportButtonPosition(900, false);
  reportButtonPosition(500, true);
  expect(document.querySelector("#nav-container button")).toBeNull();
  document.querySelector("main button")!.getBoundingClientRect = () => ({
    top: 900,
    bottom: 950,
  } as DOMRect);
  const scrollTarget = source === "window" ? window : document.querySelector("main")!;
  act(() => scrollTarget.dispatchEvent(new dom.window.Event("scroll")));
  expect(document.querySelector("#nav-container button")).not.toBeNull();
  reportButtonPosition(500, true);
  expect(document.querySelector("#nav-container button")).toBeNull();
  document.querySelector("main button")!.getBoundingClientRect = () => ({
    top: 900,
    bottom: 950,
  } as DOMRect);
  act(() => scrollTarget.dispatchEvent(new dom.window.Event("scroll")));
  expect(document.querySelector("#nav-container button")).not.toBeNull();
});

it.each([true, false])("scrolls to the activity controls without submitting (enabled: %s)", (enabled) => {
  const validate = vi.fn();
  store.set(validateHandlerAtom, () => validate);
  store.set(submitEnabledAtom, enabled);
  renderDock();
  reportButtonPosition(900, false);
  const shortcut = document.querySelector<HTMLButtonElement>("#nav-container button")!;
  const main = document.querySelector("main")!;
  act(() => shortcut.click());
  expect(main.lastElementChild!.scrollIntoView).toHaveBeenCalledWith({ block: "center", inline: "nearest" });
  expect(document.activeElement).toBe(enabled ? main.querySelector("button") : main.lastElementChild);
  expect(validate).not.toHaveBeenCalled();
});

it("disconnects the old observer and watches the new controls after soft navigation", () => {
  renderDock();
  const previousTarget = observedTarget;
  document.querySelector("main")!.replaceWith(document.createElement("main"));
  act(() => store.set(pageEpochAtom, 1));
  expect(disconnect).toHaveBeenCalledOnce();
  expect(observedTarget).not.toBe(previousTarget);
  expect(observedTarget).toBe(document.querySelector("main")!.lastElementChild);
});

it("updates shortcut presence on simulated visual viewport changes", () => {
  const viewport = Object.assign(new dom.window.EventTarget(), { height: 640, offsetTop: 0 });
  Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
  renderDock();
  reportButtonPosition(500, true);
  expect(document.querySelector("#nav-container button")).toBeNull();
  viewport.height = 280;
  act(() => viewport.dispatchEvent(new dom.window.Event("resize")));
  expect(document.querySelector("#nav-container button")).not.toBeNull();
  viewport.offsetTop = 300;
  act(() => viewport.dispatchEvent(new dom.window.Event("scroll")));
  expect(document.querySelector("#nav-container button")).toBeNull();
});
