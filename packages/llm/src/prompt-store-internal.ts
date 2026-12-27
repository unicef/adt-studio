/** Internal storage-adapter boundary for the dormant SPEC-0011 prompt store; not exported from the package index. */
export {
  PromptStoreError,
  listPromptVersions,
  publishUnresolvedSnapshot,
  readPromptNamespace,
  resetPromptSelection,
  restorePromptVersion,
  savePromptVersion,
} from "./prompt-store.js"
