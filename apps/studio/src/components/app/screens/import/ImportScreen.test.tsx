// @vitest-environment jsdom
import React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"

Element.prototype.scrollIntoView = vi.fn()
// Radix positions the Download tooltip with a ResizeObserver, which jsdom lacks.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver
const writeClipboard = vi.fn()
Object.defineProperty(navigator, "clipboard", {
  configurable: true,
  value: { writeText: writeClipboard },
})

const saveTextFile = vi.fn()
vi.mock("@/lib/save-text-file", () => ({
  saveTextFile: (...args: unknown[]) => saveTextFile(...args),
}))

const navigate = vi.fn()
const previewImport = vi.fn()
const importProject = vi.fn()
const importAdt = vi.fn()
const importReset = vi.fn()
const adtImportReset = vi.fn()
const toastSuccess = vi.fn()
const toastError = vi.fn()
let importPending = false
let adtImportPending = false
let importError: Error | null = null
let adtImportError: Error | null = null
let dropZoneEnabled = true

const interpolate = (strings: TemplateStringsArray, ...values: unknown[]) =>
  strings.reduce((text, part, index) => text + part + (index < values.length ? String(values[index]) : ""), "")
// `t` is also called with a descriptor, `t({ message, context })`, whose
// message the unmocked macro would have interpolated already.
const translate = (strings: TemplateStringsArray | { message: string }, ...values: unknown[]) =>
  "message" in strings ? strings.message : interpolate(strings, ...values)

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
  useNavigate: () => navigate,
}))

const pluralize = (count: number, forms: { one: string; other: string }) => (
  count === 1 ? forms.one : forms.other
).replace("#", String(count))

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  Plural: ({ value, one, other }: { value: number; one: string; other: string }) => <>{pluralize(value, { one, other })}</>,
  useLingui: () => ({ t: translate, i18n: { _: (value: { message?: string }) => value.message ?? "" } }),
}))

vi.mock("@lingui/core/macro", () => ({
  msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({
    message: interpolate(strings, ...values),
  }),
  plural: (count: number, forms: { one: string; other: string }) => pluralize(count, forms),
}))

vi.mock("@/components/ui/file-drop-overlay", () => ({
  FileDropOverlay: () => null,
  useFileDropZone: (options: { enabled?: boolean }) => {
    dropZoneEnabled = options.enabled ?? true
    return { overlay: null }
  },
}))

vi.mock("@/components/title-bar/TopBar", () => ({ TopBar: () => null }))

vi.mock("@/hooks/use-books", () => ({
  useImportBook: () => ({
    mutate: importProject,
    reset: importReset,
    error: importError,
    isPending: importPending,
  }),
  useImportAdtProject: () => ({
    mutate: importAdt,
    reset: adtImportReset,
    error: adtImportError,
    isPending: adtImportPending,
  }),
}))

vi.mock("@/hooks/use-archive-error", () => ({
  useFriendlyArchiveError: (error: string | null) => error
    ? {
        title: "Archive problem",
        hint: "Review the archive details and try again.",
        kind: error.includes("Internal server error")
          ? "server"
          : error.includes(".db")
            ? "not-recognized"
            : error.includes("Archive file") || error.includes("ADT bundle")
              ? "adt-unreadable"
              : "other",
      }
    : null,
}))

vi.mock("@/components/ui/sonner", () => ({
  toast: {
    success: toastSuccess,
    error: toastError,
  },
}))

vi.mock("@/api/client", () => ({
  api: { previewImport },
  isPartImportPreview: (preview: { isPart?: boolean }) => preview.isPart === true,
  isAdtBundleImportPreview: (preview: { isAdtBundle?: boolean }) => preview.isAdtBundle === true,
  unreadableAdtDetails: (error: unknown) => (error as { details?: unknown }).details ?? null,
  apiErrorStatus: (error: unknown) => (error as { status?: number } | null)?.status ?? null,
}))

const { ImportScreen } = await import("./ImportScreen")

afterEach(() => {
  cleanup()
  navigate.mockReset()
  previewImport.mockReset()
  importProject.mockReset()
  importAdt.mockReset()
  importReset.mockReset()
  adtImportReset.mockReset()
  importPending = false
  adtImportPending = false
  importError = null
  adtImportError = null
  dropZoneEnabled = true
  writeClipboard.mockReset()
  toastSuccess.mockReset()
  toastError.mockReset()
  window.history.replaceState({}, "", "/")
})

describe("ImportScreen", () => {
  it("imports an exported ADT through the shared import screen", async () => {
    previewImport.mockResolvedValue({
      isAdtBundle: true,
      legacyRecovery: true,
      label: "hyena-and-raven",
      title: "Hyena and Raven",
      coverBase64: null,
      sourceLanguage: "en",
      outputLanguages: ["es"],
      runtimeFeatures: { readAloud: true },
      pageCount: 1,
      glossaryEntryCount: 0,
      tocEntryCount: 1,
      translationLanguageCount: 1,
      contentChanged: true,
      exportComparisonStatus: "unavailable",
      bookFont: { family: "Open Sans", detected: true },
      featureRecovery: { speech: "partial", toc: "recovered" },
      compatibility: { supported: true, issues: [] },
      match: { confidence: "none", recommendedProjectLabel: null, candidates: [] },
    })
    importAdt.mockImplementation((_payload, options) => {
      options.onSuccess({ label: "hyena-and-raven" })
    })

    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(["zip"], "hyena.zip", { type: "application/zip" })
    fireEvent.change(input, { target: { files: [file] } })

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Import as new project" })).toBeTruthy()
    })
    expect(screen.getByText("This export has no fingerprints")).toBeTruthy()
    // Narration kept only where the text is unchanged since export reads as
    // partly included, not as fully carried over (review finding #1).
    expect(screen.getByText("Partly included")).toBeTruthy()
    expect(screen.getByText("Kept where nothing changed since export. The rest is generated again.")).toBeTruthy()
    expect(screen.getByText(/can’t tell whether its pages changed/)).toBeTruthy()
    const steps = [...screen.getByText("Listed under Features").closest("ol")!.querySelectorAll("li")]
    expect(steps.length).toBeGreaterThan(2)
    // The font the import found, the one the project will use (#1158).
    expect(screen.getByText("Book font").closest("li")?.textContent).toContain("Open Sans")
    fireEvent.click(screen.getByRole("button", { name: "Import as new project" }))

    expect(importProject).not.toHaveBeenCalled()
    expect(importAdt).toHaveBeenCalledWith(
      { zip: file, activityDecisions: [] },
      expect.any(Object),
    )
    expect(navigate).toHaveBeenCalledWith({
      to: "/pipeline/$label",
      params: { label: "hyena-and-raven" },
    })
  })

  it("counts a book part's own pages, not the whole source book's", async () => {
    previewImport.mockResolvedValue({
      isPart: true,
      label: "volcanoes-p001-003",
      sourceLabel: "LP-4-Volcanoes-2",
      title: "Volcanoes",
      range: { startPage: 1, endPage: 3 },
      // part.json's pageCount is the whole source PDF.
      pageCount: 52,
      coverBase64: null,
    })

    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(["zip"], "part.zip", { type: "application/zip" })] } })

    const partPages = await screen.findByText("Pages in this part")
    expect(partPages.parentElement?.textContent).toContain("3")
    expect(partPages.parentElement?.textContent).not.toContain("52")
    expect(screen.getByText("Pages in the full book").parentElement?.textContent).toContain("52")
  })

  it("opens a book part after importing it, like every other import", async () => {
    previewImport.mockResolvedValue({
      isPart: true,
      label: "volcanoes-p001-003",
      sourceLabel: "LP-4-Volcanoes-2",
      title: "Volcanoes",
      range: { startPage: 1, endPage: 3 },
      pageCount: 52,
      coverBase64: null,
    })
    importProject.mockImplementation((_zip, options) => {
      options.onSuccess({ label: "volcanoes-p001-003" })
    })

    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(["zip"], "part.zip", { type: "application/zip" })
    fireEvent.change(input, { target: { files: [file] } })
    fireEvent.click(await screen.findByRole("button", { name: "Import as new project" }))

    expect(importProject).toHaveBeenCalledWith(file, expect.any(Object))
    expect(navigate).toHaveBeenCalledWith({
      to: "/pipeline/$label",
      params: { label: "volcanoes-p001-003" },
    })
  })

  it("never pairs an older preview with a newly selected archive", async () => {
    let resolveFirst!: (value: unknown) => void
    let resolveSecond!: (value: unknown) => void
    previewImport
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve }))
    importAdt.mockImplementation((_payload, options) => {
      options.onSuccess({ label: "second" })
    })

    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    const first = new File(["first"], "first.zip", { type: "application/zip" })
    const second = new File(["second"], "second.zip", { type: "application/zip" })
    fireEvent.change(input, { target: { files: [first] } })
    fireEvent.change(input, { target: { files: [second] } })

    resolveSecond({
      isAdtBundle: true,
      legacyRecovery: false,
      label: "second",
      title: "Second",
      coverBase64: null,
      sourceLanguage: "en",
      outputLanguages: [],
      runtimeFeatures: {},
      pageCount: 1,
      glossaryEntryCount: 0,
      tocEntryCount: 0,
      translationLanguageCount: 0,
      contentChanged: false,
      exportComparisonStatus: "unchanged",
      compatibility: { supported: true, issues: [] },
      match: { confidence: "none", recommendedProjectLabel: null, candidates: [] },
    })
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Import as new project" })).toBeTruthy()
    })

    resolveFirst({
      label: "first",
      title: "First",
      authors: [],
      publisher: null,
      languageCode: "en",
      pageCount: 1,
      hasSourcePdf: true,
      imageCount: 0,
      videoCount: 0,
      coverBase64: null,
      stages: {},
      validationError: null,
    })
    // Let the stale result settle and React flush, so a missing guard would
    // have replaced the second preview before the click (F28).
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    fireEvent.click(screen.getByRole("button", { name: "Import as new project" }))

    expect(importProject).not.toHaveBeenCalled()
    expect(importAdt).toHaveBeenCalledWith(
      { zip: second, activityDecisions: [] },
      expect.any(Object),
    )
  })

  it("always creates a new project even when preview metadata identifies an origin", async () => {
    previewImport.mockResolvedValue({
      isAdtBundle: true,
      legacyRecovery: false,
      label: "hyena-and-raven",
      title: "Hyena and Raven",
      coverBase64: null,
      sourceLanguage: "en",
      outputLanguages: [],
      runtimeFeatures: { activities: true },
      pageCount: 1,
      glossaryEntryCount: 0,
      tocEntryCount: 0,
      translationLanguageCount: 0,
      contentChanged: false,
      exportComparisonStatus: "unchanged",
      activityReview: {
        inventoryVersion: 2,
        items: [{
          sectionId: "qz001",
          href: "qz001.html",
          declaredType: "activity_quiz",
          detectedType: "activity_quiz",
          suggestedType: "activity_quiz",
          kind: "quiz",
          status: "confirmed",
          supportsStudioEditing: true,
          reasons: [],
          signals: ["interactive-control"],
          validationErrors: [],
          textPreview: "Question",
        }],
        needsReviewCount: 0,
        quizCount: 1,
        activityCount: 0,
        typeOptions: ["activity_quiz"],
      },
      compatibility: { supported: true, issues: [] },
      match: {
        confidence: "verified",
        recommendedProjectLabel: "hyena-and-raven",
        candidates: [{
          label: "hyena-and-raven",
          title: "Hyena and Raven",
          projectId: "234fdd34-315b-4c4d-a491-7708b22b45d2",
          reasons: ["project-id"],
        }],
      },
    })

    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(["zip"], "hyena.zip", { type: "application/zip" })
    fireEvent.change(input, { target: { files: [file] } })

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Import as new project" })).toBeTruthy()
    })
    expect(screen.queryByText("Import destination")).toBeNull()
    expect(screen.getByText(/Separate from your other projects/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Import as new project" }))

    expect(importAdt).toHaveBeenCalledWith(
      { zip: file, activityDecisions: [] },
      expect.any(Object),
    )
  })

  it("requires an explicit classification for an ambiguous external activity", async () => {
    previewImport.mockResolvedValue({
      isAdtBundle: true,
      legacyRecovery: false,
      label: "external-activity",
      title: "External activity",
      coverBase64: null,
      sourceLanguage: "en",
      outputLanguages: [],
      runtimeFeatures: { activities: true },
      pageCount: 1,
      glossaryEntryCount: 0,
      tocEntryCount: 0,
      translationLanguageCount: 0,
      contentChanged: true,
      exportComparisonStatus: "changed",
      bookFont: { family: "Merriweather", detected: false },
      activityReview: {
        inventoryVersion: 2,
        items: [{
          sectionId: "pg001_sec001",
          href: "index.html",
          declaredType: null,
          detectedType: null,
          suggestedType: "activity_custom_external",
          kind: "candidate",
          status: "needs-review",
          supportsStudioEditing: false,
          reasons: ["interactive-unmarked"],
          signals: ["interactive-control"],
          validationErrors: [],
          textPreview: "Drag each word into the matching group.",
          previewHtml: "<html><body><section><p>Drag each word into the matching group.</p></section></body></html>",
        }],
        needsReviewCount: 1,
        quizCount: 0,
        activityCount: 1,
        typeOptions: ["activity_matching", "activity_custom_external"],
      },
      compatibility: { supported: true, issues: [] },
      agentGuide: {
        status: "missing",
        currentVersion: 2,
        files: {
          agentsMd: { present: false, version: null, current: false },
          claudeMd: { present: false, version: null, current: false },
        },
        currentGuide: "<!-- adt-studio-agent-guide: 2 -->\n# Editing External activity",
        repairPrompt: "Repair this exported ADT.",
        activityPrompt: "Classify the ambiguous activity candidate.",
      },
    })

    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(["zip"], "external.zip", { type: "application/zip" })
    fireEvent.change(input, { target: { files: [file] } })

    const review = await screen.findByRole("button", { name: "Review 1 activity" })
    expect(screen.getByText("Book font").closest("li")?.textContent).toContain("Merriweather (default)")
    expect(review).toHaveProperty("disabled", false)
    // The banner names each page and what was found on it, then one primary action.
    expect(screen.getByText("Choose a type for 1 activity page")).toBeTruthy()
    expect(screen.getByText("index.html")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Choose types" })).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Copy AI instructions" }))
    await waitFor(() => {
      expect(writeClipboard).toHaveBeenCalledWith("Classify the ambiguous activity candidate.")
    })
    expect(toastSuccess).toHaveBeenCalledWith("Copied")
    fireEvent.click(review)
    expect(screen.getByRole("dialog")).toBeTruthy()
    expect(screen.getByTitle("Preview of index.html").getAttribute("srcdoc"))
      .toContain("Drag each word")
    // The type list replaces the dropdown: "Not an activity" stands on its own,
    // and nothing is preselected.
    expect(screen.getByRole("radio", { name: /Not an activity/ })).toHaveProperty("checked", false)
    fireEvent.change(screen.getByPlaceholderText("Filter types"), { target: { value: "external" } })
    expect(screen.queryByRole("radio", { name: /Matching/ })).toBeNull()
    fireEvent.click(screen.getByRole("radio", { name: /Custom activity: external/ }))
    fireEvent.click(screen.getByRole("button", { name: "Finish review" }))
    const ready = screen.getByRole("button", { name: "Import as new project" })
    expect(ready).toHaveProperty("disabled", false)
    fireEvent.click(ready)

    expect(importAdt).toHaveBeenCalledWith(
      {
        zip: file,
        activityDecisions: [{
          sectionId: "pg001_sec001",
          type: "activity_custom_external",
        }],
      },
      expect.any(Object),
    )
  })

  // #1155: pages whose type is accepted and that fail only accessibility
  // checks are confirmed, not given a type.
  const activityPreview = (items: Array<Record<string, unknown>>) => ({
    isAdtBundle: true,
    legacyRecovery: false,
    label: "workbook",
    title: "Workbook",
    coverBase64: null,
    sourceLanguage: "es",
    outputLanguages: [],
    runtimeFeatures: { activities: true },
    pageCount: items.length,
    glossaryEntryCount: 0,
    tocEntryCount: 0,
    translationLanguageCount: 0,
    contentChanged: false,
    exportComparisonStatus: "unchanged",
    activityReview: {
      inventoryVersion: null,
      items: items.map((item) => ({
        declaredType: null, kind: "custom", status: "needs-review", supportsStudioEditing: false,
        signals: [], validationErrors: [], textPreview: "", previewHtml: "<html><body><section></section></body></html>",
        ...item,
      })),
      needsReviewCount: items.length,
      quizCount: 0,
      activityCount: items.length,
      typeOptions: ["activity_matching", "activity_custom"],
    },
    compatibility: { supported: true, issues: [] },
    match: { confidence: "none", recommendedProjectLabel: null, candidates: [] },
  })
  const checksOnly = (
    sectionId: string,
    heading: string,
    failed: number,
    controls: Array<{ kind: string; count: number }>,
    failedChecks?: string[],
  ) => ({
    sectionId,
    href: `${sectionId}.html`,
    heading,
    declaredType: "activity_custom",
    detectedType: "activity_custom",
    suggestedType: "activity_custom",
    reasons: ["invalid-structure"],
    validationErrors: Array.from({ length: failed }, (_, index) => `Check ${index + 1} failed.`),
    controls,
    ...(failedChecks ? { failedChecks } : {}),
  })

  it("asks to confirm pages that only fail accessibility checks, not to choose a type", async () => {
    previewImport.mockResolvedValue(activityPreview([
      checksOnly("pg001_sec001", "Me gustaría conocerte", 2, [{ kind: "text-field", count: 3 }]),
      checksOnly("pg009_sec002", "Leemos juntos", 1, []),
    ]))

    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(["zip"], "workbook.zip", { type: "application/zip" })
    fireEvent.change(input, { target: { files: [file] } })

    expect(await screen.findByText("Confirm 2 activity pages")).toBeTruthy()
    expect(screen.getByText(/^Their activity type is accepted, but they fail accessibility checks for it\. Import can’t start/)).toBeTruthy()
    expect(screen.queryByText(/Choose a type/)).toBeNull()
    expect(screen.queryByText(/needs? a type/)).toBeNull()
    // Each page names what failed, never "interactive controls" it doesn't have.
    expect(screen.getByText("Me gustaría conocerte", { selector: "span" }).closest("li")?.textContent)
      .toBe("Me gustaría conocerte: 2 accessibility problems found")
    expect(screen.getByText("Leemos juntos", { selector: "span" }).closest("li")?.textContent)
      .toBe("Leemos juntos: 1 accessibility problem found")
    expect(screen.queryByText(/interactive controls/)).toBeNull()
    expect(screen.getByText("Activities").closest("li")?.textContent).toContain("2 to confirm")

    fireEvent.click(screen.getByRole("button", { name: "Confirm pages" }))
    const dialog = screen.getByRole("dialog")
    expect(within(dialog).getByText("Confirm activity pages")).toBeTruthy()
    // Progress and the finish button speak of confirming, not classifying.
    expect(within(dialog).getByText("0 of 2 confirmed")).toBeTruthy()
    expect(within(dialog).getByRole("button", { name: "Confirm every page" })).toHaveProperty("disabled", true)
    expect(within(dialog).getByText(/Its type, Custom activity, is accepted/).textContent).toContain("2 accessibility problems were found")
    // Keeping the type is offered first, and a person still chooses it.
    const keep = within(dialog).getByRole("radio", { name: /Keep Custom activity/ })
    expect(keep).toHaveProperty("checked", false)
    fireEvent.click(keep)
    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }))
    fireEvent.click(within(dialog).getByRole("radio", { name: /Keep Custom activity/ }))
    fireEvent.click(within(dialog).getByRole("button", { name: "Finish review" }))
    fireEvent.click(screen.getByRole("button", { name: "Import as new project" }))

    expect(importAdt).toHaveBeenCalledWith(
      {
        zip: file,
        activityDecisions: [
          { sectionId: "pg001_sec001", type: "activity_custom" },
          { sectionId: "pg009_sec002", type: "activity_custom" },
        ],
      },
      expect.any(Object),
    )
  })

  // #1245 review: one flagged page is the common case, and "Their… they fail"
  // spoke about it in the plural.
  it("speaks about a single page that only fails accessibility checks in the singular", async () => {
    previewImport.mockResolvedValue(activityPreview([
      checksOnly("pg001_sec001", "Me gustaría conocerte", 2, [{ kind: "text-field", count: 3 }]),
    ]))

    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(["zip"], "workbook.zip", { type: "application/zip" })] } })

    expect(await screen.findByText("Confirm 1 activity page")).toBeTruthy()
    expect(screen.getByText("Its activity type is accepted, but the page fails accessibility checks for it. Import can’t start until you confirm the page: keep its type, or choose another.")).toBeTruthy()
    expect(screen.queryByText(/Their activity type/)).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Confirm pages" }))
    const dialog = screen.getByRole("dialog")
    expect(within(dialog).getByText("Its activity type is accepted, but the page fails accessibility checks for it. Keep the type, or choose another.")).toBeTruthy()
    expect(within(dialog).queryByText(/Their activity type/)).toBeNull()
  })

  // #1155: the dialog names each failed check, in the reader's language.
  it("names each failed accessibility check in the dialog", async () => {
    previewImport.mockResolvedValue(activityPreview([
      checksOnly("pg001_sec001", "Me gustaría conocerte", 4, [{ kind: "text-field", count: 2 }],
        ["inputs-have-label", "inputs-have-label", "section-has-label", "some-future-check"]),
    ]))

    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(["zip"], "workbook.zip", { type: "application/zip" })] } })

    fireEvent.click(await screen.findByRole("button", { name: "Confirm pages" }))
    const checks = within(screen.getByRole("dialog")).getByRole("list", { name: "Failed checks" })
    const items = within(checks).getAllByRole("listitem").map((item) => item.textContent)
    expect(items).toEqual([
      "A field has no accessible name (2 times)",
      "The activity has no accessible name",
      // A check Studio doesn't know yet shows the pipeline's own message.
      "Check 4 failed.",
    ])
  })

  it("asks to review pages when some need a type and others only fail checks", async () => {
    previewImport.mockResolvedValue(activityPreview([
      checksOnly("pg001_sec001", "Me gustaría conocerte", 2, [{ kind: "text-field", count: 3 }]),
      {
        sectionId: "pg002_sec001", href: "pg002_sec001.html", heading: "Portada", detectedType: null,
        suggestedType: "activity_custom_external", kind: "candidate", reasons: ["missing-marker"], controls: [],
      },
    ]))

    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(["zip"], "workbook.zip", { type: "application/zip" })] } })

    expect(await screen.findByText("Review 2 activity pages")).toBeTruthy()
    expect(screen.getByText("Activities").closest("li")?.textContent).toContain("2 to review")
    // A page with no controls says why it was flagged instead.
    expect(screen.getByText("Portada", { selector: "span" }).closest("li")?.textContent)
      .toBe("Portada: The exported activity marker is missing.")
    expect(screen.queryByText(/interactive controls/)).toBeNull()
  })

  it("keeps the type the import accepts when the markup spells it differently", async () => {
    // The server takes only lowercase letters, digits and underscores, so the
    // page's own `activity_custom-drag` would make the import fail.
    previewImport.mockResolvedValue(activityPreview([
      { ...checksOnly("pg001_sec001", "Arrastra", 1, []), detectedType: "activity_custom-drag", suggestedType: "activity_custom_drag" },
    ]))

    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(["zip"], "workbook.zip", { type: "application/zip" })
    fireEvent.change(input, { target: { files: [file] } })

    fireEvent.click(await screen.findByRole("button", { name: "Confirm pages" }))
    const dialog = screen.getByRole("dialog")
    fireEvent.click(within(dialog).getByRole("radio", { name: /Keep Custom activity: drag/ }))
    fireEvent.click(within(dialog).getByRole("button", { name: "Finish review" }))
    fireEvent.click(screen.getByRole("button", { name: "Import as new project" }))

    expect(importAdt).toHaveBeenCalledWith(
      { zip: file, activityDecisions: [{ sectionId: "pg001_sec001", type: "activity_custom_drag" }] },
      expect.any(Object),
    )
  })

  it("describes only the pages still to answer once some are decided", async () => {
    previewImport.mockResolvedValue(activityPreview([
      checksOnly("pg001_sec001", "Me gustaría conocerte", 2, [{ kind: "text-field", count: 3 }]),
      {
        sectionId: "pg002_sec001", href: "pg002_sec001.html", heading: "Portada", detectedType: null,
        suggestedType: "activity_custom_external", kind: "candidate", reasons: ["missing-marker"], controls: [],
      },
    ]))

    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(["zip"], "workbook.zip", { type: "application/zip" })] } })

    fireEvent.click(await screen.findByRole("button", { name: "Review pages" }))
    const dialog = screen.getByRole("dialog")
    fireEvent.click(within(dialog).getByRole("radio", { name: /Keep Custom activity/ }))
    fireEvent.keyDown(dialog, { key: "Escape" })

    // Only the page that needs a type is left, and every text says so.
    expect(await screen.findByText("Choose a type for 1 activity page")).toBeTruthy()
    expect(screen.getByText("Activities").closest("li")?.textContent).toMatch(/1 .*a type/)
    expect(screen.queryByText(/to review/)).toBeNull()
  })

  it("finds the page's own type when filtering by its description", async () => {
    previewImport.mockResolvedValue(activityPreview([
      { ...checksOnly("pg001_sec001", "Une las palabras", 1, []), declaredType: "activity_matching", detectedType: "activity_matching", suggestedType: "activity_matching" },
    ]))

    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(["zip"], "workbook.zip", { type: "application/zip" })] } })

    fireEvent.click(await screen.findByRole("button", { name: "Confirm pages" }))
    const dialog = screen.getByRole("dialog")
    fireEvent.change(within(dialog).getByPlaceholderText("Filter types"), { target: { value: "pair" } })
    expect(within(dialog).getByRole("radio", { name: /Keep Matching/ })).toBeTruthy()
  })

  it("explains and blocks an exported ADT outside the supported HTML contract", async () => {
    previewImport.mockResolvedValue({
      isAdtBundle: true,
      legacyRecovery: false,
      label: "unsupported-book",
      title: "Unsupported book",
      coverBase64: null,
      sourceLanguage: "en",
      outputLanguages: [],
      runtimeFeatures: {},
      pageCount: 1,
      glossaryEntryCount: 0,
      tocEntryCount: 0,
      translationLanguageCount: 0,
      contentChanged: true,
      exportComparisonStatus: "changed",
      compatibility: {
        supported: false,
        issues: [{ code: "missing-editing-contract", pageHref: "manifest.json" }],
      },
      agentGuide: {
        status: "missing",
        currentVersion: 2,
        files: {
          agentsMd: { present: false, version: null, current: false },
          claudeMd: { present: false, version: null, current: false },
        },
        currentGuide: "<!-- adt-studio-agent-guide: 2 -->\n# Editing Unsupported book",
        repairPrompt: "Repair this exported ADT using the current guide.",
        activityPrompt: null,
      },
      match: { confidence: "none", recommendedProjectLabel: null, candidates: [] },
    })

    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, {
      target: { files: [new File(["zip"], "unsupported.zip", { type: "application/zip" })] },
    })

    expect(await screen.findByText(/to fix before import/)).toBeTruthy()
    expect(screen.getByText("Needs repair")).toBeTruthy()
    expect(screen.queryByRole("dialog")).toBeNull()
    // The problems are listed inline instead of in a Validation details dialog.
    expect(screen.getByText("manifest.json")).toBeTruthy()
    expect(screen.getByText("missing-editing-contract")).toBeTruthy()
    expect(screen.getByText(/has no editing contract/)).toBeTruthy()
    expect(screen.queryByText(/activity type is missing or unclear/)).toBeNull()
    // The guide opens beside the problems, rendered from the real guide text.
    fireEvent.click(screen.getByRole("button", { name: "AI repair guide" }))
    const guide = screen.getByRole("region", { name: "AI repair guide" })
    expect(guide.textContent).toContain("Editing Unsupported book")
    expect(screen.getByText(/to fix before import/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Close the guide" }))
    fireEvent.click(screen.getAllByRole("button", { name: "Copy repair request" })[0])
    await waitFor(() => expect(writeClipboard).toHaveBeenCalledWith(
      "Repair this exported ADT using the current guide.",
    ))
    // #1246: too long to paste, the request is saved as a file next to the
    // archive, and one short line points the assistant at it.
    // The request is English for the assistant: screen readers must read it as English.
    expect(screen.getByRole("region", { name: "Repair request" }).getAttribute("lang")).toBe("en")
    // Before a download, only the button's tooltip explains the file, and the
    // status region that will announce the save is already there, empty.
    const download = screen.getAllByRole("button", { name: "Download repair request" })[0]!
    expect(screen.queryByText("Read unsupported-repair-request.md and follow it.")).toBeNull()
    const saveStatus = screen.getByRole("status", { name: "Download status" })
    expect(saveStatus.textContent).toBe("")
    fireEvent.focus(download)
    expect((await screen.findAllByText(/Saves the full request as unsupported-repair-request.md/)).length).toBeGreaterThan(0)
    // Cancelling the save dialog shows nothing.
    saveTextFile.mockResolvedValueOnce(false)
    fireEvent.click(download)
    expect(saveTextFile).toHaveBeenCalledWith("unsupported-repair-request.md", "Repair this exported ADT using the current guide.")
    await act(async () => {})
    expect(screen.queryByText("Saved unsupported-repair-request.md")).toBeNull()
    // Once saved, the line to give the assistant stays beside the request.
    saveTextFile.mockResolvedValueOnce(true)
    fireEvent.click(download)
    expect(await screen.findByText("Saved unsupported-repair-request.md")).toBeTruthy()
    expect(screen.getByRole("status", { name: "Download status" })).toBe(saveStatus)
    expect(saveStatus.textContent).toContain("Saved unsupported-repair-request.md")
    expect(screen.getByText("Read unsupported-repair-request.md and follow it.").getAttribute("lang")).toBe("en")
    fireEvent.click(screen.getByRole("button", { name: "Copy line" }))
    await waitFor(() => expect(writeClipboard).toHaveBeenCalledWith("Read unsupported-repair-request.md and follow it."))
    const correctedZipButton = screen.getByRole("button", { name: "Choose repaired ZIP" })
    expect(correctedZipButton.hasAttribute("disabled")).toBe(false)
    fireEvent.click(correctedZipButton)
    expect(importAdt).not.toHaveBeenCalled()
  })

  // The review shows the real totals, and how many of each type it left out.
  it("counts every problem found and says how many of each type are not listed", async () => {
    previewImport.mockResolvedValue({
      isAdtBundle: true,
      legacyRecovery: false,
      label: "unsupported-book",
      title: "Unsupported book",
      coverBase64: null,
      sourceLanguage: "en",
      outputLanguages: [],
      runtimeFeatures: {},
      pageCount: 1,
      glossaryEntryCount: 0,
      tocEntryCount: 0,
      translationLanguageCount: 0,
      contentChanged: true,
      exportComparisonStatus: "changed",
      compatibility: {
        supported: false,
        issues: [
          ...Array.from({ length: 10 }, (_, index) => ({
            code: "unsupported-script",
            pageHref: `pg${String(index + 1).padStart(3, "0")}_sec001.html`,
            detail: "./assets/extras.js",
          })),
          { code: "unlisted-root-page", pageHref: "creditos.html", detail: "creditos.html" },
        ],
        issueCounts: { "unsupported-script": 60, "unlisted-root-page": 1 },
        omittedIssueCount: 50,
      },
      agentGuide: {
        status: "missing",
        currentVersion: 2,
        files: {
          agentsMd: { present: false, version: null, current: false },
          claudeMd: { present: false, version: null, current: false },
        },
        currentGuide: "<!-- adt-studio-agent-guide: 2 -->\n# Editing Unsupported book",
        repairPrompt: "Repair this exported ADT using the current guide.",
        activityPrompt: null,
      },
      match: { confidence: "none", recommendedProjectLabel: null, candidates: [] },
    })

    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, {
      target: { files: [new File(["zip"], "broken.zip", { type: "application/zip" })] },
    })

    expect(await screen.findByText(/^61 .*to fix before import/)).toBeTruthy()
    expect(screen.getByRole("region", { name: "To fix" })).toBeTruthy()
    // One group per problem type: its name, how many were found, ten examples
    // and how many more the list leaves out.
    const scripts = screen.getByRole("region", { name: "Unsupported script" })
    expect(within(scripts).getByText(/^60 /)).toBeTruthy()
    expect(within(scripts).getByText("unsupported-script")).toBeTruthy()
    expect(within(scripts).getAllByText(/^pg0\d\d_sec001\.html$/)).toHaveLength(10)
    expect(within(scripts).getByText("+50 more not listed here. The repair request includes them all.")).toBeTruthy()
    expect(screen.getByText("creditos.html")).toBeTruthy()
    expect(screen.getByRole("region", { name: "Page outside the reading order" })).toBeTruthy()
    // The summary says once, above the list, that the list is a sample.
    expect(screen.getByText("The list below shows a few examples of each problem. The repair request lists every affected file.")).toBeTruthy()
  })

  // The review says which activities it found and what Studio can edit, not
  // only that there is nothing to classify.
  it("reports the activities it recognized and those Studio's editor can't edit", async () => {
    previewImport.mockResolvedValue({
      isAdtBundle: true,
      legacyRecovery: false,
      label: "workbook",
      title: "Workbook",
      coverBase64: null,
      sourceLanguage: "es",
      outputLanguages: [],
      runtimeFeatures: { activities: true },
      pageCount: 4,
      glossaryEntryCount: 0,
      tocEntryCount: 0,
      translationLanguageCount: 0,
      contentChanged: false,
      exportComparisonStatus: "unchanged",
      activityReview: {
        inventoryVersion: null,
        items: [
          {
            sectionId: "pg001_sec001", href: "pg001_sec001.html", declaredType: "activity_custom", detectedType: "activity_custom", suggestedType: "activity_custom",
            kind: "custom", status: "confirmed", supportsStudioEditing: false, reasons: [], signals: [], validationErrors: [], textPreview: "",
          },
          {
            sectionId: "pg002_sec001", href: "pg002_sec001.html", declaredType: "activity_matching", detectedType: "activity_matching", suggestedType: "activity_matching",
            kind: "known", status: "confirmed", supportsStudioEditing: false, reasons: [], signals: [], validationErrors: [], textPreview: "",
          },
          {
            sectionId: "pg003_sec001", href: "pg003_sec001.html", declaredType: "activity_fill_in_the_blank", detectedType: "activity_fill_in_the_blank", suggestedType: "activity_fill_in_the_blank",
            kind: "known", status: "confirmed", supportsStudioEditing: true, reasons: [], signals: [], validationErrors: [], textPreview: "",
          },
          {
            sectionId: "qz001", href: "qz001.html", declaredType: "activity_quiz", detectedType: "activity_quiz", suggestedType: "activity_quiz",
            kind: "quiz", status: "confirmed", supportsStudioEditing: true, reasons: [], signals: [], validationErrors: [], textPreview: "",
          },
        ],
        needsReviewCount: 0,
        quizCount: 1,
        activityCount: 3,
        typeOptions: [],
      },
      compatibility: { supported: true, issues: [] },
      match: { confidence: "none", recommendedProjectLabel: null, candidates: [] },
    })

    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, {
      target: { files: [new File(["zip"], "workbook.zip", { type: "application/zip" })] },
    })

    expect(await screen.findByText("4 found, none to classify")).toBeTruthy()
    expect(screen.getByText(/^Keep 4 /)).toBeTruthy()
    expect(screen.getByText("2 of them keep their own scripts: Studio’s activity editor can’t edit them")).toBeTruthy()
  })

  it("says which activity pages will also need a fix after the repair", async () => {
    const candidate = (sectionId: string) => ({
      sectionId,
      href: `${sectionId}.html`,
      declaredType: null,
      detectedType: null,
      suggestedType: "activity_custom_external",
      kind: "candidate",
      status: "needs-review",
      supportsStudioEditing: false,
      reasons: ["invalid-structure"],
      signals: [],
      validationErrors: ["The activity <section> has no accessible name."],
      textPreview: "Match the words.",
      previewHtml: "<html><body><section></section></body></html>",
    })
    previewImport.mockResolvedValue({
      isAdtBundle: true,
      legacyRecovery: false,
      label: "both-book",
      title: "Both book",
      coverBase64: null,
      sourceLanguage: "en",
      outputLanguages: [],
      runtimeFeatures: {},
      pageCount: 2,
      glossaryEntryCount: 0,
      tocEntryCount: 0,
      translationLanguageCount: 0,
      contentChanged: true,
      exportComparisonStatus: "changed",
      activityReview: {
        inventoryVersion: 2,
        items: [candidate("pg001_sec001"), candidate("pg002_sec001")],
        needsReviewCount: 2,
        quizCount: 0,
        activityCount: 2,
        typeOptions: ["activity_custom_external"],
      },
      compatibility: {
        supported: false,
        issues: [{ code: "unexpected-bundle-entry", pageHref: "notes/" }],
      },
      agentGuide: {
        status: "current",
        currentVersion: 2,
        files: {
          agentsMd: { present: true, version: 2, current: true },
          claudeMd: { present: true, version: 2, current: true },
        },
        currentGuide: "<!-- adt-studio-agent-guide: 2 -->\n# Editing Both book",
        repairPrompt: "Repair this exported ADT and classify its activity pages.",
        activityPrompt: "Classify the activity pages.",
      },
      match: { confidence: "none", recommendedProjectLabel: null, candidates: [] },
    })

    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, {
      target: { files: [new File(["zip"], "both.zip", { type: "application/zip" })] },
    })

    expect(await screen.findByText(/to fix before import/)).toBeTruthy()
    // Without this, the activities surface only after the repaired ZIP comes back.
    expect(screen.getByText(/activity type is missing or unclear/)).toBeTruthy()
    expect(screen.getByText(/The repair request includes them/)).toBeTruthy()
    // The type choice itself still waits for an archive without file problems.
    expect(screen.queryByRole("button", { name: /Review 2 activities/ })).toBeNull()
  })

  it("does not offer local projects as import destinations", async () => {
    previewImport.mockResolvedValue({
      isAdtBundle: true,
      legacyRecovery: false,
      label: "hyena-and-raven",
      title: "Hyena and Raven",
      coverBase64: null,
      sourceLanguage: "en",
      outputLanguages: [],
      runtimeFeatures: {},
      pageCount: 1,
      glossaryEntryCount: 0,
      tocEntryCount: 0,
      translationLanguageCount: 0,
      contentChanged: true,
      exportComparisonStatus: "changed",
      compatibility: { supported: true, issues: [] },
      match: {
        confidence: "possible",
        recommendedProjectLabel: "raven",
        candidates: [{
          label: "raven",
          title: "Hyena and Raven",
          projectId: "234fdd34-315b-4c4d-a491-7708b22b45d2",
          reasons: ["text-structure", "title"],
        }],
      },
    })

    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, {
      target: { files: [new File(["zip"], "edited.zip", { type: "application/zip" })] },
    })

    await screen.findByRole("button", { name: "Import as new project" })
    expect(screen.queryByRole("radio")).toBeNull()
    expect(screen.queryByText("Project: raven")).toBeNull()
    expect(screen.getByText(/Separate from your other projects/)).toBeTruthy()
  })

  it("announces a corrupt project preview as an error instead of ready", async () => {
    previewImport.mockResolvedValue({
      label: "corrupt-project",
      title: "Corrupt project",
      authors: [],
      publisher: null,
      languageCode: "en",
      pageCount: 1,
      hasSourcePdf: true,
      imageCount: 0,
      videoCount: 0,
      coverBase64: null,
      stages: {},
      validationError: "Invalid project database",
    })

    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, {
      target: { files: [new File(["zip"], "corrupt.zip", { type: "application/zip" })] },
    })

    await waitFor(() => expect(screen.getByText("This project can’t be imported")).toBeTruthy())
    expect(screen.getByText("Can’t be imported")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Show error details" }))
    expect(screen.getByText("Invalid project database")).toBeTruthy()
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.queryByText("Archive ready to review")).toBeNull()
    expect(screen.getByRole("button", { name: "Import as new project" }).hasAttribute("disabled")).toBe(true)
  })

  it("offers no destination controls and locks file changes while importing", async () => {
    previewImport.mockResolvedValue({
      isAdtBundle: true,
      legacyRecovery: false,
      label: "hyena-and-raven",
      title: "Hyena and Raven",
      coverBase64: null,
      sourceLanguage: "en",
      outputLanguages: [],
      runtimeFeatures: {},
      pageCount: 1,
      glossaryEntryCount: 0,
      tocEntryCount: 0,
      translationLanguageCount: 0,
      contentChanged: false,
      exportComparisonStatus: "unchanged",
      compatibility: { supported: true, issues: [] },
      match: {
        confidence: "verified",
        recommendedProjectLabel: "hyena-and-raven",
        candidates: [{
          label: "hyena-and-raven",
          title: "Hyena and Raven",
          projectId: "234fdd34-315b-4c4d-a491-7708b22b45d2",
          reasons: ["project-id"],
        }],
      },
    })

    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(["zip"], "hyena.zip", { type: "application/zip" })
    fireEvent.change(input, { target: { files: [file] } })

    await screen.findByRole("button", { name: "Import as new project" })
    expect(screen.queryByRole("radio")).toBeNull()

    adtImportPending = true
    view.rerender(<ImportScreen />)

    expect(input.disabled).toBe(true)
    expect(dropZoneEnabled).toBe(false)
    fireEvent.change(input, {
      target: { files: [new File(["other"], "other.zip", { type: "application/zip" })] },
    })
    expect(previewImport).toHaveBeenCalledTimes(1)
  })

  it("shows what ADT Studio looked for when a ZIP isn't an importable archive", async () => {
    previewImport.mockRejectedValue(new Error("Invalid project archive: expected a .db and .pdf file at the root level"))
    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(["zip"], "random.zip", { type: "application/zip" })] } })

    expect(await screen.findByText("ADT Studio can’t import this ZIP")).toBeTruthy()
    expect(screen.getByText(/random.zip doesn’t match any of the archive types/)).toBeTruthy()
    expect(screen.getByText("Not found: manifest.json from an ADT Web export")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Choose another ZIP" })).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Show error details" }))
    expect(screen.getByText(/expected a .db and .pdf file/)).toBeTruthy()
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.getByRole("button", { name: "Import" }).hasAttribute("disabled")).toBe(true)
  })

  it("offers a repair request when an ADT export can't be read", async () => {
    const message = "Archive file has an invalid shape: manifest.json at editingContract.nonActivities.0.sectionId: Section cannot be both an activity and a non-activity: pg012_sec002"
    previewImport.mockRejectedValue(new Error(message))
    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(["zip"], "repaired-adt.zip", { type: "application/zip" })] } })

    expect(await screen.findByText("This ADT export can’t be read")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Copy repair request" }))
    await waitFor(() => expect(writeClipboard).toHaveBeenCalled())
    const prompt = writeClipboard.mock.calls.at(-1)![0] as string
    expect(prompt).toContain("repaired-adt.zip")
    expect(prompt).toContain(message)
    expect(prompt).toContain("AGENTS.md")
    expect(prompt).toContain("may appear in only one of the two lists")
    fireEvent.click(screen.getByRole("button", { name: "Download repair request" }))
    expect(saveTextFile).toHaveBeenCalledWith("repaired-adt-repair-request.md", prompt)
    expect(screen.getByRole("button", { name: "Choose repaired ZIP" })).toBeTruthy()
  })

  it("shows the book it could still read beside the repair request", async () => {
    const message = "Archive file has an invalid shape: manifest.json at editingContract.nonActivities.0.sectionId: Section cannot be both an activity and a non-activity: pg012_sec002"
    previewImport.mockRejectedValue(Object.assign(new Error(message), {
      details: {
        title: "Volcanoes",
        coverBase64: null,
        pageCount: 25,
        imageCount: null,
        tocEntryCount: 10,
        sourceLanguage: "en",
        outputLanguages: [],
      },
    }))
    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(["zip"], "repaired-adt.zip", { type: "application/zip" })] } })

    expect(await screen.findByText("Volcanoes")).toBeTruthy()
    expect(screen.getByText("This export can’t be read")).toBeTruthy()
    expect(screen.getByText("Needs repair")).toBeTruthy()
    expect(screen.getByText("manifest.json")).toBeTruthy()
    // The image count couldn't be read, so it is marked instead of shown as 0.
    expect(screen.getByText("Couldn’t be read")).toBeTruthy()
    expect(screen.getByText(/Details marked “—” couldn’t be read/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Copy repair request" }))
    await waitFor(() => expect(writeClipboard).toHaveBeenCalled())
    expect(writeClipboard.mock.calls.at(-1)![0]).toContain(message)
    fireEvent.click(screen.getByRole("button", { name: "Download repair request" }))
    expect(saveTextFile).toHaveBeenLastCalledWith("repaired-adt-repair-request.md", writeClipboard.mock.calls.at(-1)![0])
    const choose = screen.getByRole("button", { name: "Choose repaired ZIP" })
    expect(choose.hasAttribute("disabled")).toBe(false)
  })

  it("lists each problem in a broken file on its own", async () => {
    previewImport.mockRejectedValue(Object.assign(new Error([
      "Archive file has an invalid shape: manifest.json has 2 problems",
      "- manifest.json at book.title: Expected string, received number",
      "- manifest.json at editingContract.nonActivities.0.sectionId: Section cannot be both an activity and a non-activity: pg012_sec002",
    ].join("\n")), {
      details: {
        title: null, coverBase64: null, pageCount: 25, imageCount: 30,
        tocEntryCount: 10, sourceLanguage: "en", outputLanguages: [],
      },
    }))
    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(["zip"], "broken.zip", { type: "application/zip" })] } })

    expect(await screen.findByText("Title couldn’t be read")).toBeTruthy()
    expect(screen.getAllByText("manifest.json")).toHaveLength(2)
    // One list item per problem (the request box quotes the whole error too).
    const items = screen.getAllByRole("listitem").map((item) => item.textContent ?? "")
    expect(items.some((text) => text.includes("at book.title: Expected string"))).toBe(true)
    expect(items.some((text) => text.includes("Section cannot be both an activity"))).toBe(true)
  })

  it("does not offer a repair request when editing files can't fix the archive", async () => {
    previewImport.mockRejectedValue(new Error("ADT bundle exceeds the compressed archive size limit"))
    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(["zip"], "huge.zip", { type: "application/zip" })] } })

    expect(await screen.findByText("This ADT export can’t be read")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Copy repair request" })).toBeNull()
    expect(screen.getByRole("button", { name: "Choose repaired ZIP" })).toBeTruthy()
  })

  it("retries a server error with the same archive", async () => {
    previewImport.mockRejectedValue(new Error("Internal server error"))
    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(["zip"], "book.zip", { type: "application/zip" })
    fireEvent.change(input, { target: { files: [file] } })

    fireEvent.click(await screen.findByRole("button", { name: "Try again" }))
    await waitFor(() => expect(previewImport).toHaveBeenCalledTimes(2))
    expect(previewImport.mock.calls[1][0]).toBe(file)
  })

  it("shows an import failure inside the review instead of blaming the archive", async () => {
    adtImportError = new Error("Internal server error")
    previewImport.mockResolvedValue({
      isAdtBundle: true,
      legacyRecovery: false,
      label: "volcanoes",
      title: "Volcanoes",
      coverBase64: null,
      sourceLanguage: "en",
      outputLanguages: [],
      runtimeFeatures: {},
      pageCount: 25,
      imageCount: 52,
      glossaryEntryCount: 0,
      tocEntryCount: 10,
      translationLanguageCount: 0,
      contentChanged: false,
      exportComparisonStatus: "unchanged",
      compatibility: { supported: true, issues: [] },
    })
    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(["zip"], "volcanoes.zip", { type: "application/zip" })] } })

    expect(await screen.findByText("The import didn’t finish")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Try import again" })).toBeTruthy()
    expect(screen.getByText("Volcanoes")).toBeTruthy()
  })

  const pickFile = (container: HTMLElement, name = "photos.zip") => fireEvent.change(
    container.querySelector('input[type="file"]') as HTMLInputElement,
    { target: { files: [new File(["zip"], name, { type: "application/zip" })] } },
  )

  it("moves the focus to each new state, described by what it says", async () => {
    let fail: (error: Error) => void = () => {}
    previewImport.mockReturnValue(new Promise((_, reject) => { fail = reject }))
    const view = render(<ImportScreen />)
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Import a book" }))

    pickFile(view.container)
    const reading = await screen.findByRole("heading", { name: "Reading the archive" })
    expect(document.activeElement).toBe(reading)

    await act(async () => fail(new Error("expected a .db file")))
    const stopped = screen.getByRole("heading", { name: "ADT Studio can’t import this ZIP" })
    expect(document.activeElement).toBe(stopped)
    expect(document.getElementById(stopped.getAttribute("aria-describedby")!)?.textContent).toContain("photos.zip")
  })

  it("says so when the file picked is not a ZIP, and keeps the page as it was", () => {
    const view = render(<ImportScreen />)
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(["x"], "book.pdf", { type: "application/pdf" })] } })
    expect(toastError).toHaveBeenCalledWith("Only ZIP files can be imported")
    expect(previewImport).not.toHaveBeenCalled()
  })

  it("leaves the focus with someone working outside the page", async () => {
    previewImport.mockRejectedValue(new Error("expected a .db file"))
    const view = render(<><input aria-label="Search" /><ImportScreen /></>)
    screen.getByRole("textbox", { name: "Search" }).focus()
    pickFile(view.container.lastElementChild as HTMLElement)
    await screen.findByText("ADT Studio can’t import this ZIP")
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Search" }))
  })

  it("opens the files once from anywhere in the empty drop area, and not from an error", async () => {
    const view = render(<ImportScreen />)
    const opened = vi.spyOn(view.container.querySelector('input[type="file"]') as HTMLInputElement, "click").mockImplementation(() => {})
    fireEvent.click(screen.getByText("One ZIP, up to 1 GiB"))
    expect(opened).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole("button", { name: "Browse files" }))
    expect(opened).toHaveBeenCalledTimes(2)

    previewImport.mockRejectedValue(new Error("expected a .db file"))
    pickFile(view.container)
    fireEvent.click(await screen.findByText("ADT Studio can’t import this ZIP"))
    expect(opened).toHaveBeenCalledTimes(2)
  })
})
