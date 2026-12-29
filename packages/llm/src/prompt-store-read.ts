/**
 * SPEC-0011 C (#1367) read capability of the dormant prompt store: the committed
 * namespace read only. It takes no gate and writes nothing. The store module is
 * loaded through this facade, with no top-level I/O. Production holds only the
 * read binding, not mutation, listing or module-namespace bindings. The storage
 * dormancy test pins this file's one export and its one importer.
 * Not exported from the package index or any package export path.
 */
export { readPromptNamespace } from "./prompt-store.js"
