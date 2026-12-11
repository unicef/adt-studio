import { i18n } from "@lingui/core"
import { msg } from "@lingui/core/macro"
import { api, type CoreTtsCatalogEntry, type TextCatalogResponse } from "@/api/client"

/**
 * Read aloud without a speech run (lab `speechMock`): made-up clips, speech texts and word timing for the
 * book's texts in `language`. Every `missingEvery`th text has no audio, every `failedEvery`th failed, every
 * `skippedEvery`th is skipped, every `adjustedEvery`th text with a number is "adjusted for speech" and every
 * `editedEvery`th was edited by you. Saves (speech text, Don't read, Undo) are kept here and never reach
 * the book; making or uploading audio is refused.
 */
export interface SpeechMock {
  language: string
  missingEvery: number
  failedEvery: number
  skippedEvery: number
  adjustedEvery: number
  editedEvery: number
}

// eslint-disable-next-line lingui/no-unlocalized-strings -- made-up speech text in the book's language
const NUMBERS = ["zero", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove", "dez"]
const SECONDS_PER_WORD = 0.42

const state = {
  version: 1,
  edits: new Map<string, string>(),
  undo: [] as Array<{ id: string; before: string | undefined }>,
  noAudio: new Set<string>(),
  skipped: null as string[] | null,
}

/** The book's texts (none when the book has no text catalog yet). */
const textsOf = (book: string) =>
  Promise.all([api.getTextCatalog(book), api.getEasyRead(book)]).then(([catalog, easyRead]) => [
    ...(catalog?.entries ?? []),
    ...(easyRead?.blocks ?? []).flatMap((block) => block.entries.map((entry) => ({ id: entry.easyReadId, text: entry.text }))),
  ])

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

const every = (index: number, n: number) => n > 0 && (index + 1) % n === 0

function speechEntry(mock: SpeechMock, id: string, text: string, index: number): CoreTtsCatalogEntry {
  const generatedAt = new Date(0).toISOString()
  const edited = state.edits.get(id) ?? (every(index, mock.editedEvery) ? text.replace(/^(\S+)/, (word) => word.toLocaleUpperCase()) : undefined)
  if (edited !== undefined)
    return { id, displayText: text, speechText: edited, changed: edited !== text, transformations: [], status: "ready", generation: { mode: "manual", generatedAt, enabledTransformations: [] } }
  const adjusted = every(index, mock.adjustedEvery) ? text.replace(/\b(\d{1,2})\b/, (number) => NUMBERS[Number(number)] ?? number) : text
  const changed = adjusted !== text
  return {
    id,
    displayText: text,
    speechText: adjusted,
    changed,
    transformations: changed ? ["language-normalization"] : [],
    status: "ready",
    generation: { mode: "generated", generatedAt, enabledTransformations: ["language-normalization"] },
  }
}

const parse = (body: unknown) => (typeof body === "string" ? (JSON.parse(body) as Record<string, unknown>) : ((body ?? {}) as Record<string, unknown>))

function initialSkipped(mock: SpeechMock, entries: ReadonlyArray<{ id: string }>) {
  return entries.filter((_, index) => every(index, mock.skippedEvery)).map((entry) => entry.id)
}

export function speechIntercept(
  book: string,
  mock: SpeechMock,
  path: string,
  method: string,
  passthrough: () => Promise<unknown>,
  body?: unknown,
): Promise<unknown> | null {
  const base = `/books/${book}`
  if (method === "GET" && path === `${base}/text-catalog`) {
    return Promise.all([passthrough() as Promise<TextCatalogResponse | null>, api.getEasyRead(book)]).then(([real, easyRead]) => {
      if (!real) return real
      const texts = [...real.entries, ...(easyRead?.blocks ?? []).flatMap((block) => block.entries.map((entry) => ({ id: entry.easyReadId, text: entry.text })))]
      const entries = texts.map((entry, index) => speechEntry(mock, entry.id, entry.text, index))
      return { ...real, speechTexts: { ...real.speechTexts, [mock.language]: { version: state.version, entries } } }
    })
  }
  if (method === "PUT" && path.startsWith(`${base}/core-tts-catalog/`)) {
    const id = decodeURIComponent(path.split("/").pop() ?? "")
    const speechText = String(parse(body).speechText ?? "")
    return textsOf(book).then(async (texts) => {
      await sleep(300)
      const index = texts.findIndex((entry) => entry.id === id)
      state.undo.push({ id, before: state.edits.get(id) })
      state.edits.set(id, speechText)
      state.noAudio.add(id)
      state.version += 1
      return { version: state.version, entry: speechEntry(mock, id, texts[index]?.text ?? "", index) }
    })
  }
  if (method === "POST" && path.startsWith(`${base}/versions/core-tts-catalog/`)) {
    const last = state.undo.pop()
    if (last) {
      if (last.before === undefined) state.edits.delete(last.id)
      else state.edits.set(last.id, last.before)
    }
    state.version += 1
    return sleep(300).then(() => ({ node: "core-tts-catalog", itemId: mock.language, version: state.version }))
  }
  if (method === "GET" && path === `${base}/tts`) {
    return textsOf(book).then((texts) => {
      const entries = texts.flatMap((entry, index) =>
        every(index, mock.missingEvery) || every(index, mock.failedEvery) || state.noAudio.has(entry.id)
          ? []
          : // eslint-disable-next-line lingui/no-unlocalized-strings -- made-up clip metadata, never shown as text
            [{ textId: entry.id, language: mock.language, fileName: `${entry.id}.mp3`, voice: "lab", model: "lab", cached: true, voiceSlot: "primary" as const }],
      )
      const failed = texts.filter((_, index) => every(index, mock.failedEvery)).map((entry) => ({ textId: entry.id, error: "429 Too Many Requests" }))
      return { languages: { [mock.language]: { entries, failed, generatedAt: new Date(0).toISOString(), version: 1 } } }
    })
  }
  if (method === "GET" && path.startsWith(`${base}/tts/timestamps/`)) {
    return textsOf(book).then((texts) => {
      const entries: Record<string, unknown> = {}
      texts.forEach((entry, index) => {
        if (every(index, mock.missingEvery) || every(index, mock.failedEvery) || state.noAudio.has(entry.id)) return
        const words = entry.text.split(/\s+/).filter(Boolean).map((word, at) => ({ word, start: at * SECONDS_PER_WORD, end: (at + 1) * SECONDS_PER_WORD - 0.04 }))
        entries[entry.id] = { textId: entry.id, language: mock.language, voiceSlot: "primary", words, duration: words.length * SECONDS_PER_WORD + 0.8 }
      })
      return { entries, generatedAt: new Date(0).toISOString(), failed: [] }
    })
  }
  if ((path === `${base}/config` || path === `${base}/debug/config`) && method === "GET") {
    return Promise.all([passthrough() as Promise<Record<string, unknown>>, textsOf(book)]).then(([real, texts]) => {
      const ids = state.skipped ?? initialSkipped(mock, texts)
      const key = path.endsWith("/debug/config") ? "merged" : "config"
      const inner = (real[key] ?? {}) as Record<string, unknown>
      const speech = (inner.speech ?? {}) as Record<string, unknown>
      return { ...real, [key]: { ...inner, speech: { ...speech, excluded_text_ids: ids } } }
    })
  }
  if (method === "PUT" && path === `${base}/config`) {
    const config = (parse(body).config ?? {}) as Record<string, unknown>
    const speech = (config.speech ?? {}) as Record<string, unknown>
    if (Array.isArray(speech.excluded_text_ids)) state.skipped = speech.excluded_text_ids as string[]
    return sleep(200).then(() => ({ config }))
  }
  if (method !== "GET" && (path.startsWith(`${base}/tts`) || path.startsWith(`${base}/audio`)))
    return sleep(500).then(() => Promise.reject(new Error(i18n._(msg`Simulated: audio isn't made in the lab`))))
  return null
}
