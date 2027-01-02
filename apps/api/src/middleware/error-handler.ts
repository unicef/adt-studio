import { randomBytes } from "node:crypto"

import { BookConfigError, OutputPublicationConflict } from "@adt/pipeline"
import { EditConflictError } from "../services/edit-conflict.js"
import type { ErrorHandler } from "hono"
import { BookBusyError, BookRecoveryCopyError, ExtractionAdmissionError, HistoryRecoveryError, HistoryIntegrityError } from "@adt/storage"
import { PromptModelsConflictError, SettingsBusyError, SettingsConflictError, SettingsNotSavedError, SettingsOutcomeUnknownError, SettingsReleaseError, SettingsRootUnavailableError, SettingsUnreadableError } from "@adt/storage"
import { SectioningSafetyError, AuthoredReplacementError } from "@adt/pipeline"
import { HTTPException } from "hono/http-exception"
import { AiProviderError, PromptInputRequestError, PromptInputUnavailableError } from "@adt/llm"
import type { AiProviderErrorCode, SettingsHistoryCopy } from "@adt/types"

/** A missing or unusable provider selection is a request problem, not a bug. */
const PROVIDER_ERROR_STATUS: Record<AiProviderErrorCode, 400 | 422> = {
  "unknown-provider": 400,
  "unsupported-modality": 422,
  "unsupported-capability": 422,
  "missing-credential": 400,
  "invalid-credential": 400,
  "invalid-model-id": 400,
}

export const errorHandler: ErrorHandler = (err, c) => {
  // Settings model choices. Each answer tells the client whether its draft was
  // saved, was not saved, or may have been saved (re-read before retrying).
  if (err instanceof SettingsConflictError) return c.json({ error: err.message, code: err.code,
    details: { fields: err.fields, expectedRevision: err.expectedRevision, choices: err.choices } }, 409)
  if (err instanceof PromptModelsConflictError) return c.json({ error: err.message, code: err.code,
    details: { fields: ["prompt_model_registrations"], registrations: err.registrations } }, 409)
  if (err instanceof SettingsReleaseError || err instanceof SettingsOutcomeUnknownError) {
    console.error("[settings] outcome unknown", err)
    return c.json({ error: err instanceof SettingsReleaseError ? err.message.replace(/^SETTINGS_BUSY: /, "") : err.message, code: "SETTINGS_OUTCOME_UNKNOWN" }, 500)
  }
  if (err instanceof SettingsBusyError) return c.json({ error: err.message, code: err.code }, 409)
  if (err instanceof SettingsNotSavedError || err instanceof SettingsRootUnavailableError || err instanceof SettingsUnreadableError) {
    console.error("[settings]", err)
    // Set when an earlier commit of the same request did succeed.
    const registrations = err instanceof SettingsUnreadableError ? undefined : err.registrations
    const cause = err.cause
    const historyCopy: SettingsHistoryCopy | undefined = cause instanceof SettingsUnreadableError && cause.conflictingRevision !== undefined
      ? { file: cause.file, folder: cause.folder, revision: cause.conflictingRevision } : undefined
    return c.json({ error: err.message, code: err.code, ...(registrations ? { details: { registrations, ...(historyCopy ? { historyCopy } : {}) } } : {}) }, 500)
  }
  if (err instanceof OutputPublicationConflict) return c.json({ error: err.message, code: err.code }, 409)
  if (err instanceof AuthoredReplacementError) return c.json({ error: err.message,
    code: err.code, currentVersion: err.currentVersion,
  }, err.status)
  if (err instanceof EditConflictError) return c.json({ error: err.message, code: err.code, currentVersion: err.currentVersion }, 409)
  if (err instanceof HistoryRecoveryError) return c.json({ error: err.message, code: err.code }, err.status)
  if (err instanceof BookBusyError || err instanceof BookRecoveryCopyError || err instanceof SectioningSafetyError || err instanceof ExtractionAdmissionError || err instanceof HistoryIntegrityError) return c.json({ error: err.message, code: err.code }, 409)
  if (err instanceof BookConfigError) return c.json({ code: "BOOK_CONFIG_INVALID", error: err.message }, 409)
  // A required prompt that cannot be read fails its operation before any provider call.
  if (err instanceof PromptInputUnavailableError) return c.json({ code: err.code, error: err.message, prompt: err.prompt, reason: err.reason }, err.reason === "missing" ? 404 : 409)
  if (err instanceof PromptInputRequestError) return c.json({ code: err.code, error: err.message }, 400)
  if (err instanceof HTTPException) {
    return c.json({ error: err.message }, err.status)
  }
  if (AiProviderError.is(err)) {
    return c.json(
      {
        error: err.message,
        code: err.code,
        provider: err.details.providerId,
        credentialKey: err.details.credentialKey,
      },
      PROVIDER_ERROR_STATUS[err.code],
    )
  }
  // The response stays generic so internals never reach the client, but it
  // carries a reference to the full error logged here, so a bug report can be
  // matched to it. It doesn't send people to "the server log": the desktop app
  // has none they can open.
  const reference = randomBytes(4).toString("hex")
  console.error(`[error ${reference}]`, err)
  return c.json({
    error: `Internal server error (reference ${reference}). Include this reference when you report the problem.`,
    reference,
  }, 500)
}
