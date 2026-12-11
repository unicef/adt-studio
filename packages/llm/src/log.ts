import { createHash } from "node:crypto"
import type { Message, TokenUsage } from "./types.js"

export interface LlmLogEntry {
  requestId: string
  timestamp: string
  taskType: string
  pageId?: string
  promptName: string
  requestedPromptName?: string
  modelId: string
  cacheHit: boolean
  success: boolean
  errorCount: number
  attempt: number
  durationMs: number
  usage?: TokenUsage
  validationErrors?: string[]
  /** Transport or provider failure, distinct from a structured-output validation error. */
  error?: string
  /**
   * Why no provider call was made, when the step deliberately produced nothing
   * (e.g. punctuation-only TTS text, which has no audio to synthesize).
   *
   * Recorded rather than omitted so the log still answers "why is there no
   * output for this item?". Distinct from a cache hit: a cache hit has an
   * artifact, a skipped call has none. Callers must not count these rows as
   * calls, cache misses, or latency samples.
   */
  skippedReason?: string
  /**
   * The call was cancelled (the run was stopped or the request dropped). Logged because the
   * provider may already have billed it; counted as a call, never as a failure.
   */
  cancelled?: true
  /**
   * Resolved provider request parameters, recorded so a run is inspectable
   * after the fact ("which settings produced this output?").
   *
   * Free-form because each call type sends a different shape. ElevenLabs TTS is
   * the first to populate it; regular LLM calls don't record their temperature
   * or schema yet either, and can adopt this field without a schema change.
   */
  params?: Record<string, unknown>
  messages: LlmLogMessage[]
  /** Groups related LLM calls (e.g. an AI edit, its verify, and its retry). */
  correlationId?: string
  /** Section index when the call is scoped to a single section (e.g. AI edits). */
  sectionIndex?: number
}

export interface LlmLogMessage {
  role: string
  content: (LlmLogTextPart | LlmLogImagePlaceholder)[]
}

interface LlmLogTextPart {
  type: "text"
  text: string
}

export interface LlmLogImagePlaceholder {
  type: "image"
  hash: string
  byteLength: number
  width: number
  height: number
}

/**
 * Replace base64 image data in messages with compact placeholders
 * that record the hash, byte length, and dimensions.
 */
export function sanitizeMessages(messages: Message[]): LlmLogMessage[] {
  return messages.map((m) => {
    if (typeof m.content === "string") {
      return { role: m.role, content: [{ type: "text" as const, text: m.content }] }
    }
    const parts = m.content.map((part) => {
      if (part.type === "image") {
        const base64 = part.image
        const hash = createHash("sha256").update(base64).digest("hex").slice(0, 16)
        const byteLength = Math.round((base64.length * 3) / 4)
        const { width, height } = imageDimensions(base64)
        return { type: "image" as const, hash, byteLength, width, height }
      }
      return { type: "text" as const, text: part.text }
    })
    return { role: m.role, content: parts }
  })
}

/**
 * Read width and height from a base64-encoded image (PNG or JPEG).
 * Decodes the whole image: a JPEG's SOF marker can sit well past the first few
 * KB (e.g. after a large ICC/EXIF/JFIF segment — Gemini output puts it near
 * byte 6000), so reading a fixed prefix misses it and yields 0×0.
 */
export function imageDimensions(base64: string): { width: number; height: number } {
  try {
    const buf = Buffer.from(base64, "base64")
    if (buf.length < 4) return { width: 0, height: 0 }

    // PNG: bytes 0-3 = 0x89504E47, IHDR at 16 (width) and 20 (height)
    if (buf[0] === 0x89 && buf[1] === 0x50) {
      if (buf.length < 24) return { width: 0, height: 0 }
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
    }

    // JPEG: baseline, extended sequential, or progressive SOF marker.
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2
      while (i < buf.length - 9) {
        if (buf[i] !== 0xff) break
        const marker = buf[i + 1]
        if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
          return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) }
        }
        i += 2 + buf.readUInt16BE(i + 2)
      }
    }

    return { width: 0, height: 0 }
  } catch {
    return { width: 0, height: 0 }
  }
}

/** @deprecated Use imageDimensions instead. */
export const pngDimensions = imageDimensions
