import { randomUUID } from "node:crypto"
import type {
  ProviderManifest,
  ReasoningEffort,
  StructuredOutputStrategy,
  StructuredTextCapabilities,
} from "@adt/types"
import { findReasoningEffortSupport, fitReasoningEffort } from "@adt/types"
import type {
  LLMModel,
  GenerateObjectOptions,
  GenerateObjectResult,
  Message,
  TokenUsage,
} from "./types.js"
import type { PromptEngine } from "./prompt.js"
import type { RateLimiter } from "./rate-limiter.js"
import {
  computeHash,
  computeCacheHash,
  computeCacheKeyV2,
  isLegacyCacheReadable,
  readCache,
  writeCache,
  bustCache,
} from "./cache.js"
import { sanitizeMessages, type LlmLogEntry } from "./log.js"
import { createLogger, type LogLevel } from "./logger.js"
import { formatProviderError } from "./error-format.js"
import { AiProviderError } from "./ports/errors.js"
import type { ResolvedCredentials } from "./credentials.js"
import {
  mergeResolvedCredentials,
  toResolvedCredentials,
  type LLMProviderCredentials,
} from "./legacy-credentials.js"
import { getDefaultProviderRegistry } from "./providers/index.js"
import type { ProviderRegistry, ResolvedBackend } from "./registry.js"
import type { StructuredTextBackend } from "./ports/index.js"
import type { LLMCacheAccess } from "./accepted-cache.js"
import { StructuredTextError } from "./ports/structured-text-backend.js"

export type { LLMProviderCredentials }

const EFFORT_TIMEOUT_FACTOR: Partial<Record<ReasoningEffort, number>> = {
  high: 1.5,
  xhigh: 2,
  max: 2.5,
}

const TIMEOUT_RETRY_FACTOR = 2

// The budget the shared AI SDK adapter applies when a call carries none
// (`DEFAULT_TIMEOUT_MS` in providers/shared/ai-sdk/structured-text.ts). Owning
// it here lets the retry-once-at-double-budget rule cover providers with no
// minimum request timeout, instead of failing on their first timeout.
const DEFAULT_REQUEST_TIMEOUT_MS = 90_000

function resolveEffectiveTimeoutMs(
  manifest: ProviderManifest,
  requestedTimeoutMs: number | undefined,
  effort: ReasoningEffort | undefined,
): number | undefined {
  const budgetMs = requestedTimeoutMs === undefined
    ? undefined
    : Math.round(requestedTimeoutMs * (effort ? EFFORT_TIMEOUT_FACTOR[effort] ?? 1 : 1))
  if (manifest.minimumRequestTimeoutMs === undefined) return budgetMs ?? DEFAULT_REQUEST_TIMEOUT_MS
  return Math.max(budgetMs ?? 0, manifest.minimumRequestTimeoutMs)
}

function isTimeoutError(err: unknown): boolean {
  let current = err
  for (let depth = 0; current instanceof Error && depth < 5; depth++) {
    if (current.name === "TimeoutError") return true
    current = current.cause
  }
  return false
}

export interface CreateLLMModelOptions {
  modelId: string // Qualified "provider:model" format
  cacheDir?: string
  /** Explicit operation-scoped cache acceptance. The output publisher owns its
   * commit; sharing a model/service alone never opts an action into fresh mode. */
  cacheAccess?: LLMCacheAccess
  promptEngine?: PromptEngine
  onLog?: (entry: LlmLogEntry) => void
  rateLimiter?: RateLimiter
  credentials?: LLMProviderCredentials
  /** Manifest-driven credentials; merged over the legacy `credentials` struct. */
  providerCredentials?: ResolvedCredentials
  registry?: ProviderRegistry
  /** Console log level. Defaults to "info" (show all). Use "silent" to suppress. */
  logLevel?: LogLevel
  /** External cancellation signal applied to every call this model makes.
   *  Combined with each request's internal timeout; when it aborts, in-flight
   *  calls abort and the retry loop stops (a run cancel, not a timeout). */
  signal?: AbortSignal
  /** Construction-owned authority check, never part of a request, cache key or log. */
  assertActive?: () => void
  reasoningEffort?: ReasoningEffort
}

export function withReasoningEffort(
  providerOptions: Record<string, unknown> | undefined,
  effort: ReasoningEffort | undefined,
): Record<string, unknown> | undefined {
  if (!effort) return providerOptions
  const raw = providerOptions?.openai
  const openai = raw && typeof raw === "object" ? raw as Record<string, unknown> : {}
  if (openai.reasoningEffort !== undefined) return providerOptions
  return { ...providerOptions, openai: { ...openai, reasoningEffort: effort } }
}

/** Normalize once for both execution and read-only generation evidence. */
function resolveStructuredTextInference(
  resolved: ResolvedBackend<StructuredTextBackend, "structured-text">,
  registry: ProviderRegistry,
  request: Pick<GenerateObjectOptions, "recursiveSchema" | "looseSchema" | "mode" | "temperature" | "timeoutMs" | "reasoningEffort" | "providerOptions">,
  defaultEffort?: ReasoningEffort,
) {
  const strategy = selectStrategy(resolved.capabilities, request, request.mode)
  const effectiveTemperature = resolved.capabilities.temperature ? request.temperature : undefined
  const requestedEffort = request.reasoningEffort ?? defaultEffort
  const appliedEffort = fitReasoningEffort(
    findReasoningEffortSupport(resolved.capabilities.reasoningEfforts, resolved.modelId), requestedEffort,
  )
  const providerOptions = withReasoningEffort(request.providerOptions, appliedEffort)
  const provider = registry.get(resolved.providerId)
  const effective = provider.inferenceOptionsFor?.(
    "structured-text", resolved.modelId, providerOptions, strategy,
  ) ?? { providerOptions }
  const effectiveTimeoutMs = resolveEffectiveTimeoutMs(provider.manifest, request.timeoutMs, appliedEffort)
  return { strategy, effectiveTemperature, requestedEffort, appliedEffort, effective, effectiveTimeoutMs }
}

/** Same backend, schema, effective inference options and initial timeout as a
 * real call, without transport/cache access or secret-bearing evidence.
 * `timeout: false` leaves the effective timeout out, for evidence whose
 * contract does not compare timeouts; the default and every cache key are
 * unchanged. */
export function fingerprintStructuredTextRequest(
  options: Pick<CreateLLMModelOptions, "modelId" | "registry" | "credentials" | "providerCredentials" | "reasoningEffort">,
  request: Pick<GenerateObjectOptions, "schema" | "recursiveSchema" | "looseSchema" | "mode" | "temperature" | "maxTokens" | "timeoutMs" | "reasoningEffort" | "providerOptions">,
  projection: { timeout?: boolean } = {},
): string {
  const registry = options.registry ?? getDefaultProviderRegistry()
  const resolved = registry.resolveStructuredText(options.modelId, { credentials:
    mergeResolvedCredentials(toResolvedCredentials(options.credentials), options.providerCredentials) })
  const { strategy, effectiveTemperature, effective, effectiveTimeoutMs } =
    resolveStructuredTextInference(resolved, registry, request, options.reasoningEffort)
  const identity = computeCacheKeyV2({ providerId: resolved.providerId, modelId: resolved.modelId,
    fingerprint: resolved.fingerprint, operation: "structured-text", messages: [], schema: request.schema,
    structuredOutputStrategy: strategy, temperature: effectiveTemperature, maxTokens: request.maxTokens,
    providerOptions: effective.providerOptions })
  return computeCacheHash(projection.timeout === false ? { identity } : { identity, timeoutMs: effectiveTimeoutMs })
}

/**
 * Compatibility facade over the provider registry: disk cache, validation
 * retries, inspectable logging and optional prompt rendering.
 */
export function createLLMModel(options: CreateLLMModelOptions): LLMModel {
  const { modelId, cacheDir, promptEngine, onLog, rateLimiter, credentials, logLevel, signal: modelSignal, assertActive } = options
  // One model belongs to one checked attempt. Its first authority refusal is
  // terminal, including when the callback later appears live or throws undefined.
  let authorityRefusal: { reason: unknown } | undefined
  const checkActive = () => {
    if (authorityRefusal) throw authorityRefusal.reason
    try { assertActive?.() }
    catch (reason) { authorityRefusal = { reason }; throw reason }
  }
  const log = createLogger(logLevel)
  const cacheAccess = options.cacheAccess
  const cache = cacheAccess ?? (cacheDir ? {
    read: <T>(key: string) => readCache<T>(cacheDir, key),
    write: (key: string, value: unknown) => writeCache(cacheDir, key, value),
    invalidate: (key: string) => bustCache(cacheDir, key),
  } : undefined)
  const registry = options.registry ?? getDefaultProviderRegistry()
  const providerCredentials = mergeResolvedCredentials(
    toResolvedCredentials(credentials),
    options.providerCredentials,
  )

  return {
    async renderPrompt(
      name: string,
      context: Record<string, unknown>,
    ): Promise<Message[]> {
      checkActive()
      if (!promptEngine) {
        throw new Error("promptEngine required for renderPrompt")
      }
      const messages = await promptEngine.renderPrompt(name, context, { modelId })
      checkActive()
      return messages
    },

    async generateObject<T>(
      opts: GenerateObjectOptions
    ): Promise<GenerateObjectResult<T>> {
      checkActive()
      // Resolve prompt to system + messages if needed
      let system = opts.system
      let messages = opts.messages ?? []
      let resolvedPromptName = opts.prompt
      let resolvedPromptPath: string | undefined

      const context = opts.context ?? {}
      // Per-call signal wins over the model-level signal; either one cancels.
      const externalSignal = opts.signal ?? modelSignal
      if (options.cacheAccess && externalSignal?.aborted) throw externalSignal.reason ?? new Error("Operation cancelled")

      if (opts.prompt) {
        if (!promptEngine) {
          throw new Error("promptEngine required when using prompt option")
        }
        const promptResolution = promptEngine.resolvePrompt(opts.prompt, { modelId })
        resolvedPromptName = promptResolution.resolvedName
        resolvedPromptPath = promptResolution.filePath
        const allMessages = await promptEngine.renderPrompt(
          opts.prompt,
          context,
          { modelId },
        )
        checkActive()
        const systemMsg = allMessages.find((m) => m.role === "system")
        system =
          typeof systemMsg?.content === "string"
            ? systemMsg.content
            : undefined
        messages = allMessages.filter((m) => m.role !== "system")
      }

      const maxRetries = opts.maxRetries ?? 0
      const t0 = Date.now()
      const requestId = randomUUID()

      let currentMessages = messages
      let allErrors: string[] = []
      let lastCacheHit = false
      let totalUsage: TokenUsage = { inputTokens: 0, outputTokens: 0 }
      let previousCacheKey: string | undefined

      const label = opts.log
        ? `${opts.log.taskType}${opts.log.pageId ? ` ${opts.log.pageId}` : ""}`
        : modelId
      const logPromptName = resolvedPromptName ?? opts.log?.promptName
      const requestedPromptName =
        opts.log?.promptName && logPromptName && opts.log.promptName !== logPromptName
          ? opts.log.promptName
          : opts.log?.requestedPromptName

      // Resolve the backend once: the provider, model, fingerprint and effective
      // strategy are identical across retries and must enter the cache key before
      // the first read. A resolution failure is a configuration error, so it is
      // logged once and never retried.
      let resolved: ResolvedBackend<StructuredTextBackend, "structured-text">
      try {
        resolved = registry.resolveStructuredText(modelId, {
          credentials: providerCredentials,
          logLevel,
        })
      } catch (err) {
        const errMsg = formatProviderError(err)
        log.error(`[LLM] ${label} | error | ${errMsg}`)
        if (opts.log && onLog) {
          onLog({
            requestId,
            timestamp: new Date().toISOString(),
            taskType: opts.log.taskType,
            pageId: opts.log.pageId,
            promptName: logPromptName ?? opts.log.promptName,
            requestedPromptName,
            sectionIndex: opts.log.sectionIndex,
            correlationId: opts.log.correlationId,
            modelId,
            cacheHit: false,
            success: false,
            errorCount: 1,
            attempt: 0,
            durationMs: Date.now() - t0,
            validationErrors: [errMsg],
            messages: sanitizeMessages(buildLogMessages(system, messages, null)),
          })
        }
        throw err
      }

      const { strategy, effectiveTemperature, requestedEffort, appliedEffort, effective, effectiveTimeoutMs } =
        resolveStructuredTextInference(resolved, registry, opts, options.reasoningEffort)
      const supportsTemperature = resolved.capabilities.temperature
      if (opts.temperature !== undefined && !supportsTemperature) {
        log.info(
          `[LLM] ${label} | temperature ignored | ${resolved.qualifiedModelId} does not accept it`,
        )
      }
      if (requestedEffort && appliedEffort !== requestedEffort) {
        log.info(
          `[LLM] ${label} | reasoning effort ${requestedEffort} ${appliedEffort ? `adjusted to ${appliedEffort}` : "ignored"} | ${resolved.qualifiedModelId} does not support it`,
        )
      }
      let callParams: Record<string, unknown> = {
        requestedModel: modelId, ...effective, strategy,
        resolvedPromptPath,
        adapterVersion: resolved.fingerprint.adapterVersion,
        temperature: effectiveTemperature, maxTokens: opts.maxTokens,
        ...(requestedEffort && appliedEffort !== requestedEffort
          ? { reasoningEffortAdjustment: { requested: requestedEffort, applied: appliedEffort ?? null } }
          : {}),
      }
      let attemptTimeoutMs = effectiveTimeoutMs
      let timedOutOnce = false
      const legacyReadable = isLegacyCacheReadable(resolved.fingerprint) && !effective.providerOptions

      const generate = async (
        current: Message[],
      ): Promise<{ object: T; usage: TokenUsage }> => {
        checkActive()
        if (options.cacheAccess && externalSignal?.aborted) throw externalSignal.reason ?? new Error("Operation cancelled")
        const generated = await resolved.backend.generateStructured<T>({
          system,
          messages: current,
          schema: opts.schema,
          strategy,
          temperature: effectiveTemperature,
          maxTokens: opts.maxTokens,
          timeoutMs: attemptTimeoutMs,
          signal: externalSignal,
          providerOptions: effective.providerOptions,
        })
        checkActive()
        callParams = { ...callParams, ...generated.params }
        return { object: generated.object, usage: generated.usage }
      }

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        checkActive()
        if (attempt > 0 && options.cacheAccess && externalSignal?.aborted) throw externalSignal.reason ?? new Error("Operation cancelled")
        lastCacheHit = false
        const attemptedMessages = currentMessages
        // A cache entry contains only validated output, not a provider response.
        // Never attribute the preceding attempt's returned model to a cache hit.
        delete callParams.returnedModel
        delete callParams.remoteCachedInputTokens
        delete callParams.reasoningTokens
        delete callParams.attempts
        delete callParams.inferenceAttempts
        if (attemptTimeoutMs !== undefined) callParams.timeoutMs = attemptTimeoutMs
        const attemptStartedAt = Date.now()
        const attemptUsage: TokenUsage = { inputTokens: 0, outputTokens: 0 }
        const hash = computeCacheKeyV2({
          providerId: resolved.providerId,
          modelId: resolved.modelId,
          fingerprint: resolved.fingerprint,
          operation: "structured-text",
          system,
          messages: currentMessages,
          schema: opts.schema,
          structuredOutputStrategy: strategy,
          temperature: effectiveTemperature,
          maxTokens: opts.maxTokens,
          providerOptions: effective.providerOptions,
        })
        // Reproduce the exact v1 key so a legacy entry from an unambiguous
        // backend still counts as a hit; configurable-origin providers skip it.
        // The v1 key recorded the caller's deprecated `mode` verbatim — omitted
        // when none was passed, even for providers whose default strategy maps
        // to one (e.g. anthropic's tool-call) — so probe the raw value and the
        // strategy's mapping, which differ for migrated call sites.
        const legacyModes = legacyReadable
          ? [...new Set([opts.mode, legacyModeForStrategy(strategy)])]
          : []
        const legacyHashes = legacyModes.map((mode) =>
          computeHash({
            modelId,
            mode,
            system,
            messages: currentMessages,
            schema: opts.schema,
            temperature: opts.temperature,
          }),
        )
        const previousKey = previousCacheKey
        const cacheParams = () => {
          if (!options.cacheAccess) return { ...callParams }
          const disposition = options.cacheAccess.disposition(hash)
          return {
            ...callParams,
            cache: {
              policy: options.cacheAccess.policy,
              operationId: options.cacheAccess.operationId,
              key: hash,
              previousKey,
              legacyKeys: legacyHashes,
              disposition,
              acceptance: disposition === "overlay-hit" ? "accepted-overlay"
                : disposition === "raw-hit" || disposition === "raw-write" ? "file-cache"
                  : disposition === "raw-miss" || disposition === "raw-invalidation" ? "not-cached" : "pending-publication",
            },
          }
        }
        previousCacheKey = hash
        let cancelledResult: unknown = null
        let cancellationValidationErrors: string[] | undefined
        const logCancelled = (error: string, afterBackoff = false) => {
          if (options.cacheAccess && opts.log && onLog) onLog({
            requestId,
            timestamp: new Date().toISOString(),
            taskType: opts.log.taskType,
            pageId: opts.log.pageId,
            promptName: logPromptName ?? opts.log.promptName,
            requestedPromptName,
            sectionIndex: opts.log.sectionIndex,
            correlationId: opts.log.correlationId,
            modelId,
            cacheHit: lastCacheHit,
            success: false,
            cancelled: true,
            errorCount: afterBackoff ? 0 : Math.max(1, cancellationValidationErrors?.length ?? 0),
            validationErrors: cancellationValidationErrors,
            attempt,
            durationMs: Date.now() - attemptStartedAt,
            skippedReason: afterBackoff ? "cancelled-before-retry" : undefined,
            usage: afterBackoff ? { inputTokens: 0, outputTokens: 0 } : attemptUsage,
            error,
            params: { ...cacheParams(), publication: "cancelled",
              ...(afterBackoff ? { event: "retry-backoff-cancelled", providerCall: false } : {}) },
            messages: sanitizeMessages(buildLogMessages(system, attemptedMessages, afterBackoff ? null : cancelledResult)),
          })
        }

        try {
          let result: T
          // Check cache
          if (cache) {
            const cached = cache.read<T>(hash)
            let legacyCached: T | null = null
            // A governed v2 miss is authoritative for this exact request.
            // Raw legacy variants (e.g. ignored temperature/mode differences)
            // must not refill its tombstone. Fresh still probes every alias to
            // stage its supersession when this operation is accepted.
            if (cached === null && !(options.cacheAccess?.policy === "ordinary" && options.cacheAccess.requiresAcceptance(hash))) {
              for (const legacyHash of legacyHashes) {
                legacyCached = cache.read<T>(legacyHash)
                if (legacyCached !== null) break
              }
            }
            if (cached !== null) {
              result = cached
              lastCacheHit = true
            } else if (legacyCached !== null) {
              // Promote the legacy hit into v2 so future reads skip the fallback.
              result = legacyCached
              lastCacheHit = true
              cache.write(hash, result)
            } else {
              if (rateLimiter) await rateLimiter.acquire(options.cacheAccess ? externalSignal : undefined)
              const generated = await generate(currentMessages)
              checkActive()
              result = generated.object
              attemptUsage.inputTokens += generated.usage.inputTokens
              attemptUsage.outputTokens += generated.usage.outputTokens
              totalUsage.inputTokens += generated.usage.inputTokens
              totalUsage.outputTokens += generated.usage.outputTokens
              lastCacheHit = false
              cache.write(hash, result)
            }
          } else {
            if (rateLimiter) await rateLimiter.acquire(options.cacheAccess ? externalSignal : undefined)
            const generated = await generate(currentMessages)
            checkActive()
            result = generated.object
            attemptUsage.inputTokens += generated.usage.inputTokens
            attemptUsage.outputTokens += generated.usage.outputTokens
            totalUsage.inputTokens += generated.usage.inputTokens
            totalUsage.outputTokens += generated.usage.outputTokens
            lastCacheHit = false
          }

          cancelledResult = result
          // Validate if validator provided
          if (opts.validate) {
            const check = opts.validate(result, context)
            if (!check.valid) {
              cancellationValidationErrors = check.errors
              allErrors.push(...check.errors)
              if (cache) {
                cache.invalidate(hash)
                for (const legacyHash of legacyHashes) cache.invalidate(legacyHash)
              }
              if (options.cacheAccess && externalSignal?.aborted) throw externalSignal.reason ?? new Error("Operation cancelled")
              currentMessages = appendValidationFeedback(
                currentMessages,
                result,
                check.errors
              )
              log.info(
                `[LLM] ${label} | validation failed (attempt ${attempt + 1}/${maxRetries + 1}) | retrying`
              )
              if (opts.log && onLog) {
                onLog({
                  requestId,
                  params: cacheParams(),
                  timestamp: new Date().toISOString(),
                  taskType: opts.log.taskType,
                  pageId: opts.log.pageId,
                  promptName: logPromptName ?? opts.log.promptName,
                  requestedPromptName,
                  sectionIndex: opts.log.sectionIndex,
                  correlationId: opts.log.correlationId,
                  modelId,
                  cacheHit: lastCacheHit,
                  success: false,
                  errorCount: check.errors.length,
                  attempt,
                  durationMs: Date.now() - attemptStartedAt,
                  usage:
                    attemptUsage.inputTokens > 0 || attemptUsage.outputTokens > 0
                      ? attemptUsage
                      : undefined,
                  validationErrors: check.errors,
                  messages: sanitizeMessages(
                    buildLogMessages(system, attemptedMessages, result)
                  ),
                })
              }
              continue
            }
            if (check.cleaned !== undefined) {
              result = check.cleaned as T
            }
          }

          checkActive()
          const durationMs = Date.now() - t0
          if (options.cacheAccess && externalSignal?.aborted) throw externalSignal.reason ?? new Error("Operation cancelled")
          if (lastCacheHit) {
            log.info(`[LLM] ${label} | cached | ${durationMs}ms`)
          } else {
            const tokens = `${totalUsage.inputTokens}+${totalUsage.outputTokens} tokens`
            log.info(
              `[LLM] ${label} | ok${attempt > 0 ? ` (attempt ${attempt + 1}/${maxRetries + 1})` : ""} | ${durationMs}ms | ${tokens}`
            )
          }

          // Log and return
          if (opts.log && onLog) {
            onLog({
              requestId,
              params: cacheParams(),
              timestamp: new Date().toISOString(),
              taskType: opts.log.taskType,
              pageId: opts.log.pageId,
              promptName: logPromptName ?? opts.log.promptName,
              requestedPromptName,
              sectionIndex: opts.log.sectionIndex,
              correlationId: opts.log.correlationId,
              modelId,
              cacheHit: lastCacheHit,
              success: true,
              errorCount: 0,
              attempt,
              durationMs: Date.now() - attemptStartedAt,
              usage:
                attemptUsage.inputTokens > 0 || attemptUsage.outputTokens > 0
                  ? attemptUsage
                  : undefined,
              messages: sanitizeMessages(
                buildLogMessages(system, currentMessages, result)
              ),
            })
          }

          return {
            object: result,
            usage: totalUsage,
            cached: lastCacheHit,
            ...(cacheAccess ? { discardCache: (scope?: "governed") => {
              for (const key of [hash, ...legacyHashes]) {
                if (scope === "governed" && !cacheAccess.requiresAcceptance(key)) continue
                cache!.invalidate(key)
              }
            } } : {}),
          }
        } catch (err) {
          // Authority failures never become provider failures or invalidate a
          // shared cache entry. Concurrent calls see the same pinned reason.
          checkActive()
          if (authorityRefusal) throw authorityRefusal.reason
          if (err instanceof StructuredTextError) {
            attemptUsage.inputTokens += err.usage.inputTokens
            attemptUsage.outputTokens += err.usage.outputTokens
            totalUsage.inputTokens += err.usage.inputTokens
            totalUsage.outputTokens += err.usage.outputTokens
            callParams = { ...callParams, ...err.params }
          }
          const errMsg = formatProviderError(err)
          allErrors.push(errMsg)
          // Cancellation is not evidence that a response is invalid. Retain
          // completed ordinary file writes and earlier hits; the owning session
          // discards unpublished fresh/governed candidates separately.
          if (cache && !(options.cacheAccess && externalSignal?.aborted)) {
            cache.invalidate(hash)
            for (const legacyHash of legacyHashes) cache.invalidate(legacyHash)
          }

          const logFailedAttempt = (message: string, cancelled = false) => {
            if (opts.log && onLog) {
              onLog({
                requestId,
                params: cacheParams(),
                timestamp: new Date().toISOString(),
                taskType: opts.log.taskType,
                pageId: opts.log.pageId,
                promptName: logPromptName ?? opts.log.promptName,
                requestedPromptName,
                sectionIndex: opts.log.sectionIndex,
                correlationId: opts.log.correlationId,
                modelId,
                cacheHit: lastCacheHit,
                success: false,
                errorCount: 1,
                attempt,
                durationMs: Date.now() - attemptStartedAt,
                usage:
                  attemptUsage.inputTokens > 0 || attemptUsage.outputTokens > 0
                    ? attemptUsage
                    : undefined,
                validationErrors: [message],
                ...(cancelled ? { cancelled: true as const } : {}),
                messages: sanitizeMessages(
                  buildLogMessages(system, currentMessages, null)
                ),
              })
            }
          }
          // A deliberate external cancel never retries — detected by the signal,
          // not the error name (the SDK may wrap the AbortError). The internal
          // timeout leaves the signal intact; it gets one retry with a doubled
          // budget, never a repeat of the request that just ran out of time.
          if (externalSignal?.aborted) {
            log.error(`[LLM] ${label} | cancelled | ${errMsg}`)
            // The provider may already have received (and billed) the call, so it stays inspectable.
            if (options.cacheAccess) logCancelled(errMsg)
            else logFailedAttempt(`Cancelled: ${errMsg}`, true)
            throw err
          }

          // Provider/credential/model errors are configuration failures, not
          // transient ones — retrying them only delays the real message.
          const configurationError = AiProviderError.is(err) ||
            err instanceof StructuredTextError && AiProviderError.is(err.cause)
          const timedOut = isTimeoutError(err)
          const timeoutExhausted = timedOut && (timedOutOnce || attemptTimeoutMs === undefined)
          if (attempt < maxRetries && !configurationError && !timeoutExhausted) {
            if (timedOut && attemptTimeoutMs !== undefined) {
              timedOutOnce = true
              attemptTimeoutMs = Math.round(attemptTimeoutMs * TIMEOUT_RETRY_FACTOR)
            }
            const delayMs = backoffDelay(attempt)
            log.error(
              `[LLM] ${label} | error (attempt ${attempt + 1}/${maxRetries + 1}) | ${errMsg} | retrying in ${delayMs}ms`
            )
            logFailedAttempt(errMsg)
            await sleep(delayMs, externalSignal)
            // Cancelled during backoff — stop instead of firing one more attempt.
            if (externalSignal?.aborted) {
              log.error(`[LLM] ${label} | cancelled during backoff`)
              logCancelled(formatProviderError(externalSignal.reason ?? err), true)
              throw options.cacheAccess ? externalSignal.reason ?? err : err
            }
            continue
          }

          log.error(
            `[LLM] ${label} | error (attempt ${attempt + 1}/${maxRetries + 1}) | ${errMsg}`
          )

          logFailedAttempt(errMsg)
          throw err
        }
      }

      throw new Error(
        `Failed after ${maxRetries + 1} attempts. Errors:\n${allErrors.join("\n")}`
      )
    },
  }
}

interface StructuredSchemaTraits {
  recursiveSchema?: boolean
  looseSchema?: boolean
}

/**
 * Resolves the effective structured-output strategy from the provider's declared
 * capabilities and the schema's traits. Call sites describe the schema, not a
 * provider peculiarity; the deprecated `mode` remains an explicit override.
 */
function selectStrategy(
  capabilities: StructuredTextCapabilities,
  traits: StructuredSchemaTraits,
  mode: GenerateObjectOptions["mode"],
): StructuredOutputStrategy {
  const supported = capabilities.strategies
  const preferred = supported[0]
  if (!preferred) throw new Error("Provider declares no structured-output strategy")

  // Deprecated override still wins when the provider offers the named strategy.
  const override: StructuredOutputStrategy | undefined =
    mode === "json" ? "json-mode" : mode === "tool" ? "tool-call" : undefined
  if (override && supported.includes(override)) return override

  // A recursive or open-ended schema can't go through a strict native schema
  // unless the provider says its native mode handles them — fall back to the
  // most-preferred non-strict strategy the provider offers.
  const needsNonStrict =
    (traits.recursiveSchema || traits.looseSchema) && !capabilities.recursiveSchemas
  if (needsNonStrict) {
    const nonStrict = supported.find((s) => s !== "native-schema")
    if (nonStrict) return nonStrict
  }

  return preferred
}

/** Maps an effective strategy back to the deprecated `mode` the v1 cache key
 *  recorded, so a legacy dual-read still lands on the original entry. */
function legacyModeForStrategy(
  strategy: StructuredOutputStrategy,
): GenerateObjectOptions["mode"] {
  if (strategy === "json-mode") return "json"
  if (strategy === "tool-call") return "tool"
  return undefined
}

/** Sleep that resolves early when `signal` aborts, so a cancel during backoff
 *  doesn't have to wait out the full delay (which can reach ~66s). */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve()
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

function backoffDelay(attempt: number): number {
  const base = Math.min(1000 * 2 ** attempt, 60_000)
  return base + Math.floor(Math.random() * base * 0.1)
}

function buildLogMessages(
  system: string | undefined,
  messages: Message[],
  finalResult: unknown | null
): Message[] {
  const log: Message[] = []
  if (system) {
    log.push({ role: "system", content: system })
  }
  log.push(...messages)
  if (finalResult !== null) {
    log.push({
      role: "assistant",
      content: JSON.stringify(finalResult, null, 2),
    })
  }
  return log
}

function appendValidationFeedback(
  messages: Message[],
  failedResult: unknown,
  errors: string[]
): Message[] {
  return [
    ...messages,
    {
      role: "assistant" as const,
      content: JSON.stringify(failedResult, null, 2),
    },
    {
      role: "user" as const,
      content:
        "Your previous response failed validation with these errors:\n" +
        errors.map((e) => `- ${e}`).join("\n") +
        "\n\nPlease fix these issues and try again.",
    },
  ]
}
