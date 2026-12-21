import { expect, it, vi } from "vitest"
vi.mock("@lingui/core/macro", () => ({ msg: (parts: TemplateStringsArray, ...values: unknown[]) => ({ id: parts.reduce((text, part, i) => text + part + (values[i] ?? ""), "") }) }))
vi.mock("@lingui/core", () => ({ i18n: { _: (descriptor: { id: string }) => descriptor.id } }))
const { sectioningErrorMessage, needsHistoryRecovery, passwordRequiredMessage } = await import("./sectioning-error")

it.each(["HISTORY_RECOVERY_BOOK_MISSING", "HISTORY_RECOVERY_AUDIT_MISSING", "HISTORY_RECOVERY_STALE", "HISTORY_RECOVERY_UNVERIFIED", "HISTORY_RECOVERY_REQUEST_CONFLICT", "HISTORY_RECOVERY_NOT_NEEDED", "HISTORY_RECOVERY_REQUEST_INVALID", "HISTORY_REPAIR_REQUIRED", "PACKAGE_RECOVERY_UNSAFE", "BOOK_CONFIG_INVALID", "STORYBOARD_REQUEST_INVALID", "SECTIONING_WINDOW_INVALID", "EXTRACTION_LEGACY", "EXTRACTION_INCOMPLETE", "EXTRACTION_SOURCE_CHANGED", "EXTRACTION_INPUTS_CHANGED", "EXTRACTION_ASSETS_INVALID", "EXTRACTION_INPUT_INVALID", "EXTRACTION_RERUN_STALE", "EXTRACTION_PART_SETTINGS_CHANGED", "EXTRACTION_PASSWORD_REQUIRED", "SECTIONING_REGENERATION_BLOCKED", "UNSAFE_RESUME_UNAVAILABLE"])("RAC-16: maps %s consistently for HTTP codes and persisted/SSE diagnostics", code => {
  const diagnostic = `${code}: internal diagnostic; pnpm pipeline private-label private.pdf`
  const http = sectioningErrorMessage(diagnostic, code)
  expect(http).toBe(sectioningErrorMessage(diagnostic))
  expect(http).not.toContain(code)
  expect(http).not.toContain("pnpm")
  expect(http).not.toContain("private-label")
  expect(http).toBeTruthy()
})
it("AC-10 (SPEC-0021): says that the PDF needs a password and what to do, not that it is invalid", () => {
  const message = sectioningErrorMessage("EXTRACTION_PASSWORD_REQUIRED: The PDF needs a password to be opened, so none of its pages can be read.", "EXTRACTION_PASSWORD_REQUIRED")
  expect(message).toContain("password")
  expect(message).toContain("Nothing was changed")
  expect(message).toContain("without the password")
  expect(message).not.toBe(sectioningErrorMessage(undefined, "EXTRACTION_INPUT_INVALID"))
})
it("AC-10 (SPEC-0021): a page reads the password refusal from an API error, and nothing from any other", () => {
  const locked = Object.assign(new Error("refused"), { status: 409, code: "EXTRACTION_PASSWORD_REQUIRED" })
  expect(passwordRequiredMessage(locked)).toBe(sectioningErrorMessage(undefined, "EXTRACTION_PASSWORD_REQUIRED"))
  for (const other of [null, undefined, new Error("x"), { code: "EXTRACTION_INPUT_INVALID" }, { code: "XEXTRACTION_PASSWORD_REQUIRED" }, { code: 409 }]) {
    expect(passwordRequiredMessage(other)).toBeUndefined()
  }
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
