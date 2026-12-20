import { useAtom } from "jotai";
import { useId, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "@/features/language/hooks/useTranslation";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";
import { saveShortcutVariant, shortcutVariantAtom, SHORTCUT_VARIANTS } from "../state/shortcut-experiment";
import { ActivityShortcut } from "./ActivityShortcut";

export function ActivityShortcutExperiment({ main }: { main: HTMLElement }) {
  const [variant, setVariant] = useAtom(shortcutVariantAtom);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const id = useId();
  const { t } = useTranslation();
  const labels = {
    dock: t("activity-variant-dock", {}, "1. Arrow in navigation bar"),
    bar: t("activity-variant-bar", {}, "2. Additional action row"),
    inline: t("activity-variant-inline", {}, "3. Link before the activity"),
    edge: t("activity-variant-edge", {}, "4. Retractable arrow on the edge"),
  };

  useLayoutEffect(() => {
    const host = document.createElement("div");
    host.setAttribute("data-activity-experiment", "");
    main.prepend(host);
    setContainer(host);
    return () => host.remove();
  }, [main]);

  if (!container || !variant) return null;
  return createPortal(
    <div className="mx-2 my-3 flex flex-col gap-2 rounded-lg border bg-background p-3 text-foreground">
      <label htmlFor={id} className="text-sm font-medium">
        {t("activity-variant-label", {}, "Test activity controls")}
      </label>
      <Select
        value={variant}
        items={SHORTCUT_VARIANTS.map((value) => ({ value, label: labels[value] }))}
        onValueChange={(value) => {
          const next = SHORTCUT_VARIANTS.find((variant) => variant === value);
          if (!next) return;
          saveShortcutVariant(next);
          setVariant(next);
        }}
      >
        <SelectTrigger id={id} className="h-auto min-h-11 w-full whitespace-normal">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {SHORTCUT_VARIANTS.map((value) => <SelectItem key={value} value={value} className="min-h-[44px] whitespace-normal">{labels[value]}</SelectItem>)}
        </SelectContent>
      </Select>
      {variant === "inline" && (
        <div className="flex flex-col items-start gap-2">
          <p className="text-base">{t("activity-submit-hint", {}, "Submit your response at the end of this activity.")}</p>
          <ActivityShortcut />
        </div>
      )}
    </div>,
    container,
  );
}
