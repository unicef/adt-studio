import { z } from "zod"
import { OutputIdentity } from "./output-freshness.js"

/** Archive entry carrying the sender's evidence. Never a file of a book. */
export const SENDER_OUTPUT_EVIDENCE_FILE = "output-evidence.json"

/** Written by project import only; its presence marks imported image translations. */
export const RECEIVER_OUTPUT_BASELINE_NODE = "receiver-output-baseline"

const ImageTranslationIdentity = OutputIdentity.extend({ kind: z.literal("image-translation"), language: z.string().min(1) })
const outputVersion = { identity: ImageTranslationIdentity, version: z.number().int().positive(), contentHash: z.string().min(1) }

/** SPEC-0011 AC-17: how the sending host judged each usable image translation
 * when the project was exported, and the input signature it compared against.
 * `bookInputs` is a digest of the book's own inputs at that moment; they travel
 * in the same archive, so evidence about other inputs is recognized. */
export const SenderOutputEvidence = z.object({
  format: z.literal(1),
  bookInputs: z.string().regex(/^[a-f0-9]{64}$/),
  outputs: z.array(z.object({ ...outputVersion, signature: z.string().min(1), current: z.boolean() }).strict()),
}).strict()
export type SenderOutputEvidence = z.infer<typeof SenderOutputEvidence>

/** For exactly this output version and content, the receiving host's input
 * signature at import stands for the sender's. Any later version, content or
 * input leaves the entry unused. It says nothing about how output was generated. */
export const ReceiverOutputBaseline = z.object({
  format: z.literal(1),
  outputs: z.array(z.object({ ...outputVersion, signature: z.string().min(1), senderSignature: z.string().min(1) }).strict()),
}).strict()
export type ReceiverOutputBaseline = z.infer<typeof ReceiverOutputBaseline>
