import { randomUUID } from "node:crypto"
import type {
  ProviderManifest,
  StructuredOutputStrategy,
  StructuredTextCapabilities,
} from "@adt/types"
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

export type { LLMProviderCredentials }

/** Resolve the same backend/schema/effective parameters used by generateObject,
 * without provider transport or cache access. Only non-secret cache identity is
 * hashed; credentials are used for normal backend configuration resolution. */
export function fingerprintStructuredTextRequest(
  options: Pick<CreateLLMModelOptions, "modelId" | "registry" | "credentials" | "providerCredentials">,
  request: Pick<GenerateObjectOptions, "schema" | "recursiveSchema" | "looseSchema" | "mode" | "temperature" | "maxTokens" | "timeoutMs">,
): string {
  const registry = options.registry ?? getDefaultProviderRegistry()
  const resolved = registry.resolveStructuredText(options.modelId, { credentials:
    mergeResolvedCredentials(toResolvedCredentials(options.credentials), options.providerCredentials) })
  const identity = computeCacheKeyV2({ providerId: resolved.providerId, modelId: resolved.modelId,
    fingerprint: resolved.fingerprint, operation: "structured-text", messages: [], schema: request.schema,
    structuredOutputStrategy: selectStrategy(resolved.capabilities, request, request.mode),
    temperature: resolved.capabilities.temperature ? request.temperature : undefined, maxTokens: request.maxTokens })
  return computeCacheHash({ identity, timeoutMs: resolveEffectiveTimeoutMs(registry.get(resolved.providerId).manifest, request.timeoutMs) })
}

function resolveEffectiveTimeoutMs(
  manifest: ProviderManifest,
  requestedTimeoutMs: number | undefined,
): number | undefined {
  if (manifest.minimumRequestTimeoutMs === undefined) return requestedTimeoutMs
  return Math.max(requestedTimeoutMs ?? 0, manifest.minimumRequestTimeoutMs)
}

export interface CreateLLMModelOptions {
  modelId: string // "openai:gpt-5.4" format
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
}

/**
 * Compatibility facade over the provider registry: disk cache, validation
 * retries, inspectable logging and optional prompt rendering.
 */
export function createLLMModel(options: CreateLLMModelOptions): LLMModel {
  const { modelId, cacheDir, promptEngine, onLog, rateLimiter, credentials, logLevel, signal: modelSignal } = options
  const log = createLogger(logLevel)
  const cache = options.cacheAccess ?? (cacheDir ? {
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
      if (!promptEngine) {
        throw new Error("promptEngine required for renderPrompt")
      }
      return promptEngine.renderPrompt(name, context, { modelId })
    },

    async generateObject<T>(
      opts: GenerateObjectOptions
    ): Promise<GenerateObjectResult<T>> {
      // Resolve prompt to system + messages if needed
      let system = opts.system
      let messages = opts.messages ?? []
      let resolvedPromptName = opts.prompt

      const context = opts.context ?? {}
      // Per-call signal wins over the model-level signal; either one cancels.
      const externalSignal = opts.signal ?? modelSignal
      if (options.cacheAccess && externalSignal?.aborted) throw externalSignal.reason ?? new Error("Operation cancelled")

      if (opts.prompt) {
        if (!promptEngine) {
          throw new Error("promptEngine required when using prompt option")
        }
        resolvedPromptName = promptEngine.resolvePrompt(opts.prompt, { modelId }).resolvedName
        const allMessages = await promptEngine.renderPrompt(
          opts.prompt,
          context,
          { modelId },
        )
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

      const strategy = selectStrategy(
        resolved.capabilities,
        { recursiveSchema: opts.recursiveSchema, looseSchema: opts.looseSchema },
        opts.mode,
      )
      const supportsTemperature = resolved.capabilities.temperature
      if (opts.temperature !== undefined && !supportsTemperature) {
        log.info(
          `[LLM] ${label} | temperature ignored | ${resolved.qualifiedModelId} does not accept it`,
        )
      }
      const effectiveTemperature = supportsTemperature ? opts.temperature : undefined
      const effectiveTimeoutMs = resolveEffectiveTimeoutMs(
        registry.get(resolved.providerId).manifest,
        opts.timeoutMs,
      )
      const legacyReadable = isLegacyCacheReadable(resolved.fingerprint)

      const generate = async (
        current: Message[],
      ): Promise<{ object: T; usage: TokenUsage }> => {
        if (options.cacheAccess && externalSignal?.aborted) throw externalSignal.reason ?? new Error("Operation cancelled")
        const generated = await resolved.backend.generateStructured<T>({
          system,
          messages: current,
          schema: opts.schema,
          strategy,
          temperature: effectiveTemperature,
          maxTokens: opts.maxTokens,
          timeoutMs: effectiveTimeoutMs,
          signal: externalSignal,
        })
        return { object: generated.object, usage: generated.usage }
      }

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        if (attempt > 0 && options.cacheAccess && externalSignal?.aborted) throw externalSignal.reason ?? new Error("Operation cancelled")
        lastCacheHit = false
        const attemptedMessages = currentMessages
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
          if (!options.cacheAccess) return undefined
          const disposition = options.cacheAccess.disposition(hash)
          return {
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
            ...(options.cacheAccess ? { discardCache: () => {
              cache!.invalidate(hash)
              for (const legacyHash of legacyHashes) cache!.invalidate(legacyHash)
            } } : {}),
          }
        } catch (err) {
          const errMsg = formatProviderError(err)
          allErrors.push(errMsg)
          // Cancellation is not evidence that a response is invalid. Retain
          // completed ordinary file writes and earlier hits; the owning session
          // discards unpublished fresh/governed candidates separately.
          if (cache && !(options.cacheAccess && externalSignal?.aborted)) {
            cache.invalidate(hash)
            for (const legacyHash of legacyHashes) cache.invalidate(legacyHash)
          }

          // A deliberate external cancel never retries — detected by the signal,
          // not the error name (the SDK may wrap the AbortError). The internal
          // timeout also aborts the call but leaves the signal intact, so those
          // keep retrying as before.
          if (externalSignal?.aborted) {
            log.error(`[LLM] ${label} | cancelled | ${errMsg}`)
            logCancelled(errMsg)
            throw err
          }

          // Provider/credential/model errors are configuration failures, not
          // transient ones — retrying them only delays the real message.
          if (attempt < maxRetries && !AiProviderError.is(err)) {
            const delayMs = backoffDelay(attempt)
            log.error(
              `[LLM] ${label} | error (attempt ${attempt + 1}/${maxRetries + 1}) | ${errMsg} | retrying in ${delayMs}ms`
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
                cacheHit: false,
                success: false,
                errorCount: 1,
                attempt,
                durationMs: Date.now() - attemptStartedAt,
                usage:
                  attemptUsage.inputTokens > 0 || attemptUsage.outputTokens > 0
                    ? attemptUsage
                    : undefined,
                validationErrors: [errMsg],
                messages: sanitizeMessages(
                  buildLogMessages(system, currentMessages, null)
                ),
              })
            }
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
              cacheHit: false,
              success: false,
              errorCount: 1,
              attempt,
              durationMs: Date.now() - attemptStartedAt,
              usage:
                attemptUsage.inputTokens > 0 || attemptUsage.outputTokens > 0
                  ? attemptUsage
                  : undefined,
              validationErrors: [errMsg],
              messages: sanitizeMessages(
                buildLogMessages(system, currentMessages, null)
              ),
            })
          }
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
