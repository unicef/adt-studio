/**
 * Page-batched TTS helpers (pure core).
 *
 * When a whole page is synthesized in ONE request (so Gemini keeps a consistent
 * tone across sentences), we get back one continuous audio file and one flat
 * list of Whisper word timestamps. To stay compatible with the rest of the
 * pipeline — which expects one audio file per text entry — we must cut that
 * page audio back into per-entry pieces. This module figures out WHERE to cut.
 *
 * The cut points are word onsets: entry k's audio runs from the onset of its
 * first word to the onset of the next entry's first word, so the slices tile
 * the whole file with no lost audio. Finding each entry's first-word onset only
 * needs the entry's known text aligned against Whisper's (possibly imperfect)
 * transcript — we use a longest-common-subsequence match so dropped/added/
 * mis-heard words don't derail the boundaries.
 */

export interface BatchEntry {
  id: string
  text: string
}

/**
 * How confident we are that an entry's slice boundaries came from the audio
 * rather than from guesswork.
 *
 * - `aligned` — the onset came from a Whisper word matched to this entry.
 * - `interpolated` — no word matched, so the boundary was filled in between
 *   its neighbours. Usually fine; the audio is still there.
 * - `collapsed` — the boundary had to be clamped onto the previous one, so
 *   the slice is empty or near-empty. The entry's audio was NOT found. Callers
 *   must not write these as successful audio; see issue #846.
 */
export type EntryAlignment = "aligned" | "interpolated" | "collapsed"

export interface EntryTimeRange {
  id: string
  /** Slice start in seconds (inclusive). */
  start: number
  /** Slice end in seconds (exclusive). */
  end: number
  /** Provenance of this range. Advisory — the ranges still tile the file
   *  regardless, and the caller decides what to do about a bad one. */
  alignment: EntryAlignment
  /** How many of the entry's tokens Whisper matched. 0 means the entry's text
   *  was never heard in the audio. */
  matchedTokens: number
}

export interface WhisperWord {
  word: string
  start: number
  end: number
}

/** Above this token-pair count we skip the O(N·M) LCS and use proportional
 *  splitting instead. Pages never approach this (Gemini caps input at a few KB),
 *  but it guards against pathological inputs. */
const MAX_LCS_CELLS = 4_000_000

/**
 * Languages whose normal writing system does not reliably separate words with
 * spaces. The current LCS alignment tokenizes on whitespace, so page batching
 * can produce incorrect slice boundaries for these languages. Keep them on the
 * per-entry TTS path until the aligner has script-aware tokenization.
 */
const PAGE_BATCH_UNSUPPORTED_BASE_LANGUAGES = new Set(["zh", "th"])

/**
 * Shortest slice we will accept as real audio. Whisper also rejects audio
 * below roughly this length, so keeping one constant for both the slice
 * check and the transcription precheck stops the two from drifting apart.
 */
export const MIN_TRANSCRIBABLE_SECONDS = 0.1

export function supportsPageBatchedSpeech(languageCode: string): boolean {
  const normalized = languageCode.trim().replace(/_/g, "-").toLowerCase()
  const baseLanguage = normalized.split("-")[0]
  return !PAGE_BATCH_UNSUPPORTED_BASE_LANGUAGES.has(baseLanguage)
}

function normalizeToken(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "")
}

function tokenize(text: string): string[] {
  return text
    .split(/\s+/)
    .map(normalizeToken)
    .filter((t) => t.length > 0)
}

/**
 * Longest common subsequence between two token lists. Returns matched index
 * pairs `[expectedIdx, whisperIdx]` in increasing order.
 */
function lcsPairs(a: string[], b: string[]): Array<[number, number]> {
  const n = a.length
  const m = b.length
  if (n === 0 || m === 0) return []

  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      dp[i][j] = a[i - 1] === b[j - 1]
        ? dp[i - 1][j - 1] + 1
        : Math.max(dp[i - 1][j], dp[i][j - 1])
    }
  }

  const pairs: Array<[number, number]> = []
  let i = n
  let j = m
  while (i > 0 && j > 0) {
    if (a[i - 1] === b[j - 1]) {
      pairs.push([i - 1, j - 1])
      i--
      j--
    } else if (dp[i - 1][j] >= dp[i][j - 1]) {
      i--
    } else {
      j--
    }
  }
  pairs.reverse()
  return pairs
}

/**
 * Assign each entry a contiguous `[start, end)` time range within a single
 * page audio file. Ranges tile `[0, totalDuration]` in order: entry 0 starts at
 * 0, each later entry starts at the onset of its first spoken word, and the
 * last entry ends at `totalDuration`. Always returns one range per entry, in
 * input order, monotonically non-decreasing.
 */
export function computeEntryTimeRanges(
  entries: BatchEntry[],
  whisperWords: WhisperWord[],
  totalDuration: number,
): EntryTimeRange[] {
  if (entries.length === 0) return []
  if (entries.length === 1) {
    // There is no boundary to find with one entry, but `matchedTokens` still
    // has to be true: it decides whether the user is told "none of its words
    // were heard" or "the slice is too short". Counting how many of the
    // entry's tokens appear anywhere in the transcript is enough for that
    // question — the ordering an LCS would add buys nothing with one entry.
    const heard = new Set(whisperWords.map((w) => normalizeToken(w.word)))
    const matched = tokenize(entries[0].text).filter((tok) => heard.has(tok)).length
    return [
      {
        id: entries[0].id,
        start: 0,
        end: totalDuration,
        // Same rule as the multi-entry path: the range is [0, totalDuration] by
        // construction, so "aligned" would be claiming a provenance we don't
        // have when Whisper heard none of the entry's words. The audio is still
        // written — this only stops the label overstating what we know.
        alignment:
          totalDuration <= 0 ? "collapsed" : matched > 0 ? "aligned" : "interpolated",
        matchedTokens: matched,
      },
    ]
  }

  // Flatten expected tokens, remembering which entry each token came from and
  // where each entry's tokens begin.
  const expTokens: string[] = []
  const firstTokenOfEntry: number[] = []
  for (const entry of entries) {
    firstTokenOfEntry.push(expTokens.length)
    for (const tok of tokenize(entry.text)) expTokens.push(tok)
  }

  const whTokens = whisperWords.map((w) => normalizeToken(w.word))

  // Map each expected-token index → whisper-word index it aligns to (if any).
  const expToWhisper = new Array<number>(expTokens.length).fill(-1)
  if (expTokens.length > 0 && whTokens.length > 0 &&
      expTokens.length * whTokens.length <= MAX_LCS_CELLS) {
    for (const [ei, wj] of lcsPairs(expTokens, whTokens)) expToWhisper[ei] = wj
  }

  // Onset of each entry's first word = start time of the earliest aligned
  // whisper word at or after the entry's first token. Undefined when the entry
  // has no aligned tokens (filled by interpolation below).
  const onset = new Array<number | undefined>(entries.length).fill(undefined)
  const matchedTokens = new Array<number>(entries.length).fill(0)
  for (let k = 0; k < entries.length; k++) {
    const start = firstTokenOfEntry[k]
    const end = k + 1 < entries.length ? firstTokenOfEntry[k + 1] : expTokens.length
    for (let ei = start; ei < end; ei++) {
      const wj = expToWhisper[ei]
      if (wj < 0) continue
      matchedTokens[k]++
      if (onset[k] === undefined) onset[k] = whisperWords[wj].start
    }
  }

  // Boundaries: entry 0 always starts at 0; later entries start at their onset.
  const boundary = new Array<number>(entries.length)
  boundary[0] = 0
  for (let k = 1; k < entries.length; k++) {
    boundary[k] = onset[k] ?? Number.NaN
  }

  // Fill gaps (NaN) by linear interpolation between the nearest known
  // boundaries, using expected-token position as the interpolation axis so a
  // long entry gets proportionally more room than a short one.
  const tokenPos = (k: number): number =>
    k < entries.length ? firstTokenOfEntry[k] : expTokens.length
  for (let k = 1; k < entries.length; k++) {
    if (!Number.isNaN(boundary[k])) continue
    let prev = k - 1
    while (prev > 0 && Number.isNaN(boundary[prev])) prev--
    let next = k + 1
    while (next < entries.length && Number.isNaN(boundary[next])) next++
    const prevTime = boundary[prev] // boundary[0] is always 0 → defined
    const nextTime = next < entries.length ? boundary[next] : totalDuration
    const prevAxis = tokenPos(prev)
    const nextAxis = next < entries.length ? tokenPos(next) : expTokens.length
    const span = nextAxis - prevAxis
    const frac = span > 0 ? (tokenPos(k) - prevAxis) / span : 0
    boundary[k] = prevTime + frac * (nextTime - prevTime)
  }

  // Enforce monotonic, in-bounds boundaries so slices never invert or overrun.
  for (let k = 1; k < entries.length; k++) {
    if (!Number.isFinite(boundary[k])) boundary[k] = boundary[k - 1]
    boundary[k] = Math.min(Math.max(boundary[k], boundary[k - 1]), totalDuration)
  }

  return entries.map((entry, k) => {
    const start = boundary[k]
    const end = k + 1 < entries.length ? boundary[k + 1] : totalDuration
    // An empty span means this entry's audio was never located — either its
    // words weren't heard, or the clamp above pushed its boundary onto the
    // previous one. Either way the slice would be silence.
    // Entry 0's start is 0 by construction, not by measurement, so it used to
    // be called "aligned" whether or not Whisper heard a word of it. It is
    // still written — the audio at the top of the file really is its audio —
    // but the label must not claim a provenance we don't have.
    const alignment: EntryAlignment =
      end <= start ? "collapsed" : onset[k] !== undefined ? "aligned" : "interpolated"
    return { id: entry.id, start, end, alignment, matchedTokens: matchedTokens[k] }
  })
}

/** Join entry texts into one transcript for a single synthesis request. A blank
 *  line between entries nudges the model to treat them as separate sentences /
 *  paragraphs without inventing spoken filler. */
export function buildPageTranscript(entries: BatchEntry[]): string {
  return entries.map((e) => e.text.trim()).filter(Boolean).join("\n\n")
}

/**
 * Split a page's entries into groups whose transcripts stay within `maxChars`,
 * so a long page becomes several shorter requests instead of one long one.
 *
 * Measured against `buildPageTranscript` rather than raw text length, so the
 * cap reflects what is actually sent (separators included). Entries are never
 * split: the alignment pass maps whole entries onto their audio, so a
 * half-entry chunk would desync ids from slices. An entry longer than the cap
 * therefore gets a chunk to itself rather than being broken up.
 *
 * `undefined` (or a non-positive cap) means no chunking — one request per
 * page, the behaviour before `speech.batch_max_chars` existed.
 */
export function chunkBatchEntries(
  entries: BatchEntry[],
  maxChars?: number,
): BatchEntry[][] {
  if (entries.length === 0) return []
  if (maxChars === undefined || maxChars <= 0) return [entries]

  const chunks: BatchEntry[][] = []
  let current: BatchEntry[] = []

  for (const entry of entries) {
    if (current.length === 0) {
      current.push(entry)
      continue
    }
    // Would adding this entry push the transcript we'd actually send past the
    // cap? If so, close the chunk and start a new one.
    if (buildPageTranscript([...current, entry]).length > maxChars) {
      chunks.push(current)
      current = [entry]
      continue
    }
    current.push(entry)
  }

  if (current.length > 0) chunks.push(current)
  return chunks
}

/**
 * Each id once, first occurrence, in the order given — plus the ids that were
 * repeated, each listed once.
 *
 * Two entries sharing an id would be narrated twice and then written to the
 * same file, so the later slice overwrites the earlier one (issue #846). The
 * repeat is a fault in the book's data: callers drop it and report the ids,
 * they do not drop it quietly (SPEC-0018 AC-5).
 */
export function dedupeBatchEntries<T extends { id: string }>(entries: T[]): { unique: T[]; duplicateIds: string[] } {
  const seen = new Set<string>()
  const duplicateIds = new Set<string>()
  const unique = entries.filter((entry) => {
    if (!seen.has(entry.id)) { seen.add(entry.id); return true }
    duplicateIds.add(entry.id)
    return false
  })
  return { unique, duplicateIds: [...duplicateIds] }
}

/**
 * The entries that travel in the same request as `id`: its chunk of the page
 * under `maxChars`, or the whole page when the page is not split. Each id counts
 * once, first occurrence.
 *
 * An entry's audio is stamped with the signature of the request it was produced
 * by. The Speech step, the single-entry route and the freshness catalog must all
 * build that request from this one function: if they disagree, the signature an
 * entry was written with never matches the one it is checked against, and the
 * entry is stale for ever.
 */
export function batchRequestEntries<T extends BatchEntry>(pageEntries: T[], id: string, maxChars?: number): T[] {
  const { unique } = dedupeBatchEntries(pageEntries)
  const chunks = chunkBatchEntries(unique, maxChars) as T[][]
  return chunks.find((chunk) => chunk.some((entry) => entry.id === id)) ?? unique
}

