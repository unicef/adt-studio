import type { ReasoningEffort } from "@adt/types"
import type { PromptRenderOptions } from "./prompt.js"

export interface LLMModel {
  generateObject<T>(options: GenerateObjectOptions): Promise<GenerateObjectResult<T>>
  /** Render a Liquid prompt template to messages (system + user/assistant). */
  renderPrompt(
    name: string,
    context: Record<string, unknown>,
    options?: PromptRenderOptions,
  ): Promise<Message[]>
}

export interface GenerateObjectOptions {
  schema: unknown

  /**
   * Semantic traits of the schema. The effective structured-output strategy is
   * derived from these plus the resolved provider's capabilities, so call sites
   * describe the schema, not a provider-specific mode.
   */
  /** `z.lazy()` recursion or `$ref`s, which a strict native schema rejects. */
  recursiveSchema?: boolean
  /** Open-ended arms (`z.any()`, `z.record()`) a strict native schema can't express. */
  looseSchema?: boolean

  /**
   * @deprecated Prefer `recursiveSchema`/`looseSchema`. Explicit override kept
   * for the transition: when it names a strategy the provider offers, it wins
   * over the trait-derived choice; otherwise the provider's preference applies.
   * - "json": force JSON mode; - "tool": force tool calling; - "auto": no override.
   */
  mode?: "auto" | "json" | "tool"

  /** Provide either prompt (rendered via prompt engine) or system + messages directly */
  prompt?: string
  context?: Record<string, unknown>
  system?: string
  messages?: Message[]

  validate?: (result: unknown, context: Record<string, unknown>) => ValidationResult
  maxRetries?: number
  maxTokens?: number
  temperature?: number
  providerOptions?: Record<string, unknown>
  reasoningEffort?: ReasoningEffort
  timeoutMs?: number
  /** External cancellation signal. Combined with the internal request timeout;
   *  when it aborts, the in-flight call aborts and the retry loop stops. */
  signal?: AbortSignal
  log?: {
    taskType: string
    pageId?: string
    promptName: string
    requestedPromptName?: string
    sectionIndex?: number
    correlationId?: string
  }
}

export interface GenerateObjectResult<T> {
  object: T
  usage?: TokenUsage
  cached?: boolean
  /** Present only when the call ran through a cache port (`cacheAccess`).
   * Never mutates the prior shared accepted cache before publication.
   *
   * - Default (no scope): invalidate this request's key and every legacy key it
   *   consulted, exactly as a failed in-call validation would. In an ordinary
   *   session that deletes ungoverned raw file-cache entries (including a
   *   promoted legacy hit); governed keys are staged as superseded.
   * - `"governed"`: downstream exclusion of a governed candidate only (SPEC-0001
   *   AC-25). Only keys the port reports as `requiresAcceptance` (every key
   *   in a fresh session; overlay-governed or already-staged keys in an
   *   ordinary one) are staged as superseded. Ungoverned ordinary raw entries,
   *   including unrelated legacy variants, are kept for reuse (AC-24a). */
  discardCache?: (scope?: "governed") => void
}

export interface Message {
  role: "user" | "assistant" | "system"
  content: string | ContentPart[]
}

export type ContentPart = TextPart | ImagePart

export interface TextPart {
  type: "text"
  text: string
}

export interface ImagePart {
  type: "image"
  image: string // base64
}

export interface TokenUsage {
  inputTokens: number
  outputTokens: number
}

export interface ValidationResult {
  valid: boolean
  errors: string[]
  /** If set, replaces the result object when validation passes */
  cleaned?: unknown
}
