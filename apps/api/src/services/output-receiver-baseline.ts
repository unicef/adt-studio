import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { createBookStorage, withBookWriter, type Storage } from "@adt/storage"
import { deriveOutputStatus, inputSignature, outputIdentityKey, receiverBaselineSignature } from "@adt/pipeline"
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

/** Digest of everything in the book that an image translation's input signature
 * can depend on: `config.yaml`, the files under `prompts/` and the book's
 * language. Names are relative to the book, and no content is kept. A host
 * that does not know the evidence entry can change these and still ship it.
 * `leftOut` names files the archive does not carry. */
function bookInputsDigest(storage: Storage, bookDir: string, leftOut: readonly string[] = []): string {
  const skipped = new Set(leftOut)
  const files: Array<[string, string]> = []
  const add = (relative: string) => {
    const file = path.join(bookDir, relative)
    const stat = fs.lstatSync(file, { throwIfNoEntry: false })
    if (!stat || skipped.has(relative)) return
    if (stat.isDirectory()) { for (const name of fs.readdirSync(file).sort()) add(`${relative}/${name}`); return }
    if (!stat.isFile()) throw new Error(`Not a regular file, so an archive cannot carry it: ${relative}`)
    files.push([relative, createHash("sha256").update(fs.readFileSync(file)).digest("hex")])
  }
  add("config.yaml")
  add("prompts")
  const language = (storage.getLatestNodeData("metadata", "book")?.data as { language_code?: string } | undefined)?.language_code
  return inputSignature({ files, language })
}

/** What this host can say about the book's image translations, for a project
 * archive. Call under the export admission. Evidence is optional: a book whose
 * outputs cannot be read still exports, and its receiver treats them as unproved.
 * `leftOut` names the book files this archive leaves out. */
export function readSenderOutputEvidence(label: string, booksDir: string, host: HostInputs, leftOut: readonly string[]): SenderOutputEvidence | null {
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
      if (!outputs.length) return null
      const bookInputs = bookInputsDigest(storage, path.join(path.resolve(booksDir), label), leftOut)
      return SenderOutputEvidence.parse({ format: 1, bookInputs, outputs })
    } finally { storage.close() }
  } catch (error) {
    console.warn(`[export] ${label}: image translation evidence left out:`, error)
    return null
  }
}

/** Current image translations, including those older versions kept only in the image inventory. */
function hasImageTranslations(storage: Storage): boolean {
  return storage.getNodeItemIds("image-translation").some((itemId) => {
    const versions = storage.getAllNodeVersionsRaw("image-translation", itemId)
    const current = storage.getCurrentNodeVersion("image-translation", itemId) ?? versions.at(-1)?.version
    return versions.some((row) => row.version === current && row.data !== "null")
  }) || storage.getPages().some((page) => storage.getPageImages(page.pageId, true).some((image) =>
    image.storedAsset?.source === "translate" || /_tr_[A-Za-z0-9-]+$/.test(image.imageId)))
}

/** Record which imported image translations the sender's evidence covers
 * (SPEC-0011 AC-17). Evidence counts only for the book inputs it was written
 * with, and an entry only when the imported version, its bytes and its own
 * stored evidence all agree with the sender's verdict. Runs at
 * import, so every later change on this host is compared as usual.
 *
 * An empty baseline comes first: it replaces one recorded on an earlier host
 * and marks the translations as imported, whatever happens next. Failing to
 * write it throws, so the import fails. A book without image translations or an
 * earlier baseline gets none, and stays Extract-only if it was. */
export function installReceiverOutputBaseline(label: string, booksDir: string, host: HostInputs | undefined, archived: string | null): void {
  const bookDir = path.join(path.resolve(booksDir), label)
  withBookWriter(bookDir, () => {
    const storage = createBookStorage(label, booksDir)
    try {
      if (!storage.getNodeItemIds(RECEIVER_OUTPUT_BASELINE_NODE).length && !hasImageTranslations(storage)) return
      const record = (outputs: ReceiverOutputBaseline["outputs"]) =>
        storage.putNodeData(RECEIVER_OUTPUT_BASELINE_NODE, "book", { format: 1, outputs } satisfies ReceiverOutputBaseline)
      record([])
      if (!host) return
      try {
        const evidence = senderEvidence(archived)
        if (!evidence || evidence.bookInputs !== bookInputsDigest(storage, bookDir)) return
        const outputs = provenOutputs(storage, label, booksDir, host, evidence.outputs)
        if (outputs.length) record(outputs)
      } catch (error) {
        console.warn(`[import] ${label}: image translation evidence not applied:`, error)
      }
    } finally { storage.close() }
  })
}

function provenOutputs(storage: Storage, label: string, booksDir: string, host: HostInputs, evidence: SenderOutputEvidence["outputs"]): ReceiverOutputBaseline["outputs"] {
  const outputs: ReceiverOutputBaseline["outputs"] = []
  for (const output of usableImages(storage, label, booksDir, host)) {
    const entries = evidence.filter((entry) => outputIdentityKey(entry.identity) === outputIdentityKey(output.identity))
    const row = stored(storage, output)
    const asset = TranslatedImageAsset.safeParse(row?.data)
    if (entries.length !== 1 || !row || !asset.success) continue
    const [{ identity, version, contentHash, signature, current }] = entries
    if (row.version !== version || output.contentHash !== contentHash) continue
    const bytes = fs.readFileSync(path.join(path.resolve(booksDir), label, asset.data.relativePath))
    if (!createHash("sha256").update(bytes).digest("hex").startsWith(asset.data.hash)) continue
    if (deriveOutputStatus({ identity, signature, content: asset.data.hash, metadata: asset.data, usable: true }).current !== current) continue
    outputs.push({ identity, version, contentHash, signature: output.signature, senderSignature: signature })
  }
  return outputs
}

function senderEvidence(archived: string | null): SenderOutputEvidence | null {
  if (archived === null) return null
  try { return SenderOutputEvidence.parse(JSON.parse(archived)) } catch { return null }
}
