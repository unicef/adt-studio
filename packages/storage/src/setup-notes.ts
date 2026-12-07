import type sqlite from "node-sqlite3-wasm"

/**
 * The Add Book assistant's notes on a new book (#333): the recommendation it made from the PDF
 * (`setup-recommendation.json`), its AI calls in the LLM log (steps `setup-recommender` and, for the
 * Look step's free questions, `setup-chat`), and the
 * page images those calls were sent, in `.debug-images` under the hash the log names them by.
 * They describe how the book was set up: not extraction output, and kept when Extract runs.
 */
export const SETUP_RECOMMENDATION_FILE = "setup-recommendation.json"
export const SETUP_RECOMMENDER_LOG_STEP = "setup-recommender"
/** The Look step's free questions (the API's setup-chat route), saved with the notes. */
export const SETUP_CHAT_LOG_STEP = "setup-chat"
/** Every LLM log step that belongs to the setup notes. */
export const SETUP_LOG_STEPS = [SETUP_RECOMMENDER_LOG_STEP, SETUP_CHAT_LOG_STEP] as const

/** The image hashes the assistant's LLM log rows name. */
export function setupNoteImageHashes(db: sqlite.Database): Set<string> {
  const hashes = new Set<string>()
  const rows = db.all(`SELECT data FROM llm_log WHERE step IN (${SETUP_LOG_STEPS.map(() => "?").join(", ")})`, [...SETUP_LOG_STEPS]) as Array<{ data: string }>
  for (const row of rows) {
    let entry: { messages?: Array<{ content?: Array<{ type?: string; hash?: unknown }> }> }
    try {
      entry = JSON.parse(row.data)
    } catch {
      continue
    }
    for (const message of entry.messages ?? []) for (const part of message.content ?? []) if (part.type === "image" && typeof part.hash === "string") hashes.add(part.hash)
  }
  return hashes
}
