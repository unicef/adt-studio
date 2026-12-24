// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { useState, type ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"

vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: ReactNode }) => <>{children}</> }))
const { Dialog, DialogContent, DialogTitle } = await import("./dialog")
const { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } = await import("./alert-dialog")

afterEach(cleanup)

/** Opened by state, with no Radix trigger, as most windows here are. */
function Screen({ kind, own }: { kind: "dialog" | "alert"; own?: (event: Event) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button onClick={() => setOpen(true)}>opener</button>
      <button>other</button>
      {kind === "dialog" ? (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent aria-describedby={undefined} onCloseAutoFocus={own}><DialogTitle>window</DialogTitle></DialogContent>
        </Dialog>
      ) : (
        <AlertDialog open={open} onOpenChange={setOpen}>
          <AlertDialogContent onCloseAutoFocus={own}><AlertDialogTitle>window</AlertDialogTitle><AlertDialogDescription>text</AlertDialogDescription><AlertDialogCancel>Cancel</AlertDialogCancel></AlertDialogContent>
        </AlertDialog>
      )}
    </>
  )
}
const openAndClose = async () => {
  const opener = screen.getByRole("button", { name: "opener" })
  opener.focus()
  fireEvent.click(opener)
  await waitFor(() => expect(document.activeElement?.closest("[role=dialog],[role=alertdialog]")).toBeTruthy())
  fireEvent.keyDown(document.activeElement!, { key: "Escape" })
  await waitFor(() => expect(screen.queryByText("window")).toBeNull())
}

it.each(["dialog", "alert"] as const)("a closed %s gives the focus back to the button that opened it, every time", async (kind) => {
  render(<Screen kind={kind} />)
  for (let time = 0; time < 2; time++) {
    await openAndClose()
    await waitFor(() => expect(document.activeElement?.textContent).toBe("opener"))
  }
})

it("leaves the focus to a window that places it itself", async () => {
  render(<Screen kind="dialog" own={(event) => { event.preventDefault(); screen.getByRole("button", { name: "other" }).focus() }} />)
  await openAndClose()
  await waitFor(() => expect(document.activeElement?.textContent).toBe("other"))
})
