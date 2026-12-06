// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, render } from "@testing-library/react"
import { getDefaultStore } from "jotai"
import { appConfigAtom, configAppliedAtom } from "@/shared/state/config.atoms"
import { embedModeAtom, uppercaseAtom } from "@/shared/state/ui.atoms"
import { useUppercaseSync } from "@/features/settings/hooks/useUppercaseSync"
import {
  KEEP_CASE_ELEMENTS,
  UPPERCASE_ATTRIBUTE,
  UPPERCASE_CSS,
  UPPERCASE_STYLE_ID,
  applyUppercase,
  uppercaseAvailable,
} from "./uppercase"

const store = getDefaultStore()
const baseConfig = { languages: { available: ["en"], default: "en" }, features: {} }

function Sync() {
  useUppercaseSync()
  return null
}

afterEach(() => {
  cleanup()
  document.documentElement.removeAttribute(UPPERCASE_ATTRIBUTE)
  document.getElementById(UPPERCASE_STYLE_ID)?.remove()
  store.set(uppercaseAtom, false)
  store.set(embedModeAtom, false)
  store.set(appConfigAtom, baseConfig)
  store.set(configAppliedAtom, false)
  localStorage.clear()
})

describe("applyUppercase", () => {
  it("AC-1: sets data-uppercase on <html> when on and removes it when off", () => {
    expect(applyUppercase(true)).toBe(true)
    expect(document.documentElement.hasAttribute(UPPERCASE_ATTRIBUTE)).toBe(true)
    expect(applyUppercase(true)).toBe(false)
    expect(applyUppercase(false)).toBe(true)
    expect(document.documentElement.hasAttribute(UPPERCASE_ATTRIBUTE)).toBe(false)
  })

  it("AC-3: adds the reader's rule once, outside the page-scoped head nodes", () => {
    applyUppercase(true)
    applyUppercase(false)
    applyUppercase(true)
    const styles = document.querySelectorAll(`#${UPPERCASE_STYLE_ID}`)
    expect(styles).toHaveLength(1)
    expect(styles[0].parentElement).toBe(document.head)
    expect(styles[0].hasAttribute("data-adt-page-head")).toBe(false)
  })

  it("AC-4: leaves page text and typed values unchanged", () => {
    document.body.innerHTML = `<p id="p">Montevideo is a city</p><input id="i" value="montevideo">`
    try {
      applyUppercase(true)
      expect(document.getElementById("p")!.textContent).toBe("Montevideo is a city")
      expect((document.getElementById("i") as HTMLInputElement).value).toBe("montevideo")
    } finally {
      document.body.innerHTML = ""
    }
  })
})

describe("the uppercase rule", () => {
  it("AC-3: covers the body, placeholders and pseudo-elements with !important", () => {
    const target = UPPERCASE_CSS.split("{")[0]
    expect(target).toContain("html[data-uppercase] body :not(")
    for (const suffix of ["::placeholder", "::before", "::after"]) {
      expect(target).toContain(`)${suffix}`)
    }
    expect(UPPERCASE_CSS).toContain("text-transform: uppercase !important;")
  })

  it("AC-3: spares maths, SVG and code, and resets them so children keep their case", () => {
    expect(KEEP_CASE_ELEMENTS).toEqual(["math", "svg", "code", "pre", "kbd", "samp"])
    for (const tag of KEEP_CASE_ELEMENTS) {
      expect(UPPERCASE_CSS).toContain(`${tag}, ${tag} *`)
    }
    expect(UPPERCASE_CSS).toContain(
      "html[data-uppercase] body :is(math, svg, code, pre, kbd, samp) {\n  text-transform: none;\n}",
    )
  })
})

describe("uppercaseAvailable", () => {
  it("AC-8: is false for a fixed-layout book", () => {
    expect(uppercaseAvailable({ fixedLayout: true }, false)).toBe(false)
    expect(uppercaseAvailable({}, false)).toBe(true)
  })

  it("AC-9: is false in embed mode", () => {
    expect(uppercaseAvailable({}, true)).toBe(false)
  })
})

describe("useUppercaseSync", () => {
  beforeEach(() => store.set(configAppliedAtom, true))

  it("AC-1: follows the setting", () => {
    render(<Sync />)
    expect(document.documentElement.hasAttribute(UPPERCASE_ATTRIBUTE)).toBe(false)
    act(() => store.set(uppercaseAtom, true))
    expect(document.documentElement.hasAttribute(UPPERCASE_ATTRIBUTE)).toBe(true)
    act(() => store.set(uppercaseAtom, false))
    expect(document.documentElement.hasAttribute(UPPERCASE_ATTRIBUTE)).toBe(false)
  })

  it("AC-10: dispatches one resize per change, none when boot already applied it", () => {
    const onResize = vi.fn()
    window.addEventListener("resize", onResize)
    store.set(uppercaseAtom, true)
    applyUppercase(true)
    render(<Sync />)
    expect(onResize).not.toHaveBeenCalled()
    act(() => store.set(uppercaseAtom, false))
    expect(onResize).toHaveBeenCalledTimes(1)
    window.removeEventListener("resize", onResize)
  })

  it("AC-8: does nothing before boot has applied the book's config", () => {
    store.set(configAppliedAtom, false)
    store.set(uppercaseAtom, true)
    render(<Sync />)
    expect(document.documentElement.hasAttribute(UPPERCASE_ATTRIBUTE)).toBe(false)
  })

  it("AC-8: never sets the attribute in a fixed-layout book", () => {
    store.set(appConfigAtom, { ...baseConfig, fixedLayout: true })
    store.set(uppercaseAtom, true)
    render(<Sync />)
    expect(document.documentElement.hasAttribute(UPPERCASE_ATTRIBUTE)).toBe(false)
  })

  it("AC-9: clears the attribute in embed mode, whatever is stored", () => {
    applyUppercase(true)
    store.set(uppercaseAtom, true)
    store.set(embedModeAtom, true)
    render(<Sync />)
    expect(document.documentElement.hasAttribute(UPPERCASE_ATTRIBUTE)).toBe(false)
  })
})
