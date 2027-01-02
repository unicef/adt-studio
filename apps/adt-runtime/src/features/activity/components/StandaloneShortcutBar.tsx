import { useAtomValue } from "jotai";
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { actionsBelowViewportAtom, shortcutVariantAtom } from "../state/shortcut-experiment";
import { ActivityShortcut } from "./ActivityShortcut";

export function StandaloneShortcutBar() {
  const variant = useAtomValue(shortcutVariantAtom);
  const below = useAtomValue(actionsBelowViewportAtom);
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  const visible = variant === "dock" || variant === "bar";
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const rootStyle = document.documentElement.style;
    const previousPadding = rootStyle.scrollPaddingBottom;
    const update = () => {
      const height = element.getBoundingClientRect().height;
      setHeight(height);
      rootStyle.scrollPaddingBottom = `${height}px`;
    };
    const observer = new ResizeObserver(update);
    observer.observe(element);
    update();
    return () => {
      observer.disconnect();
      rootStyle.scrollPaddingBottom = previousPadding;
    };
  }, [visible]);
  if (!visible) return null;
  return createPortal(
    <>
      <div aria-hidden="true" style={{ height }} />
      <div ref={ref} data-standalone-shortcut-bar="" className="fixed inset-x-0 bottom-0 z-[55] flex min-h-15 justify-center border-t bg-popover p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] text-popover-foreground">
        <div className={below ? "" : "invisible"} inert={!below || undefined}>
          <ActivityShortcut iconOnly={variant === "dock"} />
        </div>
      </div>
    </>,
    document.body,
  );
}
