import { useAtom, useAtomValue } from "jotai";
import { ArrowDown } from "lucide-react";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { pageEpochAtom } from "@/features/navigation/state/nav.atoms";
import { useTranslation } from "@/features/language/hooks/useTranslation";
import { Button } from "@/shared/ui/button";
import { submitVisibleAtom } from "@/features/activity/state/activity.atoms";
import { DockActivityActions } from "./DockActivityActions";
import { actionsBelowViewportAtom, shortcutVariantAtom } from "../state/shortcut-experiment";
import { ActivityShortcutExperiment } from "./ActivityShortcutExperiment";
import { StandaloneShortcutBar } from "./StandaloneShortcutBar";
import { EdgeShortcut } from "./EdgeShortcut";

export function InlineActivityActions({ standalone = false }: { standalone?: boolean }) {
  const pageEpoch = useAtomValue(pageEpochAtom);
  const submitVisible = useAtomValue(submitVisibleAtom);
  const actionsRef = useRef<HTMLDivElement>(null);
  const [belowViewport, setBelowViewport] = useAtom(actionsBelowViewportAtom);
  const variant = useAtomValue(shortcutVariantAtom);
  const { t } = useTranslation();
  const main = document.querySelector("main");

  useEffect(() => {
    const actions = actionsRef.current;
    if (!actions || !submitVisible) return;

    const viewport = window.visualViewport;
    const update = () => {
      const button = actions.querySelector("button");
      let bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight);
      if (variant) {
        const dock = document.querySelector<HTMLElement>('[data-standalone-shortcut-bar], body[nav-position="bottom"] [data-reader-dock]');
        if (dock) bottom = Math.min(bottom, dock.getBoundingClientRect().top);
      }
      setBelowViewport(!!button && button.getBoundingClientRect().top >= bottom);
    };
    const observer = new IntersectionObserver(update);
    observer.observe(actions);
    window.addEventListener("scroll", update, { capture: true, passive: true });
    window.addEventListener("resize", update);
    window.addEventListener("adt:dock-resize", update);
    viewport?.addEventListener("scroll", update, { passive: true });
    viewport?.addEventListener("resize", update);
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
      window.removeEventListener("adt:dock-resize", update);
      viewport?.removeEventListener("scroll", update);
      viewport?.removeEventListener("resize", update);
      setBelowViewport(false);
    };
  }, [main, pageEpoch, submitVisible, setBelowViewport, variant]);

  if (!main || !submitVisible) return null;

  const label = t("activity-scroll-to-actions", {}, "Go to activity controls");

  return (
    <>
      {variant && <ActivityShortcutExperiment main={main} />}
      {variant && standalone && <StandaloneShortcutBar />}
      {variant === "edge" && <EdgeShortcut key={pageEpoch} />}
      {createPortal(
        <div
          id="activity-inline-actions"
          ref={actionsRef}
          tabIndex={-1}
          className="relative flex w-full shrink-0 basis-full justify-center px-2 py-4 [&_button]:h-auto [&_button]:min-h-11 [&_button]:max-w-full [&_button]:whitespace-normal"
          onFocus={(event) => {
            if (event.target.matches(":focus-visible")) {
              event.target.scrollIntoView({ block: "nearest", inline: "nearest" });
            }
          }}
        >
          <DockActivityActions />
        </div>,
        main,
      )}
      {!variant && belowViewport && createPortal(
        <Button
          type="button"
          size="icon-lg"
          className="fixed right-3 bottom-[calc(var(--dock-height,0px)+1.5rem+env(safe-area-inset-bottom))] z-[56] rounded-full shadow-lg"
          aria-label={label}
          title={label}
          onClick={() => {
            const target = actionsRef.current;
            (target?.querySelector<HTMLButtonElement>("button:not(:disabled)") ?? target)?.focus();
            target?.scrollIntoView({ block: "center", inline: "nearest" });
          }}
        >
          <ArrowDown className="size-5" aria-hidden="true" />
        </Button>,
        document.getElementById("nav-container") ?? document.body,
      )}
    </>
  );
}
