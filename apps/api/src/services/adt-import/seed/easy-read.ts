import { buildEasyReadSourceBlocks } from "@adt/pipeline"
import { createBookStorage } from "@adt/storage"
import { EasyReadOutput } from "@adt/types"

import type { ReadAdtBundle } from "../bundle-reader.js"
import { planImportedCatalogStrings } from "../catalog-strings.js"
import { canonicalJson } from "@adt/types/fingerprint"

/** Rebuild the Easy Read entity from the `<id>_easy_read` texts the archive
 * published, anchored to the recovered storyboard. Seeds only when the project
 * has no Easy Read yet: a re-projection must not replace edits made in Studio.
 * `refreshImportVersion` (a projection upgrade, SPEC-0031 D7) also rewrites a
 * node that is still the version the import wrote, as a new version.
 * Returns whether the project has Easy Read afterwards. */
export function seedImportedEasyRead(
  label: string,
  booksDir: string,
  bundle: ReadAdtBundle,
  generatedAt: string,
  options: { refreshImportVersion?: boolean } = {},
): boolean {
  const source = bundle.manifest.languages.source
  const sourceTexts = bundle.texts[source] ?? {}
  const storage = createBookStorage(label, booksDir)
  try {
    const existing = storage.getLatestNodeData("easy-read", "book")
    if (existing && !(options.refreshImportVersion && existing.version === 1 && writtenFromArchive(existing.data, sourceTexts))) return true
    const sourceBlocks = buildEasyReadSourceBlocks(storage, storage.getPages())
    // SPEC-0031 D1: an Easy Read text is kept while its base text is unchanged
    // or new since export, or when it was rewritten along with it — judged on
    // the recovered catalog text, exactly as the preview judges it.
    const { isCurrent } = planImportedCatalogStrings(bundle)
    const blocks = sourceBlocks
      .map((block) => ({
        ...block,
        entries: block.entries.flatMap((entry) => {
          const text = sourceTexts[entry.easyReadId]
          return typeof text === "string" && text.trim().length > 0
            && isCurrent(source, entry.easyReadId, text)
            ? [{ ...entry, text }]
            : []
        }),
      }))
      .filter((block) => block.entries.length > 0)
    if (existing) {
      const previous = EasyReadOutput.safeParse(existing.data)
      if (previous.success && canonicalJson(previous.data.blocks) === canonicalJson(blocks)) return true
      if (blocks.length === 0) return true
    }
    if (blocks.length === 0) return false
    storage.putNodeData("easy-read", "book", EasyReadOutput.parse({ blocks, generatedAt }))
    storage.markStepCompleted("easy-read", "Recovered from exported ADT texts")
    return true
  } finally {
    storage.close()
  }
}

/** An Easy Read node holding only texts the archive carries: what an import
 * wrote, not what an Easy Read run generated afterwards. */
function writtenFromArchive(data: unknown, sourceTexts: Record<string, string>): boolean {
  const parsed = EasyReadOutput.safeParse(data)
  return parsed.success && parsed.data.blocks.every((block) => (
    block.entries.every((entry) => sourceTexts[entry.easyReadId] === entry.text)
  ))
}
