import { ACCEPTED_LLM_CACHE_NODE, STORYBOARD_GENERATION_EVIDENCE_NODE } from "@adt/types"
import path from "node:path"
import { readBookContentIdentity, type Storage } from "@adt/storage"

/** Content writes and unexplained file changes invalidate derived read models.
 * Storage preserves identity only for proven telemetry-only statements. */
export function bookStateKey(storage: Storage, bookDir: string): string {
  const db = path.join(bookDir, `${path.basename(bookDir)}.db`)
  return JSON.stringify([storage.getNodeVersionFingerprint([ACCEPTED_LLM_CACHE_NODE, STORYBOARD_GENERATION_EVIDENCE_NODE]), readBookContentIdentity(db)])
}
