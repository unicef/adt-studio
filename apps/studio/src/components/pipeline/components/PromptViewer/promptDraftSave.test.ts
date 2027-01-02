/**
 * SPEC-0011 D: the managed family write classifier. Every answer is built with
 * the qualified wire schemas from `@adt/types`, so each case is a value the
 * server could send. An answer without a valid envelope, or one bound to
 * another request, is never a success; a matched publication continues from
 * the revision it committed, never from the later read beside it.
 */
import { describe, expect, it, vi } from "vitest"
import { PromptFamilyFailedOutcome, PromptFamilySettledOutcome, type PromptFamilyOperationContext } from "@adt/types"
import type { PromptFamilyWriteAnswer, PromptFamilyWriteRequest, PromptResponse } from "@/api/client"

const interpolate = (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "")
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ id: interpolate(strings, ...values) }) }))

const { i18n } = await import("@lingui/core")
i18n.load("en", {})
i18n.activate("en")
const { settledPromptWrite, PromptWriteNotSettledError } = await import("./promptDraftSave")

const SENT = `pr1-${"a".repeat(64)}`
const COMMITTED = `pr1-${"b".repeat(64)}`
const LATER_READ = `pr1-${"c".repeat(64)}`
const LUNA = "openai:gpt-6-luna"
const UNKNOWN = "It is not known whether this change was saved. Review the latest before trying again."

const request: PromptFamilyWriteRequest = { book: "revision", family: "page_sectioning", requestedModelId: LUNA, operation: "save", expectedRevision: SENT }
const context = { book: request.book, family: request.family, requestedModelId: LUNA, effectiveModelId: LUNA }
const laterRead: PromptResponse = { name: "page_sectioning", content: "LATER", revision: LATER_READ }

function published(bound: PromptFamilyOperationContext, postCommit: "matched" | "diverged" | "failed" = "matched") {
  return PromptFamilySettledOutcome.parse({
    outcome: "published",
    receipt: {
      request: bound,
      committedRevision: COMMITTED,
      selection: { kind: "version", selectionId: "00000000-0000-4000-8000-000000000001", generation: 2, cause: "save", versionId: "00000000-0000-4000-8000-000000000002" },
    },
    postCommit,
  })
}
const settled = (publication: ReturnType<typeof published>): PromptFamilyWriteAnswer => ({ kind: "settled", request, status: 200, publication, prompt: laterRead })
const sentContext: PromptFamilyOperationContext = { ...context, operation: "save", expectedRevision: SENT }

function notSettled(answer: PromptFamilyWriteAnswer) {
  try {
    settledPromptWrite(answer)
  } catch (error) {
    expect(error).toBeInstanceOf(PromptWriteNotSettledError)
    return error as InstanceType<typeof PromptWriteNotSettledError>
  }
  throw new Error("classified as an ordinary success")
}

describe("SPEC-0011 D settledPromptWrite", () => {
  it("an answer without a valid envelope (network failure, 2xx or error body without a publication) is unknown, never a success", () => {
    for (const status of [null, 200, 500]) {
      const error = notSettled({ kind: "malformed", request, status, message: "boom" })
      expect(error).toMatchObject({ outcome: "unknown", status: status ?? 0, message: UNKNOWN })
    }
  })

  it("an unknown outcome is unknown with its code; a refusal keeps the server's message and code", () => {
    const unknown = PromptFamilyFailedOutcome.parse({ outcome: "unknown", request: context, operation: "save", expectedRevision: SENT, code: "PROMPT_OUTCOME_UNKNOWN", error: "lost" })
    expect(notSettled({ kind: "failed", request, status: 500, message: "lost", publication: unknown })).toMatchObject({ outcome: "unknown", status: 500, code: "PROMPT_OUTCOME_UNKNOWN", message: UNKNOWN })
    const refused = PromptFamilyFailedOutcome.parse({ outcome: "refused", request: context, operation: "save", expectedRevision: SENT, code: "PROMPT_CONFLICT", error: "Nothing was saved." })
    expect(notSettled({ kind: "failed", request, status: 409, message: "Nothing was saved.", publication: refused })).toMatchObject({ outcome: "refused", status: 409, code: "PROMPT_CONFLICT", message: "Nothing was saved." })
  })

  it("a matched publication bound to another request is unknown", () => {
    const others: Array<[string, PromptFamilyOperationContext]> = [
      ["book", { ...sentContext, book: "another" }],
      ["family", { ...sentContext, family: "page_sectioning_custom" }],
      ["requestedModelId", { ...sentContext, requestedModelId: null }],
      ["expectedRevision", { ...sentContext, expectedRevision: LATER_READ }],
    ]
    for (const [field, bound] of others) {
      expect(notSettled(settled(published(bound))), field).toMatchObject({ outcome: "unknown", message: UNKNOWN })
    }
    // The operation: a Reset answered with this Save's receipt.
    expect(notSettled({ ...settled(published(sentContext)), request: { ...request, operation: "reset" } })).toMatchObject({ outcome: "unknown" })
  })

  it("a matched publication of the sent request continues from the revision it committed, not from the later read", () => {
    const result = settledPromptWrite(settled(published(sentContext)))
    expect(result.nextRevision).toBe(COMMITTED)
    expect(result.nextRevision).not.toBe(laterRead.revision)
    expect(result.prompt).toBe(laterRead)
  })

  it("a publication that is not matched is reported as saved, not as a success", () => {
    for (const postCommit of ["diverged", "failed"] as const) {
      expect(notSettled(settled(published(sentContext, postCommit))), postCommit).toMatchObject({ outcome: "published" })
    }
  })
})
