// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { getDefaultStore } from "jotai"
import { TooltipProvider } from "@/shared/ui/tooltip"
import { translationsAtom } from "@/features/language/state/language.atoms"
import {
  submitEnabledAtom,
  submitLabelAtom,
  submitStateAtom,
  submitVisibleAtom,
  validateHandlerAtom,
  type SubmitState,
} from "@/features/activity/state/activity.atoms"
import { DockActivityActions } from "./DockActivityActions"

const store = getDefaultStore()

function reset() {
  store.set(translationsAtom, {})
  store.set(submitEnabledAtom, false)
  store.set(submitVisibleAtom, true)
  store.set(validateHandlerAtom, null)
  store.set(submitStateAtom, "submit")
  store.set(submitLabelAtom, null)
}

beforeEach(() => {
  document.body.innerHTML = '<div id="interface-container"></div>'
  reset()
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ""
  reset()
})

interface Setup {
  dict?: Record<string, string>
  state?: SubmitState
  override?: string | null
  enabled?: boolean
  withHandler?: boolean
}

function setup({
  dict = {},
  state = "submit",
  override = null,
  enabled = true,
  withHandler = true,
}: Setup = {}) {
  const validate = vi.fn()
  store.set(translationsAtom, dict)
  store.set(submitStateAtom, state)
  store.set(submitLabelAtom, override)
  store.set(submitEnabledAtom, enabled)
  // Jotai treats a function passed to `set` as an updater, so wrap it.
  store.set(validateHandlerAtom, () => (withHandler ? validate : null))
  render(
    <TooltipProvider delay={0}>
      <DockActivityActions />
    </TooltipProvider>,
  )
  return validate
}

function button() {
  return screen.getByRole("button") as HTMLButtonElement
}

/** Hover/focus the trigger and return the tooltip popup's text. */
async function tooltipText(): Promise<string | null> {
  const trigger = button()
  await act(async () => {
    fireEvent.pointerEnter(trigger, { pointerType: "mouse" })
    fireEvent.mouseEnter(trigger)
    fireEvent.mouseMove(trigger)
    trigger.focus()
  })
  const container = document.getElementById("interface-container")!
  await vi.waitFor(() => {
    if (!container.textContent) throw new Error("tooltip not open")
  })
  return container.textContent
}

/** Visible text, title and tooltip must all say the same readable thing. */
async function expectLabel(label: string) {
  const el = button()
  expect(el.textContent).toBe(label)
  expect(el.getAttribute("title")).toBe(label)
  expect(screen.getByRole("button", { name: label })).toBe(el)
  expect(await tooltipText()).toBe(label)
}

describe("DockActivityActions readable label fallback (#1122)", () => {
  it("shows readable Submit when the catalogue has no submit-text entry", async () => {
    setup({ dict: {} })
    await expectLabel("Submit")
    expect(screen.queryByText("submit-text")).toBeNull()
  })

  it("shows readable Next when the catalogue has no next entry", async () => {
    setup({ dict: {}, state: "next" })
    await expectLabel("Next")
    expect(screen.queryByText("next")).toBeNull()
  })

  it("falls back when the catalogue entries are empty strings", async () => {
    setup({ dict: { "submit-text": "", next: "" } })
    await expectLabel("Submit")
  })

  it("falls back to Next when the next entry is an empty string", async () => {
    setup({ dict: { "submit-text": "", next: "" }, state: "next" })
    await expectLabel("Next")
  })

  it("uses the translated submit label", async () => {
    setup({ dict: { "submit-text": "Enviar", next: "Siguiente" } })
    await expectLabel("Enviar")
  })

  it("uses the translated next label", async () => {
    setup({ dict: { "submit-text": "Enviar", next: "Siguiente" }, state: "next" })
    await expectLabel("Siguiente")
  })

  it("prefers a non-empty override over the translated and fallback labels", async () => {
    setup({ dict: { "submit-text": "Enviar" }, override: "Check answers" })
    await expectLabel("Check answers")
  })

  it("prefers a non-empty override in the next state with a missing catalogue", async () => {
    setup({ dict: {}, state: "next", override: "Continue" })
    await expectLabel("Continue")
  })

  it("preserves an explicit empty override in the submit state", () => {
    setup({ dict: {}, override: "" })
    expect(button().textContent).toBe("")
    expect(button().getAttribute("title")).toBe("")
  })

  it("preserves an explicit empty override in the next state", () => {
    setup({ dict: { next: "Siguiente" }, state: "next", override: "" })
    expect(button().textContent).toBe("")
    expect(button().getAttribute("title")).toBe("")
  })

  it("switches from Submit to Next when the submit state transitions", async () => {
    setup({ dict: {} })
    expect(button().textContent).toBe("Submit")
    await act(async () => store.set(submitStateAtom, "next"))
    await expectLabel("Next")
    expect(screen.queryByText("next")).toBeNull()
  })

  it("calls the validate handler when clicked while enabled", () => {
    const validate = setup({ dict: {} })
    expect(button().disabled).toBe(false)
    fireEvent.click(button())
    expect(validate).toHaveBeenCalledTimes(1)
  })

  it("is disabled, readable and inert when submit is not enabled", () => {
    const validate = setup({ dict: {}, enabled: false })
    const el = button()
    expect(el.disabled).toBe(true)
    expect(el.textContent).toBe("Submit")
    expect(el.getAttribute("title")).toBe("Submit")
    fireEvent.click(el)
    expect(validate).not.toHaveBeenCalled()
  })

  it("is disabled and readable when no validate handler is registered", () => {
    setup({ dict: {}, state: "next", withHandler: false })
    const el = button()
    expect(el.disabled).toBe(true)
    expect(el.textContent).toBe("Next")
    expect(el.getAttribute("title")).toBe("Next")
  })

  it("renders nothing when the submit button is hidden", () => {
    store.set(submitVisibleAtom, false)
    setup({ dict: {} })
    expect(screen.queryByRole("button")).toBeNull()
    expect(screen.queryByText("Submit")).toBeNull()
    expect(screen.queryByText("submit-text")).toBeNull()
  })
})
