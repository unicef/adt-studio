/** Internal storage-adapter boundary for the dormant SPEC-0011 prompt store; not exported from the package index. */
export {
  PromptStoreError,
  listPromptVersions,
  materializePromptNamespace,
  mutateMaterializedBookFamily,
  publishUnresolvedSnapshot,
  readPromptNamespace,
  readPromptVersion,
  resetPromptSelection,
  restorePromptVersion,
  savePromptVersion,
} from "./prompt-store.js"
