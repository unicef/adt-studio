import { useAtomValue } from "jotai";
import { ChevronLeft } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "@/features/language/hooks/useTranslation";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/lib/utils";
import { reduceMotionAtom } from "@/shared/state/ui.atoms";
import { actionsBelowViewportAtom } from "../state/shortcut-experiment";
import { ActivityShortcut } from "./ActivityShortcut";

function overlaps(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

export function EdgeShortcut() {
  const below = useAtomValue(actionsBelowViewportAtom);
  const reduceMotion = useAtomValue(reduceMotionAtom);
  const [expanded, setExpanded] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const { t } = useTranslation();
  const label = t("activity-submit-shortcut", {}, "Submit shortcut");
  const shown = below || focusWithin;

  if (!shown && expanded) setExpanded(false);

  useEffect(() => {
    if (!expanded) return;
    const collapseIfCovering = (event: FocusEvent) => {
      const root = rootRef.current;
      if (!root || !(event.target instanceof Element) || root.contains(event.target)) return;
      if (overlaps(root.getBoundingClientRect(), event.target.getBoundingClientRect())) setExpanded(false);
    };
    document.addEventListener("focusin", collapseIfCovering);
    return () => document.removeEventListener("focusin", collapseIfCovering);
  }, [expanded]);

  if (!shown) return null;

  return createPortal(
    <div
      ref={rootRef}
      data-activity-edge-shortcut=""
      className={cn(
        "fixed end-0 bottom-[calc(var(--dock-height,0px)+1.5rem+env(safe-area-inset-bottom))] z-[56] flex max-w-[calc(100vw-16px)] items-center rounded-s-xl bg-popover text-popover-foreground shadow-lg ring-1 ring-border",
        !reduceMotion && "motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-out",
        !expanded && "ltr:translate-x-[calc(100%-24px)] rtl:-translate-x-[calc(100%-24px)]",
      )}
      onFocus={() => setFocusWithin(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocusWithin(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !expanded) return;
        event.stopPropagation();
        setExpanded(false);
        toggleRef.current?.focus();
      }}
    >
      <Button
        ref={toggleRef}
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        aria-label={label}
        title={label}
        variant="ghost"
        className="h-[48px] w-[24px] min-w-0 shrink-0 rounded-none rounded-s-xl p-0"
        onClick={() => setExpanded((value) => !value)}
      >
        <ChevronLeft className={cn("size-[20px] rtl:rotate-180", expanded && "rotate-180 rtl:rotate-0")} aria-hidden="true" />
      </Button>
      <div
        id={panelId}
        inert={!expanded || undefined}
        className="min-w-0 py-[8px] pe-[8px]"
      >
        <ActivityShortcut onActivate={() => setExpanded(false)} />
      </div>
    </div>,
    document.getElementById("nav-container") ?? document.body,
  );
}
