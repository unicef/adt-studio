import type { QueryClient } from "@tanstack/react-query"
import { i18n } from "@lingui/core"
import { msg } from "@lingui/core/macro"
import type { PromptRevision } from "@adt/types"
import { api, ApiError, type PromptFamilyWriteAnswer, type PromptResponse } from "@/api/client"
import { invalidateTaskPromptReads } from "@/hooks/task-prompt-query"
import type { PromptDraft } from "./types"

/**
 * SPEC-0011 D: a managed family write that is not an ordinary success. The
 * draft and the revision it was loaded with stay; nothing is cached,
 * acknowledged or rebased from it. `outcome` is what is known:
 * - `refused`: not written;
 * - `unknown`: not known whether it was written;
 * - `published`: written, but the same call saw the book's prompt files
 *   changed outside the editor, or could not check them;
 * - `noop`: nothing needed writing, with the same finding.
 * `status` is the HTTP status for reporting only (0: no response); the
 * outcome never comes from it.
 */
export class PromptWriteNotSettledError extends ApiError {
  constructor(message: string, readonly outcome: "refused" | "unknown" | "published" | "noop", status: number | null, code: string | null = null) {
    super(message, status ?? 0, code)
    this.name = "PromptWriteNotSettledError"
  }
}

/**
 * SPEC-0011 D classification of a managed family write, before any cache,
 * acknowledgement, rebase or success message. Only a publication (or no-op)
 * bound to the exact request that was sent and re-observed as `matched` is an
 * ordinary success; it returns the later read (if one came back) and the
 * revision a draft typed on the sent one continues from. Everything else
 * throws `PromptWriteNotSettledError`.
 */
export function settledPromptWrite(answer: PromptFamilyWriteAnswer): { prompt: PromptResponse | null; nextRevision: PromptRevision } {
  if (answer.kind === "malformed") {
    throw new PromptWriteNotSettledError(i18n._(msg`It is not known whether this change was saved. Review the latest before trying again.`), "unknown", answer.status)
  }
  if (answer.kind === "failed") {
    const { publication } = answer
    if (publication.outcome === "refused") throw new PromptWriteNotSettledError(answer.message, "refused", answer.status, publication.code)
    throw new PromptWriteNotSettledError(i18n._(msg`It is not known whether this change was saved. Review the latest before trying again.`), "unknown", answer.status, publication.code)
  }
  const { publication, request } = answer
  const bound = publication.outcome === "published" ? publication.receipt.request : publication.request
  if (
    bound.book !== request.book || bound.family !== request.family || bound.requestedModelId !== request.requestedModelId
    || bound.operation !== request.operation || bound.expectedRevision !== request.expectedRevision
  ) {
    throw new PromptWriteNotSettledError(i18n._(msg`It is not known whether this change was saved. Review the latest before trying again.`), "unknown", answer.status)
  }
  if (publication.postCommit !== "matched") {
    const diverged = publication.postCommit === "diverged"
    const message = publication.outcome === "published"
      ? diverged
        ? i18n._(msg`This change was saved, but the book's prompt files were changed outside the editor at the same time. Review the latest before changing this prompt again.`)
        : i18n._(msg`This change was saved, but the book's prompt files could not be checked afterwards. Review the latest before changing this prompt again.`)
      : diverged
        ? i18n._(msg`Nothing needed saving, but the book's prompt files were changed outside the editor. Review the latest before changing this prompt again.`)
        : i18n._(msg`Nothing needed saving, but the book's prompt files could not be checked. Review the latest before changing this prompt again.`)
    throw new PromptWriteNotSettledError(message, publication.outcome, answer.status)
  }
  return {
    prompt: answer.prompt,
    nextRevision: publication.outcome === "published" ? publication.receipt.committedRevision : publication.request.expectedRevision,
  }
}

/**
 * Saves one draft. A draft loaded with a revision is a managed family Save,
 * classified before the cache is touched; `nextRevision` is what a draft typed
 * on the same revision continues from. A draft without one keeps the legacy
 * prompt Save.
 */
export async function savePromptDraft(
  queryClient: QueryClient,
  promptName: string,
  bookLabel: string,
  draft: PromptDraft,
): Promise<{ prompt: PromptResponse | null; nextRevision?: PromptRevision }> {
  let saved: { prompt: PromptResponse | null; nextRevision?: PromptRevision }
  if (draft.revision === undefined) {
    saved = { prompt: await api.updatePrompt(promptName, draft.content, bookLabel, draft.modelId) }
  } else {
    saved = settledPromptWrite(await api.saveFamilyPrompt(promptName, bookLabel, draft.modelId, {
      content: draft.content,
      expectedRevision: draft.revision,
      ...(draft.acceptLegacyChanges ? { acceptLegacyChanges: true as const } : {}),
    }))
  }
  if (saved.prompt) queryClient.setQueryData(["prompts", promptName, bookLabel, draft.modelId], saved.prompt)
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ["prompts", promptName, bookLabel, draft.modelId] }),
    queryClient.invalidateQueries({ queryKey: ["prompt-versions", promptName, draft.modelId, bookLabel] }),
    invalidateTaskPromptReads(queryClient, bookLabel),
  ])
  return saved
}
