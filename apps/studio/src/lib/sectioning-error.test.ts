import { expect, it, vi } from "vitest"
vi.mock("@lingui/core/macro", () => ({ msg: (parts: TemplateStringsArray, ...values: unknown[]) => ({ id: parts.reduce((text, part, i) => text + part + (values[i] ?? ""), "") }) }))
vi.mock("@lingui/core", () => ({ i18n: { _: (descriptor: { id: string }) => descriptor.id } }))
const { sectioningErrorCode, sectioningErrorMessage, needsHistoryRecovery } = await import("./sectioning-error")

it.each(["HISTORY_RECOVERY_BOOK_MISSING", "HISTORY_RECOVERY_AUDIT_MISSING", "HISTORY_RECOVERY_STALE", "HISTORY_RECOVERY_UNVERIFIED", "HISTORY_RECOVERY_REQUEST_CONFLICT", "HISTORY_RECOVERY_NOT_NEEDED", "HISTORY_RECOVERY_REQUEST_INVALID", "HISTORY_REPAIR_REQUIRED", "PACKAGE_RECOVERY_UNSAFE", "BOOK_CONFIG_INVALID", "STORYBOARD_REQUEST_INVALID", "SECTIONING_WINDOW_INVALID", "EXTRACTION_LEGACY", "EXTRACTION_INCOMPLETE", "EXTRACTION_SOURCE_CHANGED", "EXTRACTION_INPUTS_CHANGED", "EXTRACTION_ASSETS_INVALID", "EXTRACTION_INPUT_INVALID", "EXTRACTION_RERUN_STALE", "EXTRACTION_PART_SETTINGS_CHANGED", "SECTIONING_REGENERATION_BLOCKED", "UNSAFE_RESUME_UNAVAILABLE"])("RAC-16: maps %s consistently for HTTP codes and persisted/SSE diagnostics", code => {
  const diagnostic = `${code}: internal diagnostic; pnpm pipeline private-label private.pdf`
  const http = sectioningErrorMessage(diagnostic, code)
  expect(http).toBe(sectioningErrorMessage(diagnostic))
  expect(http).not.toContain(code)
  expect(http).not.toContain("pnpm")
  expect(http).not.toContain("private-label")
  expect(http).toBeTruthy()
})
it("RAC-22: says how to make a part retryable again, not to start a new book", () => {
  const message = sectioningErrorMessage("EXTRACTION_PART_SETTINGS_CHANGED: This part's extraction settings no longer match the book it was split from.")
  expect(message).toContain("part")
  expect(message).toContain("Restore")
  expect(message).not.toContain("new book")
  expect(message).not.toBe(sectioningErrorMessage(undefined, "EXTRACTION_INPUTS_CHANGED"))
})
it("RAC-24: tells a stale Extract re-run, a refused Extract run and an unavailable resume apart", () => {
  const stale = sectioningErrorMessage("EXTRACTION_RERUN_STALE: The book changed after this Extract run was requested.", "EXTRACTION_RERUN_STALE")
  expect(stale).toContain("changed since this screen loaded")
  expect(stale).toContain("Reload")
  // Thrown only for a run from Extract, with or without Sectioning present.
  for (const diagnostic of ["Full extraction reruns cannot safely reconcile existing Sectioning.", "Re-extraction of an existing book requires preservation-safe CLI/Extract admission."]) {
    const refused = sectioningErrorMessage(`SECTIONING_REGENERATION_BLOCKED: ${diagnostic}`)
    expect(refused).toContain("Extract cannot run again on this book")
    expect(refused).toContain("create a new book from the PDF")
    expect(refused).not.toContain("CLI")
  }
  expect(sectioningErrorMessage("UNSAFE_RESUME_UNAVAILABLE: Extraction is reusable."))
    .toBe("Existing-book extraction and CLI resume are unavailable here. Use Sectioning in Studio to review and confirm any replacement.")
})

it("RAC-22: points an unfinished extraction to Retry, not to a new book", () => {
  for (const diagnostic of ["Extraction is incomplete or failed; its partial data has been retained. Use a fresh, user-chosen label: pnpm pipeline <new-label> <pdf-file> [options].", "Extraction did not complete; partial data was retained."]) {
    const message = sectioningErrorMessage(`EXTRACTION_INCOMPLETE: ${diagnostic}`)
    expect(message).toBe("Extraction did not finish. Open Extract and retry it.")
    expect(message).toBe(sectioningErrorMessage(diagnostic, "EXTRACTION_INCOMPLETE"))
  }
})

it.each([
  ["IMAGE_TYPE_UNSUPPORTED", "Unsupported image type: upload a PNG or JPEG"],
  ["IMAGE_DIMENSIONS_UNREADABLE", "Invalid image: cannot read image dimensions"],
])("translates the %s image upload refusal instead of showing the server text", (code, text) => {
  const error = `${code}: ${text}`
  const message = sectioningErrorMessage(error, code)
  expect(message).toBeTruthy()
  expect(message).not.toContain(code)
  expect(message).not.toContain(text)
  expect(message).toBe(sectioningErrorMessage(error))
})

it("maps a refused Storyboard restore from its typed code or HTTPException prefix, never the server text", () => {
  const SAFE_COPY = "This saved Storyboard version cannot be safely restored with this page’s current sections and layout."
  const raw = "STORYBOARD_RESTORE_UNSAFE: internal layout diagnostic"
  expect(sectioningErrorCode("Request failed", "STORYBOARD_RESTORE_UNSAFE")).toBe("STORYBOARD_RESTORE_UNSAFE")
  expect(sectioningErrorCode(raw, null)).toBe("STORYBOARD_RESTORE_UNSAFE")
  expect(sectioningErrorMessage("Request failed", "STORYBOARD_RESTORE_UNSAFE")).toBe(SAFE_COPY)
  expect(sectioningErrorMessage(raw)).toBe(SAFE_COPY)
  // Unknown server text has no code and keeps the raw fallback.
  expect(sectioningErrorCode("Restore refused by layout", null)).toBeUndefined()
  expect(sectioningErrorMessage("Restore refused by layout")).toBe("Restore refused by layout")
})

it("retains unrecognized provider diagnostics", () => {
  expect(sectioningErrorMessage("Provider returned diagnostic ABC")).toBe("Provider returned diagnostic ABC")
})

it("keeps safe package document and member diagnostics for HTTP and SSE", () => {
  const raw = 'PACKAGE_FILES_INCOMPLETE: {"document":"pg001_sec001.html","member":"assets/missing.png"}'
  const message = sectioningErrorMessage(raw)
  expect(message).toContain("pg001_sec001.html")
  expect(message).toContain("assets/missing.png")
  expect(message).toBe(sectioningErrorMessage(raw, "PACKAGE_FILES_INCOMPLETE"))
  expect(sectioningErrorMessage('PACKAGE_FILES_INCOMPLETE: {"document":"pg001_sec001.html"}')).toContain("pg001_sec001.html")
  for (const member of ["/private/secret", "../secret", "a\\\\secret", "a".repeat(241)]) {
    expect(sectioningErrorMessage(`PACKAGE_FILES_INCOMPLETE: ${JSON.stringify({ document: "page.html", member })}`)).not.toContain(member)
  }
})

it("distinguishes lost tracking evidence from a recoverable damaged history row", () => {
  const error = "HISTORY_REPAIR_REQUIRED: history-evidence/book@0"
  const message = sectioningErrorMessage(error)
  expect(message).toBe(sectioningErrorMessage(error, "HISTORY_REPAIR_REQUIRED"))
  expect(message).toContain("verified book backup")
  expect(message).toContain("cannot reconstruct")
  expect(message).not.toContain("history-evidence")
  expect(sectioningErrorMessage("HISTORY_REPAIR_REQUIRED: page-sectioning/p2@1")).not.toBe(message)
})

it.each(["PIPELINE_PAGES_FAILED", "SECTIONING_INPUT_UNREADABLE", "STORYBOARD_PAGE_OUTSIDE_WINDOW", "STORYBOARD_PUBLICATION_INCOMPLETE", "STORYBOARD_INPUT_CHANGED"])("keeps bounded page IDs and full counts for %s in HTTP/SSE messages", code => {
  const message = `${code}: p2, p7; total=27; causes=INTERNAL_DETAIL`
  const translated = sectioningErrorMessage(message)
  expect(translated).toContain("27")
  expect(translated).toContain("p2, p7")
  expect(translated).not.toContain(code)
  expect(translated).not.toContain("INTERNAL_DETAIL")
  expect(sectioningErrorMessage(message, code)).toBe(translated)
})

it("links only recoverable history damage to History recovery", () => {
  const raw = "HISTORY_REPAIR_REQUIRED: page-sectioning/pg001@3"
  // Raw server text, an HTTP code, and the already-translated message all qualify.
  expect(needsHistoryRecovery(raw)).toBe(true)
  expect(needsHistoryRecovery("Request failed", "HISTORY_REPAIR_REQUIRED")).toBe(true)
  expect(needsHistoryRecovery(sectioningErrorMessage(raw))).toBe(true)
  // Lost tracking evidence needs a backup, not recovery.
  const lost = "HISTORY_REPAIR_REQUIRED: history-evidence/book@0"
  expect(needsHistoryRecovery(lost)).toBe(false)
  expect(needsHistoryRecovery(sectioningErrorMessage(lost), "HISTORY_REPAIR_REQUIRED")).toBe(false)
  expect(needsHistoryRecovery(sectioningErrorMessage("VERSION_CONFLICT: x"), "VERSION_CONFLICT")).toBe(false)
  expect(needsHistoryRecovery(null)).toBe(false)
})

const globalDetail = { kind: "global-prompt-ambiguous", promptName: "nested/Global prompt.液体" }
const detailMarker = "; storyboard-input-detail="
const globalError = (detail: unknown = globalDetail) => "STORYBOARD_INPUT_CHANGED: internal diagnostic" + detailMarker + JSON.stringify(detail)
it("maps HTTP and page-prefixed persisted diagnostics to the same safe logical-name guidance", () => {
  const http = sectioningErrorMessage("private diagnostic", "STORYBOARD_INPUT_CHANGED", globalDetail)
  expect(http).toBe(sectioningErrorMessage("page p1: " + globalError()))
  expect(http).toContain("GLOBAL prompt nested/Global prompt.液体")
  expect(http).toContain("Run again to use its current version")
  expect(http).not.toContain(detailMarker)
  expect(http).not.toContain("internal diagnostic")
})
it.each([
  { kind: "future", promptName: "render_page" },
  { ...globalDetail, promptName: "/private/secret" },
  { ...globalDetail, captured: {} },
])("rejects unsafe or unrecognized detail %j without exposing the suffix", detail => {
  const result = sectioningErrorMessage(globalError(detail))
  expect(result).toBe(sectioningErrorMessage(undefined, "STORYBOARD_INPUT_CHANGED"))
  expect(result).not.toContain(detailMarker)
  expect(result).not.toContain("secret")
})
it.each([globalError() + " trailing", globalError() + detailMarker + JSON.stringify(globalDetail), "STORYBOARD_INPUT_CHANGED: x" + detailMarker + "{"])("malformed or repeated suffix uses generic guidance: %s", diagnostic => {
  expect(sectioningErrorMessage(diagnostic)).toBe(sectioningErrorMessage(undefined, "STORYBOARD_INPUT_CHANGED"))
})
it("refuses conflicts and never treats arbitrary JSON as a code-qualified diagnostic", () => {
  expect(sectioningErrorMessage(globalError(), "STORYBOARD_INPUT_CHANGED", { ...globalDetail, promptName: "other" })).toBe(sectioningErrorMessage(undefined, "STORYBOARD_INPUT_CHANGED"))
  expect(sectioningErrorMessage(globalError(), "STORYBOARD_INPUT_CHANGED", {})).toBe(sectioningErrorMessage(undefined, "STORYBOARD_INPUT_CHANGED"))
  const wrong = sectioningErrorMessage("provider failed" + detailMarker + JSON.stringify({ ...globalDetail, promptName: "STORYBOARD_INPUT_CHANGED" }))
  expect(wrong).not.toContain(detailMarker)
  expect(wrong).not.toContain("GLOBAL prompt")
})

it("maps only the explicit text-mirror refusal code to the manual-save notice, distinct from stale copy", () => {
  const notice = "This text change could not be mirrored safely. Nothing was saved; your draft is kept. Save again to save it as a manual Storyboard edit."
  expect(sectioningErrorMessage("STORYBOARD_TEXT_MIRROR_UNSUPPORTED: leaf p1_text owner diagnostic", "STORYBOARD_TEXT_MIRROR_UNSUPPORTED")).toBe(notice)
  expect(sectioningErrorMessage(undefined, "STORYBOARD_TEXT_MIRROR_UNSUPPORTED")).toBe(notice)
  // Code-less text is never recognized as the refusal; the raw diagnostic stays on its existing path.
  expect(sectioningErrorCode("STORYBOARD_TEXT_MIRROR_UNSUPPORTED: leaf")).toBeUndefined()
  expect(sectioningErrorMessage("STORYBOARD_TEXT_MIRROR_UNSUPPORTED: leaf")).not.toBe(notice)
  for (const code of ["VERSION_CONFLICT", "STORYBOARD_INPUT_CHANGED"]) expect(sectioningErrorMessage(undefined, code)).not.toBe(notice)
})
