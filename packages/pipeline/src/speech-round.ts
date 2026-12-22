import { isGeminiTtsRiskyTemperature } from "@adt/types"
import { GeminiNoAudioError } from "@adt/llm"
import { classifyTtsError, type SpeechProviderRequestControls } from "./speech.js"

/**
 * The probe gate and the bounded round of SPEC-0018 (Probe gate, Requests and
 * retries). One place for both, so the Speech step's page-batched path, its
 * per-entry path and the single-entry route cannot drift apart.
 */

/**
 * Thrown in place of a provider request the gate refused, because the probe of
 * its configuration ended on a qualifying failure. The work item was never
 * sent: it is reported as not attempted, never as failed.
 */
export class SpeechGateStoppedError extends Error {
  /** The provider's reason, as the probe reported it. */
  readonly probeReason: string

  constructor(probeReason: string) {
    super(`Not attempted: an earlier Gemini request in this run returned no audio. ${probeReason}`)
    this.name = "SpeechGateStoppedError"
    this.probeReason = probeReason
  }
}

type GateState = "closed" | "open" | "stopped"

/**
 * The gate of one known-risk configuration in one run.
 *
 * It sits at the outbound request, not at the work item: work served from a
 * cache, or with nothing to say, never reaches it, so such work can neither be
 * held back by the gate nor satisfy it. While the gate is closed one work item
 * at a time may send requests: the probe. The gate opens when a request of the
 * probe returns audio, stops when the probe ends on a qualifying failure, and
 * passes the probe to the next waiting work item when it ends any other way.
 */
export class SpeechProbeGate {
  private gateState: GateState = "closed"
  private holder: object | null = null
  private reason: string | null = null
  private waiters: Array<() => void> = []

  get state(): GateState {
    return this.gateState
  }

  /** The probe's reason, once the gate has stopped. */
  get stopReason(): string | null {
    return this.reason
  }

  private wake(): void {
    const waiting = this.waiters
    this.waiters = []
    for (const resolve of waiting) resolve()
  }

  /**
   * Called before every outbound request of `item`. Resolves when the request
   * may be sent. Rejects with {@link SpeechGateStoppedError} when the gate has
   * stopped, and with the signal's reason when the run is cancelled while it
   * waits.
   */
  async enter(item: object, signal?: AbortSignal): Promise<void> {
    for (;;) {
      signal?.throwIfAborted()
      if (this.gateState === "open") return
      if (this.gateState === "stopped") throw new SpeechGateStoppedError(this.reason ?? "")
      if (this.holder === item) return
      if (this.holder === null) {
        this.holder = item
        return
      }
      await new Promise<void>((resolve) => {
        const onAbort = () => resolve()
        this.waiters.push(() => {
          signal?.removeEventListener("abort", onAbort)
          resolve()
        })
        signal?.addEventListener("abort", onAbort, { once: true })
      })
    }
  }

  /** A request of `item` returned audio. Opens the gate when `item` is the probe. */
  audio(item: object): void {
    if (this.gateState !== "closed" || this.holder !== item) return
    this.gateState = "open"
    this.holder = null
    this.wake()
  }

  /**
   * The round of `item` ended. `qualifyingReason` is set when it ended on a
   * qualifying failure. Only the probe changes the gate: a qualifying failure
   * after the gate opened fails its own entry and nothing else.
   */
  finish(item: object, qualifyingReason?: string): void {
    if (this.gateState !== "closed" || this.holder !== item) return
    this.holder = null
    if (qualifyingReason !== undefined) {
      this.gateState = "stopped"
      this.reason = qualifyingReason
    }
    this.wake()
  }
}

/**
 * The gates of one run: one for each resolved Gemini model and sampling
 * settings that are the known-risk configuration. A request of another
 * provider, or of Gemini outside that configuration, has no gate and runs
 * concurrently as before.
 */
export class SpeechProbeGates {
  private readonly gates = new Map<string, SpeechProbeGate>()

  for(request: {
    provider: string
    model: string
    temperature?: number
    seed?: number
  }): SpeechProbeGate | undefined {
    if (request.provider !== "gemini") return undefined
    if (!isGeminiTtsRiskyTemperature(request.temperature, request.model)) return undefined
    const key = JSON.stringify([request.model, request.temperature, request.seed ?? null])
    let gate = this.gates.get(key)
    if (!gate) {
      gate = new SpeechProbeGate()
      this.gates.set(key, gate)
    }
    return gate
  }

  /** Every gate the run created. */
  all(): SpeechProbeGate[] {
    return [...this.gates.values()]
  }
}

/** What to do with a failure that is not a Gemini no-audio answer. */
export type SpeechRetryDecision =
  | { retry: false }
  | { retry: true; delayMs: number }

export interface SpeechWorkItemOptions<T> {
  /** `N`: the round makes at most `N + 1` outbound requests. */
  maxRetries: number
  signal?: AbortSignal
  /** The gate of this work item's configuration, when it has one. */
  gate?: SpeechProbeGate
  /**
   * Carries out the work once. It must hand `controls` to the synthesis it
   * calls, so every outbound request is counted and gated.
   */
  attempt: (controls: SpeechProviderRequestControls, attemptNumber: number) => Promise<T>
  /**
   * Decides whether a failure other than a Gemini no-audio answer is retried:
   * a temporary 429 or 408, a retryable 5xx and a transport failure are;
   * exhausted quota, invalid credentials and a missing model are not.
   */
  classify: (err: unknown, attemptNumber: number) => SpeechRetryDecision
  /** Waits before a retry. Must return early when the signal aborts. */
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>
  /** Delay before the retry of an unknown no-audio answer. */
  noAudioRetryDelayMs?: (attemptNumber: number) => number
  /** Runs for every failure that is retried, before the wait. */
  onRetry?: (info: { err: unknown; attemptNumber: number; delayMs: number; requests: number }) => void
}

export type SpeechWorkItemResult<T> =
  | { status: "done"; value: T; requests: number }
  | { status: "failed"; error: unknown; requests: number }
  /** The gate stopped before this work item sent anything. */
  | { status: "not-attempted"; error: SpeechGateStoppedError; requests: 0 }

/**
 * Carry out one work item as one bounded automatic round.
 *
 * - At most `maxRetries + 1` outbound requests, one in flight at a time, the
 *   provider adapter's own included: each attempt is given what is left of the
 *   budget.
 * - Every answer is classified before any retry. A qualifying or
 *   content-specific no-audio answer ends the round at once, on whichever
 *   attempt it arrives. An unknown no-audio answer and a retryable failure are
 *   retried within the budget.
 * - A cancellation is rethrown: nothing further is sent, and the gate records
 *   no stop.
 */
export async function runSpeechWorkItem<T>(
  options: SpeechWorkItemOptions<T>
): Promise<SpeechWorkItemResult<T>> {
  const { maxRetries, signal, gate } = options
  const budget = Math.max(maxRetries, 0) + 1
  const token = {}
  let requests = 0

  const controlsFor = (): SpeechProviderRequestControls => ({
    beforeProviderRequest: async () => {
      if (requests >= budget) {
        // A guard, not a path: each attempt is told what is left of the budget.
        throw new Error("The speech request budget of this work item is spent.")
      }
      await gate?.enter(token, signal)
      requests++
    },
    onProviderAudio: () => gate?.audio(token),
    maxProviderRequests: budget - requests,
  })

  let qualifyingReason: string | undefined
  try {
    for (let attemptNumber = 1; ; attemptNumber++) {
      try {
        const value = await options.attempt(controlsFor(), attemptNumber)
        return { status: "done", value, requests }
      } catch (err) {
        if (signal?.aborted) throw err
        if (err instanceof SpeechGateStoppedError) {
          return { status: "not-attempted", error: err, requests: 0 }
        }

        let delayMs: number
        if (err instanceof GeminiNoAudioError) {
          if (err.failureClass === "qualifying") {
            qualifyingReason = err.message
            return { status: "failed", error: err, requests }
          }
          if (err.failureClass === "content-specific") {
            return { status: "failed", error: err, requests }
          }
          delayMs = options.noAudioRetryDelayMs?.(attemptNumber) ?? 0
        } else {
          const decision = options.classify(err, attemptNumber)
          if (!decision.retry) return { status: "failed", error: err, requests }
          delayMs = decision.delayMs
        }

        // The budget bounds requests; the attempt count bounds a failure that
        // sends none (an alignment pass over a cached recording, for one).
        if (requests >= budget || attemptNumber > maxRetries) {
          return { status: "failed", error: err, requests }
        }
        options.onRetry?.({ err, attemptNumber, delayMs, requests })
        if (delayMs > 0) await options.sleep(delayMs, signal)
        signal?.throwIfAborted()
      }
    }
  } finally {
    gate?.finish(token, qualifyingReason)
  }
}

// ---------------------------------------------------------------------------
// Which Gemini failures a round retries
// ---------------------------------------------------------------------------

/** `N` for a Gemini work item: at most `N + 1` outbound requests. Higher than
 *  a fixed rate limiter would need: the adaptive limiter starts optimistically
 *  high and takes a few back-off steps to converge on the account's quota. */
export const GEMINI_TTS_MAX_RETRIES = 4
const GEMINI_TTS_DEFAULT_RETRY_DELAY_MS = 6_000
const GEMINI_TTS_MAX_RETRY_DELAY_MS = 20_000
// Backoff for server errors and unknown no-audio answers. These clear quickly
// and are not a rate signal, so they get a shorter delay than a 429.
const GEMINI_TTS_TRANSIENT_RETRY_DELAY_MS = 1_500

export function isGeminiTtsRateLimitMessage(message: string): boolean {
  return /\(429\)|quota exceeded|rate limit|too many requests/i.test(message)
}

// Server-side failures that typically clear on a plain retry (Google's own 500
// message says "Please retry"). "did not include audio" is deliberately not
// here: a 200 that carries no audio is classified from its structured fields.
function isGeminiTtsTransientMessage(message: string): boolean {
  return /\(50\d\)|\(408\)|internal error|overloaded|unavailable|try again/i.test(message)
}

/** The wait the provider asked for ("retry in 12.5s"), capped. */
export function parseGeminiRetryDelayMs(message: string): number | null {
  const match = message.match(/retry in ([\d.]+)s/i)
  if (!match) return null

  const seconds = Number.parseFloat(match[1])
  if (!Number.isFinite(seconds) || seconds < 0) return null

  const baseMs = Math.ceil(seconds * 1000)
  return Math.min(baseMs > 0 ? baseMs + 250 : 0, GEMINI_TTS_MAX_RETRY_DELAY_MS)
}

/** Delay before the retry of an unknown no-audio answer. */
export function geminiNoAudioRetryDelayMs(attemptNumber: number): number {
  return Math.min(GEMINI_TTS_TRANSIENT_RETRY_DELAY_MS * attemptNumber, GEMINI_TTS_MAX_RETRY_DELAY_MS)
}

/**
 * Whether a Gemini failure that is not a typed no-audio answer is retried
 * within the work item's budget: a temporary 429 or 408, a retryable 5xx and a
 * transport failure are. A no-audio answer re-thrown as plain text has lost its
 * class and is unknown, so it is retried too. Anything else (credentials, a
 * missing or unsupported model) fails at once.
 *
 * `whisper` adds the alignment pass of a page request. It is another service:
 * a caller with a Gemini rate limiter must not penalize it for that failure.
 */
export function geminiTtsRetryDecision(
  err: unknown,
  attemptNumber: number,
  options: { whisper?: boolean } = {},
): SpeechRetryDecision {
  const message = err instanceof Error ? err.message : String(err)
  const transientDelayMs = geminiNoAudioRetryDelayMs(attemptNumber)
  if (/did not include audio/i.test(message)) return { retry: true, delayMs: transientDelayMs }
  if (isGeminiTtsRateLimitMessage(message)) {
    return {
      retry: true,
      delayMs:
        parseGeminiRetryDelayMs(message) ??
        Math.min(GEMINI_TTS_DEFAULT_RETRY_DELAY_MS * attemptNumber, GEMINI_TTS_MAX_RETRY_DELAY_MS),
    }
  }
  if (
    isGeminiTtsTransientMessage(message) ||
    classifyTtsError(message) === "transient" ||
    (options.whisper === true && /Whisper transcription failed \((?:429|5\d\d)\)/.test(message))
  ) {
    return { retry: true, delayMs: transientDelayMs }
  }
  return { retry: false }
}
