// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getDefaultStore } from "jotai"
import { translationsAtom } from "@/features/language/state/language.atoms"
import { claimPageHeadNodes } from "@/features/navigation/lib/page-head"
import { currentPageNumberAtom, pagesAtom } from "@/features/navigation/state/nav.atoms"
import { reduceMotionAtom } from "@/shared/state/ui.atoms"
import { UPPERCASE_ATTRIBUTE, UPPERCASE_STYLE_ID, applyUppercase } from "@/features/settings/lib/uppercase"

const initializePageContent = vi.fn()
const disposeActivityInitializers = vi.fn()
const announceToScreenReader = vi.fn()

vi.mock("@/app/lifecycle", () => ({ initializePageContent, disposeActivityInitializers }))
vi.mock("@/shared/lib/aria-live", () => ({ announceToScreenReader }))
vi.mock("@/shared/lib/analytics", () => ({
  trackNavigation: vi.fn(),
  trackSpaPageView: vi.fn(),
}))

const { canSoftNavigate, prefetchPage, subscribeSoftNavHistory, swapToPage } =
  await import("@/features/navigation/lib/page-swap")

/** A page as `renderPageHtml` emits one: shared stylesheets, page-scoped head
 *  nodes, and the inline scripts a swap has to re-execute. */
function pageHtml(opts: {
  sectionId: string
  title: string
  heading?: string
  bodyClass?: string
  bodyStyle?: string
  headStyle?: string
  bodyScript?: string
  contentScript?: string
}): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${opts.title}</title>
  <meta name="title-id" content="${opts.sectionId}" />
  <meta name="page-section-id" content="7" />
  <link href="./content/tailwind_output.css" rel="stylesheet">
  <link href="./assets/fonts.css" rel="stylesheet">
  ${opts.headStyle ?? ""}
</head>
<body class="${opts.bodyClass ?? "min-h-screen"}"${opts.bodyStyle ? ` style="${opts.bodyStyle}"` : ""}>
  <main class="w-full">
    <h1>${opts.heading ?? opts.title}</h1>
    <div id="content" class="opacity-0">
      <p data-id="p1">body of ${opts.sectionId}</p>
      ${opts.contentScript ?? ""}
    </div>
  </main>
  ${opts.bodyScript ?? ""}
  <div id="interface-container"></div>
  <div id="nav-container"></div>
  <script src="./assets/base.bundle.local.js"></script>
</body>
</html>`
}

function installDocument(html: string): void {
  const parsed = new DOMParser().parseFromString(html, "text/html")
  document.documentElement.replaceWith(parsed.documentElement.cloneNode(true) as HTMLElement)
  claimPageHeadNodes()
}

function mockFetchOnce(html: string, ok = true): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok, text: async () => html }) as unknown as Response),
  )
}

function setLocation(href: string): void {
  Object.defineProperty(window, "location", {
    configurable: true,
    value: new URL(href) as unknown as Location,
  })
}

/**
 * jsdom implements no View Transition API, so the animated branch only gets
 * exercised if the test supplies one.
 *
 * The callback is deferred to a microtask rather than run inline, mirroring the
 * browser: `commit` happens a frame later, and a throw inside it surfaces as a
 * rejected `updateCallbackDone` instead of propagating out of the call. Running
 * it inline would let a throw escape synchronously and the failure path would
 * pass for the wrong reason.
 *
 * Pass `finished` promises to keep animations running past the commit: each
 * transition takes the next one, and once they run out `finished` settles with
 * the commit.
 */
function stubViewTransition(...finished: Promise<void>[]): ReturnType<typeof vi.fn> {
  const startViewTransition = vi.fn((cb: () => void) => {
    const done = Promise.resolve().then(cb)
    return {
      updateCallbackDone: done,
      ready: done,
      finished: finished.shift() ?? done,
      skipTransition: vi.fn(),
    }
  })
  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: startViewTransition,
  })
  return startViewTransition
}

/** The OS-level half of the reduced-motion check. */
function setSystemReducedMotion(matches: boolean): void {
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches })))
}

let disposeSoftNav: (() => void) | undefined

beforeEach(() => {
  installDocument(pageHtml({ sectionId: "pg001_sec001", title: "Page one" }))
  setLocation("http://localhost/book/pg001_sec001.html")
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false })))
  disposeSoftNav = subscribeSoftNavHistory()
  initializePageContent.mockClear()
  disposeActivityInitializers.mockClear()
  announceToScreenReader.mockClear()
})

afterEach(() => {
  disposeSoftNav?.()
  getDefaultStore().set(pagesAtom, [])
  getDefaultStore().set(currentPageNumberAtom, null)
  getDefaultStore().set(translationsAtom, {})
  vi.unstubAllGlobals()
  // Persisted to localStorage, so it would leak into every later test.
  getDefaultStore().set(reduceMotionAtom, false)
  delete (document as { startViewTransition?: unknown }).startViewTransition
  delete (window as { __adtPendingCustomActivities?: unknown }).__adtPendingCustomActivities
  delete (window as { adtRegisterCustomActivity?: unknown }).adtRegisterCustomActivity
})

describe("canSoftNavigate", () => {
  it("is enabled for a bundle served over HTTP", () => {
    expect(canSoftNavigate()).toBe(true)
  })

  it("is disabled under file:// so double-clicked bundles keep hard navigation", () => {
    setLocation("file:///Users/someone/book/pg001_sec001.html")
    expect(canSoftNavigate()).toBe(false)
  })

  it("is disabled in the single-section embed preview", () => {
    setLocation("http://localhost/book/pg001_sec001.html?embed=1")
    expect(canSoftNavigate()).toBe(false)
  })
})

describe("swapToPage", () => {
  it("replaces the content and the metas the runtime reads", async () => {
    mockFetchOnce(pageHtml({ sectionId: "pg002_sec001", title: "Page two" }))

    expect(await swapToPage("http://localhost/book/pg002_sec001.html")).toBe("ok")

    expect(
      document.querySelector('meta[name="title-id"]')?.getAttribute("content"),
    ).toBe("pg002_sec001")
    expect(document.getElementById("content")?.textContent).toContain("body of pg002_sec001")
    expect(document.title).toBe("Page two")
    expect(initializePageContent).toHaveBeenCalledOnce()
  })

  it("keeps the chrome containers and their DOM identity", async () => {
    const nav = document.getElementById("nav-container")!
    nav.setAttribute("data-mounted", "yes")
    mockFetchOnce(pageHtml({ sectionId: "pg002_sec001", title: "Page two" }))

    await swapToPage("http://localhost/book/pg002_sec001.html")

    expect(document.getElementById("nav-container")).toBe(nav)
    expect(nav.getAttribute("data-mounted")).toBe("yes")
  })

  it("swaps page-scoped head nodes but leaves the shared stylesheets alone", async () => {
    mockFetchOnce(
      pageHtml({
        sectionId: "pg002_sec001",
        title: "Page two",
        headStyle: '<style id="page-font">body { font-family: Inter; }</style>',
      }),
    )

    await swapToPage("http://localhost/book/pg002_sec001.html")

    expect(document.getElementById("page-font")).not.toBeNull()
    expect(
      document.querySelectorAll('link[href$="tailwind_output.css"]'),
    ).toHaveLength(1)
    expect(document.querySelectorAll('link[href$="fonts.css"]')).toHaveLength(1)
  })

  it("AC-1: keeps the uppercase attribute and the reader's uppercase rule across a page turn", async () => {
    applyUppercase(true)
    try {
      mockFetchOnce(pageHtml({ sectionId: "pg002_sec001", title: "Page two", bodyClass: "other" }))
      await swapToPage("http://localhost/book/pg002_sec001.html")
      expect(document.documentElement.hasAttribute(UPPERCASE_ATTRIBUTE)).toBe(true)
      expect(document.querySelectorAll(`#${UPPERCASE_STYLE_ID}`)).toHaveLength(1)
    } finally {
      applyUppercase(false)
      document.getElementById(UPPERCASE_STYLE_ID)?.remove()
    }
  })

  it("does not remove head nodes owned by the runtime", async () => {
    const prefetch = document.createElement("link")
    prefetch.rel = "prefetch"
    prefetch.href = "./pg003_sec001.html"
    document.head.appendChild(prefetch)
    const favicon = document.createElement("link")
    favicon.rel = "icon"
    document.head.appendChild(favicon)

    mockFetchOnce(pageHtml({ sectionId: "pg002_sec001", title: "Page two" }))
    await swapToPage("http://localhost/book/pg002_sec001.html")

    expect(document.querySelector('link[rel="prefetch"]')).toBe(prefetch)
    expect(document.querySelector('link[rel="icon"]')).toBe(favicon)
  })

  // Base UI's ScrollArea hides the native scrollbars through a <style> it
  // appends to <head> after mount; Sonner ships its toast CSS the same way.
  // Removing those with the page's own styles brings the native scrollbars
  // back on the first page turn.
  it("keeps styles the runtime injected after boot while replacing the page's own", async () => {
    installDocument(
      pageHtml({
        sectionId: "pg001_sec001",
        title: "Page one",
        headStyle: '<style id="page-one-font">body { font-family: Lora; }</style>',
      }),
    )
    const runtimeStyle = document.createElement("style")
    runtimeStyle.id = "scroll-area-rules"
    runtimeStyle.textContent = "[data-viewport]::-webkit-scrollbar { display: none }"
    document.head.appendChild(runtimeStyle)

    mockFetchOnce(
      pageHtml({
        sectionId: "pg002_sec001",
        title: "Page two",
        headStyle: '<style id="page-two-font">body { font-family: Inter; }</style>',
      }),
    )
    await swapToPage("http://localhost/book/pg002_sec001.html")

    expect(document.getElementById("scroll-area-rules")).toBe(runtimeStyle)
    expect(document.getElementById("page-one-font")).toBeNull()
    expect(document.getElementById("page-two-font")).not.toBeNull()
  })

  it("treats a swapped-in page style as page-scoped on the following swap", async () => {
    mockFetchOnce(
      pageHtml({
        sectionId: "pg002_sec001",
        title: "Page two",
        headStyle: '<style id="page-two-font">body { font-family: Inter; }</style>',
      }),
    )
    await swapToPage("http://localhost/book/pg002_sec001.html")
    mockFetchOnce(pageHtml({ sectionId: "pg003_sec001", title: "Page three" }))
    await swapToPage("http://localhost/book/pg003_sec001.html")

    expect(document.getElementById("page-two-font")).toBeNull()
  })

  it("carries the body presentation attributes over", async () => {
    mockFetchOnce(
      pageHtml({
        sectionId: "pg002_sec001",
        title: "Page two",
        bodyClass: "fixed-layout",
        bodyStyle: "background-color: rgb(255, 0, 0);",
      }),
    )

    await swapToPage("http://localhost/book/pg002_sec001.html")

    expect(document.body.className).toBe("fixed-layout")
    expect(document.body.getAttribute("style")).toContain("rgb(255, 0, 0)")
  })

  // These assert that the swap hands every inline script to the engine exactly
  // once, in its authored position. Whether the engine has *finished* running
  // it is jsdom's async resource queue talking, not this module — the
  // end-to-end behaviour is covered by the Playwright run.
  it("revives every inline script the generated pages depend on", async () => {
    mockFetchOnce(
      pageHtml({
        sectionId: "pg002_sec001",
        title: "Page two",
        bodyScript: '<script>window.correctAnswers = { q1: "b" }</script>',
        contentScript: "<script>/* custom activity */</script>",
      }),
    )

    await swapToPage("http://localhost/book/pg002_sec001.html")

    expect(document.querySelectorAll("script[type]")).toHaveLength(0)
    const live = [...document.querySelectorAll("script:not([src])")]
    expect(live).toHaveLength(2)
    expect(live.map((s) => s.textContent)).toEqual([
      "/* custom activity */",
      'window.correctAnswers = { q1: "b" }',
    ])
  })

  it("leaves a content script inside its own section so currentScript.closest resolves", async () => {
    mockFetchOnce(
      pageHtml({
        sectionId: "pg002_sec001",
        title: "Page two",
        contentScript: "<script>/* custom activity */</script>",
      }),
    )

    await swapToPage("http://localhost/book/pg002_sec001.html")

    const script = document.querySelector("#content script")
    expect(script).not.toBeNull()
    expect(script?.textContent).toBe("/* custom activity */")
  })

  it("buffers custom-activity registrations instead of leaking them to the previous page", async () => {
    const stalePage: unknown[] = []
    const staleRegistrar = ((section: HTMLElement, handlers: unknown) => {
      stalePage.push({ section, handlers })
    }) as typeof window.adtRegisterCustomActivity
    window.adtRegisterCustomActivity = staleRegistrar

    mockFetchOnce(
      pageHtml({
        sectionId: "pg002_sec001",
        title: "Page two",
      }),
    )

    await swapToPage("http://localhost/book/pg002_sec001.html")

    expect(window.adtRegisterCustomActivity).not.toBe(staleRegistrar)
    window.adtRegisterCustomActivity!(document.createElement("section"), {
      validate: () => true,
    })
    expect(stalePage).toHaveLength(0)
    expect(window.__adtPendingCustomActivities).toHaveLength(1)
  })

  it("moves the reading position and announces the new page", async () => {
    mockFetchOnce(
      pageHtml({ sectionId: "pg002_sec001", title: "Page two", heading: "Chapter two" }),
    )

    await swapToPage("http://localhost/book/pg002_sec001.html")

    expect(document.activeElement).toBe(document.querySelector("main"))
    expect(announceToScreenReader).toHaveBeenCalledWith("Chapter two")
  })

  /**
   * Disposers run before anything is replaced. The stepper's cleanup restores
   * the body background it captured when it mounted, so if it runs after
   * `swapBodyAttributes` it repaints the incoming page in the departing page's
   * colour.
   */
  it("disposes the previous page's activities before the incoming body lands", async () => {
    installDocument(
      pageHtml({
        sectionId: "pg001_sec001",
        title: "Page one",
        bodyStyle: "background-color: rgb(255, 0, 0)",
      }),
    )
    const capturedOnMount = document.body.style.backgroundColor
    disposeActivityInitializers.mockImplementationOnce(() => {
      document.body.style.backgroundColor = capturedOnMount
    })
    mockFetchOnce(
      pageHtml({
        sectionId: "pg002_sec001",
        title: "Page two",
        bodyStyle: "background-color: rgb(0, 0, 255)",
      }),
    )

    await swapToPage("http://localhost/book/pg002_sec001.html")

    expect(disposeActivityInitializers).toHaveBeenCalledOnce()
    expect(document.body.style.backgroundColor).toBe("rgb(0, 0, 255)")
  })

  it("clears the previous page's appended scripts instead of stacking them", async () => {
    for (const id of ["pg002_sec001", "pg003_sec001", "pg004_sec001"]) {
      mockFetchOnce(
        pageHtml({
          sectionId: id,
          title: id,
          bodyScript: '<script>window.correctAnswers = {}</script>',
        }),
      )
      await swapToPage(`http://localhost/book/${id}.html`)
    }

    expect(document.body.querySelectorAll("script[data-adt-page-script]")).toHaveLength(1)
  })

  it("reports an abort rather than a failure when a later navigation supersedes it", async () => {
    // A slow first fetch, so the second call aborts it mid-flight. Reporting
    // this as "failed" would send navigateToPage back to the superseded page
    // with a full document load.
    let releaseFirst: () => void = () => {}
    const firstBody = new Promise<string>((resolve) => {
      releaseFirst = () => resolve(pageHtml({ sectionId: "pg002_sec001", title: "Page two" }))
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: { signal?: AbortSignal }) => ({
        ok: true,
        text: async () => {
          const body = await firstBody
          if (init?.signal?.aborted) return body
          return body
        },
      }) as unknown as Response),
    )

    const first = swapToPage("http://localhost/book/pg002_sec001.html")
    const second = swapToPage("http://localhost/book/pg003_sec001.html")
    releaseFirst()

    expect(await first).toBe("aborted")
    expect(await second).toBe("ok")
  })

  // `adt:page-changed` is a published contract, not an internal detail: the
  // generated SCORM adapter re-reports `cmi.core.lesson_location` from it, and
  // Studio's preview re-reads the current page from it (an iframe `load` event
  // no longer fires once navigation happens in place).
  it("announces the new section id so out-of-runtime consumers can follow along", async () => {
    const seen: Array<string | null> = []
    const onPageChanged = (event: Event) => {
      seen.push((event as CustomEvent<{ sectionId: string | null }>).detail.sectionId)
    }
    document.addEventListener("adt:page-changed", onPageChanged)

    mockFetchOnce(pageHtml({ sectionId: "pg002_sec001", title: "Page two" }))
    await swapToPage("http://localhost/book/pg002_sec001.html")

    document.removeEventListener("adt:page-changed", onPageChanged)
    expect(seen).toEqual(["pg002_sec001"])
  })

  it("lands at the offset it was asked to restore instead of the top", async () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {})
    mockFetchOnce(pageHtml({ sectionId: "pg002_sec001", title: "Page two" }))

    await swapToPage("http://localhost/book/pg002_sec001.html", { scrollY: 240 })

    expect(scrollTo).toHaveBeenCalledWith({ top: 240, behavior: "instant" })
    scrollTo.mockRestore()
  })

  it("records the departing scroll offset on the history entry being left", async () => {
    const replaceState = vi.spyOn(window.history, "replaceState").mockImplementation(() => {})
    const pushState = vi.spyOn(window.history, "pushState").mockImplementation(() => {})
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {})
    Object.defineProperty(window, "scrollY", { configurable: true, value: 240 })
    mockFetchOnce(pageHtml({ sectionId: "pg002_sec001", title: "Page two" }))

    await swapToPage("http://localhost/book/pg002_sec001.html", { pushUrl: true })

    expect(replaceState).toHaveBeenCalledWith(expect.objectContaining({ adtScrollY: 240 }), "")
    expect(pushState).toHaveBeenCalledWith(
      { adtSoftNav: true },
      "",
      "http://localhost/book/pg002_sec001.html",
    )
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "instant" })
    replaceState.mockRestore()
    pushState.mockRestore()
    scrollTo.mockRestore()
  })

  it("does not announce a page change when the swap fails", async () => {
    const seen: string[] = []
    const onPageChanged = () => seen.push("fired")
    document.addEventListener("adt:page-changed", onPageChanged)

    mockFetchOnce("", false)
    await swapToPage("http://localhost/book/missing.html")

    document.removeEventListener("adt:page-changed", onPageChanged)
    expect(seen).toEqual([])
  })

  it("reports failure without touching the DOM when the response is not ok", async () => {
    mockFetchOnce("", false)

    expect(await swapToPage("http://localhost/book/missing.html")).toBe("failed")
    expect(
      document.querySelector('meta[name="title-id"]')?.getAttribute("content"),
    ).toBe("pg001_sec001")
    expect(initializePageContent).not.toHaveBeenCalled()
  })

  it("reports failure when the response is not a book page", async () => {
    mockFetchOnce("<!DOCTYPE html><html><body><p>an error page</p></body></html>")

    expect(await swapToPage("http://localhost/book/pg002_sec001.html")).toBe("failed")
    expect(document.getElementById("content")?.textContent).toContain("body of pg001_sec001")
  })
})

describe("swapToPage crossfade", () => {
  it("plays the transition when neither reduced-motion signal is set", async () => {
    const startViewTransition = stubViewTransition()
    mockFetchOnce(pageHtml({ sectionId: "pg002_sec001", title: "Page two" }))

    expect(await swapToPage("http://localhost/book/pg002_sec001.html")).toBe("ok")
    expect(startViewTransition).toHaveBeenCalledTimes(1)
  })

  describe("text selection during the transition", () => {
    // Every test settles its animations in `finally`: the listener sits on
    // `document`, which outlives each test, so one left open would cancel root
    // presses in every later test.
    function animation() {
      let resolve!: () => void
      let reject!: (err: unknown) => void
      const finished = new Promise<void>((res, rej) => {
        resolve = res
        reject = rej
      })
      return { finished, resolve, reject }
    }
    // A double-click's second press: the one that selects a word.
    function pressIsCancelled(target: Element = document.documentElement): boolean {
      const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true, detail: 2 })
      target.dispatchEvent(event)
      return event.defaultPrevented
    }
    // Lets the release chained on `finished` run.
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

    beforeEach(() => {
      Object.defineProperty(document, "elementFromPoint", {
        configurable: true,
        value: vi.fn(() => null),
      })
    })

    afterEach(() => {
      Reflect.deleteProperty(document, "elementFromPoint")
    })

    it("is blocked while the animation runs and allowed once it finishes", async () => {
      const turn = animation()
      stubViewTransition(turn.finished)
      mockFetchOnce(pageHtml({ sectionId: "pg002_sec001", title: "Page two" }))
      try {
        expect(await swapToPage("http://localhost/book/pg002_sec001.html")).toBe("ok")
        expect(pressIsCancelled()).toBe(true)
      } finally {
        turn.resolve()
        await flush()
      }
      expect(pressIsCancelled()).toBe(false)
    })

    it("is allowed again when the animation fails", async () => {
      const turn = animation()
      stubViewTransition(turn.finished)
      mockFetchOnce(pageHtml({ sectionId: "pg002_sec001", title: "Page two" }))
      try {
        expect(await swapToPage("http://localhost/book/pg002_sec001.html")).toBe("ok")
      } finally {
        turn.reject(new Error("transition skipped"))
        await flush()
      }
      expect(pressIsCancelled()).toBe(false)
    })

    it("leaves presses on the page's own elements alone", async () => {
      const turn = animation()
      stubViewTransition(turn.finished)
      mockFetchOnce(pageHtml({ sectionId: "pg002_sec001", title: "Page two" }))
      try {
        expect(await swapToPage("http://localhost/book/pg002_sec001.html")).toBe("ok")
        expect(pressIsCancelled(document.querySelector("main")!)).toBe(false)
      } finally {
        turn.resolve()
        await flush()
      }
    })

    it("stays blocked until the last of overlapping page turns finishes", async () => {
      const first = animation()
      const second = animation()
      stubViewTransition(first.finished, second.finished)
      try {
        mockFetchOnce(pageHtml({ sectionId: "pg002_sec001", title: "Page two" }))
        expect(await swapToPage("http://localhost/book/pg002_sec001.html")).toBe("ok")
        mockFetchOnce(pageHtml({ sectionId: "pg003_sec001", title: "Page three" }))
        expect(await swapToPage("http://localhost/book/pg003_sec001.html")).toBe("ok")

        // The browser skips the first animation when the second starts, so it
        // settles while the second is still running.
        first.resolve()
        await flush()
        expect(pressIsCancelled()).toBe(true)
      } finally {
        first.resolve()
        second.resolve()
        await flush()
      }
      expect(pressIsCancelled()).toBe(false)
    })

    describe("forwarding the press to the control under the pointer", () => {
      function nextButtonUnderPointer() {
        const button = document.createElement("button")
        const onClick = vi.fn()
        button.addEventListener("click", onClick)
        document.body.append(button)
        Object.defineProperty(document, "elementFromPoint", {
          configurable: true,
          value: vi.fn(() => button),
        })
        return { button, onClick }
      }
      function pressRoot(button = 0): void {
        document.documentElement.dispatchEvent(
          new MouseEvent("mousedown", { bubbles: true, cancelable: true, button }),
        )
      }

      it("skips the animation and clicks the control", async () => {
        const turn = animation()
        const startViewTransition = stubViewTransition(turn.finished)
        const { button, onClick } = nextButtonUnderPointer()
        mockFetchOnce(pageHtml({ sectionId: "pg002_sec001", title: "Page two" }))
        try {
          expect(await swapToPage("http://localhost/book/pg002_sec001.html")).toBe("ok")
          pressRoot()
          expect(startViewTransition.mock.results[0].value.skipTransition).toHaveBeenCalledTimes(1)
          expect(onClick).toHaveBeenCalledTimes(1)
        } finally {
          button.remove()
          turn.resolve()
          await flush()
        }
      })

      it("ignores presses from other mouse buttons", async () => {
        const turn = animation()
        stubViewTransition(turn.finished)
        const { button, onClick } = nextButtonUnderPointer()
        mockFetchOnce(pageHtml({ sectionId: "pg002_sec001", title: "Page two" }))
        try {
          expect(await swapToPage("http://localhost/book/pg002_sec001.html")).toBe("ok")
          pressRoot(1)
          expect(onClick).not.toHaveBeenCalled()
        } finally {
          button.remove()
          turn.resolve()
          await flush()
        }
      })

      it("stops forwarding once the animation finishes", async () => {
        const turn = animation()
        stubViewTransition(turn.finished)
        const { button, onClick } = nextButtonUnderPointer()
        mockFetchOnce(pageHtml({ sectionId: "pg002_sec001", title: "Page two" }))
        try {
          expect(await swapToPage("http://localhost/book/pg002_sec001.html")).toBe("ok")
        } finally {
          turn.resolve()
          await flush()
        }
        pressRoot()
        button.remove()
        expect(onClick).not.toHaveBeenCalled()
      })
    })

    it("is never blocked when the page turn does not animate", async () => {
      stubViewTransition()
      setSystemReducedMotion(true)
      mockFetchOnce(pageHtml({ sectionId: "pg002_sec001", title: "Page two" }))

      expect(await swapToPage("http://localhost/book/pg002_sec001.html")).toBe("ok")
      expect(pressIsCancelled()).toBe(false)
    })
  })

  it("skips the transition when the OS asks for reduced motion", async () => {
    const startViewTransition = stubViewTransition()
    setSystemReducedMotion(true)
    mockFetchOnce(pageHtml({ sectionId: "pg002_sec001", title: "Page two" }))

    expect(await swapToPage("http://localhost/book/pg002_sec001.html")).toBe("ok")
    expect(startViewTransition).not.toHaveBeenCalled()
    expect(document.getElementById("content")?.textContent).toContain("body of pg002_sec001")
  })

  /**
   * The in-app switch cannot be enforced by the stylesheet: it sets
   * `reduce-motion` on `<body>`, and the `::view-transition*` pseudo-elements
   * are generated on the document root, where no body-descendant rule reaches.
   */
  it("skips the transition when the reader's own Reduce motion switch is on", async () => {
    const startViewTransition = stubViewTransition()
    setSystemReducedMotion(false)
    getDefaultStore().set(reduceMotionAtom, true)
    mockFetchOnce(pageHtml({ sectionId: "pg002_sec001", title: "Page two" }))

    expect(await swapToPage("http://localhost/book/pg002_sec001.html")).toBe("ok")
    expect(startViewTransition).not.toHaveBeenCalled()
    expect(document.getElementById("content")?.textContent).toContain("body of pg002_sec001")
  })

  /**
   * The animated path must fail the same way the plain one does. `commit` runs
   * a frame late, so without awaiting `updateCallbackDone` the throw stays
   * inside the transition, `swapToPage` has already resolved "ok", and
   * `navigateToPage`'s hard-load fallback never fires — leaving the reader on a
   * pushed URL with a half-committed page.
   */
  it("reports failure when the commit throws inside a view transition", async () => {
    stubViewTransition()
    mockFetchOnce(pageHtml({ sectionId: "pg002_sec001", title: "Page two" }))
    initializePageContent.mockImplementationOnce(() => {
      throw new Error("boom")
    })

    expect(await swapToPage("http://localhost/book/pg002_sec001.html")).toBe("failed")
  })

  it("reports failure when the commit throws without a view transition", async () => {
    setSystemReducedMotion(true)
    mockFetchOnce(pageHtml({ sectionId: "pg002_sec001", title: "Page two" }))
    initializePageContent.mockImplementationOnce(() => {
      throw new Error("boom")
    })

    expect(await swapToPage("http://localhost/book/pg002_sec001.html")).toBe("failed")
  })
})

describe("swapToPage announcement", () => {
  const sevenPages = Array.from({ length: 7 }, (_, i) => ({
    section_id: `pg00${i + 1}_sec001`,
    href: `pg00${i + 1}_sec001.html`,
  }))

  beforeEach(() => {
    const store = getDefaultStore()
    store.set(pagesAtom, sevenPages)
    // `initializePageContent()` sets this in production; it is mocked here.
    store.set(currentPageNumberAtom, 2)
  })

  it("leads with the position in the book, then the page's own heading", async () => {
    mockFetchOnce(
      pageHtml({ sectionId: "pg002_sec001", title: "Hyena and Raven", heading: "Why couldn't Hyena fly?" }),
    )

    await swapToPage("http://localhost/book/pg002_sec001.html")

    expect(announceToScreenReader).toHaveBeenCalledWith("Page 2 of 7, Why couldn't Hyena fly?")
  })

  it("does not repeat the book title when that is all the page heading says", async () => {
    mockFetchOnce(
      pageHtml({ sectionId: "pg002_sec001", title: "Hyena and Raven", heading: "Hyena and Raven" }),
    )

    await swapToPage("http://localhost/book/pg002_sec001.html")

    expect(announceToScreenReader).toHaveBeenCalledWith("Page 2 of 7")
  })

  it("speaks the position in the reader's interface language", async () => {
    getDefaultStore().set(translationsAtom, { "page-n-of-m": "Página ${n} de ${m}" })
    mockFetchOnce(
      pageHtml({ sectionId: "pg002_sec001", title: "Hyena and Raven", heading: "Hyena and Raven" }),
    )

    await swapToPage("http://localhost/book/pg002_sec001.html")

    expect(announceToScreenReader).toHaveBeenCalledWith("Página 2 de 7")
  })
})

describe("subscribeSoftNavHistory", () => {
  it("takes over scroll restoration and re-applies the recorded offset on back/forward", async () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {})
    mockFetchOnce(pageHtml({ sectionId: "pg001_sec001", title: "Page one" }))

    const unsubscribe = subscribeSoftNavHistory()
    expect(window.history.scrollRestoration).toBe("manual")

    window.dispatchEvent(
      new PopStateEvent("popstate", { state: { adtSoftNav: true, adtScrollY: 240 } }),
    )
    await vi.waitFor(() => {
      expect(scrollTo).toHaveBeenCalledWith({ top: 240, behavior: "instant" })
    })
    expect(initializePageContent).toHaveBeenCalledTimes(1)

    unsubscribe()
    scrollTo.mockRestore()
  })
})

describe("prefetchPage", () => {
  it("adds one prefetch hint per page and never for the page already open", () => {
    prefetchPage("pg002_sec001.html")
    prefetchPage("./pg002_sec001.html#glossary=term")
    prefetchPage("pg001_sec001.html")

    const hrefs = Array.from(document.head.querySelectorAll('link[rel="prefetch"]')).map((el) =>
      el.getAttribute("href"),
    )
    expect(hrefs).toEqual(["http://localhost/book/pg002_sec001.html"])
  })

  it("is a no-op where soft navigation is unavailable", () => {
    setLocation("file:///Users/someone/book/pg001_sec001.html")

    prefetchPage("pg009_sec001.html")

    expect(document.head.querySelector('link[rel="prefetch"]')).toBeNull()
  })
})

it("clears page-owned grading state before initializing an answerless legacy page", async () => {
  window.correctAnswers = { "item-1": "sun" }
  window.activityAnswerTextIds = { "item-1": "old_ans_item-1" }
  window.interchangeablePairs = { "item-1": ["item-2"] }
  mockFetchOnce(pageHtml({ sectionId: "pg003_sec001", title: "Free response" }))
  initializePageContent.mockImplementationOnce(() => {
    expect(window.correctAnswers).toBeUndefined()
    expect(window.activityAnswerTextIds).toBeUndefined()
    expect(window.interchangeablePairs).toBeUndefined()
  })
  expect(await swapToPage("pg003_sec001.html")).toBe("ok")
  expect(initializePageContent).toHaveBeenCalledOnce()
})

it("does not commit a superseded page after waiting for a view transition", async () => {
  const commits: Array<() => void> = []
  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: (callback: () => void) => {
      const done = new Promise<void>((resolve) => commits.push(() => { callback(); resolve() }))
      return { updateCallbackDone: done, finished: done }
    },
  })
  vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: true, text: async () => pageHtml({ sectionId: url, title: url }) })))
  const older = swapToPage("older.html", { pushUrl: true })
  await vi.waitFor(() => expect(commits).toHaveLength(1))
  const latest = swapToPage("latest.html", { pushUrl: true })
  await vi.waitFor(() => expect(commits).toHaveLength(2))
  commits[1]()
  expect(await latest).toBe("ok")
  commits[0]()
  expect(await older).toBe("aborted")
  expect(document.querySelector("h1")?.textContent).toBe("latest.html")
  expect(initializePageContent).toHaveBeenCalledTimes(1)
})

it("treats an old HTTP error as superseded instead of requesting a hard-navigation fallback", async () => {
  let finish!: (response: { ok: boolean }) => void
  vi.stubGlobal("fetch", vi.fn((url: string) => url === "old-error.html"
    ? new Promise((resolve) => { finish = resolve })
    : Promise.resolve({ ok: true, text: async () => pageHtml({ sectionId: "latest", title: "Latest" }) })))
  const older = swapToPage("old-error.html")
  expect(await swapToPage("latest.html")).toBe("ok")
  finish({ ok: false })
  expect(await older).toBe("aborted")
  expect(document.querySelector("h1")?.textContent).toBe("Latest")
})


it("keeps standalone HTTP activities on document navigation", async () => {
  disposeSoftNav?.()
  const fetcher = vi.fn()
  vi.stubGlobal("fetch", fetcher)
  expect(canSoftNavigate()).toBe(false)
  const { navigateToPage } = await import("./page-swap")
  navigateToPage("http://localhost/book/next.html")
  expect(window.location.href).toBe("http://localhost/book/next.html")
  expect(fetcher).not.toHaveBeenCalled()
})

it("keeps ?embed=1 when an embedded page navigates by document load (#1092)", async () => {
  disposeSoftNav?.()
  setLocation("http://localhost/adt-preview/pg009_sec002.html?embed=1")
  const { navigateToPage } = await import("./page-swap")
  navigateToPage("pg010_sec001.html#item-3")
  expect(window.location.href).toBe("http://localhost/adt-preview/pg010_sec001.html?embed=1#item-3")
})

it("does not add embed to a page turn outside embed mode", async () => {
  disposeSoftNav?.()
  setLocation("http://localhost/book/pg009_sec002.html")
  const { navigateToPage } = await import("./page-swap")
  navigateToPage("http://localhost/book/pg010_sec001.html")
  expect(window.location.href).toBe("http://localhost/book/pg010_sec001.html")
})

it("aborts a pending navigation when the full reader is disposed", async () => {
  let finish!: (response: unknown) => void
  vi.stubGlobal("fetch", vi.fn(() => new Promise((resolve) => { finish = resolve })))
  const pending = swapToPage("late.html")
  disposeSoftNav?.()
  finish({ ok: true, text: async () => pageHtml({ sectionId: "late", title: "Late" }) })
  expect(await pending).toBe("aborted")
  expect(initializePageContent).not.toHaveBeenCalled()
  expect(canSoftNavigate()).toBe(false)
})
