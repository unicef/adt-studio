import type { Storage } from "@adt/storage"
import { RECEIVER_OUTPUT_BASELINE_NODE, ReceiverOutputBaseline, type OutputIdentity } from "@adt/types"
import { outputIdentityKey } from "./output-freshness.js"

/** The signature an output's stored evidence is judged against: the sender's
 * while the project import's baseline still describes this version, content and
 * live signature, else the live one. */
export function receiverBaselineSignature(storage: Storage): (output: {
  identity: OutputIdentity; version?: number; contentHash: string; signature: string
}) => string {
  const parsed = ReceiverOutputBaseline.safeParse(storage.getLatestNodeData(RECEIVER_OUTPUT_BASELINE_NODE, "book")?.data)
  const entries = new Map(parsed.success ? parsed.data.outputs.map((entry) => [outputIdentityKey(entry.identity), entry]) : [])
  return ({ identity, version, contentHash, signature }) => {
    const entry = entries.get(outputIdentityKey(identity))
    return entry && entry.version === version && entry.contentHash === contentHash && entry.signature === signature
      ? entry.senderSignature : signature
  }
}
