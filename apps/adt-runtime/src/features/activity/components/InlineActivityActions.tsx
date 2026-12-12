import { useAtomValue } from "jotai";
import { ArrowDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { pageEpochAtom } from "@/features/navigation/state/nav.atoms";
import { useTranslation } from "@/features/language/hooks/useTranslation";
import { Button } from "@/shared/ui/button";
import { submitVisibleAtom } from "@/features/activity/state/activity.atoms";
import { DockActivityActions } from "./DockActivityActions";

export function InlineActivityActions() {
  const pageEpoch = useAtomValue(pageEpochAtom);
  const submitVisible = useAtomValue(submitVisibleAtom);
  const actionsRef = useRef<HTMLDivElement>(null);
  const [belowViewport, setBelowViewport] = useState(false);
  const { t } = useTranslation();
  const main = document.querySelector("main");

  useEffect(() => {
    const button = actionsRef.current?.querySelector("button");
    if (!button || !submitVisible) return;

    const observer = new IntersectionObserver(([entry]) => {
      setBelowViewport(
        !entry.isIntersecting &&
        entry.boundingClientRect.top >= (entry.rootBounds?.bottom ?? window.innerHeight),
      );
    });
    observer.observe(button);
    return () => observer.disconnect();
  }, [main, pageEpoch, submitVisible]);

  if (!main || !submitVisible) return null;

  const label = t("activity-scroll-to-actions", {}, "Go to activity controls");

  return (
    <>
      {createPortal(
        <div
          ref={actionsRef}
          tabIndex={-1}
          className="relative flex w-full shrink-0 basis-full justify-center px-2 py-4 [&_button]:h-auto [&_button]:min-h-11 [&_button]:max-w-full [&_button]:whitespace-normal"
          onFocus={(event) => event.currentTarget.scrollIntoView({ block: "center", inline: "nearest" })}
        >
          <DockActivityActions />
        </div>,
        main,
      )}
      {belowViewport && createPortal(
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
