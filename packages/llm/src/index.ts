export type {
  LLMModel,
  GenerateObjectOptions,
  GenerateObjectResult,
  Message,
  ContentPart,
  TextPart,
  ImagePart,
  TokenUsage,
  ValidationResult,
} from "./types.js"

export { createLLMModel, fingerprintStructuredTextRequest, type CreateLLMModelOptions } from "./client.js"

export {
  mergeResolvedCredentials,
  toResolvedCredentials,
  type LLMProviderCredentials,
} from "./legacy-credentials.js"

export { formatProviderError } from "./error-format.js"

export {
  generateImageWithCache,
  type GenerateImageWithCacheOptions,
  type GenerateImageWithCacheResult,
} from "./image.js"

export {
  computeHash,
  computeCacheHash,
  readCache,
  writeCache,
  bustCache,
} from "./cache.js"

export {
  runAgentLoop,
  type AgentLogContext,
  type RunAgentLoopOptions,
} from "./agent-loop.js"

export { MODEL_PRICES, estimateCost, type ModelPrice } from "./pricing.js"

export {
  sanitizeMessages,
  imageDimensions,
  pngDimensions,
  type LlmLogEntry,
  type LlmLogMessage,
  type LlmLogImagePlaceholder,
} from "./log.js"

export {
  createPromptEngine,
  capturePromptSources,
  captureLiquidSources,
  capturedLiquidFs,
  capturedSourceEntries,
  isCapturedLiquidSources,
  capturePromptContexts, createContextBoundPromptEngine, assertPromptContextCaptureCurrent, promptContextEvaluationError,
  renderedPromptContentBasis,
  isCapturedPromptContexts,
  resolvePromptDependencies,
  type CapturePromptContextsOptions,
  type CapturedPromptContexts,
  type PromptContextEvaluation,
  type PromptContextEvidence,
  type PromptContextLookup,
  type CapturedLiquidSources,
  type CapturedPromptSources,
  type CapturedLiquidRequest,
  type LiquidSourceRequest,
  type PromptDependencies,
  renderLiquidTemplate,
  resolvePromptModelId,
  promptModelFolderName,
  promptNameForModel,
  type CreatePromptEngineOptions,
  type PromptEngine,
  type PromptRenderOptions,
  type PromptResolution,
} from "./prompt.js"

export {
  bookFamilyBoundInputsDigest,
  bookFamilyRevisionInputs,
  captureBookFamilyRequests,
  SUPPORTED_BOOK_FAMILY_ACTIVATIONS,
  type BookFamilyCapture,
  type BookFamilyCaptureRequest,
  type BookFamilyRevisionInputs,
  type BookFamilyRevisionInputsOptions,
  type BookFamilySelectionFact,
  type BookFamilyServed,
  type CaptureBookFamilyRequestsOptions,
  type ObservedLegacyEvidence,
  captureTaskPromptInput,
  PromptInputRequestError,
  PromptInputUnavailableError,
  deriveAdmittedPromptInput,
  derivePromptPhaseInput,
  type CaptureTaskPromptInputOptions,
  type DeriveAdmittedPromptInputOptions,
  deriveEvaluatedPromptInput,
  type DeriveEvaluatedPromptInputOptions,
  type DerivePromptPhaseInputOptions,
  type FrozenPromptInput,
  type PromptInputUnavailableReason,
} from "./prompt-inputs.js"

export {
  createRateLimiter,
  createAdaptiveRateLimiter,
  type RateLimiter,
  type AdaptiveRateLimiter,
  type AdaptiveRateLimiterOptions,
} from "./rate-limiter.js"

export { createLogger, type LogLevel, type Logger } from "./logger.js"

export {
  createTTSSynthesizer,
  createAzureTTSSynthesizer,
  createGeminiTTSSynthesizer,
  createElevenLabsTTSSynthesizer,
  resolveElevenLabsVoiceSettings,
  buildElevenLabsOutputFormat,
  buildAzureOutputFormat,
  transcribeWithWhisper,
  type TTSSynthesizer,
  type ElevenLabsVoiceSettings,
  type ElevenLabsVoiceSettingsOverrides,
  type SynthesizeSpeechOptions,
  type AzureTTSConfig,
  type AzureAudioOptions,
  type GeminiTTSConfig,
  type ElevenLabsTTSConfig,
  type ElevenLabsAudioOptions,
  type WhisperWordTimestamp,
  type WhisperTranscriptionResult,
} from "./speech.js"

export * from "./ports/index.js"

export {
  createProviderRegistry,
  type ListModelsOptions,
  type MutableProviderRegistry,
  type ProviderRegistry,
  type ResolveOptions,
  type ResolvedBackend,
} from "./registry.js"

export {
  discoverModels,
  ModelDiscoveryError,
} from "./model-discovery.js"

export {
  checkProviderConnection,
  type CheckProviderConnectionOptions,
} from "./provider-health.js"

export {
  assertModelCredentials,
  assertStageRunModelCredentials,
  describeMissingModelCredential,
} from "./credential-checks.js"

export {
  assertConfigModels,
  collectConfigModelChecks,
  collectStageRunModelChecks,
  validateConfigModels,
  type ConfigModelCheck,
  type ConfigModelIssue,
} from "./config-validation.js"

export {
  credentialValue,
  describeCredentialPresence,
  extractCredentialsFromHeaders,
  isProviderConfiguredOnServer,
  mergeWithServerCredentials,
  providerFieldStatus,
  resolveCredentialValues,
  resolveProviderCredentials,
  validateProviderCredentials,
  type HeaderReader,
  type ProviderLookup,
  type ResolvedCredentials,
} from "./credentials.js"

export {
  assertSupportedModel,
  isSupportedModel,
  isValidModelId,
  normalizeModelId,
  parseModelId,
  providerIdOf,
  qualifyModelId,
  resolveModelIdFor,
  safeParseModelId,
  sanitizeModelIdForPath,
  type ParsedModelId,
} from "./model-id.js"

export {
  BUILT_IN_PROVIDERS,
  createDefaultProviderRegistry,
  getDefaultProviderRegistry,
  ANTHROPIC_PROVIDER_ID,
  AZURE_PROVIDER_ID,
  CLAUDE_AGENT_PROVIDER_ID,
  CODEX_PROVIDER_ID,
  CUSTOM_PROVIDER_ID,
  ELEVENLABS_PROVIDER_ID,
  GEMINI_PROVIDER_ID,
  GOOGLE_PROVIDER_ID,
  OLLAMA_DEFAULT_BASE_URL,
  OLLAMA_PROVIDER_ID,
  OPENAI_PROVIDER_ID,
  anthropicManifest,
  anthropicProvider,
  azureManifest,
  azureProvider,
  claudeAgentManifest,
  claudeAgentProvider,
  codexManifest,
  codexProvider,
  customManifest,
  customProvider,
  elevenLabsManifest,
  elevenLabsProvider,
  geminiManifest,
  geminiProvider,
  googleManifest,
  googleProvider,
  ollamaManifest,
  ollamaProvider,
  openaiManifest,
  openaiProvider,
} from "./providers/index.js"

export {
  EndpointUrl,
  redactUrl,
  validateEndpointUrl,
} from "./providers/shared/endpoint.js"

export { CONNECTION_ATTEMPT_TIMEOUT_MS, configureOutboundConnections } from "./network.js"

export { createAcceptedCacheSession, acceptedCacheSignature, reconcileImportedAcceptedCache, type LLMCacheAccess, type AcceptedCacheReader } from "./accepted-cache.js"
