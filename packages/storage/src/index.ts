export type { Storage, PageData, ImageData, NodeDataRow, CroppedImageInput, SegmentedImageInput, SignLanguageVideoData, TranslatedImageInput, StepRunRow } from "./storage.js"
export {
  createBookStorage,
  resolveBookPaths,
  type BookPaths,
} from "./book-storage.js"
export { assertRecoveryCopyReady, openBookDb, openBookDbReadOnly, cleanupInterruptedSteps, readBookSchemaVersion } from "./db.js"
export { isCorruptBookDatabase } from "./database-admission.js"
export { recoverBookCopy, BookRecoveryCopyError } from "./book-recovery-copy.js"
export { readCurrentNodeRow, readCurrentNodeRows, CURRENT_VERSION_ORDER } from "./node-current.js"
export { HistoryIntegrityError } from "./history-integrity.js"
export { mergeStepCompletion, persistedStepWarnings, type StoredCompletion } from "./step-warnings.js"

export { storeImmutableAsset, readBookAsset, UnsafeAssetPathError } from "./immutable-assets.js"
export { withBookWriter, withNewBookWriter, ownsBookWriter, assertBookWriter, isBookWriterArtifact, BookBusyError } from "./book-writer.js"

export { publishSpeechOutput, publishSpeechTimings, restoreSpeechOutput, withSpeechAudioIdentity } from "./speech-history.js"

export { bookAssetExists } from "./immutable-assets.js"
export { retainInvalidBookConfig, atomicBookFile, configHash, readConfigText, readSectioningLifecycle, writeSectioningLifecycle, invalidateSectioningLifecycle, recoverSectioningTransition, publishSectioningTransition, SECTIONING_JOURNAL, SECTIONING_LIFECYCLE } from "./sectioning-transition.js"

export { ExtractionAdmissionError } from "./extraction-error.js"
export { EXTRACTION_MANIFEST_FILE, extractionHash, readExtractionManifest, writeExtractionManifest, hashExtractionAsset, flushExtractionAsset, syncDirectory, inspectExtractionDestination, verifyExtractionInventory, assertExtractionReadable } from "./extraction-manifest.js"
export { SETUP_CHAT_LOG_STEP, SETUP_LOG_STEPS, SETUP_RECOMMENDATION_FILE, SETUP_RECOMMENDER_LOG_STEP } from "./setup-notes.js"
export { getStorageBookDir } from "./book-storage.js"

export { insertNodeVersion, readIdentityHistory, importHistoryReservations, historyBookId } from "./history-evidence.js"
export { HistoryRecoveryError, inspectHistoryRecovery, inspectHistoryRecoveryAsync, checkpointHistory, repairHistory, readHistoryRecoveryAudit } from "./history-recovery.js"

export { readBookContentIdentity } from "./book-content-identity.js"
export { inspectExtractOnly, type ExtractOnlyInspection } from "./extract-only.js"

export {
  settingsDirFor, readModelChoices, modelChoiceOverrides, speechChoiceOverrides, commitModelChoices,
  SettingsBusyError, SettingsReleaseError, SettingsConflictError, SettingsNotSavedError, SettingsOutcomeUnknownError, SettingsRootUnavailableError, SettingsUnreadableError,
  type ModelChoiceChange, type SpeechChoiceChange, type SpeechChoiceOverrides, type StrategyChoiceChange,
} from "./settings-overlay.js"
export {
  readPromptModelRegistrations, savePromptModelRegistrations, initializePromptModelRegistrations,
  PromptModelsConflictError, type PromptModelsSource, type PromptModelsReading,
} from "./prompt-model-registrations.js"
