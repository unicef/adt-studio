import type { CurrentStoryboardReviewReuse, LlmLogOperationAcceptance, StoryboardClassification } from "@adt/types"
import type { TranslationSaveResponse, WordTimestampSaveRequest, WordTimestampSaveResponse, BookRecoveryCopyResult } from "@adt/types"
export type { WordTimestampEditGuard, WordTimestampSaveResponse } from "@adt/types"
import { i18n } from "@lingui/core"
import { msg } from "@lingui/core/macro"
import type { OutputSkipRequest } from "@adt/types"
import type { OutputStatus, OutputSummary, OutputStageSummaryResponse, OutputRunScope, OutputReviewRequest, OutputDisclosureOptions, OutputReplacement, StageName } from "@adt/types"
import type { PackagingStatus, SectioningModeState } from "@adt/types"
import type { PromptRevision } from "@adt/types"
import { PromptFamilyReadMetadata, PromptFamilyRestoreInventory, PromptFamilyRestorePreview, PromptFamilyRestoreRequest, PromptFamilyWriteErrorBody, PromptFamilyWriteSuccessMetadata } from "@adt/types"
import type { PromptFamilyFailedOutcome, PromptFamilyOperation, PromptFamilyReadState, PromptFamilyRestoreTarget, PromptFamilySettledOutcome } from "@adt/types"
import type { PromptModelsResponse, PromptModelsWriteOptions } from "@adt/types"
export type { PromptModelsResponse } from "@adt/types"
import type { SpeechChoicesResponse, TextMapChoicesWrite, VoicesChoicesWrite } from "@adt/types"
import { sectioningErrorMessage } from "@/lib/sectioning-error"
import { isElectron } from "@/lib/utils"
import { readEventStream } from "@/api/sse"
import {
  CLOUDFLARE_ACCOUNT_ID_HEADER,
  CLOUDFLARE_TOKEN_HEADER,
  PUBLISH_AUTHOR_NAME_HEADER,
  SetupChatAnswer,
  type SetupChatInput,
  ResumePagesBody,
  ResumePagesResponse,
  type StoryboardConsent,
} from "@adt/types"
import type { z } from "zod"
import type {
  AccessibilityAssessmentOutput,
  AdtBundleImportPreview,
  AdtImportUnreadableDetails,
  BookDetail,
  BookFont,
  BookFontRole,
  BookMetadata,
  BookSummary,
  BookOutlineAuditResponse,
  BookTypography,
  ActivityOutline,
  EditableActivity,
  FontAssignmentOutput,
  ExtractionWarning,
  PackagingWarning,
  ReviewerPageValidationRecord,
  ReviewerValidationIdentificationField,
  ReviewerValidationInstruction,
  ReviewerValidationSection,
  ReviewerValidationSession,
  TranslationEvaluationResult,
  ProvidersResponse,
  ModelDiscoveryResponse,
  ProviderCliLoginStatus,
  ProviderHealthResponse,
  AiModality,
  TaskModelsResponse,
  ReasoningEffort,
  DefaultModelResponse,
  SetupAssistantModelResponse,
  SpecializedModelDefaultsResponse,
  TaskModelsWithChoicesResponse,
  ModelChoicesSnapshot,
  SettingsChoicePath,
  CloudflareAuthMethod,
  CloudflareConnectionDeleteResponse,
  CloudflareConnectionResources,
  CloudflareConnectionStatus,
  CloudflareOAuthAccount,
  CloudflareOAuthAccountResponse,
  CloudflareOAuthErrorCode,
  CloudflareOAuthStartResponse,
  CloudflareOAuthStatusResponse,
  CloudflareTokenScope,
  CloudflareVerifyResponse,
  ProvisionErrorCode,
  ProvisionProgressEvent,
  ProvisionStepId,
  ProvisionStepStatus,
  BookPublicationStatus,
  BookPublicationRecord,
  BookPublicationVersionRecord,
  PublicationPageEntry,
  PublicationResponse,
  PublicationReaderList,
  PublicationDeleteResult,
  PublicationsOverview,
  PublishCommentListResponse,
  PublishCommentResponse,
  PublishProgressEvent,
  PublishRunSnapshot,
  PublishFeatureSelection,
  CommentAnchor,
  PublishComment,
  PublishStepId,
  PublishStepStatus,
  SetupRecommendation,
  SetupRecommendationWarning,
} from "@adt/types"
import type { ExportFormat } from "@/components/pipeline/stages/export/export-formats"
import {
  browserCredentialStorage,
  buildProviderCredentialHeaders,
  readOwnProviderCredentialsFromStorage,
  type ProviderCredentialValues,
} from "./provider-credentials"

export type { BookSummary, BookDetail }
export type {
  BookPublicationRecord,
  BookPublicationStatus,
  BookPublicationVersionRecord,
  CommentAnchor,
  PublicationPageEntry,
  PublicationResponse,
  PublishComment,
  PublishCommentListResponse,
  PublishCommentResponse,
  PublishProgressEvent,
  PublishStepId,
  PublishStepStatus,
}

const CLI_ACTION_HEADERS = { "X-ADT-CLI-Action": "1" } as const

export function resolveBaseUrl(
  _loc: Pick<Location, "protocol" | "hostname"> = window.location,
): string {
  if (isElectron() && typeof window.api?.apiPort === "number") {
    const apiPort = window.api.apiPort
    return `http://127.0.0.1:${apiPort}/api`
  }

  return "/api"
}

// Guard for test/SSR environments where window is not defined
export const BASE_URL =
  typeof window !== "undefined" ? resolveBaseUrl() : "/api"

export function getAdtUrl(label: string): string {
  return `${BASE_URL}/books/${label}/adt`
}

export function getAudioUrl(
  label: string,
  language: string,
  fileName: string,
  cacheKey?: string,
): string {
  const base = `${BASE_URL}/books/${label}/audio/${language}/${fileName}`
  if (!cacheKey) return base
  const params = new URLSearchParams({ v: cacheKey })
  return `${base}?${params.toString()}`
}

export function getSignLanguageVideoUrl(label: string, videoId: string): string {
  return `${BASE_URL}/books/${label}/sign-language-videos/${videoId}`
}

export function getSectionScreenshotUrl(
  label: string,
  pageId: string,
  sectionIndex: number,
  options?: { viewport?: "desktop" | "tablet" | "mobile"; cacheKey?: string | number | null },
): string {
  const base = `${BASE_URL}/books/${label}/pages/${pageId}/sections/${sectionIndex}/screenshot`
  const params = new URLSearchParams()
  if (options?.viewport) params.set("viewport", options.viewport)
  if (options?.cacheKey != null) params.set("v", String(options.cacheKey))
  const qs = params.toString()
  return qs ? `${base}?${qs}` : base
}

export function getSourcePdfUrl(label: string): string {
  return `${BASE_URL}/books/${label}/source-pdf`
}

export function getPageImageUrl(label: string, pageId: string): string {
  return `${BASE_URL}/books/${encodeURIComponent(label)}/pages/${encodeURIComponent(pageId)}/image?raw=1`
}

export function getBookCoverUrl(label: string, cacheKey?: string): string {
  const base = `${BASE_URL}/books/${label}/cover`
  if (!cacheKey) return base
  const params = new URLSearchParams({ v: cacheKey })
  return `${base}?${params.toString()}`
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const url = `${BASE_URL}${path}`
  const res = await fetch(url, {
    ...options,
    headers: {
      ...(!options?.body || options.body instanceof FormData
        ? {}
        : { "Content-Type": "application/json" }),
      ...options?.headers,
    },
  })

  if (!res.ok) {
    const text = await res.text().catch(() => "")
    let message: string | undefined
    let code: string | null = null
    let details: unknown
    try {
      const parsed = JSON.parse(text) as { error?: string; code?: string; details?: unknown }
      message = sectioningErrorMessage(parsed.error, parsed.code, parsed.details)
      code = typeof parsed.code === "string" ? parsed.code : null
      details = parsed.details
    } catch {
      // A proxy error page (nginx 413/502/504) is HTML, not a message to show.
      message = text && !/^\s*</.test(text) ? text : undefined
    }
    throw new ApiError(message ?? i18n._(msg`Request failed: ${res.status}`), res.status, code, details)
  }

  return res.json()
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null = null,
    /** Extra data a route sends beside the message, such as what an import
     * preview could still read from an archive it rejected. */
    readonly details?: unknown,
  ) {
    super(message)
    this.name = "ApiError"
  }
}

export function apiErrorCode(error: unknown): string | null {
  return error instanceof ApiError ? error.code : null
}

export function apiErrorStatus(error: unknown): number | null {
  return error instanceof ApiError ? error.status : null
}

async function postEventStream<TEvent>(path: string, body: Record<string, unknown>, options: {
  headers?: Record<string, string>
  onEvent: (event: TEvent) => void
  signal?: AbortSignal
}): Promise<void> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { ...options.headers, "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify(body),
    signal: options.signal,
  })
  if (!res.ok) {
    const text = await res.text().catch(() => "")
    let message: string | undefined
    let code: string | null = null
    try {
      const parsed = JSON.parse(text) as { error?: string; code?: string }
      message = parsed.error
      code = typeof parsed.code === "string" ? parsed.code : null
    } catch { message = text || undefined }
    // eslint-disable-next-line lingui/no-unlocalized-strings -- HTTP response fallback.
    throw new ApiError(message ?? `Request failed: ${res.status}`, res.status, code)
  }
  // eslint-disable-next-line lingui/no-unlocalized-strings -- HTTP response fallback.
  if (!res.body) throw new ApiError(`Request failed: ${res.status}`, res.status)
  await readEventStream(res.body, ({ event, data }) => {
    if (!data) return
    try {
      const payload = JSON.parse(data) as Record<string, unknown>
      const type = typeof payload.type === "string" ? payload.type : event
      options.onEvent({ ...payload, type } as TEvent)
    } catch { /* Ignore malformed progress events. */ }
  })
}

export interface ImportPreview {
  label: string
  title: string | null
  authors: string[]
  publisher: string | null
  languageCode: string | null
  pageCount: number
  hasSourcePdf: boolean
  imageCount: number
  videoCount: number
  coverBase64: string | null
  stages: Record<string, { status: string; stepCount: number; doneCount: number }>
  validationError: string | null
}

export interface PartInfo {
  sourceLabel: string
  range: { startPage: number; endPage: number }
}

export interface PageRange {
  startPage: number
  endPage: number
}

export interface SplitStatus {
  pageCount: number
  exported: PageRange[]
  exportGaps: PageRange[]
  nextGap: PageRange | null
  fullySplit: boolean
  mergedRanges: PageRange[]
  missingRanges: PageRange[]
  fullyMerged: boolean
  hasMergeActivity: boolean
}

/** Preview shape returned by the import endpoints for a lightweight part
 *  archive (PDF + window + manifest, no DB). Discriminated by `isPart`. */
export interface PartImportPreview {
  isPart: true
  label: string
  sourceLabel: string
  title: string | null
  range: { startPage: number; endPage: number }
  pageCount: number
  coverBase64: string | null
}

export type { AdtBundleImportPreview, AdtImportUnreadableDetails }

const UNREADABLE_DETAIL_KEYS = [
  // eslint-disable-next-line lingui/no-unlocalized-strings -- JSON field names, not UI text.
  "title", "coverBase64", "pageCount", "imageCount", "tocEntryCount", "sourceLanguage", "outputLanguages",
] as const

/** What an import preview could still read from an ADT export it rejected,
 * or null when the error carries none. */
export function unreadableAdtDetails(error: unknown): AdtImportUnreadableDetails | null {
  if (!(error instanceof ApiError) || error.code !== "adt-unreadable") return null
  const details = error.details
  if (!details || typeof details !== "object") return null
  return UNREADABLE_DETAIL_KEYS.every((key) => key in details)
    ? details as AdtImportUnreadableDetails
    : null
}

export type AnyImportPreview = ImportPreview | PartImportPreview | AdtBundleImportPreview

export function isPartImportPreview(
  preview: AnyImportPreview,
): preview is PartImportPreview {
  return (preview as PartImportPreview).isPart === true
}

export function isAdtBundleImportPreview(
  preview: AnyImportPreview,
): preview is AdtBundleImportPreview {
  return (preview as AdtBundleImportPreview).isAdtBundle === true
}

export interface MergePreview {
  targetLabel: string
  sourceLabel: string
  title: string | null
  range: { startPage: number; endPage: number }
  identityMatch: boolean
  semanticsMatch: boolean
  semanticsDiff: string[]
  blocked: boolean
  blockReason: string | null
  warnings: string[]
  addedPageNumbers: number[]
  replacedPageNumbers: number[]
  coverage: Array<{ node: string; pages: number }>
}

export interface MergeResult {
  targetLabel: string
  addedPages: number
  replacedPages: number
  staleSteps: string[]
  bookSummaryStale: boolean
  semanticsOverridden: boolean
  metadataMerged: boolean
}

export interface AzureCredentials {
  key: string
  region: string
}

/** An ElevenLabs voice as surfaced by `GET /speech-config/elevenlabs-voices`
 *  (a trimmed projection of ElevenLabs' own `/v2/voices` payload). */
export interface ElevenLabsVoice {
  voice_id: string
  name?: string
  category?: string
  labels?: Record<string, string>
  verified_languages?: Array<{ language?: string; accent?: string }>
}

/** One Azure voice, flattened by the API. `shortName` is the value stored in
 *  voices.yaml (e.g. `es-UY-ValentinaNeural`); Azure voice names embed their
 *  locale, so these are only valid for the locale they belong to. */
export interface AzureVoice {
  shortName: string
  displayName: string
  locale: string
  localeName?: string
  gender?: string
}

export interface StageRunProviderCredentials {
  /** Generic manifest-keyed values. Legacy fields below remain during migration. */
  values?: ProviderCredentialValues
  anthropicApiKey?: string
  googleApiKey?: string
  customBaseUrl?: string
  customApiKey?: string
  azure?: AzureCredentials
  geminiApiKey?: string
  elevenLabsApiKey?: string
}

export interface RunStagesOptions {
  storyboardConsent?: import("@adt/types").StoryboardConsent
  replaceManual?: boolean
  protectedReplacements?: import("@adt/types").AuthoredReplacement[]
  outputScope?: OutputRunScope
  fromStage: string
  toStage: string
  /** When true, skip page-sectioning and only re-render from existing section data. */
  renderOnly?: boolean
  /** How to react when a page fails inside a per-page step. The Studio sends
   *  "ask" so page errors surface an interactive skip/stop dialog. */
  pageErrorPolicy?: "ask" | "stop"
  /** Extract re-run action, only on a run from Extract to Extract (SPEC-0003 RAC-21). */
  extraction?: import("@adt/types").ExtractRerunRequest
  restorePageIds?: string[]
}

export function getProviders(): Promise<ProvidersResponse> {
  return request<ProvidersResponse>("/providers")
}

/** Manifests never change at runtime, so they are safe to cache for the whole
 *  session — unlike `defaults`, which follow the mutable global config and
 *  must be re-fetched through the `["providers"]` query. */
let providerManifestsPromise: Promise<ProvidersResponse["providers"]> | null = null

function getProviderManifests(): Promise<ProvidersResponse["providers"]> {
  if (!providerManifestsPromise) {
    providerManifestsPromise = getProviders()
      .then((response) => response.providers)
      .catch((error) => {
        providerManifestsPromise = null
        throw error
      })
  }
  return providerManifestsPromise
}

function toProviderCredentialValues(
  apiKey: string,
  legacy?: StageRunProviderCredentials,
  stored: ProviderCredentialValues = {},
): ProviderCredentialValues {
  const values: ProviderCredentialValues = structuredClone(stored)
  for (const [providerId, fields] of Object.entries(legacy?.values ?? {})) {
    values[providerId] = { ...values[providerId], ...fields }
  }
  const put = (providerId: string, fieldKey: string, value: string | undefined) => {
    if (!value?.trim()) return
    values[providerId] = { ...values[providerId], [fieldKey]: value }
  }

  /* eslint-disable lingui/no-unlocalized-strings -- canonical provider and credential field identifiers */
  put("openai", "apiKey", apiKey)
  put("anthropic", "apiKey", legacy?.anthropicApiKey)
  put("google", "apiKey", legacy?.googleApiKey)
  put("custom", "baseUrl", legacy?.customBaseUrl)
  put("custom", "apiKey", legacy?.customApiKey)
  put("azure", "apiKey", legacy?.azure?.key)
  put("azure", "region", legacy?.azure?.region)
  put("gemini", "apiKey", legacy?.geminiApiKey)
  /* eslint-enable lingui/no-unlocalized-strings */
  return values
}

async function buildApiHeaders(
  apiKey: string,
  providerCredentials?: StageRunProviderCredentials,
): Promise<Record<string, string>> {
  const providers = await getProviderManifests()
  // Own keys only: the API resolves shared credentials (manifest `sharedWith`)
  // itself, so a key the server holds for a provider is never overridden by
  // one the browser merely borrowed from another provider.
  const stored = readOwnProviderCredentialsFromStorage(
    providers,
    browserCredentialStorage,
  )
  return buildProviderCredentialHeaders(
    providers,
    toProviderCredentialValues(apiKey, providerCredentials, stored),
  )
}

/**
 * Advisory live model catalogue for a provider. Never authoritative — the
 * server degrades to `{ supported: false }` on any failure, and selecting a
 * discovered model still runs through normal validation.
 */
export async function getProviderModels(
  providerId: string,
  modality?: AiModality,
): Promise<ModelDiscoveryResponse> {
  const headers = await buildApiHeaders("")
  const params = new URLSearchParams()
  if (modality) params.set("modality", modality)
  const query = params.toString()
  return request<ModelDiscoveryResponse>(
    `/providers/${encodeURIComponent(providerId)}/models${query ? `?${query}` : ""}`,
    { headers },
  )
}

/**
 * Live connection check for a provider. `draftCredentials` lets the settings
 * dialog verify values the user has typed but not saved yet.
 */
export async function getProviderHealth(
  providerId: string,
  draftCredentials?: Record<string, string>,
): Promise<ProviderHealthResponse> {
  const headers = await buildApiHeaders(
    "",
    draftCredentials ? { values: { [providerId]: draftCredentials } } : undefined,
  )
  return request<ProviderHealthResponse>(
    `/providers/${encodeURIComponent(providerId)}/health`,
    { headers },
  )
}

/**
 * Studio-driven CLI sign-in for a provider. The server runs the CLI's own
 * browser login and only relays the sign-in URL as a fallback link; the CLI
 * keeps the tokens.
 */
export async function startProviderCliLogin(providerId: string): Promise<ProviderCliLoginStatus> {
  return request<ProviderCliLoginStatus>(
    `/providers/${encodeURIComponent(providerId)}/cli-login`,
    { method: "POST", headers: CLI_ACTION_HEADERS },
  )
}

export async function getProviderCliLogin(providerId: string): Promise<ProviderCliLoginStatus> {
  return request<ProviderCliLoginStatus>(`/providers/${encodeURIComponent(providerId)}/cli-login`)
}

export async function cancelProviderCliLogin(providerId: string): Promise<ProviderCliLoginStatus> {
  return request<ProviderCliLoginStatus>(
    `/providers/${encodeURIComponent(providerId)}/cli-login`,
    { method: "DELETE", headers: CLI_ACTION_HEADERS },
  )
}

export async function logoutProviderCli(providerId: string): Promise<void> {
  await request<{ ok: boolean }>(`/providers/${encodeURIComponent(providerId)}/cli-logout`, {
    method: "POST",
    headers: CLI_ACTION_HEADERS,
  })
}

export interface PendingDecision {
  decisionId: string
  step: string
  pageId: string
  error: string
}

export interface StageRunStatus {
  id?: string
  label: string
  status: "idle" | "running" | "cancelling" | "cancelled" | "completed" | "failed"
  fromStage?: string
  toStage?: string
  error?: string
  startedAt?: number
  completedAt?: number
  queue?: Array<{ id: string; fromStage: string; toStage: string }>
}

export interface PageSummarySection {
  sectionId: string
  sectionIndex: number
  sectionType: string
  isActivity: boolean
  isPruned: boolean
  textPreview: string
}

export interface PageSummaryItem {
  pageId: string
  pageNumber: number
  hasRendering: boolean
  hasCaptioning: boolean
  textPreview: string
  imageCount: number
  wordCount: number
  sectionCount: number
  prunedSections: number[]
  renderingVersion: number | null
  sectioningVersion: number | null
  sections: PageSummarySection[]
  /** `text-layer-missing` when the page's embedded text layer was empty but the
   *  Sectioning step (vision) recovered text from the page image (a scanned /
   *  image-only page); null otherwise. */
  extractionWarning: ExtractionWarning | null
  /** Server-owned classification of the page's selected Storyboard rendering.
   *  The page list shows its marker only for `manual`; absent or any other
   *  value shows nothing. */
  storyboardClassification?: StoryboardClassification
  /** Positioned render owners of a fixed-layout page; null/absent when the page
   *  renders from `sections`. `sections` always stays the semantic tree. */
  renderOwners?: import("@adt/types").PageRenderOwners | null
}

export interface SectionRendering {
  sectionId?: string
  sectionIndex: number
  sectionType: string
  reasoning: string
  html: string
  activityReasoning?: string
  activityAnswers?: Record<string, string | boolean | number>
}

export interface ContentNode {
  nodeId: string
  isPruned: boolean
  structure?: string
  children?: ContentNode[]
  role?: string
  text?: string
}

export interface AiEditHistoryTurn {
  correlationId: string
  timestamp: string
  instruction: string
  attempts: Array<{ reasoning: string; timestamp: string; cached: boolean }>
  verify?: { applied: boolean; reason: string }
  unsupported?: { reason: string }
}

export interface AiEditVerification {
  applied: boolean
  reason: string
}

export type AiEditResult =
  | {
      status: "applied"
      html: string
      reasoning: string
      activityAnswers?: Record<string, string>
      verification?: AiEditVerification
      sectionIndex?: number
    }
  | {
      status: "unsupported"
      reason: string
      reasoning: string
      sectionIndex?: number
    }

export interface PageDetail {
  sectioningSynchronization?: import("@adt/types").SectioningSynchronization | null
  /** Positioned tree a fixed-layout page is rendered from (read-only); null or
   *  absent when it renders from `sectioningTree`. */
  renderTree?: import("@adt/types").PageRenderTree | null
  captionSourceSignature: string
  pageId: string
  pageNumber: number
  text: string
  imageClassification: {
    images: Array<{
      imageId: string
      isPruned: boolean
      reason?: string
    }>
  } | null
  imageCropping: {
    crops: Array<{
      imageId: string
      reasoning: string
      shouldCrop: boolean
      cropLeft?: number
      cropTop?: number
      cropRight?: number
      cropBottom?: number
    }>
  } | null
  sectioningTree: {
    source?: "ai" | "manual"
    reasoning: string
    sections: Array<{
      sectionId: string
      sectionType: string
      nodes: ContentNode[]
      backgroundColor: string
      textColor: string
      pageNumber: number | null
      isPruned: boolean
    }>
  } | null
  rendering: {
    sections: SectionRendering[]
  } | null
  imageCaptioning: {
    captions: Array<{ imageId: string; reasoning: string; caption: string; decorative?: boolean; source?: "ai" | "manual" }>
  } | null
  /** Per-image metadata (dimensions + optional PDF-point placement bounds). */
  imagesMeta: Array<{
    imageId: string
    width: number
    height: number
    bounds?: { x: number; y: number; width: number; height: number }
  }>
  /** Distinct fonts the extractor found on this page (positioned text only),
   *  each with the rounded px sizes it appears at. */
  fonts: Array<{ family: string; sizes: number[] }>
  /** Book-level detected serif/sans category (drives the reflowable base font). */
  fontProfile: { category: "serif" | "sans" | null; serifChars: number; sansChars: number } | null
  /** Resolved reflowable base-font CSS chain (gated; null for fixed-layout or
   *  the Merriweather default). The storyboard preview injects it to match the
   *  packaged output. */
  reflowableFontFamily: string | null
  /** `text-layer-missing` when the page's embedded text layer was empty but the
   *  Sectioning step (vision) recovered text from the page image (a scanned /
   *  image-only page); null otherwise. */
  extractionWarning: ExtractionWarning | null
  versions: {
    imageClassification: number | null
    imageCropping: number | null
    sectioning: number | null
    rendering: number | null
    imageCaptioning: number | null
  }
}

// --- Glossary types ---

export interface GlossaryItem {
  id?: string
  source?: "ai" | "manual"
  word: string
  definition: string
  variations: string[]
  emojis: string[]
  pruned?: boolean
  /** Optional image from the book's images table illustrating the term. */
  imageId?: string
}

export interface GlossaryOutput {
  identitySignature?: string
  items: GlossaryItem[]
  pageCount: number
  generatedAt: string
  version: number
}

// --- TOC types ---

export interface TocEntry {
  id: string
  title: string
  sectionId: string
  href: string
  chapterId: string
  level: number
}

export interface TocGenerationOutput {
  source?: "ai" | "manual"
  entries: TocEntry[]
  pageCount: number
  generatedAt: string
  version: number
}

export interface TocSection {
  sectionId: string
  href: string
  title: string
  pageNumber: number
}

// --- Quiz types ---

export interface QuizOption {
  text: string
  explanation: string
}

export interface QuizItem {
  source?: "ai" | "manual"
  /** Stable output-page id (`qz001`). Filled in by GET /quizzes; optional only
   *  because a book written before it existed has none stored. Round-trip it on
   *  every write — it keys the quiz's catalog entries, translations and audio. */
  quizId?: string
  /** @deprecated Positional, renumbered on every add/delete. Not an identity. */
  quizIndex: number
  afterPageId: string
  pageIds: string[]
  question: string
  options: QuizOption[]
  answerIndex: number
  reasoning: string
}

export interface QuizGenerationOutput {
  generatedAt: string
  language: string
  pagesPerQuiz: number
  quizzes: QuizItem[]
}

export interface QuizzesResponse {
  /** Selected history version, including an inactive quiz version. */
  historyVersion: number | null
  quizzes: (Omit<QuizGenerationOutput, "quizzes"> & { quizzes: Array<QuizItem & { quizId: string }> }) | null
  version: number | null
}

// --- Text Catalog types ---

export type TextCatalogEntry = import("@adt/types").TextCatalogEntry

export interface CoreTtsCatalogEntry {
  id: string
  displayText: string
  speechText: string | null
  changed: boolean
  transformations: Array<"latex-to-speech" | "language-normalization">
  status: "ready" | "failed"
  failureReason?: string
  generation: {
    mode: "generated" | "manual" | "unchanged"
    generatedAt: string
    enabledTransformations: Array<"latex-to-speech" | "language-normalization">
  }
}

export interface TextCatalogResponse {
  entries: TextCatalogEntry[]
  generatedAt: string
  version: number
  translations: Record<string, { entries: TextCatalogEntry[]; version: number; sourceSignature: string }>
  /** Existing current records that cannot be safely edited; never alias-fallback. */
  unavailableTranslations?: string[]
  translationSourceSignatures?: Record<string, string>
  speechTexts: Record<string, { entries: CoreTtsCatalogEntry[]; version: number; sourceSignature: string }>
}

export interface ElementAudioEntry {
  nodeId: string
  text: string
  /** Page whose artifact row authored this entry (page membership). */
  sourcePageId: string
  /** Set when Speech Preparation failed for this script in any language. */
  preparationFailure?: { reason?: string }
}

export interface ElementAudioPageView {
  pageId: string
  versions: Record<string, number>
  entries: ElementAudioEntry[]
}

export interface ElementAudioSaveEntry {
  nodeId: string
  text: string
  sourcePageId: string
}

export interface TranslationEvaluationStatusResponse {
  language: string
  currentSourceCatalogVersion: number | null
  currentTranslationVersion: number | null
  evaluationVersion: number | null
  evaluation: TranslationEvaluationResult | null
  isStale: boolean
}

export interface TranslationEvaluationStatusesResponse {
  evaluations: TranslationEvaluationStatusResponse[]
}

export interface TranslationEvaluationRunResponse {
  status: "submitted" | "current"
  taskId: string | null
  label: string
  language: string
  version?: number | null
}

export interface EasyReadEntry {
  sourceId: string
  easyReadId: string
  originalText: string
  text: string
  pageId: string
  sectionId: string
  sectionIndex: number
}

export interface EasyReadSectionBlock {
  pageId: string
  pageNumber: number
  sectionId: string
  sectionIndex: number
  sectionType: string
  entries: EasyReadEntry[]
}

export interface EasyReadResponse {
  sourceSignature: string
  blocks: EasyReadSectionBlock[]
  generatedAt: string
  version: number
}

// --- TTS types ---

export type { TTSReadEntry as TTSEntry, TTSReadLanguage as TTSLanguageData, TTSReadResponse as TTSResponse } from "@adt/types"
import type { TTSReadEntry as TTSEntry, TTSReadResponse as TTSResponse } from "@adt/types"

export interface TTSFailedEntry {
  textId: string
  error: string
  voiceSlot?: "primary" | "secondary"
}

export interface VoiceSlotConfig {
  voice: string
  label?: string
}

export interface VoiceSlotsConfig {
  primary: VoiceSlotConfig
  secondary?: VoiceSlotConfig
}

export type VoiceMapEntry = string | VoiceSlotsConfig
export type VoiceMappings = Record<string, Record<string, VoiceMapEntry>>

export interface GenerateSingleTTSResponse {
  entry: TTSEntry
  version: number
  completed: boolean
  remainingItems: number
}

// --- Word timestamp types ---

export interface WordTimestamp {
  word: string
  start: number
  end: number
}

export interface WordTimestampEntry {
  audioIdentity?: string
  version: number
  audioHash?: string
  textId: string
  language: string
  voiceSlot?: "primary" | "secondary"
  words: WordTimestamp[]
  duration: number
}

export interface WordTimestampResponse {
  entries: Record<string, WordTimestampEntry>
  generatedAt: string | null
  /** Per-item word-timestamp failures from the last run, so the Speech view can
   * mark them for pruning or one-by-one regeneration. */
  failed?: { textId: string; error: string; voiceSlot?: "primary" | "secondary" }[]
}

// --- Debug types ---

export interface LlmLogEntry {
  id: number
  timestamp: string
  step: string
  itemId: string
  data: {
    promptName: string
    requestedPromptName?: string
    modelId: string
    cacheHit: boolean
    /** Final status of this individual attempt. Older log entries may omit it. */
    success?: boolean
    error?: string
    /** Why no provider call was made (e.g. TTS text with nothing speakable in
     *  it). Present only on deliberately skipped calls, which produced no
     *  output at all — unlike a cache hit, which has one. */
    skippedReason?: string
    /** The call was cancelled; the provider may still have billed it. Not a failure. */
    cancelled?: boolean
    durationMs: number
    usage?: { inputTokens: number; outputTokens: number }
    validationErrors?: string[]
    /** Resolved provider request parameters, when the call recorded them.
     *  Free-form: keys and value types vary by call type. */
    params?: Record<string, unknown>
    system?: string
    messages: Array<{
      role: string
      content: Array<
        | { type: "text"; text: string }
        | { type: "image"; hash: string; byteLength: number; width: number; height: number }
      >
    }>
  }
  /** Server read projection beside (never inside) the stored attempt `data`:
   *  this attempt's operation saved this page's Storyboard output at these
   *  rendering versions. Not which response was accepted, nor a current cache
   *  claim; absent means nothing is inferred. */
  operationAcceptance?: LlmLogOperationAcceptance
}

export interface LlmLogsResponse {
  currentStoryboardReviewReuse?: CurrentStoryboardReviewReuse
  logs: LlmLogEntry[]
  total: number
}

export interface StepStats {
  step: string
  calls: number
  cacheHits: number
  cacheMisses: number
  inputTokens: number
  outputTokens: number
  avgDurationMs: number
  errorCount: number
  /** Rows that produced no output on purpose and never reached a provider, so
   *  they are excluded from `calls`, the cache counts, and `avgDurationMs`. */
  skipped: number
}

export interface PipelineStatsResponse {
  steps: StepStats[]
  totals: {
    calls: number
    cacheHits: number
    cacheMisses: number
    inputTokens: number
    outputTokens: number
    errorCount: number
    skipped: number
  }
  pipelineRun: {
    status: string
    startedAt?: number
    completedAt?: number
    wallClockMs?: number
  } | null
}

export interface BookConfigResponse {
  config: Record<string, unknown>
}

export interface ActiveConfigResponse {
  merged: Record<string, unknown>
  hasBookOverride: boolean
}

export interface PromptResponse {
  name: string
  resolvedName?: string
  content: string
  source?: "book" | "global"
  /** The model of the candidate whose text was read (null for the base prompt). */
  modelId?: string | null
  version?: string
  /**
   * Task reads only (`getTaskPrompt`): the captured input the task executes.
   * `input.model.promptModelId` is the model the task requests — the variant a
   * Save must target — even when `modelId` shows the text came from the base.
   */
  input?: import("@adt/types").CapturedPromptInput
  /**
   * SPEC-0011 D: the opaque revision of the state read, where the API offers
   * one. A Save, Reset or Restore of a draft sends the revision that draft was
   * loaded with as `expectedRevision`; the client never derives one.
   */
  revision?: PromptRevision
  /**
   * SPEC-0011 D: the managed family state of the same read (outside changes,
   * unresolved candidates). Present only together with `revision`, and only
   * when both parse as the qualified read metadata.
   */
  family?: PromptFamilyReadState
}

/** SPEC-0011 D: only a revision the editor loaded is sent; none is sent without one. */
function expectedRevisionBody(expectedRevision: PromptRevision | undefined) {
  return expectedRevision === undefined ? {} : { expectedRevision }
}

/**
 * SPEC-0011 D: a read's `revision` and `family` count only when they parse as
 * the qualified read metadata of that body; otherwise the read carries no
 * revision (a later write presents none) and no family state.
 */
function qualifiedPromptRead<T extends PromptResponse>(body: T): T {
  const { revision: _revision, family: _family, ...content } = body
  if (body.revision === undefined && body.family === undefined) return body
  const metadata = PromptFamilyReadMetadata.safeParse(body)
  return (metadata.success ? { ...content, revision: metadata.data.revision, family: metadata.data.family } : content) as T
}

/** SPEC-0011 D: what a managed family write presented; its publication must be bound to exactly this. */
export interface PromptFamilyWriteRequest {
  book: string
  family: string
  requestedModelId: string | null
  operation: PromptFamilyOperation
  expectedRevision: PromptRevision
}

/**
 * SPEC-0011 D: a managed write's answer, parsed only with the qualified wire
 * schemas. A missing or malformed publication is `malformed` (its outcome is
 * unknown); no loose top-level field is read.
 */
export type PromptFamilyWriteAnswer =
  | { kind: "settled"; request: PromptFamilyWriteRequest; status: number; publication: PromptFamilySettledOutcome; prompt: PromptResponse | null }
  | { kind: "failed"; request: PromptFamilyWriteRequest; status: number; message: string; publication: PromptFamilyFailedOutcome }
  | { kind: "malformed"; request: PromptFamilyWriteRequest; status: number | null; message: string }

async function familyWrite(path: string, init: RequestInit, request: PromptFamilyWriteRequest): Promise<PromptFamilyWriteAnswer> {
  let res: Response
  try {
    res = await fetch(`${BASE_URL}${path}`, { ...init, headers: { "Content-Type": "application/json" } })
  } catch (error) {
    return { kind: "malformed", request, status: null, message: error instanceof Error ? error.message : String(error) }
  }
  const text = await res.text().catch(() => "")
  let body: unknown
  try { body = JSON.parse(text) } catch { body = undefined }
  if (res.ok) {
    const metadata = PromptFamilyWriteSuccessMetadata.safeParse(body)
    if (!metadata.success) return { kind: "malformed", request, status: res.status, message: i18n._(msg`Request failed: ${res.status}`) }
    const { publication: _publication, revision: _revision, family: _family, ...content } = body as Record<string, unknown>
    const prompt = metadata.data.revision !== undefined && typeof content.content === "string"
      ? { ...(content as unknown as PromptResponse), revision: metadata.data.revision, family: metadata.data.family }
      : null
    return { kind: "settled", request, status: res.status, publication: metadata.data.publication, prompt }
  }
  const failure = PromptFamilyWriteErrorBody.safeParse(body)
  if (!failure.success) return { kind: "malformed", request, status: res.status, message: i18n._(msg`Request failed: ${res.status}`) }
  const { publication } = failure.data.details
  return { kind: "failed", request, status: res.status, publication, message: sectioningErrorMessage(publication.error, publication.code) ?? publication.error }
}

function familyRequest(operation: PromptFamilyOperation, name: string, bookLabel: string, modelId: string | null | undefined, expectedRevision: PromptRevision): PromptFamilyWriteRequest {
  return { book: bookLabel, family: name, requestedModelId: modelId ?? null, operation, expectedRevision }
}

/**
 * Prompt tasks whose editor reads what the task executes (SPEC-0011 C2): Easy
 * Read, Sectioning, Storyboard's visual reviewer, Extract's Metadata, image
 * cropping and Image Meaningfulness (the last two when the config runs them),
 * and a render strategy by its
 * task identity (`render_strategies.<name>`), read as the book's default strategy.
 */
export type PromptTask = "easy_read" | "page_sectioning" | "visual_review" | "image_cropping" | "image_meaningfulness" | "image_segmentation" | "metadata" | `render_strategies.${string}`

export interface PromptSummary {
  name: string
  variants: string[]
  variantSources?: Record<string, "file" | "version" | "file+version">
}

export interface PromptListResponse {
  prompts: PromptSummary[]
}

export interface PromptVersionSummary {
  version: string
  createdAt: string | null
  content: string
  isCurrent: boolean
}

export interface PromptVersionsResponse {
  name: string
  resolvedName: string
  modelId: string | null
  fallbackContent: string | null
  fallbackResolvedName: string | null
  currentVersion: string | null
  versions: PromptVersionSummary[]
}

function promptModelQuery(modelId?: string | null): string {
  // eslint-disable-next-line lingui/no-unlocalized-strings -- API query string, not user-visible copy.
  return modelId ? `?model=${encodeURIComponent(modelId)}` : ""
}

export interface VersionEntry {
  version: number
  data?: unknown
  /** web-rendering only: the server's effective classification of this saved version. */
  storyboardClassification?: import("@adt/types").StoryboardVersionEntry["storyboardClassification"]
}

export interface VersionListResponse {
  versions: VersionEntry[]
}

export interface AccessibilityAssessmentResponse {
  version: number | null
  assessment: AccessibilityAssessmentOutput | null
}

export interface ReviewerValidationCatalogResponse {
  enabled: boolean
  identificationFields: ReviewerValidationIdentificationField[]
  instructions: ReviewerValidationInstruction[]
  pageSections: ReviewerValidationSection[]
}

export interface ReviewerValidationSessionEntry {
  version: number
  session: ReviewerValidationSession
}

export interface ReviewerValidationSessionsResponse {
  sessions: ReviewerValidationSessionEntry[]
}

export interface ReviewerPageValidationRecordEntry {
  version: number
  record: ReviewerPageValidationRecord
}

export interface ReviewerPageValidationRecordsResponse {
  records: ReviewerPageValidationRecordEntry[]
}

export interface LlmLogsParams {
  step?: string
  itemId?: string
  limit?: number
  offset?: number
}

// --- Sign Language Video types ---

export interface SignLanguageVideo {
  videoId: string
  sectionId: string | null
  originalName: string
  mimeType: string
  sizeBytes: number
  createdAt: string
}

export type BookFontWithStatus = BookFont & { cached: boolean }

export interface GoogleCatalogFamily {
  family: string
  category?: string
  variants?: number
  variable?: boolean
  popularity?: number
  dateAdded?: string
}

export interface BookCurrentFont {
  detectedCategory: "serif" | "sans" | null
  setting: string
  fixedLayout: boolean
  bodyRole: boolean
  font: { id: string; family: string; category: string; google: boolean }
}

export interface BookFontsResponse {
  version: number
  fonts: BookFontWithStatus[]
  assignment: FontAssignmentOutput | null
  current: BookCurrentFont
}

export type BookFontScope = "whole" | "heading" | "paragraph" | "body" | "caption"

export interface ApplyBookFontPayload {
  scope: BookFontScope
  font?: { kind: "registry" | "reflowable"; id: string }
  reset?: boolean
}

export function getBookFontFileUrl(label: string, fontId: string, file: string): string {
  return `${BASE_URL}/books/${label}/fonts/${fontId}/files/${file}`
}

// --- Task types ---

export type {
  CloudflareAuthMethod, CloudflareConnectionDeleteResponse, CloudflareConnectionResources,
  CloudflareConnectionStatus, CloudflareOAuthAccount, CloudflareOAuthAccountResponse,
  CloudflareOAuthErrorCode, CloudflareOAuthStartResponse, CloudflareOAuthStatusResponse,
  CloudflareTokenScope, CloudflareVerifyResponse, ProvisionErrorCode, ProvisionProgressEvent,
  ProvisionStepId, ProvisionStepStatus,
}

export interface CloudflareCredentials { token: string; accountId: string }
/** Live view of a provisioning run the browser may have stopped watching. */
export interface ProvisionRunSnapshot {
  status: "running" | "done" | "error"
  step_states: ProvisionStepStatus[]
  active_step: number | null
  failure: {
    code: ProvisionErrorCode | "unknown"
    message: string
    resume_from_step: number | null
    missing_scopes: CloudflareTokenScope[]
  } | null
  started_at: string
  finished_at: string | null
}

export interface ProvisionOptions {
  onEvent: (event: ProvisionProgressEvent) => void
  resumeFromStep?: number
  signal?: AbortSignal
}

function buildCloudflareHeaders(credentials?: Partial<CloudflareCredentials>): Record<string, string> {
  const headers: Record<string, string> = {}
  if (credentials?.token) headers[CLOUDFLARE_TOKEN_HEADER] = credentials.token
  if (credentials?.accountId) headers[CLOUDFLARE_ACCOUNT_ID_HEADER] = credentials.accountId
  return headers
}

export interface TaskInfoResponse {
  taskId: string
  kind: string
  status: "queued" | "running" | "completed" | "failed"
  description: string
  pageId?: string
  url?: string
  error?: string
  result?: unknown
  startedAt?: number
  completedAt?: number
  progressMessage?: string
  progressPercent?: number
}

export interface PublicationPageManifest {
  pages: PublicationPageEntry[]
}

export interface PublicationCommentQuery {
  includeResolved?: boolean
  pageSectionId?: string
  version?: number
}

function authorNameHeader(authorName?: string | null): Record<string, string> {
  const trimmed = authorName?.trim() ?? ""
  return trimmed.length === 0 ? {} : { [PUBLISH_AUTHOR_NAME_HEADER]: trimmed }
}

function commentQueryString(query: PublicationCommentQuery = {}): string {
  const params = new URLSearchParams()
  if (query.includeResolved !== undefined) {
    params.set("include_resolved", query.includeResolved ? "true" : "false")
  }
  if (query.pageSectionId !== undefined) params.set("page_section_id", query.pageSectionId)
  if (query.version !== undefined) params.set("version", String(query.version))
  const search = params.toString()
  return search.length === 0 ? "" : `?${search}`
}

export interface PublishStreamOptions {
  onEvent: (event: PublishProgressEvent) => void
  signal?: AbortSignal
}

const streamPublishEvents = (
  path: string,
  body: Record<string, unknown>,
  options: PublishStreamOptions,
): Promise<void> =>
  postEventStream<PublishProgressEvent>(path, body, {
    onEvent: options.onEvent,
    ...(options.signal ? { signal: options.signal } : {}),
  })

export const api = {
  getBooks: () => request<BookSummary[]>("/books"),

  getBook: (label: string) => request<BookDetail>(`/books/${label}`),

  updateMetadata: (label: string, data: BookMetadata) =>
    request<{ version: number; languageChanged: boolean; baseLanguageChanged: boolean }>(
      `/books/${label}/metadata`,
      {
        method: "PUT",
        body: JSON.stringify(data),
      },
    ),

  regenerateBookSummary: async (label: string, apiKey: string) =>
    request<{ taskId?: string; status?: string; version?: number }>(
      `/books/${label}/book-summary/regenerate`,
      {
        method: "POST",
        headers: await buildApiHeaders(apiKey),
      },
    ),

  getSourcePdfInfo: (label: string) =>
    request<{ pageCount: number }>(`/books/${label}/source-pdf/info`),

  getSpreadSuggestions: (label: string) =>
    request<{ suggestions: { lead: number; confidence: number }[] }>(
      `/books/${label}/spread-suggestions`,
    ),

  applySpreads: (label: string, spreadPairs: number[]) =>
    request<{ merged: number; removed: number; pageCount: number }>(
      `/books/${label}/spreads/apply`,
      { method: "POST", body: JSON.stringify({ spreadPairs }) },
    ),

  getBookFonts: (label: string) => request<BookFontsResponse>(`/books/${label}/fonts`),

  getEditableActivities: (label: string, pageId: string) =>
    request<{
      activities: Record<string, EditableActivity>
      version: number
      /** Book-derived accent used when an activity has no override. */
      paletteAccent: string
    }>(`/books/${label}/pages/${pageId}/editable-activities`),

  updateEditableActivities: (
    label: string,
    pageId: string,
    activities: Record<string, EditableActivity>,
    baseVersion: number,
  ) =>
    request<{ version: number }>(`/books/${label}/pages/${pageId}/editable-activities`, {
      method: "PUT",
      body: JSON.stringify({ activities, baseVersion }),
    }),

  getActivityStructure: (label: string, pageId: string, sectionIndex: number) =>
    request<{
      activity: EditableActivity | null
      outline: ActivityOutline | null
      errors: string[]
      renderingVersion?: number
    }>(`/books/${label}/pages/${pageId}/sections/${sectionIndex}/activity-structure`),

  convertEditableActivity: (label: string, pageId: string, sectionIndex: number) =>
    request<{ activity: EditableActivity; warnings: string[]; version: number }>(
      `/books/${label}/pages/${pageId}/sections/${sectionIndex}/editable-activity/convert`,
      { method: "POST" },
    ),

  setEditableActivityPresentation: (
    label: string,
    pageId: string,
    sectionIndex: number,
    enabled: boolean,
  ) =>
    request<{ version: number; enabled: boolean }>(
      `/books/${label}/pages/${pageId}/sections/${sectionIndex}/editable-activity/presentation`,
      { method: "POST", body: JSON.stringify({ enabled }) },
    ),

  generateEditableActivityFeedback: async (
    label: string,
    pageId: string,
    sectionIndex: number,
    apiKey: string,
    providerCredentials?: StageRunProviderCredentials,
    // The unsaved draft, so feedback reflects what the user is editing —
    // the server falls back to the last saved entity when omitted.
    activity?: EditableActivity,
  ) =>
    request<{ feedback: Record<string, { correct?: string; incorrect?: string }> }>(
      `/books/${label}/pages/${pageId}/sections/${sectionIndex}/editable-activity/generate-feedback`,
      {
        method: "POST",
        headers: await buildApiHeaders(apiKey, providerCredentials),
        body: JSON.stringify(activity ? { activity } : {}),
      },
    ),

  getTypography: (label: string) =>
    request<{ data: BookTypography; version: number; isDefault: boolean; detected: BookTypography }>(
      `/books/${label}/typography`
    ),

  updateTypography: (label: string, data: BookTypography) =>
    request<{ version: number }>(`/books/${label}/typography`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  getGoogleFontsCatalog: () =>
    request<{ families: GoogleCatalogFamily[] }>("/google-fonts/catalog"),

  uploadBookFonts: (label: string, files: File[]) => {
    const formData = new FormData()
    for (const file of files) formData.append("fonts", file)
    return request<BookFontsResponse>(`/books/${label}/fonts`, {
      method: "POST",
      body: formData,
    })
  },

  addGoogleFont: (label: string, family: string) =>
    request<BookFontsResponse>(`/books/${label}/fonts/google`, {
      method: "POST",
      body: JSON.stringify({ family }),
    }),

  updateBookFont: (
    label: string,
    fontId: string,
    data: { family?: string; role?: BookFontRole; roleLockedByUser?: boolean },
  ) =>
    request<BookFontsResponse>(`/books/${label}/fonts/${fontId}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  deleteBookFont: (label: string, fontId: string) =>
    request<BookFontsResponse>(`/books/${label}/fonts/${fontId}`, { method: "DELETE" }),

  analyzeBookFonts: async (label: string, apiKey: string) =>
    request<{ taskId?: string; status?: string; version?: number }>(
      `/books/${label}/fonts/analyze`,
      {
        method: "POST",
        headers: await buildApiHeaders(apiKey),
      },
    ),

  applyBookFont: (label: string, payload: ApplyBookFontPayload) =>
    request<BookFontsResponse & { pagesUpdated: number }>(`/books/${label}/fonts/apply`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  /** Auto mode (issue #333): settings recommended from the PDF before the book exists. */
  recommendSetup: async (pdf: File, apiKey: string, signal?: AbortSignal) => {
    const formData = new FormData()
    formData.append("pdf", pdf)
    return request<SetupRecommendation>("/setup-recommendation", {
      method: "POST",
      headers: await buildApiHeaders(apiKey),
      body: formData,
      signal,
    })
  },

  getSetupChatAvailability: async (recommendationId: string) =>
    request<{ available: boolean }>(`/setup-recommendation/${encodeURIComponent(recommendationId)}/chat`, { headers: await buildApiHeaders("") }),

  askSetupChat: async (
    recommendationId: string,
    payload: z.input<typeof SetupChatInput>,
    signal?: AbortSignal,
  ): Promise<SetupChatAnswer> => {
    const reply = await request<unknown>(`/setup-recommendation/${encodeURIComponent(recommendationId)}/chat`, {
      method: "POST",
      headers: await buildApiHeaders(""),
      body: JSON.stringify(payload),
      signal,
    })
    const parsed = SetupChatAnswer.safeParse(reply)
    if (!parsed.success) throw new ApiError(i18n._(msg`The assistant's answer couldn't be read.`), 502, "bad-reply")
    return parsed.data
  },

  createBook: (label: string, pdf: File, config?: Record<string, unknown>, setupRecommendationId?: string) => {
    const formData = new FormData()
    formData.append("label", label)
    formData.append("pdf", pdf)
    if (config) {
      formData.append("config", JSON.stringify(config))
    }
    if (setupRecommendationId) formData.append("setupRecommendationId", setupRecommendationId)
    // The book is made even when its setup recommendation can't be saved with it; the warning says why.
    return request<BookSummary & { setupRecommendationWarning?: SetupRecommendationWarning }>("/books", {
      method: "POST",
      body: formData,
    })
  },

  deleteBook: (label: string) =>
    request<{ ok: boolean }>(`/books/${label}`, { method: "DELETE" }),

  recoverBookCopy: (sourceLabel: string, label: string) =>
    request<BookRecoveryCopyResult>(`/books/${sourceLabel}/recover-copy`, {
      method: "POST", body: JSON.stringify({ label, preserveOriginal: true }),
    }),

  previewImport: (zip: File) => {
    const formData = new FormData()
    formData.append("zip", zip)
    return request<AnyImportPreview>("/books/preview-import", {
      method: "POST",
      body: formData,
    })
  },

  importBook: (zip: File) => {
    const formData = new FormData()
    formData.append("zip", zip)
    return request<BookSummary>("/books/import", {
      method: "POST",
      body: formData,
    })
  },

  importAdtProject: (
    zip: File,
    activityDecisions: Array<{ sectionId: string; type: string | null }> = [],
  ) => {
    const formData = new FormData()
    formData.append("zip", zip)
    formData.append("activityDecisions", JSON.stringify(activityDecisions))
    return request<BookSummary>("/books/import-adt", {
      method: "POST",
      body: formData,
    })
  },

  getPartInfo: (label: string) =>
    request<PartInfo | null>(`/books/${label}/part-info`),

  getSplitStatus: (label: string) =>
    request<SplitStatus>(`/books/${label}/split-status`),

  exportPart: (label: string, startPage: number, endPage: number) => {
    triggerDirectDownload(
      `${BASE_URL}/books/${label}/export-part?startPage=${startPage}&endPage=${endPage}`,
    )
  },

  previewMerge: (label: string, zip: File) => {
    const formData = new FormData()
    formData.append("zip", zip)
    return request<MergePreview>(`/books/${label}/preview-merge`, {
      method: "POST",
      body: formData,
    })
  },

  mergePart: (label: string, zip: File, acknowledgeSemanticsMismatch: boolean) => {
    const formData = new FormData()
    formData.append("zip", zip)
    if (acknowledgeSemanticsMismatch) {
      formData.append("acknowledgeSemanticsMismatch", "true")
    }
    return request<MergeResult>(`/books/${label}/merge`, {
      method: "POST",
      body: formData,
    })
  },

  runStages: async (
    label: string,
    apiKey: string,
    options: RunStagesOptions,
    providerCredentials?: StageRunProviderCredentials
  ) =>
    request<{ id: string; status: string; label: string; fromStage: string; toStage: string }>(
      `/books/${label}/stages/run`,
      {
        method: "POST",
        headers: await buildApiHeaders(apiKey, providerCredentials),
        body: JSON.stringify(options),
      }
    ),

  skipOutputs: (label: string, body: OutputSkipRequest) =>
    request(`/books/${label}/stages/skip-outputs`, { method: "POST", body: JSON.stringify(body) }),

  getStagesStatus: (label: string) =>
    request<StageRunStatus>(`/books/${label}/stages/status`),

  /** Cancel the active run. Queued runs are preserved and start after it unwinds;
   *  a pending queue with no active run is cleared instead. A 404 (nothing to
   *  cancel — the run may have finished between the click and this request)
   *  resolves silently. */
  cancelRun: async (label: string): Promise<void> => {
    const res = await fetch(`${BASE_URL}/books/${label}/stages/cancel`, {
      method: "POST",
    })
    if (res.ok || res.status === 404) return
    const text = await res.text().catch(() => "")
    throw new Error(text || `Cancel failed: ${res.status}`)
  },

  /** Resolve a pending page-error decision. A 409 (already resolved by
   *  timeout/cancel) is treated as success — the caller drops the stale dialog. */
  resolveDecision: async (
    label: string,
    body: { decisionId: string; action: "skip" | "stop"; applyToAll?: boolean },
  ): Promise<void> => {
    const res = await fetch(`${BASE_URL}/books/${label}/stages/decision`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    if (res.ok || res.status === 409) return
    const text = await res.text().catch(() => "")
    throw new Error(text || `Decision failed: ${res.status}`)
  },

  skipPages: async (label: string, pageIds: string[]): Promise<void> => {
    const res = await fetch(`${BASE_URL}/books/${label}/stages/skip-pages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pageIds }),
    })
    if (res.ok) return
    const text = await res.text().catch(() => "")
    throw new Error(text || `Skip failed: ${res.status}`)
  },

  /** Plain `pageIds` is the active-run Resume (original admission, no
   *  credentials). `retry: true` asks an idle book for a scoped Retry plan and
   *  only then sends the browser's own provider identity. Both directions are
   *  validated by the shared schemas; nothing here queues or clears a skip. */
  resumePages: async (
    label: string,
    pageIds: string[],
    options?: { retry?: true; storyboardConsent?: StoryboardConsent; signal?: AbortSignal },
  ): Promise<ResumePagesResponse> => {
    const body = ResumePagesBody.safeParse({
      pageIds,
      ...(options?.retry ? { retry: true } : {}),
      ...(options?.storyboardConsent ? { storyboardConsent: options.storyboardConsent } : {}),
    })
    if (!body.success) throw new ApiError(i18n._(msg`Could not retry the page.`), 400, "invalid-request")
    const reply = await request<unknown>(`/books/${label}/stages/resume-pages`, {
      method: "POST",
      ...(body.data.retry ? { headers: await buildApiHeaders("") } : {}),
      body: JSON.stringify(body.data),
      signal: options?.signal,
    })
    const parsed = ResumePagesResponse.safeParse(reply)
    if (!parsed.success) throw new ApiError(i18n._(msg`Could not retry the page.`), 502, "bad-reply")
    return parsed.data
  },

  getPages: (label: string) =>
    request<PageSummaryItem[]>(`/books/${label}/pages`),

  getPage: (label: string, pageId: string) =>
    request<PageDetail>(`/books/${label}/pages/${pageId}`),

  getPageImage: (label: string, pageId: string) =>
    request<{ imageBase64: string }>(`/books/${label}/pages/${pageId}/image`),

  updateImageClassification: (label: string, pageId: string, data: unknown) =>
    request<{ version: number }>(`/books/${label}/pages/${pageId}/image-filtering`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  updateSectioning: (label: string, pageId: string, data: unknown) =>
    request<{ version: number }>(`/books/${label}/pages/${pageId}/sectioning`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  updateRendering: (label: string, pageId: string, data: unknown) =>
    request<{ version: number }>(`/books/${label}/pages/${pageId}/rendering`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  /**
   * One Storyboard editor save: sectioning and rendering land in a single
   * request so a failure can't leave the tree and the HTML disagreeing.
   *
   * `renderingInSync` means the stored HTML reflects this sectioning, or will
   * shortly — the caller mirrored the edit into the rendering it is sending,
   * needed no HTML change, or has queued a re-render of the section it touched.
   * When true the Storyboard stage stays complete and only its dependents are
   * marked for re-run; pass false only when the HTML cannot be brought back in
   * sync. Requires `sectioning`, which is the only write it describes.
   *
   * `sourceTextMirror: true` is a command, not authority: it asks the server to
   * mirror a known source-tree text edit into the selected rendering itself.
   * It carries the source and both loaded bases and never HTML; the server
   * derives the result and its classification.
   */
  saveStoryboard: (
    label: string,
    pageId: string,
    data: import("@adt/types").StoryboardSaveInput
  ) =>
    request<import("@adt/types").StoryboardSaveResult>(
      `/books/${label}/pages/${pageId}/storyboard`,
      { method: "PUT", body: JSON.stringify(data) }
    ),

  updateImageCaptioning: (label: string, pageId: string, data: unknown) =>
    request<{ version: number }>(`/books/${label}/pages/${pageId}/image-captioning`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  cloneSection: (label: string, pageId: string, sectionIndex: number, baseVersion: number) =>
    request<{
      clonedSectionIndex: number
      sectioningVersion: number
      renderingVersion: number | null
    }>(`/books/${label}/pages/${pageId}/sections/${sectionIndex}/clone`, {
      method: "POST",
      body: JSON.stringify({ baseVersion }),
    }),

  splitSection: (
    label: string,
    pageId: string,
    sectionIndex: number,
    at: { beforeNodeIndex: number } | { beforeNodeId: string },
    baseVersion: number
  ) =>
    request<{
      splitSectionIndex: number
      sectioningVersion: number
      renderingVersion: number | null
    }>(`/books/${label}/pages/${pageId}/sections/${sectionIndex}/split`, {
      method: "POST",
      body: JSON.stringify({ ...at, baseVersion }),
    }),

  /** `renderingInSync` is for callers that re-render the affected sections
   *  themselves; it keeps the Storyboard stage from being marked stale. */
  mergeSection: (
    label: string,
    pageId: string,
    sectionIndex: number,
    direction: "next" | "prev" = "next",
    renderingInSync: boolean,
    baseVersion: number,
    storyboardConsent?: import("@adt/types").StoryboardConsent
  ) =>
    request<{
      continuations: import("@adt/types").StoryboardRenderRequest[]
      mergedSectionIndex: number
      sectioningVersion: number
      renderingVersion: number | null
    }>(
      `/books/${label}/pages/${pageId}/sections/${sectionIndex}/merge?direction=${direction}${renderingInSync ? "&renderingInSync=1" : ""}`,
      { method: "POST", body: JSON.stringify({ baseVersion, storyboardConsent }) }
    ),

  /** Moves a section across a page boundary and empties both renderings. The
   *  Storyboard is always marked stale until reRenderPages repairs both. */
  mergeSectionCrossPage: async (
    label: string,
    pageId: string,
    sectionIndex: number,
    direction: "next" | "prev",
    baseVersion: number,
    targetBaseVersion?: number,
    storyboardConsent?: import("@adt/types").StoryboardConsent
  ) => {
    // The source guard is the displayed version. Load the adjacent page before
    // this immediate structural action if it is not already visible/cached.
    if (targetBaseVersion === undefined) {
      const pages = await api.getPages(label)
      const index = pages.findIndex((p) => p.pageId === pageId)
      const target = pages[index + (direction === "next" ? 1 : -1)]
      if (!target) throw new Error(i18n._(msg`Adjacent page no longer exists`))
      targetBaseVersion = (await api.getPage(label, target.pageId)).versions.sectioning ?? 0
    }
    return request<{
      continuations: import("@adt/types").StoryboardRenderRequest[]
      sourcePageId: string
      targetPageId: string
      targetSectionIndex: number
      sourceSectioningVersion: number
      targetSectioningVersion: number
      sourceRenderingVersion: number | null
      targetRenderingVersion: number | null
    }>(
      `/books/${label}/pages/${pageId}/sections/${sectionIndex}/merge-cross-page?direction=${direction}`,
      { method: "POST", body: JSON.stringify({ baseVersion, targetBaseVersion, storyboardConsent }) }
    )
  },

  deleteSection: (label: string, pageId: string, sectionIndex: number, baseVersion: number) =>
    request<{
      sectioningVersion: number
      renderingVersion: number | null
      remainingSections: number
    }>(`/books/${label}/pages/${pageId}/sections/${sectionIndex}`, {
      method: "DELETE",
      body: JSON.stringify({ baseVersion }),
    }),

  reRenderPage: async (label: string, pageId: string, apiKey: string, sectionIndex?: number, prompt?: string, options?: { origin?: import("@adt/types").StoryboardRenderOrigin; consent?: import("@adt/types").StoryboardConsent; targetSectionId?: string }) =>
    request<{ taskId?: string; status?: string; version?: number; rendering?: { sections: SectionRendering[] } }>(
      `/books/${label}/pages/${pageId}/re-render${sectionIndex !== undefined ? `?sectionIndex=${sectionIndex}` : ""}`,
      {
        method: "POST",
        headers: await buildApiHeaders(apiKey),
        ...((prompt || options) ? { body: JSON.stringify({ ...(prompt ? { prompt } : {}), ...options }) } : {}),
        signal: AbortSignal.timeout(30_000), // Just submitting a task now
      }
    ),

  reRenderPages: async (label: string, pageIds: string[], apiKey: string, preservation?: { requests?: import("@adt/types").StoryboardRenderRequest[]; consent?: import("@adt/types").StoryboardConsent }) =>
    request<{ taskId?: string; status?: string; results?: unknown[] }>(
      `/books/${label}/pages/re-render`,
      {
        method: "POST",
        headers: await buildApiHeaders(apiKey),
        body: JSON.stringify({ pageIds, ...preservation }),
        signal: AbortSignal.timeout(30_000),
      }
    ),

  aiEditSection: async (
    label: string,
    pageId: string,
    sectionIndex: number,
    instruction: string,
    apiKey: string,
    currentHtml: string | undefined,
    baseVersion: number,
    renderingBaseVersion: number,
  ) =>
    request<{ taskId: string; status: "submitted" } | AiEditResult>(
      `/books/${label}/pages/${pageId}/sections/${sectionIndex}/ai-edit`,
      {
        method: "POST",
        headers: await buildApiHeaders(apiKey),
        body: JSON.stringify({ instruction, currentHtml, baseVersion, renderingBaseVersion }),
        signal: AbortSignal.timeout(30_000),
      }
    ),

  aiEditHistory: (label: string, pageId: string, sectionIndex: number) =>
    request<{ history: AiEditHistoryTurn[] }>(
      `/books/${label}/pages/${pageId}/sections/${sectionIndex}/ai-edit-history`,
    ),

  agentLayoutMirror: async (
    label: string,
    source: { pageId: string; sectionIndex: number },
    targets: Array<{ pageId: string; sectionIndex: number }>,
    apiKey: string,
    instruction?: string,
    providerCredentials?: StageRunProviderCredentials,
  ) =>
    request<{ taskId?: string; status?: string; results?: Array<{ pageId: string; sectionIndex: number; ok: boolean; version?: number; reasoning?: string; error?: string }> }>(
      `/books/${label}/agents/layout-mirror`,
      {
        method: "POST",
        headers: await buildApiHeaders(apiKey, providerCredentials),
        body: JSON.stringify({ source, targets, instruction }),
        signal: AbortSignal.timeout(30_000),
      },
    ),

  agentGenerateActivity: async (
    label: string,
    anchorPageId: string,
    description: string,
    apiKey: string,
    options?: { inclusiveDesign?: boolean; mode?: "auto" | "templated" | "custom" },
    providerCredentials?: StageRunProviderCredentials,
  ) =>
    request<{ taskId?: string; status?: string; text?: string; touchedPageIds?: string[]; toolCalls?: Array<{ name: string; args: unknown; result: unknown; error?: string }>; stepCount?: number; finishReason?: string }>(
      `/books/${label}/agents/generate-activity`,
      {
        method: "POST",
        headers: await buildApiHeaders(apiKey, providerCredentials),
        body: JSON.stringify({
          anchorPageId,
          description,
          inclusiveDesign: options?.inclusiveDesign ?? true,
          mode: options?.mode ?? "auto",
        }),
        signal: AbortSignal.timeout(30_000),
      },
    ),

  listBookImages: (label: string) =>
    request<{
      images: Array<{
        imageId: string
        pageId: string
        width: number
        height: number
        source: string
      }>
    }>(`/books/${label}/images`),

  listCaptionedImages: (label: string) =>
    request<{
      images: Array<{
        imageId: string
        pageId: string
        width: number
        height: number
        source: string
        caption: string
      }>
    }>(`/books/${label}/captioned-images`),

  listTranslatedImages: (label: string) =>
    request<{
      images: Array<{
        imageId: string
        sourceImageId: string
        language: string
        pageId: string
        width: number
        height: number
      }>
    }>(`/books/${label}/translated-images`),

  /** `addToPage` also adds the image to the page's image-filtering list in the
   *  same request — nothing is left behind if that fails. */
  uploadNewImage: (label: string, pageId: string, imageBlob: Blob, options?: { addToPage?: boolean }) => {
    const formData = new FormData()
    formData.append("image", imageBlob, "upload.png")
    formData.append("pageId", pageId)
    if (options?.addToPage) formData.append("addToPage", "true")
    return request<{ imageId: string; width: number; height: number; imageFilteringVersion?: number }>(
      `/books/${label}/images/upload`,
      { method: "POST", body: formData }
    )
  },

  /** `addToPage`: see uploadNewImage. */
  uploadCroppedImage: (label: string, pageId: string, sourceImageId: string, imageBlob: Blob, options?: { addToPage?: boolean }) => {
    const formData = new FormData()
    formData.append("image", imageBlob, "crop.png")
    formData.append("pageId", pageId)
    formData.append("sourceImageId", sourceImageId)
    if (options?.addToPage) formData.append("addToPage", "true")
    return request<{ imageId: string; width: number; height: number; imageFilteringVersion?: number }>(
      `/books/${label}/images`,
      { method: "POST", body: formData }
    )
  },

  aiGenerateImage: async (
    label: string,
    pageId: string,
    prompt: string,
    apiKey: string,
    targetImageId: string,
    referenceImageId?: string,
    signal?: AbortSignal,
    options?: { style?: string; imageType?: string; styleImageId?: string; sectionIndex?: number; mode?: "swap" | "add" },
  ) =>
    request<{ taskId: string; status: string }>(
      `/books/${label}/images/ai-generate?pageId=${pageId}`,
      {
        method: "POST",
        headers: await buildApiHeaders(apiKey),
        body: JSON.stringify({
          prompt,
          targetImageId,
          referenceImageId,
          ...(options?.style && { style: options.style }),
          ...(options?.imageType && { imageType: options.imageType }),
          ...(options?.styleImageId && { styleImageId: options.styleImageId }),
          ...(options?.sectionIndex !== undefined && { sectionIndex: options.sectionIndex }),
          ...(options?.mode && { mode: options.mode }),
        }),
        signal: signal ?? AbortSignal.timeout(30_000), // Just submitting — no need for 180s
      }
    ),

  segmentImage: async (label: string, imageId: string, pageId: string, apiKey: string, signal?: AbortSignal) =>
    request<{
      segmented: boolean
      imageWidth?: number
      imageHeight?: number
      regions?: Array<{ label: string; cropLeft: number; cropTop: number; cropRight: number; cropBottom: number }>
    }>(
      `/books/${label}/images/${imageId}/segment?pageId=${pageId}`,
      {
        method: "POST",
        headers: await buildApiHeaders(apiKey),
        signal: signal ?? AbortSignal.timeout(120_000),
      }
    ),

  applySegmentation: (
    label: string,
    imageId: string,
    pageId: string,
    regions: Array<{ label: string; cropLeft: number; cropTop: number; cropRight: number; cropBottom: number }>,
    signal?: AbortSignal
  ) =>
    request<{ segments: Array<{ imageId: string; label: string; width: number; height: number }> }>(
      `/books/${label}/images/${imageId}/segment/apply?pageId=${pageId}`,
      {
        method: "POST",
        body: JSON.stringify({ regions }),
        signal: signal ?? AbortSignal.timeout(120_000),
      }
    ),

  // --- Debug endpoints ---

  getLlmLogs: (label: string, params?: LlmLogsParams) => {
    const qs = new URLSearchParams()
    if (params?.step) qs.set("step", params.step)
    if (params?.itemId) qs.set("itemId", params.itemId)
    if (params?.limit != null) qs.set("limit", String(params.limit))
    if (params?.offset != null) qs.set("offset", String(params.offset))
    const query = qs.toString()
    return request<LlmLogsResponse>(
      `/books/${label}/debug/llm-logs${query ? `?${query}` : ""}`
    )
  },

  getPipelineStats: (label: string) =>
    request<PipelineStatsResponse>(`/books/${label}/debug/stats`),

  getActiveConfig: (label: string) =>
    request<ActiveConfigResponse>(`/books/${label}/debug/config`),

  getAccessibilityAssessment: (label: string) =>
    request<AccessibilityAssessmentResponse>(`/books/${label}/debug/accessibility`),

  getReviewerValidationCatalog: (label: string) =>
    request<ReviewerValidationCatalogResponse>(`/books/${label}/validation/catalog`),

  getReviewerValidationSessions: (label: string) =>
    request<ReviewerValidationSessionsResponse>(`/books/${label}/validation/sessions`),

  saveReviewerValidationSession: (label: string, session: ReviewerValidationSession) =>
    request<ReviewerValidationSessionEntry>(`/books/${label}/validation/sessions`, {
      method: "POST",
      body: JSON.stringify(session),
    }),

  getReviewerPageValidationRecords: (
    label: string,
    params: { sessionId: string; pageId?: string; language?: string },
  ) => {
    const qs = new URLSearchParams()
    qs.set("sessionId", params.sessionId)
    if (params.pageId) qs.set("pageId", params.pageId)
    if (params.language) qs.set("language", params.language)
    return request<ReviewerPageValidationRecordsResponse>(
      `/books/${label}/validation/page-results?${qs.toString()}`,
    )
  },

  saveReviewerPageValidationRecord: (label: string, record: ReviewerPageValidationRecord) =>
    request<ReviewerPageValidationRecordEntry>(`/books/${label}/validation/page-results`, {
      method: "POST",
      body: JSON.stringify(record),
    }),

  getVersionHistory: (
    label: string,
    node: string,
    itemId: string,
    includeData?: boolean,
    resolveQuizIds?: boolean,
  ) =>
    request<VersionListResponse>(
      `/books/${label}/debug/versions/${node}/${itemId}${includeData ? `?includeData=true${resolveQuizIds ? "&resolveQuizIds=true" : ""}` : ""}`
    ),

  getBookOutline: (label: string) =>
    request<BookOutlineAuditResponse | null>(`/books/${label}/book-outline`),

  /** Roll an entity back to an existing version (moves the current-version
   *  pointer; does not create a new version). */
  restoreVersion: (label: string, node: string, itemId: string, version: number, baseVersion: number, storyboardConsent?: import("@adt/types").StoryboardConsent) =>
    request<{ node: string; itemId: string; version: number }>(
      `/books/${label}/versions/${node}/${itemId}/restore`,
      { method: "POST", body: JSON.stringify(storyboardConsent ? { version, baseVersion, storyboardConsent } : { version, baseVersion }) }
    ),

  /** Revert availability. Only the explicit flag returns a fresh page-local
   *  protection snapshot, read at the moment of a deliberate restore. */
  getStoryboardRevertStatus: (label: string, pageId: string, storyboardProtection = false) =>
    request<import("@adt/types").StoryboardRevertStatus>(
      `/books/${label}/pages/${pageId}/storyboard-revert${storyboardProtection ? "?storyboardProtection=true" : ""}`
    ),

  inspectHistoryRecovery: (label: string, signal?: AbortSignal) =>
    request<import("@adt/types").HistoryRecoveryStatus>(`/books/${label}/history-recovery`, { signal }),

  checkpointHistory: (label: string, body: import("@adt/types").HistoryCheckpointRequest) =>
    request<import("@adt/types").HistoryRecoveryReceipt>(`/books/${label}/history-recovery/checkpoint`, { method: "POST", body: JSON.stringify(body) }),

  repairHistory: (label: string, body: import("@adt/types").HistoryRepairRequest) =>
    request<import("@adt/types").HistoryRecoveryReceipt>(`/books/${label}/history-recovery/repair`, { method: "POST", body: JSON.stringify(body) }),

  getHistoryRecoveryAudit: (label: string, requestId: string) =>
    request<unknown[]>(`/books/${label}/history-recovery/audit/${requestId}`),

  getSectioningModeState: (label: string) =>
    request<SectioningModeState>(`/books/${label}/sectioning-state`),

  getBookConfig: (label: string) =>
    request<BookConfigResponse>(`/books/${label}/config`),

  updateBookConfig: (label: string, config: Record<string, unknown>) =>
    request<BookConfigResponse>(`/books/${label}/config`, {
      method: "PUT",
      body: JSON.stringify({ config }),
    }),

  // An aggregate Storyboard draft is planned by the server with the provider
  // identity the browser configured; an ordinary receipt Save sends none.
  updateBookConfigWithReceipt: async (label: string, config: Record<string, unknown>, storyboardSettingsDraft?: import("@adt/types").StoryboardSettingsDraft, storyboardSettingsConfirmation?: import("@adt/types").StoryboardSettingsConfirmation) =>
    request<import("@adt/types").BookConfigSaveReceipt>(`/books/${label}/config`, {
      method: "PUT",
      ...(storyboardSettingsDraft ? { headers: await buildApiHeaders("") } : {}),
      body: JSON.stringify({ config, includeEffectiveConfig: true, storyboardSettingsDraft, storyboardSettingsConfirmation }),
    }),

  listPrompts: () => request<PromptListResponse>("/prompts"),

  listPromptModels: () => request<PromptModelsResponse>("/prompt-models"),

  /** Save the whole list over the one `expectedRegistrationRevision` came with. */
  updatePromptModels: (
    models: string[],
    expectedRegistrationRevision: string,
    settle?: Pick<PromptModelsWriteOptions, "settleLegacy" | "legacyAction">,
  ) =>
    request<PromptModelsResponse>("/prompt-models", {
      method: "PUT",
      body: JSON.stringify({ models, expectedRegistrationRevision, ...settle }),
    }),

  initializePromptModels: () =>
    request<PromptModelsResponse>("/prompt-models/initialize", { method: "POST" }),

  getPrompt: (name: string, bookLabel?: string, modelId?: string | null) => {
    const query = promptModelQuery(modelId)
    return request<PromptResponse>(
      bookLabel ? `/books/${bookLabel}/prompts/${name}${query}` : `/prompts/${name}${query}`
    ).then(qualifiedPromptRead)
  },

  /**
   * The prompt a book task executes, resolved by the API from the book's
   * config with this editor's unsaved model field (empty: inherit) and prompt
   * name applied as Save would persist them. Without `draftModel` (an editor
   * with no model field) the persisted model is read. A `reviewContext`
   * (Visual Review only: a mapped section type, or empty for the default
   * strategy) reads the review that strategy runs instead of a prompt name,
   * with `draftDefaultStrategy` as the unsaved default render strategy.
   */
  getTaskPrompt: (name: string, bookLabel: string, task: PromptTask, draftModel: string | undefined, reviewContext?: string, draftDefaultStrategy?: string) => {
    const query = new URLSearchParams({
      task,
      ...(draftModel === undefined ? {} : { draftModel }),
      ...(reviewContext === undefined ? { draftPrompt: name } : { reviewContext, ...(draftDefaultStrategy === undefined ? {} : { draftDefaultStrategy }) }),
    })
    return request<PromptResponse>(`/books/${bookLabel}/prompts/${name}?${query.toString()}`).then(qualifiedPromptRead)
  },

  updatePrompt: (name: string, content: string, bookLabel?: string, modelId?: string | null, expectedRevision?: PromptRevision) => {
    const query = promptModelQuery(modelId)
    return request<PromptResponse>(
      bookLabel ? `/books/${bookLabel}/prompts/${name}${query}` : `/prompts/${name}${query}`,
      { method: "PUT", body: JSON.stringify({ content, ...expectedRevisionBody(expectedRevision) }) },
    )
  },

  /**
   * SPEC-0011 D: Save of a managed book family draft on the revision it was
   * loaded with (`PromptFamilySaveRequest`). `acceptLegacyChanges` only from an
   * explicit acceptance bound to this exact draft and revision.
   */
  saveFamilyPrompt: (name: string, bookLabel: string, modelId: string | null, draft: { content: string; expectedRevision: PromptRevision; acceptLegacyChanges?: true }) =>
    familyWrite(
      `/books/${bookLabel}/prompts/${name}${promptModelQuery(modelId)}`,
      { method: "PUT", body: JSON.stringify(draft) },
      familyRequest("save", name, bookLabel, modelId, draft.expectedRevision),
    ),

  /** SPEC-0011 D: Use default of a managed book family (`PromptFamilyResetRequest`). */
  resetFamilyPrompt: (name: string, bookLabel: string, modelId: string | null, reset: { expectedRevision: PromptRevision; acceptLegacyChanges?: true }) =>
    familyWrite(
      `/books/${bookLabel}/prompts/${name}${promptModelQuery(modelId)}`,
      { method: "DELETE", body: JSON.stringify(reset) },
      familyRequest("reset", name, bookLabel, modelId, reset.expectedRevision),
    ),

  /**
   * SPEC-0011 D: the Restore candidates of a managed book family (every
   * retained version and every outside file location), bound to one read's
   * context and revision. Only a body that parses as the qualified inventory is returned.
   */
  getFamilyRestoreInventory: async (name: string, bookLabel: string, modelId: string | null) => {
    const parsed = PromptFamilyRestoreInventory.safeParse(
      await request<unknown>(`/books/${bookLabel}/prompts/${name}/restore-inventory${promptModelQuery(modelId)}`),
    )
    if (!parsed.success) throw new ApiError(i18n._(msg`The saved versions could not be verified. Try again.`), 200)
    return parsed.data
  },

  /**
   * SPEC-0011 D: one Restore candidate's text (the target itself is the body).
   * An unavailable preview (answered with an error status) carries no revision
   * and is returned as such; a readable one counts only from a 2xx answer.
   */
  getFamilyRestorePreview: async (name: string, bookLabel: string, modelId: string | null, target: PromptFamilyRestoreTarget) => {
    const res = await fetch(`${BASE_URL}/books/${bookLabel}/prompts/${name}/restore-preview${promptModelQuery(modelId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(target),
    })
    const body: unknown = await res.json().catch(() => undefined)
    const parsed = PromptFamilyRestorePreview.safeParse(body)
    if (parsed.success && (res.ok || parsed.data.availability === "unavailable")) return parsed.data
    throw new ApiError(i18n._(msg`The saved versions could not be verified. Try again.`), res.status)
  },

  /**
   * SPEC-0011 D: Restore of one inventory target on the revision the inventory
   * (or the review) was read with (`PromptFamilyRestoreRequest`). A version
   * names its id in the URL as well; an outside file uses `legacy` there and
   * always carries the explicit acceptance. Its answer is classified like Save.
   */
  restoreFamilyPromptTarget: (name: string, bookLabel: string, modelId: string | null, expectedRevision: PromptRevision, target: PromptFamilyRestoreTarget, acceptLegacyChanges?: true) => {
    const body = PromptFamilyRestoreRequest.parse({ expectedRevision, target, ...(acceptLegacyChanges ? { acceptLegacyChanges } : {}) })
    const segment = target.kind === "version" ? target.versionId : "legacy"
    return familyWrite(
      `/books/${bookLabel}/prompts/${name}/versions/${encodeURIComponent(segment)}/current${promptModelQuery(modelId)}`,
      { method: "PUT", body: JSON.stringify(body) },
      familyRequest("restore", name, bookLabel, modelId, expectedRevision),
    )
  },

  listPromptVersions: (name: string, modelId?: string | null, bookLabel?: string) => {
    const query = promptModelQuery(modelId)
    return request<PromptVersionsResponse>(
      bookLabel ? `/books/${bookLabel}/prompts/${name}/versions${query}` : `/prompts/${name}/versions${query}`,
    )
  },

  setPromptVersionCurrent: (
    name: string,
    version: string,
    modelId?: string | null,
    bookLabel?: string,
    expectedRevision?: PromptRevision,
  ) => {
    const query = promptModelQuery(modelId)
    return request<PromptResponse>(
      bookLabel
        ? `/books/${bookLabel}/prompts/${name}/versions/${encodeURIComponent(version)}/current${query}`
        : `/prompts/${name}/versions/${encodeURIComponent(version)}/current${query}`,
      expectedRevision === undefined ? { method: "PUT" } : { method: "PUT", body: JSON.stringify(expectedRevisionBody(expectedRevision)) },
    )
  },

  resetPrompt: (name: string, modelId?: string | null, bookLabel?: string, expectedRevision?: PromptRevision) => {
    const query = promptModelQuery(modelId)
    return request<PromptResponse>(
      bookLabel ? `/books/${bookLabel}/prompts/${name}${query}` : `/prompts/${name}${query}`,
      expectedRevision === undefined ? { method: "DELETE" } : { method: "DELETE", body: JSON.stringify(expectedRevisionBody(expectedRevision)) },
    )
  },

  getTemplate: (name: string, bookLabel?: string) =>
    request<{ name: string; content: string; source?: string }>(
      bookLabel ? `/books/${bookLabel}/templates/${name}` : `/templates/${name}`
    ),

  updateTemplate: (name: string, content: string, bookLabel?: string) =>
    request<{ name: string; content: string; source?: string }>(
      bookLabel ? `/books/${bookLabel}/templates/${name}` : `/templates/${name}`,
      { method: "PUT", body: JSON.stringify({ content }) },
    ),

  getQuizzes: (label: string) =>
    request<QuizzesResponse>(`/books/${label}/quizzes`),

  updateQuizzes: (label: string, data: unknown) =>
    request<{ version: number }>(`/books/${label}/quizzes`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  generateQuiz: async (
    label: string,
    apiKey: string,
    body: {
      pageIds: string[]
      afterPageId: string
      placement?: "replace" | "after"
      baseVersion: number
      replaceQuizIds?: string[]
    },
    providerCredentials?: StageRunProviderCredentials
  ) =>
    request<{ quiz: QuizItem; version: number }>(
      `/books/${label}/quizzes/generate-one`,
      {
        method: "POST",
        headers: await buildApiHeaders(apiKey, providerCredentials),
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
      }
    ),

  getGlossary: (label: string) =>
    request<GlossaryOutput | null>(`/books/${label}/glossary`),

  updateGlossary: (label: string, data: unknown) =>
    request<{ version: number; identitySignature: string; imageRequirementsChanged: boolean }>(
      `/books/${label}/glossary`,
      {
        method: "PUT",
        body: JSON.stringify(data),
      },
    ),

  generateGlossaryItem: async (
    label: string,
    apiKey: string,
    body: { word: string; context?: string; candidateVariations?: string[] }
  ) =>
    request<{ definition: string; variations: string[]; emojis: string[] }>(
      `/books/${label}/glossary/generate-one`,
      {
        method: "POST",
        headers: await buildApiHeaders(apiKey),
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      }
    ),

  getToc: (label: string) =>
    request<TocGenerationOutput | null>(`/books/${label}/toc`),

  updateToc: (label: string, data: unknown) =>
    request<{ version: number }>(`/books/${label}/toc`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  getTocSections: (label: string) =>
    request<TocSection[]>(`/books/${label}/toc/sections`),

  getOutputDisclosure: (label: string, features: OutputDisclosureOptions = {}) => request<{ outputs: OutputStatus[]; summary: OutputSummary; summaries?: import("@adt/types").OutputSummaries; conflicts?: import("@adt/types").CatalogConflict[]; ownershipWarnings?: import("@adt/types").PackagingWarning[] }>(`/books/${label}/outputs/disclosure?features=${encodeURIComponent(JSON.stringify(features))}`),
  getOutputSummary: (label: string) => request<OutputStageSummaryResponse>(`/books/${label}/outputs/summary`),
  getOutputs: (label: string) => request<{ missingStages: StageName[]; outputs: OutputStatus[]; summary: OutputSummary; summaries?: import("@adt/types").OutputSummaries; conflicts?: import("@adt/types").CatalogConflict[]; ownershipWarnings?: import("@adt/types").PackagingWarning[] }>(`/books/${label}/outputs`),
  reviewOutput: (label: string, review: OutputReviewRequest) => request<{ version: number }>(`/books/${label}/outputs/review`, { method: "POST", body: JSON.stringify(review) }),

  getTextCatalog: (label: string) =>
    request<TextCatalogResponse | null>(`/books/${label}/text-catalog`),

  getElementAudio: (label: string, pageId: string) =>
    request<ElementAudioPageView>(`/books/${label}/pages/${pageId}/element-audio`),

  updateElementAudio: (
    label: string,
    pageId: string,
    data: { versions: Record<string, number>; entries: ElementAudioSaveEntry[] },
  ) =>
    request<ElementAudioPageView>(`/books/${label}/pages/${pageId}/element-audio`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  getEasyRead: (label: string) =>
    request<EasyReadResponse | null>(`/books/${label}/easy-read`),

  updateEasyRead: (label: string, data: { blocks: EasyReadSectionBlock[]; generatedAt: string; baseVersion: number; sourceSignature: string }) =>
    request<{ version: number }>(`/books/${label}/easy-read`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  regenerateEasyRead: async (label: string, apiKey: string) =>
    request<EasyReadResponse>(`/books/${label}/easy-read/regenerate`, {
      method: "POST",
      headers: await buildApiHeaders(apiKey),
    }),

  updateTranslation: (label: string, language: string, data: unknown) =>
    request<TranslationSaveResponse>(`/books/${label}/text-catalog-translation/${language}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  updateCoreTtsEntry: (
    label: string,
    language: string,
    entryId: string,
    speechText: string,
    baseVersion: number,
    sourceSignature: string,
  ) =>
    request<{ version: number; entry: CoreTtsCatalogEntry }>(
      `/books/${label}/core-tts-catalog/${language}/${entryId}`,
      {
        method: "PUT",
        body: JSON.stringify({ speechText, baseVersion, sourceSignature }),
      },
    ),

  getTranslationEvaluations: (label: string) =>
    request<TranslationEvaluationStatusesResponse>(`/books/${label}/evaluations/translations`),

  getTranslationEvaluation: (label: string, language: string) =>
    request<TranslationEvaluationStatusResponse>(`/books/${label}/evaluations/translations/${language}`),

  // The judge model is configurable, so send every provider credential the user
  // has — the server picks the one matching the configured model.
  runTranslationEvaluation: async (
    label: string,
    language: string,
    apiKey: string,
    scope: { pageId?: string; entryIds?: string[] } = {},
    providerCredentials?: StageRunProviderCredentials,
  ) =>
    request<TranslationEvaluationRunResponse>(`/books/${label}/evaluations/translations/${language}/run`, {
      method: "POST",
      headers: await buildApiHeaders(apiKey, providerCredentials),
      body: JSON.stringify({
        ...(scope.pageId ? { page_id: scope.pageId } : {}),
        ...(scope.entryIds && scope.entryIds.length > 0 ? { entry_ids: scope.entryIds } : {}),
      }),
    }),

  acceptTranslationEvaluationItemAnyway: (label: string, language: string, entryId: string) =>
    request<{ version: number; evaluation: TranslationEvaluationResult }>(
      `/books/${label}/evaluations/translations/${language}/items/${encodeURIComponent(entryId)}/accept-anyway`,
      { method: "POST" },
    ),

  /** Accept retained Quiz, Glossary or TOC content as current for today's inputs. */
  keepSourceGeneration: (label: string, stage: string) =>
    request<{ stage: string; step: string; inputSignature: string }>(
      `/books/${label}/source-generation/${stage}/keep`,
      { method: "POST" },
    ),

  // Explicit Storyboard observation: freshness depends on the configured
  // provider identity, so these carry the browser's own credential headers.
  previewStoryboardSettingsDraft: async (label: string, draft: import("@adt/types").StoryboardSettingsDraft, confirmation?: import("@adt/types").StoryboardSettingsConfirmation, signal?: AbortSignal) => request<import("@adt/types").StoryboardSettingsPreview>(`/books/${label}/storyboard-protection`, { method: "POST", headers: await buildApiHeaders(""), body: JSON.stringify({ config: draft.config, storyboardSettingsDraft: draft, storyboardSettingsConfirmation: confirmation }), signal }),
  prepareStoryboardContext: async (label: string, intent: import("@adt/types").StoryboardContextPreparationIntent, signal?: AbortSignal) => request<import("@adt/types").StoryboardProtectionSnapshot>(`/books/${label}/storyboard-protection`, { method: "POST", headers: await buildApiHeaders(""), body: JSON.stringify({ intent }), signal }),

  // Plain polling never discovers or sends credentials; only the explicit
  // storyboardProtection observation does.
  getStepStatus: async (label: string, signal?: AbortSignal, storyboardProtection = false) =>
    request<{
      storyboardProtection?: import("@adt/types").StoryboardProtectionSnapshot
      sourceUpdateStages: string[]
      /** Exact stable owners behind the Storyboard source warning (#1206); absent from older servers. */
      storyboardSourceDifferences?: import("@adt/types").StoryboardSourceDifference[]
      stages: Record<string, string>
      steps: Record<string, string>
      error: string | null
      stepErrors: Record<string, string> | null
      stepMessages: Record<string, string> | null
      runRevision?: string
      publicationAgeMs?: number
      runStatus: "idle" | "running" | "cancelling" | "cancelled" | "completed" | "failed"
      pendingDecisions: PendingDecision[]
      skippedPages: string[]
      coverage?: import("@adt/types").StoryboardCoverage
      protectedWork?: Array<import("@adt/types").AuthoredReplacement & { pageNumber?: number }>
      /** Which Extract re-run actions the book allows (SPEC-0003 RAC-24). */
      extractRerun?: import("@adt/types").ExtractRerunStatus
      /** What a replace would discard; null unless `replace` is offered. */
      extractRerunDiscards?: import("@adt/types").ExtractRerunDiscards | null
    }>(`/books/${label}/step-status${storyboardProtection ? "?storyboardProtection=true" : ""}`, { signal, ...(storyboardProtection ? { headers: await buildApiHeaders("") } : {}) }),

  getTTS: (label: string) =>
    request<TTSResponse>(`/books/${label}/tts`),

  deleteTTS: (label: string) =>
    request<{ ok: boolean }>(`/books/${label}/tts`, { method: "DELETE" }),

  generateGeminiTTSForItem: async (
    label: string,
    textId: string,
    language: string,
    voiceSlot: "primary" | "secondary",
    credentials: {
      geminiApiKey: string
      openaiApiKey?: string
      azure?: AzureCredentials
      elevenLabsApiKey?: string
    }
  ) =>
    request<GenerateSingleTTSResponse>(`/books/${label}/tts/generate-one`, {
      method: "POST",
      headers: await buildApiHeaders(credentials.openaiApiKey ?? "", {
        geminiApiKey: credentials.geminiApiKey,
        azure: credentials.azure,
      }),
      body: JSON.stringify({ textId, language, voiceSlot }),
    }),

  uploadTTSForItem: (
    label: string,
    textId: string,
    language: string,
    voiceSlot: "primary" | "secondary",
    file: File,
    baseline: OutputReplacement,
  ) => {
    const formData = new FormData()
    formData.append("baseline", JSON.stringify(baseline))
    formData.append("audio", file)
    formData.append("textId", textId)
    formData.append("language", language)
    formData.append("voiceSlot", voiceSlot)
    return request<GenerateSingleTTSResponse>(`/books/${label}/tts/upload-one`, {
      method: "POST",
      body: formData,
    })
  },

  getWordTimestamps: (label: string, language: string) =>
    request<WordTimestampResponse>(`/books/${label}/tts/timestamps/${language}`),

  transcribeOne: async (label: string, textId: string, language: string, voiceSlot: "primary" | "secondary", openaiApiKey: string) =>
    request<{ entry: WordTimestampEntry }>(`/books/${label}/tts/transcribe-one`, {
      method: "POST",
      headers: await buildApiHeaders(openaiApiKey),
      body: JSON.stringify({ textId, language, voiceSlot }),
    }),

  saveWordTimestamps: (label: string, language: string, textId: string, data: WordTimestampSaveRequest) =>
    request<WordTimestampSaveResponse>(`/books/${label}/tts/timestamps/${language}/${textId}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  transcribeAll: async (label: string, language: string, openaiApiKey: string) =>
    request<{ taskId: string | null; count?: number; skipped?: number }>(`/books/${label}/tts/transcribe-all`, {
      method: "POST",
      headers: await buildApiHeaders(openaiApiKey),
      body: JSON.stringify({ language }),
    }),

  // `warnings` is present whenever packaging completed inline (a cache hit, or a
  // server with no task service). When it returns a taskId the warnings ride the
  // task result instead. Either way the caller must surface them — a short
  // bundle otherwise looks like a clean one.
  packageAdt: (label: string) =>
    request<{
      status: string
      label: string
      taskId?: string
      version?: string
      warnings?: PackagingWarning[]
    }>(`/books/${label}/package-adt`, { method: "POST" }),

  getTasks: (label: string) =>
    request<{ tasks: TaskInfoResponse[] }>(`/books/${label}/tasks`),

  getPackageAdtStatus: (label: string) =>
    request<PackagingStatus>(
      `/books/${label}/package-adt/status`
    ),

  getTemplates: () =>
    request<{ templates: string[] }>(`/templates`),

  getStyleguides: (bookLabel?: string) =>
    request<{ styleguides: string[] }>(
      bookLabel ? `/styleguides?book=${encodeURIComponent(bookLabel)}` : `/styleguides`,
    ),

  getStyleguidePreview: (name: string, bookLabel?: string) =>
    request<{ name: string; html: string }>(
      `/styleguides/${encodeURIComponent(name)}/preview${
        bookLabel ? `?book=${encodeURIComponent(bookLabel)}` : ""
      }`,
    ),

  uploadStyleguide: (file: File) => {
    const form = new FormData()
    form.append("file", file)
    return request<{ name: string }>(`/styleguides/upload`, {
      method: "POST",
      body: form,
    })
  },

  generateStyleguide: async (label: string, pageIds: string[], apiKey: string, signal?: AbortSignal) =>
    request<{ name: string; content: string; reasoning: string }>(
      `/books/${label}/generate-styleguide`,
      {
        method: "POST",
        headers: await buildApiHeaders(apiKey),
        body: JSON.stringify({ pageIds }),
        signal: signal ?? AbortSignal.timeout(180_000),
      }
    ),

  getSignLanguageVideos: (label: string) =>
    request<{ videos: SignLanguageVideo[] }>(`/books/${label}/sign-language-videos`),

  uploadSignLanguageVideo: (label: string, file: File) => {
    const formData = new FormData()
    formData.append("video", file)
    return request<{ videoId: string; originalName: string; mimeType: string; sizeBytes: number }>(
      `/books/${label}/sign-language-videos`,
      { method: "POST", body: formData }
    )
  },

  assignSignLanguageVideo: (label: string, videoId: string, sectionId: string | null) =>
    request<{ ok: boolean }>(`/books/${label}/sign-language-videos/${videoId}/assign`, {
      method: "PUT",
      body: JSON.stringify({ sectionId }),
    }),

  deleteSignLanguageVideo: (label: string, videoId: string) =>
    request<{ ok: boolean }>(`/books/${label}/sign-language-videos/${videoId}`, {
      method: "DELETE",
    }),

  getGlobalConfig: () =>
    request<{ config: Record<string, unknown> }>(`/config`),

  // Settings model choices (SPEC-0011 S): every write sends the revision the
  // client loaded; a stale field answers 409 SETTINGS_CONFLICT with evidence.
  getDefaultModel: () =>
    request<DefaultModelResponse>(`/config/default-model`),

  updateDefaultModel: (model: string, expectedRevision: number) =>
    request<DefaultModelResponse>(`/config/default-model`, {
      method: "PUT",
      body: JSON.stringify({ model, expectedRevision }),
    }),

  getSetupAssistantModel: () => request<SetupAssistantModelResponse>(`/config/setup-assistant-model`),

  /** `model: null` is an explicit choice to use the default LLM; Reset removes the choice. */
  updateSetupAssistantModel: (model: string | null, expectedRevision: number) =>
    request<SetupAssistantModelResponse>(`/config/setup-assistant-model`, {
      method: "PUT",
      body: JSON.stringify({ model, expectedRevision }),
    }),

  getSpecializedModelDefaults: () =>
    request<SpecializedModelDefaultsResponse>(
      `/config/specialized-model-defaults`,
    ),

  /** Only the models sent become choices. */
  updateSpecializedModelDefaults: (
    defaults: { imageGeneration?: string; speechGeneration?: string },
    expectedRevision: number,
  ) =>
    request<SpecializedModelDefaultsResponse>(
      `/config/specialized-model-defaults`,
      {
        method: "PUT",
        body: JSON.stringify({ ...defaults, expectedRevision }),
      },
    ),

  getModelChoices: () => request<ModelChoicesSnapshot>(`/config/model-choices`),

  /** Remove the choices of `fields`: their shipped defaults apply again. */
  resetModelChoices: (fields: SettingsChoicePath[], expectedRevision: number) =>
    request<ModelChoicesSnapshot>(`/config/model-choices/reset`, {
      method: "POST",
      body: JSON.stringify({ fields, expectedRevision }),
    }),

  getTaskModels: () =>
    request<TaskModelsWithChoicesResponse>(`/config/task-models`),

  /** A built-in step task's own model or effort is a Settings model choice:
   * sent with the revision the screen loaded, checked per path. */
  updateTaskModel: (
    id: string,
    change: { model?: string | null; reasoningEffort?: ReasoningEffort | null },
    expectedRevision: number,
  ) =>
    request<TaskModelsWithChoicesResponse>(`/config/task-models`, {
      method: "PUT",
      body: JSON.stringify({ id, ...change, expectedRevision }),
    }),

  updateDefaultReasoningEffort: (reasoningEffort: ReasoningEffort | null, expectedRevision: number) =>
    request<TaskModelsWithChoicesResponse>(`/config/default-reasoning-effort`, {
      method: "PUT",
      body: JSON.stringify({ reasoningEffort, expectedRevision }),
    }),

  getSpeechInstructions: () =>
    request<Record<string, string>>("/speech-config/instructions"),

  /** The three global Speech maps as resolved, the shipped files alone, and
   *  the committed choices with the revision to send back (SPEC-0011 S). */
  getSpeechChoices: () =>
    request<SpeechChoicesResponse>("/speech-config/choices"),

  /** Saves only the entries sent, with the revision the client loaded; a
   *  changed entry answers 409 SETTINGS_CONFLICT and nothing is written. */
  updateSpeechInstructions: (changes: TextMapChoicesWrite["changes"], expectedRevision: number) =>
    request<SpeechChoicesResponse>("/speech-config/instructions", {
      method: "PUT",
      body: JSON.stringify({ changes, expectedRevision }),
    }),

  getCoreTtsProfiles: () =>
    request<Record<string, string>>("/speech-config/core-tts-profiles"),

  updateCoreTtsProfiles: (changes: TextMapChoicesWrite["changes"], expectedRevision: number) =>
    request<SpeechChoicesResponse>("/speech-config/core-tts-profiles", {
      method: "PUT",
      body: JSON.stringify({ changes, expectedRevision }),
    }),

  getVoiceMappings: () =>
    request<VoiceMappings>("/speech-config/voices"),

  updateVoiceMappings: (changes: VoicesChoicesWrite["changes"], expectedRevision: number) =>
    request<SpeechChoicesResponse>("/speech-config/voices", {
      method: "PUT",
      body: JSON.stringify({ changes, expectedRevision }),
    }),

  /** Human-readable names for the opaque ElevenLabs voice IDs in voices.yaml.
   *  Returns an empty list (not an error) when no ElevenLabs key is set, so the
   *  voice picker can fall back to a free-text input. */
  getElevenLabsVoices: (elevenLabsApiKey?: string) =>
    request<{ voices: ElevenLabsVoice[] }>("/speech-config/elevenlabs-voices", {
      headers: elevenLabsApiKey ? { "X-ElevenLabs-API-Key": elevenLabsApiKey } : {},
    }),

  /** Azure's voice catalogue for a language. Returns an empty list when no
   *  Azure credentials are configured, so callers fall back to free text. */
  getAzureVoices: (
    language?: string,
    credentials?: { azureKey?: string; azureRegion?: string },
  ) => {
    const qs = new URLSearchParams()
    if (language) qs.set("language", language)
    const query = qs.toString()
    return request<{ voices: AzureVoice[] }>(`/speech-config/azure-voices${query ? `?${query}` : ""}`, {
      headers: {
        ...(credentials?.azureKey ? { "X-Azure-Speech-Key": credentials.azureKey } : {}),
        ...(credentials?.azureRegion
          ? { "X-Azure-Speech-Region": credentials.azureRegion }
          : {}),
      },
    })
  },

  prepareExport: (
    label: string,
    format: ExportFormat = "project",
    features?: { glossary?: boolean; readAloud?: boolean; quizzes?: boolean; signLanguage?: boolean; languages?: string[] },
    defaultSettings?: {
      dockLayout?: { width?: "compact" | "full"; position?: "top" | "bottom"; align?: "center" | "spread" }
      theme?: "light" | "dark" | "system"
      iconSize?: "sm" | "md" | "lg"
      reduceMotion?: boolean
    },
  ) => {
    const body: Record<string, unknown> = {}
    if (features) body.features = features
    if (defaultSettings) body.defaultSettings = defaultSettings
    return request<{
      taskId?: string
      status: string
      label: string
      warnings?: PackagingWarning[]
    }>(
      `/books/${label}/prepare-export?format=${format}`,
      {
        method: "POST",
        body: Object.keys(body).length > 0 ? JSON.stringify(body) : undefined,
      }
    )
  },

  exportProject: async (label: string): Promise<Blob | null> => {
    if (!isDesktop()) {
      triggerDirectDownload(`${BASE_URL}/books/${label}/export-project`)
      return null
    }
    const url = `${BASE_URL}/books/${label}/export-project`
    const res = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/zip" },
      mode: "cors",
      signal: AbortSignal.timeout(1_800_000),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({ error: res.statusText }))
      throw new Error(body.error ?? `Export failed: ${res.status}`)
    }
    const buf = await res.arrayBuffer()
    return new Blob([buf], { type: "application/zip" })
  },

  exportWebpub: async (label: string): Promise<Blob | null> => {
    if (!isDesktop()) {
      triggerDirectDownload(`${BASE_URL}/books/${label}/export-webpub`)
      return null
    }
    const url = `${BASE_URL}/books/${label}/export-webpub`
    const res = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/zip" },
      mode: "cors",
      signal: AbortSignal.timeout(1_800_000),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({ error: res.statusText }))
      throw new Error(body.error ?? `WebPub export failed: ${res.status}`)
    }
    const buf = await res.arrayBuffer()
    return new Blob([buf], { type: "application/zip" })
  },

  exportEpub: async (label: string): Promise<Blob | null> => {
    if (!isDesktop()) {
      triggerDirectDownload(`${BASE_URL}/books/${label}/export-epub`)
      return null
    }
    const url = `${BASE_URL}/books/${label}/export-epub`
    const res = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/epub+zip" },
      mode: "cors",
      signal: AbortSignal.timeout(300_000),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({ error: res.statusText }))
      throw new Error(body.error ?? `EPUB export failed: ${res.status}`)
    }
    const buf = await res.arrayBuffer()
    return new Blob([buf], { type: "application/epub+zip" })
  },

  exportScorm: async (label: string): Promise<Blob | null> => {
    if (!isDesktop()) {
      triggerDirectDownload(`${BASE_URL}/books/${label}/export-scorm`)
      return null
    }
    const url = `${BASE_URL}/books/${label}/export-scorm`
    const res = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/zip" },
      mode: "cors",
      signal: AbortSignal.timeout(1_800_000),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({ error: res.statusText }))
      throw new ApiError(sectioningErrorMessage(body.error, body.code, body.details) ?? i18n._(msg`Request failed: ${res.status}`), res.status, body.code)
    }
    const buf = await res.arrayBuffer()
    return new Blob([buf], { type: "application/zip" })
  },

  exportAdt: async (label: string): Promise<Blob | null> => {
    if (!isDesktop()) {
      triggerDirectDownload(`${BASE_URL}/books/${label}/export-adt`)
      return null
    }
    const url = `${BASE_URL}/books/${label}/export-adt`
    const res = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/zip" },
      mode: "cors",
      signal: AbortSignal.timeout(1_800_000),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({ error: res.statusText }))
      throw new ApiError(sectioningErrorMessage(body.error, body.code, body.details) ?? i18n._(msg`Request failed: ${res.status}`), res.status, body.code)
    }
    const buf = await res.arrayBuffer()
    return new Blob([buf], { type: "application/zip" })
  },

  startCloudflareOAuth: () => request<CloudflareOAuthStartResponse>("/cloudflare/oauth/start", { method: "POST" }),

  getCloudflareOAuthStatus: (state: string) => request<CloudflareOAuthStatusResponse>(`/cloudflare/oauth/status?state=${encodeURIComponent(state)}`),

  pickCloudflareOAuthAccount: (state: string, accountId: string) => request<CloudflareOAuthAccountResponse>("/cloudflare/oauth/account", {
    method: "POST", body: JSON.stringify({ state, account_id: accountId }),
  }),

  getCloudflareConnection: (credentials?: Partial<CloudflareCredentials>) => request<CloudflareConnectionStatus>("/cloudflare/connection", { headers: buildCloudflareHeaders(credentials) }),

  disconnectCloudflare: (credentials: Partial<CloudflareCredentials>, options?: { deleteResources?: boolean }) => request<CloudflareConnectionDeleteResponse>(
    `/cloudflare/connection${options?.deleteResources ? "?delete_resources=1" : ""}`, { method: "DELETE", headers: buildCloudflareHeaders(credentials) },
  ),

  getCloudflareProvisionRun: () => request<{ run: ProvisionRunSnapshot | null }>("/cloudflare/provision/run"),

  provisionCloudflare: async (credentials: Partial<CloudflareCredentials>, options: ProvisionOptions): Promise<void> => {
    await postEventStream<ProvisionProgressEvent>("/cloudflare/provision", options.resumeFromStep ? { resume_from_step: options.resumeFromStep } : {}, {
      headers: buildCloudflareHeaders(credentials), onEvent: options.onEvent, signal: options.signal,
    })
  },

  // --- Book publication ---

  getBookPublication: (label: string) =>
    request<BookPublicationStatus>(`/books/${encodeURIComponent(label)}/publication`),

  getPublications: () => request<PublicationsOverview>("/publications"),

  getPublicationReaders: (token: string) =>
    request<PublicationReaderList>(`/publications/${encodeURIComponent(token)}/readers`),

  deletePublication: (token: string) =>
    request<PublicationDeleteResult>(`/publications/${encodeURIComponent(token)}`, { method: "DELETE" }),

  publishBook: (
    label: string,
    options: PublishStreamOptions & {
      expiresAt?: string | null
      accessCode?: string | null
      features?: PublishFeatureSelection
    },
  ): Promise<void> =>
    streamPublishEvents(
      `/books/${encodeURIComponent(label)}/publication`,
      {
        ...(options.expiresAt === undefined ? {} : { expires_at: options.expiresAt }),
        ...(options.accessCode === undefined ? {} : { access_code: options.accessCode }),
        ...(options.features === undefined ? {} : { features: options.features }),
      },
      options,
    ),

  publishBookVersion: (label: string, options: PublishStreamOptions): Promise<void> =>
    streamPublishEvents(`/books/${encodeURIComponent(label)}/publication/versions`, {}, options),

  /** The book's share run as the server last saw it — for a page that lost the stream. */
  getPublishRun: (label: string) =>
    request<{ run: PublishRunSnapshot | null }>(
      `/books/${encodeURIComponent(label)}/publication/run`,
    ),

  /** Every share run still going, across books. */
  listPublishRuns: () =>
    request<{ runs: { label: string; run: PublishRunSnapshot }[] }>("/publication-runs"),

  /** Asks a running share to stop; `false` when it is past the point it safely can. */
  cancelPublishRun: (label: string) =>
    request<{ cancelled: boolean }>(`/books/${encodeURIComponent(label)}/publication/run/cancel`, {
      method: "POST",
    }),

  revokeBookPublication: (label: string) =>
    request<PublicationResponse>(`/books/${encodeURIComponent(label)}/publication/revoke`, {
      method: "POST",
    }),

  resumeBookPublication: (label: string) =>
    request<PublicationResponse>(`/books/${encodeURIComponent(label)}/publication/resume`, {
      method: "POST",
    }),

  setBookPublicationExpiry: (label: string, expiresAt: string | null) =>
    request<PublicationResponse>(`/books/${encodeURIComponent(label)}/publication`, {
      method: "PATCH",
      body: JSON.stringify({ expires_at: expiresAt }),
    }),

  setBookPublicationAccessCode: (label: string, accessCode: string | null) =>
    request<PublicationResponse>(`/books/${encodeURIComponent(label)}/publication`, {
      method: "PATCH",
      body: JSON.stringify({ access_code: accessCode }),
    }),

  setBookPublicationComments: (label: string, comments: boolean) =>
    request<PublicationResponse>(`/books/${encodeURIComponent(label)}/publication`, {
      method: "PATCH",
      body: JSON.stringify({ comments }),
    }),

  // --- Publication feedback ---

  getPublicationPages: (label: string) =>
    request<PublicationPageManifest>(`/books/${encodeURIComponent(label)}/publication/pages`),

  getPublicationComments: (label: string, query: PublicationCommentQuery = {}) =>
    request<PublishCommentListResponse>(
      `/books/${encodeURIComponent(label)}/publication/comments${commentQueryString(query)}`,
    ),

  createPublicationComment: (
    label: string,
    body: { pageSectionId: string; body: string; parentId?: string | null; anchor?: CommentAnchor | null },
    authorName?: string | null,
  ) =>
    request<PublishCommentResponse>(`/books/${encodeURIComponent(label)}/publication/comments`, {
      method: "POST",
      headers: authorNameHeader(authorName),
      body: JSON.stringify({
        page_section_id: body.pageSectionId,
        body: body.body,
        ...(body.parentId === undefined ? {} : { parent_id: body.parentId }),
        ...(body.anchor === undefined ? {} : { anchor: body.anchor }),
      }),
    }),

  resolvePublicationComment: (
    label: string,
    id: string,
    resolved: boolean,
    authorName?: string | null,
  ) =>
    request<PublishCommentResponse>(
      `/books/${encodeURIComponent(label)}/publication/comments/${encodeURIComponent(id)}/resolve`,
      {
        method: "POST",
        headers: authorNameHeader(authorName),
        body: JSON.stringify({ resolved }),
      },
    ),

  updatePublicationComment: (
    label: string,
    id: string,
    body: string,
    authorName?: string | null,
  ) =>
    request<PublishCommentResponse>(
      `/books/${encodeURIComponent(label)}/publication/comments/${encodeURIComponent(id)}`,
      { method: "PATCH", headers: authorNameHeader(authorName), body: JSON.stringify({ body }) },
    ),

  deletePublicationComment: (label: string, id: string, authorName?: string | null) =>
    request<PublishCommentResponse>(
      `/books/${encodeURIComponent(label)}/publication/comments/${encodeURIComponent(id)}`,
      { method: "DELETE", headers: authorNameHeader(authorName) },
    ),

  exportPnld: async (label: string): Promise<Blob | null> => {
    if (!isDesktop()) {
      triggerDirectDownload(`${BASE_URL}/books/${label}/export-pnld`)
      return null
    }
    const url = `${BASE_URL}/books/${label}/export-pnld`
    const res = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/zip" },
      mode: "cors",
      signal: AbortSignal.timeout(1_800_000),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({ error: res.statusText }))
      throw new Error(body.error ?? `PNLD export failed: ${res.status}`)
    }
    const buf = await res.arrayBuffer()
    return new Blob([buf], { type: "application/zip" })
  },
}

function isDesktop(): boolean {
  return BASE_URL.startsWith("http")
}

/** Trigger a native browser download via anchor click (same-origin only). */
function triggerDirectDownload(url: string): void {
  const a = document.createElement("a")
  a.href = url
  a.download = ""
  document.body.appendChild(a)
  a.click()
  setTimeout(() => document.body.removeChild(a), 1500)
}
