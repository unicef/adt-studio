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

beforeEach(() => {
  dom = new JSDOM("<body><main><textarea></textarea><p>Feedback</p></main><div id='nav-container'></div></body>", {
    url: "http://localhost",
    pretendToBeVisual: true,
  });
  for (const key of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "MutationObserver", "getComputedStyle"] as const) {
    vi.stubGlobal(key, dom.window[key]);
  }
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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
  expect(main.lastElementChild!.scrollIntoView).toHaveBeenCalledWith({ block: "center", inline: "nearest" });
  act(() => button.click());
  expect(validate).toHaveBeenCalledOnce();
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
