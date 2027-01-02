import { useAtomValue } from "jotai";
import { ArrowDown } from "lucide-react";
import { useDockContext } from "@/features/dock/context/dock-context";
import { useTranslation } from "@/features/language/hooks/useTranslation";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/lib/utils";
import { activityModeAtom, submitVisibleAtom } from "../state/activity.atoms";
import { actionsBelowViewportAtom, shortcutVariantAtom } from "../state/shortcut-experiment";

export function ActivityShortcut({ iconOnly = false, onActivate }: { iconOnly?: boolean; onActivate?: () => void }) {
  const { t } = useTranslation();
  const label = t("activity-go-to-submit", {}, "Go to Submit");
  return (
    <Button
      type="button"
      size={iconOnly ? "icon-lg" : "lg"}
      className={cn("h-auto min-h-[44px] max-w-full gap-2 whitespace-normal py-[8px]", iconOnly && "w-[44px]")}
      aria-label={label}
      aria-controls="activity-inline-actions"
      title={label}
      onClick={() => {
        const target = document.getElementById("activity-inline-actions");
        (target?.querySelector<HTMLButtonElement>("button:not(:disabled)") ?? target)?.focus({ preventScroll: true });
        target?.scrollIntoView({ block: "center", inline: "nearest" });
        onActivate?.();
      }}
    >
      <ArrowDown className="size-[24px] shrink-0" aria-hidden="true" />
      {!iconOnly && label}
    </Button>
  );
}

export function ActivityDockShortcut({ bar = false }: { bar?: boolean }) {
  const variant = useAtomValue(shortcutVariantAtom);
  const below = useAtomValue(actionsBelowViewportAtom);
  const activity = useAtomValue(activityModeAtom);
  const visible = useAtomValue(submitVisibleAtom);
  const { isTop } = useDockContext();
  if (!activity || !visible || variant !== (bar ? "bar" : "dock")) return null;
  return (
    <div
      aria-hidden={!below || undefined}
      inert={!below || undefined}
      className={cn(bar ? "flex w-full basis-full justify-center" : "shrink-0", bar && (isTop ? "order-last" : "order-first"), !below && "invisible")}
    >
      <ActivityShortcut iconOnly={!bar} />
    </div>
  );
}
