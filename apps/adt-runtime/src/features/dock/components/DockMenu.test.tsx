// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { createRef } from "react"
import { getDefaultStore } from "jotai"
import { readerUiAtom } from "@/shared/state/ui.atoms"
import { TooltipProvider } from "@/shared/ui/tooltip"
import { AudioPlayerProvider } from "@/features/audio/hooks/AudioPlayerContext"
import { DockContext } from "@/features/dock/context/dock-context"
import { DockMenu } from "./DockMenu"

vi.mock("@/shared/hooks/use-is-mobile", () => ({ useIsMobile: () => false }))

const store = getDefaultStore()

afterEach(() => {
  cleanup()
  store.set(readerUiAtom, null)
})

it("renders the toolbar buttons in the designed order, so focus follows what the reader sees", () => {
  store.set(readerUiAtom, { toolbar_order: ["settings", "language", "glossary"] })
  render(
    <TooltipProvider>
      <AudioPlayerProvider>
        <DockContext.Provider
          value={{
            ref: createRef<HTMLDivElement>(),
            popoverSide: "top",
            isSpread: true,
            isTop: false,
            isCompact: false,
            shouldHide: false,
            isVertical: false,
            edge: "bottom",
            buttonStyle: "icon",
          }}
        >
          <DockMenu />
        </DockContext.Provider>
      </AudioPlayerProvider>
    </TooltipProvider>,
  )

  const buttons = screen.getAllByRole("button")
  expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual(["sidebar-settings", "language-label"])
  for (const button of buttons) expect(button.style.order).toBe("")
})
