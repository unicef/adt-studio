import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { createBookStorage, withBookWriter, type Storage } from "@adt/storage"
import { deriveOutputStatus, outputIdentityKey, receiverBaselineSignature } from "@adt/pipeline"
import { RECEIVER_OUTPUT_BASELINE_NODE, SenderOutputEvidence, TranslatedImageAsset, type OutputStatus, type ReceiverOutputBaseline } from "@adt/types"
import { catalogOutputs } from "./catalog-output-service.js"
import { outputLocation } from "./output-review.js"

/** The host's global inputs. They are compared against, never exported. */
export interface HostInputs { promptsDir: string; configPath?: string }

const usableImages = (storage: Storage, label: string, booksDir: string, host: HostInputs) =>
  catalogOutputs(storage, label, booksDir, host.promptsDir, host.configPath, { kinds: ["image-translation"] })
    .filter((output) => output.usable && !output.excluded)
const stored = (storage: Storage, output: OutputStatus) => {
  const { node, itemId } = outputLocation(output, storage)
  return storage.getLatestNodeData(node, itemId)
}

/** What this host can say about the book's image translations, for a project
 * archive. Call under the export admission. Evidence is optional: a book whose
 * outputs cannot be read still exports, and its receiver treats them as unproved. */
export function readSenderOutputEvidence(label: string, booksDir: string, host: HostInputs): SenderOutputEvidence | null {
  try {
    const storage = createBookStorage(label, booksDir)
    try {
      if (!storage.getNodeItemIds("image-translation").length) return null
      const judgedAgainst = receiverBaselineSignature(storage)
      const outputs = usableImages(storage, label, booksDir, host).flatMap((output) => {
        const version = stored(storage, output)?.version
        return version === undefined ? [] : [{ identity: output.identity, version, contentHash: output.contentHash,
          signature: judgedAgainst({ ...output, version }), current: output.current }]
      })
      return outputs.length ? SenderOutputEvidence.parse({ format: 1, outputs }) : null
    } finally { storage.close() }
  } catch (error) {
    console.warn(`[export] ${label}: image translation evidence left out:`, error)
    return null
  }
}

/** Record which imported image translations the sender's evidence covers
 * (SPEC-0011 AC-17). An entry counts only when the imported version, its bytes
 * and its own stored evidence all agree with the sender's verdict. Runs at
 * import, so every later change on this host is compared as usual. */
export function installReceiverOutputBaseline(label: string, booksDir: string, host: HostInputs, archived: string | null): void {
  const bookDir = path.join(path.resolve(booksDir), label)
  try {
    withBookWriter(bookDir, () => {
      const storage = createBookStorage(label, booksDir)
      try {
        const received = usableImages(storage, label, booksDir, host)
        if (!received.length) return
        const evidence = senderEntries(archived)
        const outputs: ReceiverOutputBaseline["outputs"] = []
        for (const output of received) {
          const entries = evidence.filter((entry) => outputIdentityKey(entry.identity) === outputIdentityKey(output.identity))
          const row = stored(storage, output)
          const asset = TranslatedImageAsset.safeParse(row?.data)
          if (entries.length !== 1 || !row || !asset.success) continue
          const [{ identity, version, contentHash, signature, current }] = entries
          if (row.version !== version || output.contentHash !== contentHash) continue
          const bytes = fs.readFileSync(path.join(bookDir, asset.data.relativePath))
          if (!createHash("sha256").update(bytes).digest("hex").startsWith(asset.data.hash)) continue
          if (deriveOutputStatus({ identity, signature, content: asset.data.hash, metadata: asset.data, usable: true }).current !== current) continue
          outputs.push({ identity, version, contentHash, signature: output.signature, senderSignature: signature })
        }
        // Also when empty: it replaces a baseline recorded on the sending host.
        storage.putNodeData(RECEIVER_OUTPUT_BASELINE_NODE, "book", { format: 1, outputs } satisfies ReceiverOutputBaseline)
      } finally { storage.close() }
    })
  } catch (error) {
    console.warn(`[import] ${label}: image translation baseline not recorded:`, error)
  }
}

function senderEntries(archived: string | null): SenderOutputEvidence["outputs"] {
  if (archived === null) return []
  try { return SenderOutputEvidence.parse(JSON.parse(archived)).outputs } catch { return [] }
}
