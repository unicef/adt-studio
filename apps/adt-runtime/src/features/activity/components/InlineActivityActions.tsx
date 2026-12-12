import { useAtomValue } from "jotai";
import { createPortal } from "react-dom";
import { pageEpochAtom } from "@/features/navigation/state/nav.atoms";
import { DockActivityActions } from "./DockActivityActions";

export function InlineActivityActions() {
  useAtomValue(pageEpochAtom);
  const main = document.querySelector("main");
  if (!main) return null;

  return createPortal(
    <div
      className="relative flex w-full shrink-0 basis-full justify-center px-2 py-4 [&_button]:h-auto [&_button]:min-h-11 [&_button]:max-w-full [&_button]:whitespace-normal"
      onFocus={(event) => event.currentTarget.scrollIntoView({ block: "center", inline: "nearest" })}
    >
      <DockActivityActions />
    </div>,
    main,
  );
}
