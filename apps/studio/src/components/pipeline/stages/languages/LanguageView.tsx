import { WordTimestampViewer } from "./components/WordTimestampViewer"
import { useTTSData } from "@/hooks/use-tts";
import { EditorBusyBoundary, useVersionRestoreBusy } from "../../components/version-restore"
import { rebaseTranslationDraft, translationEditState, visibleTranslations } from "./lib/translation-draft"
import { useGuardedDraft } from "@/hooks/use-guarded-draft"
import { DraftConflict } from "../../components/DraftConflict"
import { OutputReview, useOutputs } from "../../components/OutputReview"
import { useState, useEffect, useRef, useCallback, useMemo, type ChangeEvent } from "react"
import { createPortal } from "react-dom"
import { Link } from "@tanstack/react-router"
import { AudioLines, Check, ChevronDown, ChevronRight, CircleStop, Languages, Loader2, Play, Pause, Plus, RotateCcw, Save, Settings, Trash2, TriangleAlert, Type, Upload, Volume2, VolumeX, WandSparkles, X } from "lucide-react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { DEFAULT_ELEVENLABS_VOICE_ID } from "@adt/types"
import { api, getAudioUrl, BASE_URL } from "@/api/client"
import type { CoreTtsCatalogEntry, TextCatalogEntry, TranslationEvaluationStatusResponse, WordTimestamp, WordTimestampEntry, WordTimestampEditGuard, WordTimestampSaveResponse } from "@/api/client"
import { VersionPicker } from "@/components/pipeline/components/VersionPicker"
import { useBookConfig, useUpdateBookConfig } from "@/hooks/use-book-config"
import { useActiveConfig } from "@/hooks/use-debug"
import { useBook } from "@/hooks/use-books"
import { useStepHeader } from "../../components/StepViewRouter"
import { LoadingState } from "../../components/LoadingState"
import { useBookRun } from "@/hooks/use-book-run"
import { useBookTasks } from "@/hooks/use-book-tasks"
import { useStageMissingCounts } from "@/hooks/use-stage-missing-counts"
import {
  useApiKey,
  useBookStructuredTextAvailability,
  useWordHighlightingUnavailable,
} from "@/hooks/use-api-key"
import { StageRunCard } from "../../components/StageRunCard"
import { UnavailableHint } from "../../components/UnavailableHint"
import { StageEmptyState } from "../../components/StageEmptyState"
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual"
import { cn } from "@/lib/utils"
import { normalizeLocale } from "@/lib/languages"
import { bookSpeechProviders, languageUsesSpeechProvider, resolveSpeechProviderForLanguage } from "@/lib/speech-routing"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { isTranslationEvaluationEnabled, resolveTranslationLanguageState } from "./lib/translations-view-state"
import { shouldShowMissingSpeech } from "./lib/speech-review-state"
import {
  type CatalogCategory,
  getEntryCategory,
  entryBelongsToPage,
  getEntryTtsExclusion,
  isAnswerEntry,
  isEasyReadEntry,
  isElementAudioCatalogEntry,
  isGlossaryEntry,
  isImageEntry,
} from "./lib/catalog-entries";
import { displayLang } from "./lib/display-lang";
import { PROVIDER_LABELS } from "./lib/provider-labels"
import { summarySpeechModel } from "./lib/speech-summary-model"
import { useElevenLabsVoices } from "@/hooks/use-elevenlabs-voices"
import { ImageLightbox } from "./components/ImageLightbox";
import { WordHighlightPreview } from "./components/WordHighlightPreview";
import { CoreTtsBadges, CoreTtsSpeechEditor } from "./components/CoreTtsSpeechEditor";
import { SpeechHighlightedText } from "./components/SpeechHighlightedText";
import { diffById, usePendingChanges } from "../../components/change-summary";
import { msg, plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

type TranslationEvaluationItem = NonNullable<
  NonNullable<TranslationEvaluationStatusResponse["evaluation"]>["items"][number]
>;
type ReviewFilter =
  | "all"
  | "needs-attention"
  | "pending-save"
  | "acceptable"
  | "accepted-anyway";

type VoiceSlot = "primary" | "secondary";

function TranslationReviewInline({
  item,
  suggestionApplied,
  onApplySuggestion,
  onAcceptAnyway,
  acceptingAnyway,
}: {
  item: TranslationEvaluationItem;
  suggestionApplied: boolean;
  onApplySuggestion: (suggestedText: string) => void;
  onAcceptAnyway: () => void;
  acceptingAnyway: boolean;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(!item.accepted_anyway && !item.acceptable);

  // The judge returns raw enum values; these badges are user-facing, so give
  // them the same treatment the review settings give the same concepts.
  const issueTypeLabel = (issueType: string): string => {
    switch (issueType) {
      case "meaning":
        return t`Meaning`;
      case "fluency":
        return t`Fluency`;
      case "terminology":
        return t`Terminology`;
      case "omission-or-addition":
        return t`Omission or addition`;
      case "formatting":
        return t`Formatting`;
      case "context":
        return t`Context`;
      default:
        return t`Other`;
    }
  };
  const severityLabel = (severity: string): string => {
    switch (severity) {
      case "low":
        return t`Low`;
      case "high":
        return t`High`;
      default:
        return t`Medium`;
    }
  };

  useEffect(() => {
    setOpen(!item.accepted_anyway && !item.acceptable);
  }, [item.acceptable, item.accepted_anyway, item.entry_id, item.rationale]);

  if (item.acceptable) {
    return (
      <div className="mt-1.5">
        <button
          type="button"
          onClick={() => setOpen((current) => !current)}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50"
          title={t`Show review rationale`}
        >
          <Check className="h-3 w-3" />
          {t`Reviewed`}
        </button>
        {open ? (
          <div className="mt-1 rounded-md border border-emerald-200 bg-emerald-50/60 p-2 text-xs text-emerald-950">
            <div className="font-medium text-emerald-800">{t`Acceptable`}</div>
            <p className="mt-1 whitespace-pre-wrap leading-relaxed">{item.rationale}</p>
          </div>
        ) : null}
      </div>
    );
  }

  if (item.accepted_anyway) {
    return (
      <div className="mt-2 inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700 ring-1 ring-emerald-200">
        <Check className="h-3 w-3" />
        {t`Accepted anyway`}
      </div>
    );
  }

  if (suggestionApplied) {
    return (
      <div className="mt-2 rounded-md border border-emerald-200 bg-emerald-50/70 p-2.5 text-xs text-emerald-950">
        <div className="flex min-w-0 items-start gap-2">
          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
          <div className="min-w-0">
            <div className="font-medium text-emerald-800">{t`Suggestion applied`}</div>
            <p className="mt-1 leading-relaxed">{t`Save changes, then run Review again.`}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-2 rounded-md border border-orange-200 bg-orange-50/70 p-2.5 text-xs text-orange-950">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-orange-600" />
          <div className="min-w-0">
            <div className="font-medium text-orange-800">{t`Needs attention`}</div>
            <p className="mt-1 whitespace-pre-wrap leading-relaxed">{item.rationale}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setOpen((current) => !current)}
          className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium text-orange-700 hover:bg-orange-100"
        >
          {open ? t`Hide` : t`Details`}
        </button>
      </div>

      {open ? (
        <div className="mt-2 space-y-2">
          {item.issue_types && item.issue_types.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {item.issue_types.map((issueType) => (
                <span
                  key={`${item.entry_id}-${issueType}`}
                  className="rounded bg-white/80 px-1.5 py-0.5 text-[10px] text-orange-800 ring-1 ring-orange-200"
                >
                  {issueTypeLabel(issueType)}
                </span>
              ))}
              {item.severity ? (
                <span className="rounded bg-white/80 px-1.5 py-0.5 text-[10px] text-orange-800 ring-1 ring-orange-200">
                  {severityLabel(item.severity)}
                </span>
              ) : null}
            </div>
          ) : null}

          {item.suggested_text ? (
            <div className="rounded border border-emerald-200 bg-emerald-50 p-2 text-emerald-950">
              <div className="mb-1 flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-semibold uppercase text-emerald-700">{t`Suggested translation`}</span>
                {item.suggestion_validated ? (
                  <span className="rounded bg-white/80 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 ring-1 ring-emerald-200">
                    {t`Validated`}
                  </span>
                ) : null}
              </div>
              <p className="whitespace-pre-wrap leading-relaxed">{item.suggested_text}</p>
            </div>
          ) : null}

          {!item.suggested_text && item.suggestion_validated === false ? (
            <div className="rounded border border-amber-200 bg-amber-50 p-2 text-amber-950">
              <div className="mb-1 text-[10px] font-semibold uppercase text-amber-700">{t`Suggestion withheld`}</div>
              <p className="whitespace-pre-wrap leading-relaxed">
                {item.suggestion_validation_rationale ??
                  t`No automatic suggestion is shown because the proposed fix did not pass validation.`}
              </p>
            </div>
          ) : null}

          <div className="flex flex-wrap gap-1.5">
            {item.suggested_text ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 border-emerald-300 bg-white px-2 text-xs text-emerald-800 hover:bg-emerald-50"
                onClick={() => onApplySuggestion(item.suggested_text!)}
              >
                <Check className="h-3 w-3" />
                {t`Apply suggestion`}
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 border-orange-300 bg-white px-2 text-xs text-orange-800 hover:bg-orange-100"
              onClick={onAcceptAnyway}
              disabled={acceptingAnyway}
            >
              {acceptingAnyway ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Check className="h-3 w-3" />
              )}
              {t`Accept anyway`}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

// Per-provider default TTS voice/model shown in the speech summary when the book hasn't
// pinned one. Mirrors resolveVoice()/resolveSpeechModel() in @adt/pipeline (and
// config/voices.yaml) so we never show an OpenAI voice/model for a Gemini/Azure provider.
// Values are voice/model identifiers, not user-facing copy — display only.
// eslint-disable-next-line lingui/no-unlocalized-strings -- voice identifiers
const DEFAULT_TTS_VOICE: Record<string, string> = { openai: "alloy", azure: "en-US-JennyNeural", gemini: "Kore", elevenlabs: DEFAULT_ELEVENLABS_VOICE_ID }

export function LanguageView({
  bookLabel,
  stageSlug = "translate",
  selectedPageId,
  onSelectPage,
}: {
  bookLabel: string;
  stageSlug?: string;
  selectedPageId?: string;
  onSelectPage?: (pageId: string | null) => void;
}) {
  const isSpeechStage = stageSlug === "speech";
  const { t, i18n } = useLingui();
  const { headerSlotEl } = useStepHeader();
  const { data: bookConfigData } = useBookConfig(bookLabel);
  const updateConfig = useUpdateBookConfig();
  const { data: activeConfigData } = useActiveConfig(bookLabel);
  const { data: book, isLoading: isBookLoading } = useBook(bookLabel);
  const queryClient = useQueryClient();
  const {
    stageState,
    stepProgress,
    queueRun,
    cancelRun,
    isCancelling,
    error: runError,
  } = useBookRun();
  const { isTaskRunning, tasks } = useBookTasks(bookLabel);
  const {
    apiKey,
    hasTranscriber,
    isAvailable,
    azureKey,
    azureRegion,
    geminiKey,
    elevenLabsKey,
    anthropicKey,
    googleKey,
    customBaseUrl,
    customApiKey,
  } = useApiKey();
  const hasStructuredTextProvider = useBookStructuredTextAvailability(bookLabel);
  // Resolve opaque ElevenLabs voice IDs to names for the speech summary chip.
  const { describeVoice: describeElevenLabsVoice } = useElevenLabsVoices();
  const translateState = stageState("translate");
  const speechState = stageState("speech");
  const activeState = isSpeechStage ? speechState : translateState;
  const stageDone = activeState === "done";
  const hasStageError = activeState === "error";
  const isRunning = activeState === "running" || activeState === "queued";
  const geminiTtsAvailable = isAvailable("tts", "gemini:default");

  const stageMissing = useStageMissingCounts(bookLabel);
  const missingForCurrentStage = isSpeechStage
    ? stageMissing.speech
    : stageMissing.translate;
  const showMissingBanner =
    (stageDone || (isSpeechStage && hasStageError)) &&
    !isRunning &&
    missingForCurrentStage > 0;

  const handleDeleteTTS = useCallback(async () => {
    await api.deleteTTS(bookLabel);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "tts"] }),
      queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "tts-timestamps"] }),
      queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "step-status"] }),
      queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "outputs"] }),
    ]);
  }, [bookLabel, queryClient]);

  const { data: catalog, isLoading } = useQuery({
    queryKey: ["books", bookLabel, "text-catalog"],
    queryFn: () => api.getTextCatalog(bookLabel),
    enabled: !!bookLabel,
  });

  // Easy Read source entries (`{sourceId}_easy_read`) live in their own node,
  // not the text catalog, but their translations are merged into
  // text-catalog-translation by the translate stage. Pull the source entries
  // in here so they surface as their own category/tab alongside the catalog.
  const { data: easyReadData } = useQuery({
    queryKey: ["books", bookLabel, "easy-read"],
    queryFn: () => api.getEasyRead(bookLabel),
    enabled: !!bookLabel,
  });

  const { data: outputCatalog } = useOutputs(bookLabel);
  const { data: ttsData } = useTTSData(bookLabel);
  const showMissingSpeech = shouldShowMissingSpeech(speechState, ttsData);
  const { data: voiceMappings } = useQuery({
    queryKey: ["voice-mappings"],
    queryFn: () => api.getVoiceMappings(),
    enabled: isSpeechStage,
  });

  const merged = activeConfigData?.merged as
    Record<string, unknown> | undefined;
  const speechConfig = merged?.speech;
  const speechConfigRecord =
    speechConfig && typeof speechConfig === "object"
      ? (speechConfig as Record<string, unknown>)
      : null;
  const translationEvaluationEnabled =
    !!activeConfigData &&
    isTranslationEvaluationEnabled(merged?.translation_evaluation);
  const wordHighlightingEnabled =
    speechConfigRecord?.word_highlighting === true;
  // Without an OpenAI key (Whisper) the toggle is shown off and disabled.
  const wordHighlightingUnavailable = useWordHighlightingUnavailable();
  const effectiveWordHighlighting =
    wordHighlightingEnabled && !wordHighlightingUnavailable;
  const configExcludedTextIds = useMemo(
    () =>
      Array.isArray(speechConfigRecord?.excluded_text_ids)
        ? (speechConfigRecord.excluded_text_ids as string[])
        : [],
    [speechConfigRecord],
  );
  const [pendingExcludedTextIds, setPendingExcludedTextIds] = useState<
    string[] | null
  >(null);
  const pendingExcludedTextIdsRef = useRef<string[] | null>(null);
  const configUpdateQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const effectiveExcludedTextIds =
    pendingExcludedTextIds ?? configExcludedTextIds;
  // Effective read-aloud exclusions (merged config) — category-level from the
  // speech settings plus individually muted entry ids.
  const ttsExclusionConfig = useMemo(
    () => ({
      excluded_categories: Array.isArray(
        speechConfigRecord?.excluded_categories,
      )
        ? (speechConfigRecord.excluded_categories as string[])
        : undefined,
      excluded_text_ids: effectiveExcludedTextIds,
    }),
    [effectiveExcludedTextIds, speechConfigRecord],
  );
  const excludedTextIdSet = useMemo(
    () => new Set(ttsExclusionConfig.excluded_text_ids ?? []),
    [ttsExclusionConfig],
  );
  const outputLanguages = Array.from(
    new Set(
      ((merged?.output_languages as string[] | undefined) ?? []).map((code) =>
        normalizeLocale(code),
      ),
    ),
  );
  const bookLanguage =
    book?.languageCode ?? book?.metadata?.language_code ?? null;
  const configuredEditingLanguage = merged?.editing_language as
    string | undefined;

  const hasBookSpeechProvider = !!activeConfigData && bookSpeechProviders(merged, bookLanguage)
    .some(provider => {
      const modelId = `${provider}:default`;
      return isAvailable("tts", modelId);
    });
  const canRunStage = isSpeechStage ? hasBookSpeechProvider : hasStructuredTextProvider;
  const handleRun = useCallback(() => {
    if (!canRunStage || isRunning || speechDraftsRef.current.size > 0) return;
    queueRun({
      fromStage: isSpeechStage ? "speech" : "translate",
      toStage: stageSlug as "translate" | "speech",
      apiKey,
    });
  }, [canRunStage, isRunning, apiKey, queueRun, stageSlug, isSpeechStage]);

  const hasExplicitOutputLanguages = outputLanguages.length > 0;

  const [selectedLang, setSelectedLang] = useState<string | null>(null);
  const [selectedVoiceSlot, setSelectedVoiceSlot] = useState<VoiceSlot>("primary");
  const [categoryFilter, setCategoryFilter] = useState<CatalogCategory>("all");
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>("all");
  const [appliedSuggestionEntryIds, setAppliedSuggestionEntryIds] = useState<
    Set<string>
  >(() => new Set());
  // When active, the entry list is narrowed to speakable items that have no
  // audio yet (toggled from the "N missing" pill in the header).
  const [showMissingOnly, setShowMissingOnly] = useState(false);
  const [lightbox, setLightbox] = useState<{
    src: string;
    caption?: string;
  } | null>(null);

  // Map of `${sourceImageId}::${language}` → translated image id, used to
  // render the localized variant alongside captions in the translation view.
  const { data: translatedImagesData } = useQuery({
    queryKey: ["books", bookLabel, "translated-images"],
    queryFn: () => api.listTranslatedImages(bookLabel),
    enabled: !!bookLabel,
  });
  const translatedImageMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of translatedImagesData?.images ?? []) {
      map.set(
        `${row.sourceImageId}::${normalizeLocale(row.language)}`,
        row.imageId,
      );
    }
    return map;
  }, [translatedImagesData]);

  // Default to first output language when available
  useEffect(() => {
    if (
      hasExplicitOutputLanguages &&
      outputLanguages.length > 0 &&
      !selectedLang
    ) {
      setSelectedLang(outputLanguages[0]);
    }
  }, [outputLanguages.length, hasExplicitOutputLanguages]);

  const easyReadEntries = useMemo(() => {
    const byId = new Map<string, { id: string; text: string; locations: Array<{ pageId: string; sectionId: string }> }>();
    // The API resolves one authoritative value for a shared identity. Preserve
    // every location without duplicating language/audio rows and counts.
    for (const block of easyReadData?.blocks ?? []) for (const entry of block.entries) {
      const value = byId.get(entry.easyReadId) ?? { id: entry.easyReadId, text: entry.text, locations: [] };
      if (!value.locations.some((location) => location.pageId === block.pageId && location.sectionId === block.sectionId)) value.locations.push({ pageId: block.pageId, sectionId: block.sectionId });
      byId.set(entry.easyReadId, value);
    }
    return [...byId.values()];
  }, [easyReadData]);
  // The artifact is the source of truth for authored element audio. A legacy
  // image id ending in _audio is a normal caption and must stay in this view.
  const authoredElementAudioIds = useMemo(
    () =>
      new Set(
        (catalog?.entries ?? [])
          .filter((entry) =>
            entry.locations?.some((location) => location.role === "element-audio"),
          )
          .map((entry) => entry.id),
      ),
    [catalog?.entries],
  );
  const entries = useMemo(() => {
    const base = (catalog?.entries ?? []).filter(
      (entry) => !isElementAudioCatalogEntry(entry.id, authoredElementAudioIds),
    );
    if (easyReadEntries.length === 0) return base;
    const easyReadIds = new Set(easyReadEntries.map((entry) => entry.id));
    return [
      ...base.filter((entry) => !easyReadIds.has(entry.id)),
      ...easyReadEntries.filter((entry) => !isElementAudioCatalogEntry(entry.id, authoredElementAudioIds)),
    ];
  }, [catalog?.entries, easyReadEntries, authoredElementAudioIds]);
  const sourceEntriesById = useMemo(
    () => new Map([...entries].reverse().map((entry) => [entry.id, entry.text])),
    [entries],
  );

  // Bare-numeric entries (page numbers) still set to be read aloud. Surfaced as
  // an opt-in banner on the Speech stage: page numbers otherwise get spoken by
  // TTS, which sounds wrong. Detection is intentionally simple (the user
  // confirms before muting) — 1–3 digits covers page numbers, including the
  // doubled forms ("66"/"88") some PDFs emit for shadowed single digits.
  const [pageNumbersDismissed, setPageNumbersDismissed] = useState(false);
  const pageNumberEntries = useMemo(() => {
    if (!isSpeechStage) return [] as { id: string; text: string }[];
    return entries.filter((e) => {
      const text = (e.text ?? "").trim();
      return (
        /^\d{1,3}$/.test(text) &&
        !isAnswerEntry(e.id) &&
        !excludedTextIdSet.has(e.id)
      );
    });
  }, [entries, isSpeechStage, excludedTextIdSet]);
  const pageNumberPreview = useMemo(() => {
    const uniq = Array.from(
      new Set(pageNumberEntries.map((e) => e.text.trim())),
    ).sort((a, b) => Number(a) - Number(b));
    const shown = uniq.slice(0, 8).join(", ");
    return uniq.length > 8 ? `${shown}…` : shown;
  }, [pageNumberEntries]);
  const pageFilteredEntries = selectedPageId
    ? entries.filter((entry) => entryBelongsToPage(entry, selectedPageId))
    : entries;
  const categoryFilteredEntries =
    categoryFilter === "all"
      ? pageFilteredEntries
      : pageFilteredEntries.filter(
          (e) => getEntryCategory(e.id, authoredElementAudioIds) === categoryFilter,
        );

  // When no output languages are configured, we're always viewing the source language.
  // When explicit output languages exist, check if the selected one matches the editing language.
  const {
    editingLanguage,
    isSourceLang: isSelectedSourceLang,
    isSourceLanguagePending,
  } = resolveTranslationLanguageState({
    selectedLang,
    configuredEditingLanguage,
    bookLanguage,
    isBookLoading,
  });
  const isSourceLang = !hasExplicitOutputLanguages || isSelectedSourceLang;
  const audioLang =
    selectedLang ??
    (hasExplicitOutputLanguages
      ? (outputLanguages[0] ?? editingLanguage)
      : editingLanguage);
  const currentLanguageUsesGemini =
    !!audioLang &&
    languageUsesSpeechProvider(audioLang, "gemini", speechConfig);
  // Job invalidation must not hide retained content or an unsaved draft.
  const hasSavedOutputs = outputCatalog?.outputs.some((output) =>
    (isSpeechStage ? ["audio", "timestamps"] : ["translation", "image-translation"]).includes(output.identity.kind) && (output.usable || output.protected)) ?? false;
  const showRunCard = !(stageDone || isRunning || hasSavedOutputs || isSpeechStage && hasStageError);
  const ttsProgress =
    isSpeechStage && isRunning ? stepProgress("tts") : undefined;

  const toggleWordHighlighting = useCallback(() => {
    const currentConfig = { ...(bookConfigData?.config ?? {}) } as Record<
      string,
      unknown
    >;
    const existingSpeech =
      currentConfig.speech && typeof currentConfig.speech === "object"
        ? { ...(currentConfig.speech as Record<string, unknown>) }
        : {};
    currentConfig.speech = {
      ...existingSpeech,
      word_highlighting: !wordHighlightingEnabled,
    };
    updateConfig.mutate({ label: bookLabel, config: currentConfig });
  }, [
    bookConfigData?.config,
    bookLabel,
    updateConfig,
    wordHighlightingEnabled,
  ]);

  // Shared writer for the read-aloud exclusion list: applies `mutate` to the
  // current effective set, persists it, and mirrors the pending state so the UI
  // updates optimistically. Writes are serialized through configUpdateQueueRef
  // so rapid edits don't race. Mutating against the effective (merged) set means
  // the write matches what the user currently sees.
  const updateExcludedTextIds = useCallback(
    (mutate: (set: Set<string>) => void) => {
      const currentConfig = { ...(bookConfigData?.config ?? {}) } as Record<
        string,
        unknown
      >;
      const existingSpeech =
        currentConfig.speech && typeof currentConfig.speech === "object"
          ? { ...(currentConfig.speech as Record<string, unknown>) }
          : {};
      const next = new Set(
        pendingExcludedTextIdsRef.current ?? effectiveExcludedTextIds,
      );
      mutate(next);
      const nextIds = Array.from(next);
      pendingExcludedTextIdsRef.current = nextIds;
      setPendingExcludedTextIds(nextIds);
      currentConfig.speech = {
        ...existingSpeech,
        // Empty array is intentional: it overrides any project-level excluded ids.
        excluded_text_ids: nextIds,
      };
      configUpdateQueueRef.current = configUpdateQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          const updated = await updateConfig.mutateAsync({
            label: bookLabel,
            config: currentConfig,
          });
          await queryClient.invalidateQueries({
            queryKey: ["debug", "config", bookLabel],
          });
          return updated;
        })
        .finally(() => {
          if (pendingExcludedTextIdsRef.current === nextIds) {
            pendingExcludedTextIdsRef.current = null;
            setPendingExcludedTextIds(null);
          }
        });
      void configUpdateQueueRef.current.catch(() => undefined);
    },
    [
      bookConfigData?.config,
      bookLabel,
      effectiveExcludedTextIds,
      queryClient,
      updateConfig,
    ],
  );

  const toggleEntryMuted = useCallback(
    (textId: string) => {
      updateExcludedTextIds((set) => {
        if (set.has(textId)) set.delete(textId);
        else set.add(textId);
      });
    },
    [updateExcludedTextIds],
  );

  const muteEntries = useCallback(
    (textIds: string[]) => {
      if (textIds.length === 0) return;
      updateExcludedTextIds((set) => {
        for (const id of textIds) set.add(id);
      });
    },
    [updateExcludedTextIds],
  );

  // Fetch word timestamps for the active language on the speech page
  const { data: timestampData } = useQuery({
    queryKey: ["books", bookLabel, "tts-timestamps", audioLang],
    queryFn: () => api.getWordTimestamps(bookLabel, audioLang!),
    enabled: isSpeechStage && !!bookLabel && !!audioLang,
  });
  const timestampMap = timestampData?.entries ?? {};
  const selectedTimestampMap = useMemo(() => {
    const map: typeof timestampMap = {};
    for (const entry of Object.values(timestampMap)) {
      const slot = entry.voiceSlot ?? "primary";
      if (slot === selectedVoiceSlot) map[entry.textId] = entry;
    }
    return map;
  }, [selectedVoiceSlot, timestampMap]);

  const { restoring, restoringRef, onRestoringChange } = useVersionRestoreBusy(JSON.stringify([bookLabel, selectedLang]))
  // Pending state for edits (keyed by language)
  const pendingEntriesRef = useRef<TextCatalogEntry[] | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const pendingVersions = useRef({ itemId: "", baseVersion: 0, sourceVersion: 0, sourceSignature: "" });
  const [generateErrorById, setGenerateErrorById] = useState<
    Record<string, string>
  >({});
  const [uploadErrorById, setUploadErrorById] = useState<
    Record<string, string>
  >({});

  // Keep the logical editor scope stable when a canonical locale supersedes
  // its legacy alias. The draft's physical target and guards travel together.
  const editState = translationEditState(catalog, selectedLang);
  const translationItemId = editState?.itemId ?? selectedLang;
  const translationScope = useMemo(() => ({ bookLabel, selectedLang }), [bookLabel, selectedLang]);
  const translationScopeRef = useRef(translationScope);
  translationScopeRef.current = translationScope;
  const translatedEntries = isSourceLang ? entries : (editState?.entries ?? []);
  const translationVersion = isSourceLang ? (catalog?.version ?? null) : (editState?.baseVersion ?? null);

  const recoveredVersions = useRef(pendingVersions.current);
  const draft = useGuardedDraft<TextCatalogEntry[]>(translatedEntries, translationVersion, async () => {
    const latest = await api.getTextCatalog(bookLabel);
    const recovered = translationEditState(latest, selectedLang);
    if (!recovered) throw new Error(t`Saved content is unavailable; your draft is retained`);
    // Review guards come from the shared output catalog, not translation text.
    // Cancel even a cold pre-conflict read before exposing recovered content.
    const outputsKey = ["books", bookLabel, "outputs"];
    await queryClient.cancelQueries({ queryKey: outputsKey });
    await queryClient.invalidateQueries({ queryKey: outputsKey }, { throwOnError: true });
    // A cancelled/paused refetch can resolve with reverted cached data. Its
    // invalidated state must not release the draft or enable stale review.
    if (queryClient.getQueryCache().findAll({ queryKey: outputsKey, type: "active" }).some(query =>
      query.state.isInvalidated || query.state.status !== "success" || query.state.fetchStatus !== "idle")) {
      throw new Error(t`Saved content is unavailable; your draft is retained`);
    }
    queryClient.setQueryData(["books", bookLabel, "text-catalog"], latest);
    const { entries: value, ...guards } = recovered;
    if (translationScopeRef.current === translationScope) recoveredVersions.current = guards;
    return { value, version: guards.baseVersion };
  }, rebaseTranslationDraft);
  const { pending: pendingEntries } = draft;
  const setPendingEntries = useCallback((next: TextCatalogEntry[] | null) => {
    if (restoringRef.current) return;
    pendingEntriesRef.current = next;
    draft.setPending(next);
  }, [draft.setPending]);
  pendingEntriesRef.current = pendingEntries;

  // Language changes are allowed only after the current draft/save is settled.
  useEffect(() => {
    setPendingEntries(null);
    setAppliedSuggestionEntryIds(new Set());
    savingRef.current = false;
    setSaving(false);
  }, [bookLabel, selectedLang]);

  // Effective translated entries (pending overrides fetched data)
  const effectiveEntries = pendingEntries ?? translatedEntries;
  const translatedMap = useMemo(
    () => new Map([...effectiveEntries].reverse().map((entry) => [entry.id, entry.text])),
    [effectiveEntries],
  );
  const savedTranslatedMap = useMemo(
    () => new Map([...translatedEntries].reverse().map((entry) => [entry.id, entry.text])),
    [translatedEntries],
  );
  const [speechDrafts, setSpeechDrafts] = useState<Set<string>>(() => new Set());
  const speechDraftsRef = useRef(speechDrafts);
  const onSpeechEditingChange = useCallback((id: string, language: string, editing: boolean) => {
    const key = JSON.stringify([id, language]);
    const previous = speechDraftsRef.current;
    if (previous.has(key) === editing) return;
    const next = new Set(previous);
    if (editing) next.add(key);
    else next.delete(key);
    speechDraftsRef.current = next;
    setSpeechDrafts(next);
  }, []);
  const timestampDraftIds = new Set([...speechDrafts].flatMap(key => {
    const [id] = JSON.parse(key) as [string, string];
    return id.startsWith("timings:") ? [id.slice(id.indexOf(":", 8) + 1)] : [];
  }));
  const hasTimestampDraft = timestampDraftIds.size > 0;
  const hasOutputDraft = !!pendingEntries || speechDrafts.size > 0 || saving || restoring;

  const speechCatalogFor = useCallback(
    (language: string | null | undefined) => {
      if (!language) return undefined;
      const normalized = normalizeLocale(language);
      return (
        catalog?.speechTexts?.[normalized] ??
        catalog?.speechTexts?.[normalized.replace("-", "_")]
      );
    },
    [catalog?.speechTexts],
  );
  const selectedSpeechMap = useMemo(
    () =>
      new Map(
        (speechCatalogFor(audioLang)?.entries ?? [])
          .filter((entry) => !isElementAudioCatalogEntry(entry.id, authoredElementAudioIds))
          .map((entry) => [entry.id, entry]),
      ),
    [audioLang, speechCatalogFor],
  );
  const sourceSpeechMap = useMemo(
    () =>
      new Map(
        (speechCatalogFor(editingLanguage)?.entries ?? [])
          .filter((entry) => !isElementAudioCatalogEntry(entry.id, authoredElementAudioIds))
          .map((entry) => [entry.id, entry]),
      ),
    [editingLanguage, speechCatalogFor],
  );
  const speechCatalogVersion = speechCatalogFor(audioLang)?.version ?? null;

  const {
    label: pendingLabel,
    labelKey: pendingLabelKey,
    hasChanges: dirty,
  } = usePendingChanges({
    prev: visibleTranslations(translatedEntries),
    next: pendingEntries && visibleTranslations(pendingEntries),
    keyOf: (e) => e.id,
    isEqual: (a, b) => a.text === b.text,
    noun: "translation",
  });

  // Recovery or a refetch can converge with the saved text without a keystroke.
  // Release only a settled, conflict-free projection; an in-flight Save/restore
  // still owns its acknowledgement and any successor edits.
  useEffect(() => {
    if (pendingEntries && pendingEntriesRef.current === pendingEntries && !dirty
      && !saving && !restoring && !savingRef.current && !restoringRef.current && !draft.conflict) {
      setPendingEntries(null);
    }
  }, [pendingEntries, dirty, saving, restoring, draft.conflict, setPendingEntries]);

  const languageSwitchBlocked = dirty || speechDrafts.size > 0 || saving || restoring;
  const languageSwitchReason = dirty || speechDrafts.size > 0
    ? t`Save or discard your edits first`
    : t`Please wait for the current operation to finish`;
  const selectLanguage = (language: string) => {
    // Read the synchronous draft as well as disabling the pills. Reverting all
    // text to the saved value must allow switching without an unavailable Save.
    const pending = pendingEntriesRef.current;
    const diff = pending && diffById(visibleTranslations(translatedEntries), visibleTranslations(pending), entry => entry.id, (a, b) => a.text === b.text);
    if (diff && (diff.added.length || diff.removed.length || diff.changed.length) || savingRef.current || restoringRef.current || speechDraftsRef.current.size > 0) return;
    setSelectedLang(language);
  };

  const [saveError, setSaveError] = useState<string | null>(null);
  const saveTranslation = useCallback(async (forNavigation = false) => {
    if (savingRef.current || restoringRef.current) {
      if (forNavigation) {
        const message = t`A save is still in progress. Wait for it to finish before leaving.`;
        setSaveError(message);
        throw new Error(message);
      }
      return;
    }
    if (draft.conflict) throw new Error(t`Resolve conflicting edits before saving`);
    const submitted = pendingEntriesRef.current;
    if (!submitted || !translationItemId) return;
    const submittedVersions = pendingVersions.current;
    const submittedScope = translationScope;
    let acknowledgedVersions: typeof submittedVersions | null = null;
    savingRef.current = true;
    setSaving(true);
    setSaveError(null);
    try {
    const minDelay = new Promise((r) => setTimeout(r, 400));
    const { itemId, ...guards } = submittedVersions;
    const result = await api.updateTranslation(bookLabel, itemId, {
      entries: submitted,
      ...guards,
    });
    if (translationScopeRef.current === submittedScope && pendingVersions.current === submittedVersions) {
      pendingVersions.current = { ...submittedVersions, baseVersion: result.version };
      acknowledgedVersions = pendingVersions.current;
      const pending = pendingEntriesRef.current;
      if (pending) {
        // Only our successful transaction may advance this draft's base. The
        // server can collapse an intentionally edited legacy duplicate group;
        // reapply successor edits to that exact saved shape, before refetch.
        const reconciled = rebaseTranslationDraft(submitted, pending, result.entries).value;
        setPendingEntries(reconciled);
      }
      draft.acknowledge(result.entries, result.version);
    }
    await queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "outputs"] });
    await queryClient.invalidateQueries({
      queryKey: ["books", bookLabel, "text-catalog"],
    });
    await queryClient.invalidateQueries({
      queryKey: ["evaluations", "translations", bookLabel],
    });
    // Audio was generated from the previous text, so it no longer matches.
    await queryClient.invalidateQueries({
      queryKey: ["books", bookLabel, "tts"],
    });
    await queryClient.invalidateQueries({
      queryKey: ["books", bookLabel, "step-status"],
    });
    await minDelay;
    if (translationScopeRef.current === submittedScope) {
      const pending = pendingEntriesRef.current;
      if (pending && pendingVersions.current === acknowledgedVersions) {
        // Typing and then reverting a successor is also clean. Compare to our
        // receipt, never to a refetch or a discarded/recreated draft's guards.
        const remaining = diffById(visibleTranslations(result.entries), visibleTranslations(pending), entry => entry.id, (a, b) => a.text === b.text);
        if (!remaining.added.length && !remaining.removed.length && !remaining.changed.length) setPendingEntries(null);
      }
      setSaveError(null);
      setAppliedSuggestionEntryIds(new Set());
    }
    } catch (error) {
      if (translationScopeRef.current === submittedScope) setSaveError(error instanceof Error ? error.message : String(error));
      if (translationScopeRef.current === submittedScope) {
        await draft.handleError(error, undefined, () => {
          if (translationScopeRef.current === submittedScope) pendingVersions.current = recoveredVersions.current;
        });
      }
      if (forNavigation) throw error;
    }
    finally {
      if (translationScopeRef.current === submittedScope) {
        savingRef.current = false;
        setSaving(false);
      }
    }
    if (forNavigation && translationScopeRef.current === submittedScope && pendingEntriesRef.current) {
      const message = t`Newer edits are still unsaved. Save them before leaving.`;
      setSaveError(message);
      throw new Error(message);
    }
  }, [translationItemId, translationScope, bookLabel, queryClient, setPendingEntries, t, draft]);

  const saveRef = useRef(saveTranslation);
  saveRef.current = saveTranslation;

  const updateEntry = (entryId: string, newText: string) => {
    if (!pendingEntries) {
      if (!editState) {
        setSaveError(t`Saved content is unavailable; your draft is retained`);
        return;
      }
      const { entries: _entries, ...guards } = editState;
      pendingVersions.current = guards;
    }
    const base = pendingEntries ?? translatedEntries;
    // If no existing entry for this id, add one
    const exists = base.some((e) => e.id === entryId);
    const next = exists
      ? base.map((e) => (e.id === entryId ? { ...e, text: newText } : e))
      : [...base, { id: entryId, text: newText }];
    const remaining = diffById(visibleTranslations(translatedEntries), visibleTranslations(next), entry => entry.id, (a, b) => a.text === b.text);
    // A never-submitted edit reverted to the saved text must release its draft
    // projection too, so review/refetch can display newer persisted content.
    // In-flight saves own their successor acknowledgement; conflicts still need
    // an explicit recovery decision even when the visible text happens to match.
    const clean = !remaining.added.length && !remaining.removed.length && !remaining.changed.length;
    setPendingEntries(clean && !savingRef.current && !restoringRef.current && !draft.conflict ? null : next);
  };

  const applyReviewSuggestion = (entryId: string, suggestedText: string) => {
    updateEntry(entryId, suggestedText);
    setAppliedSuggestionEntryIds((current) => {
      const next = new Set(current);
      next.add(entryId);
      return next;
    });
  };

  const translationEvaluationKey = [
    "evaluations",
    "translations",
    bookLabel,
    selectedLang,
  ] as const;
  const reviewEntryIds = useMemo(
    () => categoryFilteredEntries.map((entry) => entry.id),
    [categoryFilteredEntries],
  );
  const translationEvaluation = useQuery({
    queryKey: translationEvaluationKey,
    queryFn: () => api.getTranslationEvaluation(bookLabel, selectedLang!),
    enabled:
      translationEvaluationEnabled &&
      !!bookLabel &&
      !!selectedLang &&
      !isSourceLang &&
      !isSpeechStage,
    retry: false,
  });
  const evaluationStatus = translationEvaluationEnabled
    ? (translationEvaluation.data ?? null)
    : null;
  const shouldAutoSurfaceReviewRef = useRef(false);
  const autoSurfaceAfterReviewVersionRef = useRef<number | null>(null);
  const hasTranslationEvaluationRunFailure =
    (evaluationStatus?.evaluation?.metadata?.failed_pages ?? 0) > 0;
  const evaluationItemsByEntryId = useMemo(() => {
    const map = new Map<string, TranslationEvaluationItem>();
    if (
      !evaluationStatus?.evaluation ||
      evaluationStatus.isStale ||
      hasTranslationEvaluationRunFailure
    )
      return map;
    const selectedIds = evaluationStatus.evaluation.metadata?.selected_entry_ids;
    const visibleIds = new Set(reviewEntryIds);
    const matchesVisibleScope = selectedIds
      ? selectedIds.some((entryId) => visibleIds.has(entryId))
      : true;
    if (!matchesVisibleScope) return map;
    for (const item of evaluationStatus.evaluation.items) {
      if (!visibleIds.has(item.entry_id)) continue;
      const currentSourceText = sourceEntriesById.get(item.entry_id);
      const currentTranslatedText = translatedMap.get(item.entry_id);
      if (item.source_text !== undefined && item.source_text !== currentSourceText)
        continue;
      if (
        item.translated_text !== undefined &&
        item.translated_text !== currentTranslatedText
      )
        continue;
      map.set(item.entry_id, item);
    }
    return map;
  }, [
    evaluationStatus,
    hasTranslationEvaluationRunFailure,
    reviewEntryIds,
    sourceEntriesById,
    translatedMap,
  ]);
  const hasReviewResults =
    translationEvaluationEnabled &&
    !isSourceLang &&
    !isSpeechStage &&
    !!evaluationStatus?.evaluation &&
    !evaluationStatus.isStale &&
    !hasTranslationEvaluationRunFailure &&
    evaluationItemsByEntryId.size > 0;
  const reviewItemsForCategory = useMemo(
    () =>
      categoryFilteredEntries
        .map((entry) => evaluationItemsByEntryId.get(entry.id))
        .filter((item): item is TranslationEvaluationItem => !!item),
    [categoryFilteredEntries, evaluationItemsByEntryId],
  );
  const reviewCounts = useMemo(() => {
    const acceptable = reviewItemsForCategory.filter(
      (item) => item.acceptable,
    ).length;
    const acceptedAnyway = reviewItemsForCategory.filter(
      (item) => item.accepted_anyway,
    ).length;
    const pendingSave = reviewItemsForCategory.filter(
      (item) =>
        !item.acceptable &&
        !item.accepted_anyway &&
        appliedSuggestionEntryIds.has(item.entry_id),
    ).length;
    const needsAttention = reviewItemsForCategory.filter(
      (item) =>
        !item.acceptable &&
        !item.accepted_anyway &&
        !appliedSuggestionEntryIds.has(item.entry_id),
    ).length;
    return {
      total: reviewItemsForCategory.length,
      acceptable,
      acceptedAnyway,
      pendingSave,
      needsAttention,
    };
  }, [appliedSuggestionEntryIds, reviewItemsForCategory]);
  const displayEntries = useMemo(() => {
    if (!hasReviewResults || reviewFilter === "all")
      return categoryFilteredEntries;
    return categoryFilteredEntries.filter((entry) => {
      const item = evaluationItemsByEntryId.get(entry.id);
      if (!item) return false;
      if (reviewFilter === "acceptable") return item.acceptable;
      if (reviewFilter === "accepted-anyway") return item.accepted_anyway;
      if (reviewFilter === "pending-save") {
        return (
          !item.acceptable &&
          !item.accepted_anyway &&
          appliedSuggestionEntryIds.has(entry.id)
        );
      }
      return (
        !item.acceptable &&
        !item.accepted_anyway &&
        !appliedSuggestionEntryIds.has(entry.id)
      );
    });
  }, [
    appliedSuggestionEntryIds,
    categoryFilteredEntries,
    evaluationItemsByEntryId,
    hasReviewResults,
    reviewFilter,
  ]);
  const activeEvaluationTask = useMemo(() => {
    if (!translationEvaluationEnabled) return null;
    return (
      [...tasks]
        .filter(
          (task) =>
            task.kind === "translation-evaluation" &&
            (task.status === "running" || task.status === "queued"),
        )
        .sort((left, right) => (right.startedAt ?? 0) - (left.startedAt ?? 0))[0] ??
      null
    );
  }, [tasks, translationEvaluationEnabled]);
  const runTranslationReview = useMutation({
    mutationFn: async () => {
      if (!translationEvaluationEnabled)
        throw new Error(
          i18n._(msg`Translation review is disabled for this book.`),
        );
      if (!selectedLang)
        throw new Error(i18n._(msg`Select a target language first.`));
      if (reviewEntryIds.length === 0)
        throw new Error(i18n._(msg`No visible translations to review.`));
      return api.runTranslationEvaluation(
        bookLabel,
        selectedLang,
        apiKey,
        {
          pageId: selectedPageId ?? undefined,
          entryIds: reviewEntryIds,
        },
        {
          anthropicApiKey: anthropicKey || undefined,
          googleApiKey: googleKey || undefined,
          customBaseUrl: customBaseUrl || undefined,
          customApiKey: customApiKey || undefined,
        },
      );
    },
    onSuccess: async (result) => {
      shouldAutoSurfaceReviewRef.current = true;
      autoSurfaceAfterReviewVersionRef.current =
        result.status === "current"
          ? null
          : (evaluationStatus?.evaluationVersion ?? null);
      await queryClient.invalidateQueries({
        queryKey: ["evaluations", "translations", bookLabel],
      });
      await queryClient.invalidateQueries({ queryKey: translationEvaluationKey });
    },
  });
  const acceptAnyway = useMutation({
    mutationFn: async (entryId: string) => {
      if (!selectedLang)
        throw new Error(i18n._(msg`Select a target language first.`));
      return api.acceptTranslationEvaluationItemAnyway(
        bookLabel,
        selectedLang,
        entryId,
      );
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ["evaluations", "translations", bookLabel],
      });
      await queryClient.invalidateQueries({ queryKey: translationEvaluationKey });
    },
  });
  const canReviewVisibleTranslations =
    translationEvaluationEnabled &&
    !isSourceLang &&
    !isSpeechStage &&
    !!selectedLang &&
    reviewEntryIds.length > 0 &&
    !runTranslationReview.isPending &&
    !isTaskRunning("translation-evaluation") &&
    !dirty;
  const runTranslationReviewMutate = runTranslationReview.mutate;
  const runTranslationReviewPending = runTranslationReview.isPending;

  // Build audio lookup — use selected language, or editing language when no output languages
  const audioMap = new Map<
    string,
    { fileName: string; voice: string; cacheKey?: string; storageLanguage?: string; timingEstimated?: boolean }
  >();
  if (ttsData && audioLang && ttsData.languages[audioLang]) {
    for (const e of ttsData.languages[audioLang].entries) {
      if ((e.voiceSlot ?? "primary") !== selectedVoiceSlot) continue;
      audioMap.set(e.textId, {
        storageLanguage: ttsData.languages[audioLang].storageLanguage,
        fileName: e.fileName,
        voice: e.voice,
        cacheKey: e.cacheKey,
        timingEstimated: e.alignment === "interpolated",
      });
    }
  }
  // Text ids the speech catalog lists more than once (SPEC-0018 AC-5).
  const repeatedSpeechIds = new Set(
    (audioLang && ttsData?.languages[audioLang]?.duplicateTextIds) || [],
  );
  // Per-item generation failures for the selected language (from the last run,
  // or streamed live while a run is in progress)
  const failedAudioMap = new Map<string, string>();
  // Texts the last run never sent: it stopped sending requests after the first
  // one returned no audio (SPEC-0018). They are counted and labelled apart from
  // the texts whose own request failed.
  const notAttemptedAudioIds = new Set<string>();
  if (ttsData && audioLang) {
    for (const f of ttsData.languages[audioLang]?.failed ?? []) {
      if ((f.voiceSlot ?? "primary") !== selectedVoiceSlot) continue;
      failedAudioMap.set(f.textId, f.error);
      if (f.notAttempted) notAttemptedAudioIds.add(f.textId);
    }
  }
  const notAttemptedAudioCount = notAttemptedAudioIds.size;
  const sentFailedAudioCount = failedAudioMap.size - notAttemptedAudioCount;
  // What the notice above the list says about those failures. The reason is
  // the first one a request actually returned: every unsent text repeats it.
  const failedAudioReason =
    [...failedAudioMap].find(([id]) => !notAttemptedAudioIds.has(id))?.[1] ??
    [...failedAudioMap.values()][0];
  const failedAudioKeptEarlier = [...failedAudioMap.keys()].some((id) => audioMap.has(id));
  // Per-item word-highlighting (timestamp) failures for the selected language.
  // These entries have audio but no per-word timings — commonly an empty slice
  // (e.g. a bare page number) in page-batched mode — so the user can prune them.
  const failedTimestampMap = new Map<string, string>();
  for (const f of timestampData?.failed ?? []) {
    if ((f.voiceSlot ?? "primary") !== selectedVoiceSlot) continue;
    failedTimestampMap.set(f.textId, f.error);
  }
  // Separate base-language audio map for the source column in translation view
  const baseAudioMap = new Map<
    string,
    { fileName: string; voice: string; cacheKey?: string; storageLanguage?: string }
  >();
  if (
    ttsData &&
    editingLanguage &&
    ttsData.languages[editingLanguage] &&
    audioLang !== editingLanguage
  ) {
    for (const e of ttsData.languages[editingLanguage].entries) {
      if ((e.voiceSlot ?? "primary") !== selectedVoiceSlot) continue;
      baseAudioMap.set(e.textId, {
        storageLanguage: ttsData.languages[editingLanguage].storageLanguage,
        fileName: e.fileName,
        voice: e.voice,
        cacheKey: e.cacheKey,
      });
    }
  }
  // Build per-language model/voice summary from TTS data
  const langTtsSummary = useMemo(() => {
    const map = new Map<
      string,
      { provider: string; model: string; voice: string; voiceLabel?: string }
    >();
    if (!ttsData) return map;
    for (const [lang, data] of Object.entries(ttsData.languages)) {
      // This row describes the language's own voice, so it must be the primary
      // one. Taking entries[0] is not enough: while a run is in flight the API
      // serves the live snapshot in completion order, which the stage runner's
      // persist-time sort never touches.
      const first = data.entries.find(
        (entry) => (entry.voiceSlot ?? "primary") === "primary",
      );
      if (first) {
        map.set(lang, {
          provider:
            first.provider ??
            resolveSpeechProviderForLanguage(lang, speechConfig),
          model: first.model,
          voice: first.voice,
          voiceLabel: first.voiceLabel,
        });
      }
    }
    return map;
  }, [speechConfig, ttsData]);

  const totalAudioFiles = ttsData
    ? Object.values(ttsData.languages).reduce(
        (sum, lang) => sum + lang.entries.length,
        0,
      )
    : 0;
  const activeLanguageTts = audioLang ? ttsData?.languages[audioLang] : undefined;
  const configuredPrimaryVoice = useMemo(() => {
    if (!audioLang || !voiceMappings) return undefined;
    const provider = resolveSpeechProviderForLanguage(audioLang, speechConfig);
    const providerMappings = voiceMappings[provider];
    if (!providerMappings) return undefined;
    const normalized = normalizeLocale(audioLang).toLowerCase();
    const base = normalized.split("-")[0];
    const mapping =
      providerMappings[normalized] ??
      providerMappings[base] ??
      providerMappings.default;
    return typeof mapping === "string" ? { voice: mapping } : mapping?.primary;
  }, [audioLang, speechConfig, voiceMappings]);
  const configuredSecondaryVoice = useMemo(() => {
    if (!audioLang) return undefined;
    const secondaryVoices = speechConfigRecord?.secondary_voices;
    if (!secondaryVoices || typeof secondaryVoices !== "object") return undefined;
    const normalizedLanguage = normalizeLocale(audioLang).toLowerCase();
    const match = Object.entries(
      secondaryVoices as Record<string, unknown>,
    ).find(
      ([language]) =>
        normalizeLocale(language).toLowerCase() === normalizedLanguage,
    );
    if (!match || !match[1] || typeof match[1] !== "object") return undefined;
    const profile = match[1] as Record<string, unknown>;
    if (
      typeof profile.provider !== "string" ||
      typeof profile.voice !== "string" ||
      !profile.voice.trim()
    ) {
      return undefined;
    }
    return {
      provider: profile.provider,
      voice: profile.voice,
      label: typeof profile.label === "string" ? profile.label : undefined,
    };
  }, [audioLang, speechConfigRecord]);
  const secondaryVoiceEntry = activeLanguageTts?.entries.find(
    (entry) => entry.voiceSlot === "secondary",
  );
  const primaryVoiceEntry = activeLanguageTts?.entries.find(
    (entry) => (entry.voiceSlot ?? "primary") === "primary",
  );
  const hasSecondaryVoice = !!configuredSecondaryVoice || !!secondaryVoiceEntry;
  useEffect(() => {
    if (!hasSecondaryVoice && selectedVoiceSlot === "secondary" && !hasTimestampDraft) {
      setSelectedVoiceSlot("primary");
    }
  }, [hasSecondaryVoice, selectedVoiceSlot, hasTimestampDraft]);
  // Muted entries neither need audio nor count as missing
  const speakableEntries = displayEntries.filter(
    (entry) => !getEntryTtsExclusion(entry.id, ttsExclusionConfig, authoredElementAudioIds).excluded,
  );
  const generatedAudioCount = speakableEntries.filter((entry) =>
    audioMap.has(entry.id),
  ).length;
  const missingAudioCount = Math.max(
    speakableEntries.length - generatedAudioCount,
    0,
  );
  // Speakable entries still without audio — the same set the "N missing" pill
  // counts. When the Missing filter is on, the list renders only these.
  const missingEntries = speakableEntries.filter(
    (entry) => !audioMap.has(entry.id),
  );
  const missingFilterActive =
    isSpeechStage && showMissingOnly && missingAudioCount > 0;
  const retainedTimingRows = useRef(new Map<string, TextCatalogEntry>());
  const filteredEntries = missingFilterActive ? missingEntries : displayEntries;
  // Keep an edited row recoverable if a refetch removes its source. Its
  // original receipt still guards the eventual save.
  for (const [id] of retainedTimingRows.current) {
    if (!timestampDraftIds.has(id)) retainedTimingRows.current.delete(id);
  }
  for (const entry of filteredEntries) {
    if (timestampDraftIds.has(entry.id)) retainedTimingRows.current.set(entry.id, entry);
  }
  const visibleEntries = [...filteredEntries, ...[...retainedTimingRows.current.values()]
    .filter(entry => !filteredEntries.some(current => current.id === entry.id))];

  // Once every missing item has been generated (or the language changes so the
  // pill disappears), drop back to the full list instead of leaving the user
  // staring at an empty filtered view.
  useEffect(() => {
    if (showMissingOnly && missingAudioCount === 0) setShowMissingOnly(false);
  }, [showMissingOnly, missingAudioCount]);

  // Track playback state for the currently-playing entry (only one plays at a time)
  const [playingEntryId, setPlayingEntryId] = useState<string | null>(null);
  const [playbackTime, setPlaybackTime] = useState(0);

  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: visibleEntries.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 60,
    overscan: 5,
    getItemKey: (index) => visibleEntries[index].id,
    rangeExtractor: (range) => [...new Set([...defaultRangeExtractor(range), ...visibleEntries.flatMap((entry, index) => timestampDraftIds.has(entry.id) ? [index] : [])])].sort((a, b) => a - b),
  });

  const showReviewFilter = useCallback(
    (filter: ReviewFilter, scrollToFirst = false) => {
      if (hasTimestampDraft) return;
      setReviewFilter(filter);
      if (scrollToFirst) {
        window.setTimeout(
          () => virtualizer.scrollToIndex(0, { align: "start" }),
          0,
        );
      }
    },
    [virtualizer, hasTimestampDraft],
  );

  // After a review finishes, jump straight to what needs attention.
  useEffect(() => {
    if (!shouldAutoSurfaceReviewRef.current || !hasReviewResults) return;
    const currentVersion = evaluationStatus?.evaluationVersion ?? null;
    const previousVersion = autoSurfaceAfterReviewVersionRef.current;
    if (previousVersion !== null && currentVersion === previousVersion) return;
    shouldAutoSurfaceReviewRef.current = false;
    autoSurfaceAfterReviewVersionRef.current = null;
    if (reviewCounts.needsAttention > 0) {
      showReviewFilter("needs-attention", true);
    } else {
      showReviewFilter("all");
    }
  }, [
    evaluationStatus?.evaluationVersion,
    hasReviewResults,
    reviewCounts.needsAttention,
    showReviewFilter,
  ]);

  const generateAudioMutation = useMutation({
    mutationFn: async (variables: { textId: string; language: string; voiceSlot: VoiceSlot }) => {
      if (!geminiTtsAvailable) {
        throw new Error(
          i18n._(msg`Gemini API key is required to generate audio.`),
        );
      }
      return api.generateGeminiTTSForItem(
        bookLabel,
        variables.textId,
        variables.language,
        variables.voiceSlot,
        {
          geminiApiKey: geminiKey,
          openaiApiKey: apiKey || undefined,
          azure:
            azureKey && azureRegion
              ? { key: azureKey, region: azureRegion }
              : undefined,
          elevenLabsApiKey: elevenLabsKey || undefined,
        },
      );
    },
    onMutate: (variables) => {
      setGenerateErrorById((prev) => {
        if (!(variables.textId in prev)) return prev;
        const next = { ...prev };
        delete next[variables.textId];
        return next;
      });
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "outputs"] }),
        queryClient.invalidateQueries({
          queryKey: ["books", bookLabel, "tts"],
        }),
        queryClient.invalidateQueries({
          queryKey: ["books", bookLabel, "step-status"],
        }),
      ]);
    },
    onError: (error, variables) => {
      setGenerateErrorById((prev) => ({
        ...prev,
        [variables.textId]:
          error instanceof Error ? error.message : String(error),
      }));
      queryClient.invalidateQueries({
        queryKey: ["books", bookLabel, "step-status"],
      });
    },
  });

  const handleGenerateAudio = useCallback(
    (textId: string) => {
      if (!audioLang || !currentLanguageUsesGemini) return;
      generateAudioMutation.mutate({ textId, language: audioLang, voiceSlot: selectedVoiceSlot });
    },
    [audioLang, currentLanguageUsesGemini, generateAudioMutation, selectedVoiceSlot],
  );

  const uploadAudioMutation = useMutation({
    mutationFn: async (variables: {
      textId: string;
      language: string;
      voiceSlot: VoiceSlot;
      file: File;
    }) => {
      const baseline = outputCatalog?.outputs.find((output) => output.identity.kind === "audio" && output.identity.id === variables.textId && output.identity.language === variables.language && output.identity.voiceSlot === variables.voiceSlot);
      if (!baseline) throw new Error(t`Refresh audio status before uploading a recording.`);
      return api.uploadTTSForItem(
        bookLabel,
        variables.textId,
        variables.language,
        variables.voiceSlot,
        variables.file,
        { identity: baseline.identity, signature: baseline.signature, contentHash: baseline.contentHash },
      );
    },
    onMutate: (variables) => {
      setUploadErrorById((prev) => {
        if (!(variables.textId in prev)) return prev;
        const next = { ...prev };
        delete next[variables.textId];
        return next;
      });
      setGenerateErrorById((prev) => {
        if (!(variables.textId in prev)) return prev;
        const next = { ...prev };
        delete next[variables.textId];
        return next;
      });
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "outputs"] }),
        queryClient.invalidateQueries({
          queryKey: ["books", bookLabel, "tts"],
        }),
        queryClient.invalidateQueries({
          queryKey: ["books", bookLabel, "tts-timestamps", audioLang],
        }),
        queryClient.invalidateQueries({
          queryKey: ["books", bookLabel, "step-status"],
        }),
      ]);
    },
    onError: (error, variables) => {
      setUploadErrorById((prev) => ({
        ...prev,
        [variables.textId]:
          error instanceof Error ? error.message : String(error),
      }));
    },
  });

  const handleUploadAudio = useCallback(
    (textId: string, file: File) => {
      if (!audioLang) return;
      uploadAudioMutation.mutate({ textId, language: audioLang, voiceSlot: selectedVoiceSlot, file });
    },
    [audioLang, selectedVoiceSlot, uploadAudioMutation],
  );

  const transcribeMutation = useMutation({
    mutationFn: async (variables: { textId: string; language: string; voiceSlot: VoiceSlot }) => {
      if (!hasTranscriber) throw new Error(t`Transcription provider is not configured`);
      return api.transcribeOne(
        bookLabel,
        variables.textId,
        variables.language,
        variables.voiceSlot,
        apiKey,
      );
    },
    onSuccess: async (_receipt, variables) => {
      await queryClient.invalidateQueries({
        queryKey: ["books", bookLabel, "tts-timestamps", variables.language],
      });
    },
  });

  const transcribeAllMutation = useMutation({
    mutationFn: async (language: string) => {
      if (!hasTranscriber) throw new Error(t`Transcription provider is not configured`);
      return api.transcribeAll(bookLabel, language, apiKey);
    },
  });

  const saveTimestampsMutation = useMutation({
    mutationFn: async (variables: {
      textId: string;
      language: string;
      voiceSlot: VoiceSlot;
      words: WordTimestamp[];
      duration: number;
      guard: WordTimestampEditGuard;
    }) => {
      return api.saveWordTimestamps(
        bookLabel,
        variables.language,
        variables.textId,
        {
          ...variables.guard,
          words: variables.words,
          duration: variables.duration,
          voiceSlot: variables.voiceSlot,
        },
      );
    },
    onSuccess: async (_receipt, variables) => {
      await queryClient.invalidateQueries({
        queryKey: ["books", bookLabel, "tts-timestamps", variables.language],
      });
    },
  });

  const handleSaveTimestamps = useCallback(
    async (textId: string, words: WordTimestamp[], duration: number, guard: WordTimestampEditGuard) => {
      if (!audioLang) throw new Error(t`Select a language before saving timings`);
      return saveTimestampsMutation.mutateAsync({
        textId,
        language: audioLang,
        voiceSlot: selectedVoiceSlot,
        words,
        duration,
        guard,
      });
    },
    [audioLang, saveTimestampsMutation, selectedVoiceSlot, t],
  );

  const handleTranscribe = useCallback(
    (textId: string) => {
      if (!audioLang || !apiKey) return;
      transcribeMutation.mutate({ textId, language: audioLang, voiceSlot: selectedVoiceSlot });
    },
    [audioLang, apiKey, selectedVoiceSlot, transcribeMutation],
  );

  // Resolve speech config summary for display.
  const speechSummary = useMemo(() => {
    const provider =
      (speechConfig && typeof speechConfig === "object"
        ? ((speechConfig as Record<string, unknown>).default_provider as string)
        : undefined) ?? "openai"
    const defaultVoice = DEFAULT_TTS_VOICE[provider] ?? DEFAULT_TTS_VOICE.openai
    const globalDefault =
      typeof merged?.default_speech_generation_model === "string"
        ? merged.default_speech_generation_model
        : undefined
    if (!speechConfig || typeof speechConfig !== "object") {
      return { provider, voice: defaultVoice, model: summarySpeechModel(provider, {}, globalDefault) };
    }
    const sc = speechConfig as Record<string, unknown>
    const voice = (sc.voice as string) ?? defaultVoice
    const model = summarySpeechModel(provider, sc as Parameters<typeof summarySpeechModel>[1], globalDefault)
    return { provider, voice, model }
  }, [merged?.default_speech_generation_model, speechConfig])

  const headerControls = catalog ? (
    <div className="flex items-center gap-1.5 ml-auto">
      {isSpeechStage && isRunning && (
        <span className="text-[10px] bg-white/20 rounded-full px-2 py-0.5 inline-flex items-center gap-1">
          <Loader2 className="w-2.5 h-2.5 animate-spin" />
          {ttsProgress?.totalPages
            ? t`Generating ${String(ttsProgress.page ?? 0)}/${String(ttsProgress.totalPages)}`
            : t`Preparing speech...`}
        </span>
      )}

      <span className="text-[10px] bg-white/20 rounded-full px-2 py-0.5">{t`${String(visibleEntries.length)} texts`}</span>
      {outputLanguages.length > 1 && (
        <span className="text-[10px] bg-white/20 rounded-full px-2 py-0.5">{t`${String(outputLanguages.length)} languages`}</span>
      )}
      {currentLanguageUsesGemini ? (
        <span className="text-[10px] bg-white/20 rounded-full px-2 py-0.5">
          {t`${String(generatedAudioCount)}/${String(speakableEntries.length)} audio`}
        </span>
      ) : (
        totalAudioFiles > 0 && (
          <span className="text-[10px] bg-white/20 rounded-full px-2 py-0.5">{t`${String(totalAudioFiles)} audio`}</span>
        )
      )}
      {currentLanguageUsesGemini && missingAudioCount > 0 && (
        <button
          type="button"
          disabled={hasTimestampDraft}
          onClick={() => { if (!hasTimestampDraft) setShowMissingOnly((v) => !v); }}
          aria-pressed={missingFilterActive}
          title={
            missingFilterActive
              ? t`Show all entries`
              : t`Show only entries missing audio`
          }
          className={cn(
            "text-[10px] rounded-full px-2 py-0.5 inline-flex items-center gap-1 transition-colors cursor-pointer",
            missingFilterActive
              ? "bg-amber-500 text-white hover:bg-amber-600"
              : "bg-amber-100 text-amber-900 hover:bg-amber-200",
          )}
        >
          {t`${missingAudioCount} missing`}
          {missingFilterActive && <X className="w-2.5 h-2.5" />}
        </button>
      )}
      {selectedLang &&
        translationVersion != null &&
        !isSourceLang &&
        !isSpeechStage && (
          <VersionPicker
            step="text-catalog-translation"
            itemId={translationItemId ?? selectedLang}
            currentVersion={translationVersion}
            saving={saving || restoring}
            dirty={dirty}
            bookLabel={bookLabel}
            pendingLabel={pendingLabel}
            pendingLabelKey={pendingLabelKey}
            onRestoringChange={onRestoringChange}
            onRestored={() => {
              setPendingEntries(null);
              setAppliedSuggestionEntryIds(new Set());
            }}
            onSave={() => saveRef.current()}
            onSaveStay={() => saveRef.current(true)}
            onDiscard={() => {
              setPendingEntries(null);
              setAppliedSuggestionEntryIds(new Set());
            }}
            diff={{
              items: (d) => (d as { entries?: TextCatalogEntry[] } | null)?.entries ?? [],
              keyOf: (it) => (it as TextCatalogEntry).id,
              diffText: (it) => (it as TextCatalogEntry).text ?? "",
              searchText: (it) => {
                const e = it as TextCatalogEntry;
                return `${e.id} ${sourceEntriesById.get(e.id) ?? ""} ${e.text ?? ""}`;
              },
              searchPlaceholder: t`Search original or translation…`,
              renderItem: (it, ctx) => {
                const e = it as TextCatalogEntry;
                const cat = getEntryCategory(e.id, authoredElementAudioIds);
                const catLabel =
                  cat === "captions"
                    ? t`Caption`
                    : cat === "answers"
                      ? t`Answer`
                      : cat === "glossary"
                        ? t`Glossary`
                        : cat === "easy-read"
                          ? t`Easy Read`
                          : t`Text`;
                const pageMatch = /^pg0*(\d+)/.exec(e.id);
                const pageRef = pageMatch ? t`p${pageMatch[1]}` : null;
                // Original (source-language) text for this entry — shown as
                // context so a translation change can be judged against it.
                const source = sourceEntriesById.get(e.id);
                return (
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="flex items-center gap-1.5 text-[9px] uppercase tracking-wide text-muted-foreground">
                      <span className="rounded bg-muted px-1 py-0.5 font-semibold" title={e.id}>
                        {catLabel}
                      </span>
                      {pageRef ? <span className="tabular-nums">{pageRef}</span> : null}
                    </span>
                    {source && source !== e.text ? (
                      <span className="line-clamp-2 text-[11px] text-muted-foreground">{source}</span>
                    ) : null}
                    {ctx?.diff ? (
                      <span className="text-foreground">{ctx.diff}</span>
                    ) : e.text ? (
                      <span className="text-foreground">{e.text}</span>
                    ) : null}
                  </span>
                );
              },
            }}
          />
        )}
      {audioLang && speechCatalogVersion != null && (
        <VersionPicker
          step="core-tts-catalog"
          itemId={normalizeLocale(audioLang)}
          currentVersion={speechCatalogVersion}
          saving={saving || restoring || speechDrafts.size > 0}
          dirty={false}
          bookLabel={bookLabel}
          onRestoringChange={onRestoringChange}
          onRestored={() => undefined}
          onDiscard={() => undefined}
          diff={{
            items: (data) =>
              (data as { entries?: CoreTtsCatalogEntry[] } | null)?.entries ?? [],
            keyOf: (item) => (item as CoreTtsCatalogEntry).id,
            diffText: (item) => {
              const speech = item as CoreTtsCatalogEntry;
              return speech.speechText ?? speech.failureReason ?? "";
            },
            searchText: (item) => {
              const speech = item as CoreTtsCatalogEntry;
              return `${speech.id} ${speech.displayText} ${speech.speechText ?? ""}`;
            },
            searchPlaceholder: t`Search display or speech text…`,
            renderItem: (item, context) => {
              const speech = item as CoreTtsCatalogEntry;
              return (
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="line-clamp-1 text-[11px] text-muted-foreground">
                    {speech.displayText}
                  </span>
                  <span className={speech.status === "failed" ? "text-red-700" : "text-foreground"}>
                    {context?.diff ?? speech.speechText ?? speech.failureReason}
                  </span>
                </span>
              );
            },
          }}
        />
      )}
      {translationEvaluationEnabled &&
        selectedLang &&
        !isSourceLang &&
        !isSpeechStage && (
          <button
            type="button"
            onClick={() => runTranslationReviewMutate()}
            disabled={!canReviewVisibleTranslations}
            title={
              dirty
                ? t`Save changes before reviewing`
                : t`Review visible translations`
            }
            className="inline-flex h-6 items-center gap-1 rounded bg-white/20 px-2 text-[10px] font-medium text-white transition-colors hover:bg-white/30 disabled:cursor-default disabled:opacity-40"
          >
            {runTranslationReviewPending || activeEvaluationTask ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : hasReviewResults &&
              reviewCounts.needsAttention === 0 &&
              reviewCounts.pendingSave === 0 ? (
              <Check className="h-3 w-3" />
            ) : (
              <WandSparkles className="h-3 w-3" />
            )}
            {runTranslationReviewPending || activeEvaluationTask
              ? t`Reviewing...`
              : hasReviewResults && reviewCounts.needsAttention > 0
                ? t`${reviewCounts.needsAttention} issue/issues`
                : hasReviewResults && reviewCounts.pendingSave > 0
                  ? t`${reviewCounts.pendingSave} pending save`
                  : hasReviewResults
                    ? t`Reviewed`
                    : t`Review`}
          </button>
        )}
      <div className="w-px h-4 bg-white/20" />
      <button
        type="button"
        onClick={handleRun}
        disabled={!canRunStage || isRunning}
        title={isSpeechStage ? t`Re-run speech` : t`Re-run translation`}
        className="text-white/60 hover:text-white transition-colors disabled:opacity-30 cursor-pointer disabled:cursor-default"
      >
        <RotateCcw className="w-3.5 h-3.5" />
      </button>
      {isSpeechStage && (
        <>
          <button
            type="button"
            onClick={() => {
              if (!audioLang) return;
              const langDisplay = displayLang(audioLang);
              if (
                !window.confirm(
                  t`Are you sure you want to generate word-level timestamps for ${langDisplay}?`,
                )
              )
                return;
              transcribeAllMutation.mutate(audioLang);
            }}
            disabled={
              !hasTranscriber || hasTimestampDraft ||
              totalAudioFiles === 0 ||
              isRunning ||
              transcribeAllMutation.isPending ||
              isTaskRunning("transcribe-timestamps")
            }
            title={
              hasTranscriber
                ? t`Calculate word timestamps for all entries`
                : t`Transcription provider required`
            }
            className="text-white/60 hover:text-white transition-colors disabled:opacity-30 cursor-pointer disabled:cursor-default"
          >
            <Type className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (
                !window.confirm(
                  t`Are you sure you want to delete generated speech?`,
                )
              )
                return;
              handleDeleteTTS();
            }}
            disabled={totalAudioFiles === 0 || isRunning || hasTimestampDraft}
            title={t`Delete all speech`}
            className="text-white/60 hover:text-white transition-colors disabled:opacity-30 cursor-pointer disabled:cursor-default"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          {isRunning && (
            <button
              type="button"
              onClick={() => cancelRun()}
              disabled={isCancelling}
              title={isCancelling ? t`Cancelling…` : t`Cancel run`}
              aria-label={isCancelling ? t`Cancelling run` : t`Cancel run`}
              className="flex text-xs text-white/60 hover:text-white transition-colors disabled:opacity-30 cursor-pointer disabled:cursor-default"
            >
              {isCancelling ? (
                <Loader2 className="w-2.5 h-2.5 animate-spin" />
              ) : (
                <CircleStop className="w-3 h-3" />
              )}
            </button>
          )}
        </>
      )}
    </div>
  ) : null;

  if (!showRunCard && isLoading) {
    return (
      <LoadingState stageSlug="translate" label={t`Loading text catalog...`} />
    );
  }

  if ((showRunCard || !catalog || entries.length === 0) && !hasTimestampDraft) {
    return (
      <>
        {headerSlotEl &&
          headerControls &&
          createPortal(headerControls, headerSlotEl)}
        <div className="p-4">
          <StageRunCard
            stageSlug={stageSlug}
            isRunning={isRunning}
            completed={stageDone}
            onRun={handleRun}
            disabled={!canRunStage || isRunning}
          >
            {!isSpeechStage ? (
              <div className="space-y-3">
                <div>
                  <p className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider">{t`Book Language`}</p>
                  <p className="text-sm mt-0.5">
                    {bookLanguage ? (
                      <>
                        {displayLang(bookLanguage)}{" "}
                        <span className="text-muted-foreground">
                          ({bookLanguage})
                        </span>
                      </>
                    ) : (
                      <span className="text-muted-foreground italic">{t`Not detected`}</span>
                    )}
                  </p>
                </div>
                {outputLanguages.length > 0 && (
                  <div>
                    <p className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider">{t`Output Languages`}</p>
                    <div className="flex flex-wrap gap-1.5 mt-1">
                      {outputLanguages.map((lang) => (
                        <span
                          key={lang}
                          className="inline-flex items-center text-xs bg-muted rounded-md px-2 py-0.5"
                        >
                          {displayLang(lang)}{" "}
                          <span className="text-muted-foreground ml-1">
                            ({lang})
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                <Link
                  to="/books/$label/$step/settings"
                  params={{ label: bookLabel, step: "translate" }}
                  search={{ tab: "general" }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-pink-600 hover:text-pink-700 transition-colors"
                >
                  <Settings className="w-3 h-3" />
                  {t`Add Translations`}
                </Link>
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <p className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider">{t`Voice`}</p>
                  <p className="text-sm mt-0.5">
                    <span>{PROVIDER_LABELS[speechSummary.provider] ?? speechSummary.provider}</span>
                    {" · "}
                    {/* ElevenLabs voices are opaque IDs — resolve to a name
                        when the account's voice list is available. */}
                    {speechSummary.provider === "elevenlabs"
                      ? describeElevenLabsVoice(speechSummary.voice)
                      : speechSummary.voice}
                    {" · "}
                    <span className="text-muted-foreground">
                      {speechSummary.model}
                    </span>
                  </p>
                </div>
                <div className="space-y-2">
                  <div className="flex flex-row items-center justify-between rounded-lg border bg-background p-3">
                    <div className="space-y-0.5 pr-3">
                      <Label
                        htmlFor="word-highlight-landing"
                        className="text-sm font-medium cursor-pointer"
                      >
                        {t`Word-level highlighting`}
                      </Label>
                      <p className="text-xs text-muted-foreground">
                        {t`Highlights words in sync with the audio. Adds noticeable time to speech generation.`}
                      </p>
                    </div>
                    {(() => {
                      const toggle = (
                        <Switch
                          id="word-highlight-landing"
                          checked={effectiveWordHighlighting}
                          onCheckedChange={toggleWordHighlighting}
                          disabled={
                            updateConfig.isPending ||
                            isRunning ||
                            wordHighlightingUnavailable
                          }
                          className={
                            wordHighlightingUnavailable ? "pointer-events-none" : undefined
                          }
                        />
                      );
                      // A disabled switch gets no pointer events, so the
                      // focusable wrapper carries the "why" tooltip instead.
                      return wordHighlightingUnavailable ? (
                        <UnavailableHint
                          hint={t`Needs an OpenAI API key (OpenAI Whisper aligns words with the audio). Add one in Settings → AI providers to enable it. Meanwhile, regenerated audio is highlighted per sentence; word timings already calculated are kept for unchanged audio.`}
                        >
                          <span tabIndex={0} className="inline-flex rounded-full">
                            {toggle}
                          </span>
                        </UnavailableHint>
                      ) : (
                        toggle
                      );
                    })()}
                  </div>
                  <WordHighlightPreview enabled={effectiveWordHighlighting} />
                </div>
                <Link
                  to="/books/$label/$step/settings"
                  params={{ label: bookLabel, step: "speech" }}
                  search={{ tab: "general" }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 hover:text-rose-700 transition-colors"
                >
                  <Settings className="w-3 h-3" />
                  {t`Choose Provider`}
                </Link>
              </div>
            )}
          </StageRunCard>
        </div>
      </>
    );
  }

  const showAllButton = selectedPageId ? (
    <div className="flex justify-center pt-2 pb-4">
      <button
        type="button"
        onClick={() => onSelectPage?.(null)}
        className="text-xs font-medium text-pink-600 hover:text-pink-700 hover:underline transition-colors"
      >
        {t`Show all translations`}
      </button>
    </div>
  ) : null;

  // Language tabs + entries
  return (
    <EditorBusyBoundary busy={restoring}>
      {headerSlotEl &&
        headerControls &&
        createPortal(headerControls, headerSlotEl)}
      <div className="flex min-w-0 flex-col h-full">
        {/* Fixed header: alerts, language tabs, column headers */}
        <div className="shrink-0 px-4 pt-4 space-y-3">
          {isSpeechStage && hasStageError && runError && (
            <Alert variant="destructive" className="rounded-md">
              <AlertDescription className="text-xs whitespace-pre-wrap break-words">
                {runError}
              </AlertDescription>
            </Alert>
          )}

          {isSpeechStage && !isRunning && failedAudioMap.size > 0 && (
            <Alert variant="destructive" className="rounded-md" data-testid="speech-failures-notice">
              <AlertDescription className="text-xs space-y-1">
                {sentFailedAudioCount > 0 && (
                  <p className="font-medium">
                    {plural(sentFailedAudioCount, {
                      one: "Speech could not be generated for # text in the last run.",
                      other: "Speech could not be generated for # texts in the last run.",
                    })}
                  </p>
                )}
                {notAttemptedAudioCount > 0 && (
                  <p className="font-medium">
                    {plural(notAttemptedAudioCount, {
                      one: "# text was not attempted: no further request was sent after the first one returned no audio.",
                      other: "# texts were not attempted: no further request was sent after the first one returned no audio.",
                    })}
                  </p>
                )}
                <p className="whitespace-pre-wrap break-words">
                  {sentFailedAudioCount > 0
                    ? failedAudioReason
                    : failedAudioReason?.replace(/^Not attempted: an earlier Gemini request in this run returned no audio\. /, "")}
                </p>
                {failedAudioKeptEarlier && (
                  <p>{t`Texts that already had audio keep their earlier recording.`}</p>
                )}
              </AlertDescription>
            </Alert>
          )}

          {showMissingBanner && (
            <div className="flex items-center justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2">
              <div className="text-xs text-amber-900">
                {isSpeechStage
                  ? t`${missingForCurrentStage} speech outputs are missing. Re-run to generate the missing items.`
                  : t`${missingForCurrentStage} language outputs are missing. Re-run to fill the missing items.`}
              </div>
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-3 text-xs border-amber-300 bg-white text-amber-900 hover:bg-amber-100"
                onClick={handleRun}
                disabled={!canRunStage || isRunning}
              >
                <RotateCcw className="mr-1 h-3 w-3" />
                {isSpeechStage ? t`Re-run speech` : t`Re-run translation`}
              </Button>
            </div>
          )}

          {isSpeechStage &&
            !pageNumbersDismissed &&
            pageNumberEntries.length > 0 && (
              <div className="flex items-center justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2">
                <div className="text-xs text-amber-900">
                  {t`Page numbers detected — these will be read aloud: ${pageNumberPreview}. Mute them all from text-to-speech?`}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-3 text-xs border-amber-300 bg-white text-amber-900 hover:bg-amber-100"
                    onClick={() =>
                      muteEntries(pageNumberEntries.map((e) => e.id))
                    }
                    disabled={updateConfig.isPending || hasTimestampDraft}
                  >
                    <VolumeX className="mr-1 h-3 w-3" />
                    {t`Mute all from read-aloud`}
                  </Button>
                  <button
                    type="button"
                    onClick={() => setPageNumbersDismissed(true)}
                    title={t`Dismiss`}
                    aria-label={t`Dismiss`}
                    className="text-amber-700 hover:text-amber-900 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

          {/* Language filter pills — always shown, base language first */}
          {editingLanguage && (
            <div className="flex gap-1.5 items-center flex-wrap">
              {[
                editingLanguage,
                ...outputLanguages.filter((l) => l !== editingLanguage),
              ].map((lang) => {
                const isBase = lang === editingLanguage;
                const isActive = hasExplicitOutputLanguages
                  ? selectedLang === lang
                  : isBase;
                const ttsSummary = isSpeechStage
                  ? langTtsSummary.get(lang)
                  : undefined;
                return (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => selectLanguage(lang)}
                    disabled={!isActive && languageSwitchBlocked}
                    title={!isActive && languageSwitchBlocked ? languageSwitchReason : undefined}
                    className={cn(
                      "text-xs px-3 rounded-md font-medium transition-colors cursor-pointer text-left disabled:cursor-default disabled:opacity-50",
                      isSpeechStage && ttsSummary ? "h-auto py-1.5" : "h-7",
                      isActive
                        ? "bg-foreground text-background"
                        : "bg-muted text-muted-foreground hover:bg-accent",
                    )}
                  >
                    <span>
                      {displayLang(lang)}
                      <span
                        className={cn(
                          "ml-1 text-[10px]",
                          isActive ? "opacity-60" : "opacity-50",
                        )}
                      >
                        {isBase ? t`(base)` : `(${lang})`}
                      </span>
                    </span>
                    {isSpeechStage && ttsSummary && (
                      <span
                        className={cn(
                          "block text-[10px] leading-tight mt-0.5",
                          isActive ? "opacity-50" : "opacity-40",
                        )}
                      >
                        {ttsSummary.model} ·{" "}
                        {ttsSummary.voiceLabel ||
                          (ttsSummary.provider === "elevenlabs"
                            ? describeElevenLabsVoice(ttsSummary.voice)
                            : ttsSummary.voice)}
                      </span>
                    )}
                  </button>
                );
              })}
              {languageSwitchBlocked && (
                <span className="text-xs text-muted-foreground">{languageSwitchReason}</span>
              )}
              {!isSpeechStage && (
                <Link
                  to="/books/$label/$step/settings"
                  params={{ label: bookLabel, step: "translate" }}
                  search={{ tab: "general" }}
                  className="flex items-center justify-center w-7 h-7 rounded-md text-muted-foreground bg-muted hover:bg-accent hover:text-accent-foreground transition-colors"
                  title={t`Add language`}
                >
                  <Plus className="w-3.5 h-3.5" />
                </Link>
              )}
            </div>
          )}

          {isSpeechStage && hasSecondaryVoice && (
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-muted-foreground">{t`Narrator voice`}</span>
              <div className="inline-flex rounded-md bg-muted p-0.5">
                {([
                  {
                    slot: "primary" as const,
                    label:
                      primaryVoiceEntry?.voiceLabel ||
                      configuredPrimaryVoice?.label ||
                      ((
                        primaryVoiceEntry?.provider ??
                        (audioLang
                          ? resolveSpeechProviderForLanguage(audioLang, speechConfig)
                          : undefined)
                      ) === "elevenlabs"
                        ? describeElevenLabsVoice(
                            primaryVoiceEntry?.voice ||
                              configuredPrimaryVoice?.voice ||
                              "",
                          )
                        : undefined) ||
                      primaryVoiceEntry?.voice ||
                      configuredPrimaryVoice?.voice ||
                      t`Primary`,
                  },
                  {
                    slot: "secondary" as const,
                    label:
                      secondaryVoiceEntry?.voiceLabel ||
                      configuredSecondaryVoice?.label ||
                      ((
                        secondaryVoiceEntry?.provider ??
                        configuredSecondaryVoice?.provider
                      ) === "elevenlabs"
                        ? describeElevenLabsVoice(
                            secondaryVoiceEntry?.voice ||
                              configuredSecondaryVoice?.voice ||
                              "",
                          )
                        : undefined) ||
                      secondaryVoiceEntry?.voice ||
                      configuredSecondaryVoice?.voice ||
                      t`Secondary`,
                  },
                ]).map((option) => (
                  <Button
                    key={option.slot}
                    type="button"
                    size="sm"
                    variant={selectedVoiceSlot === option.slot ? "default" : "ghost"}
                    className="h-7 text-xs"
                    disabled={languageSwitchBlocked}
                    title={languageSwitchBlocked ? languageSwitchReason : undefined}
                    onClick={() => { if (!languageSwitchBlocked && speechDraftsRef.current.size === 0) setSelectedVoiceSlot(option.slot); }}
                  >
                    {option.label}
                  </Button>
                ))}
              </div>
            </div>
          )}

          {/* Category filter pills */}
          {pageFilteredEntries.length > 0 && (
            <div className="flex gap-1.5">
              {(
                [
                  ["all", t`All`],
                  ["text", t`Text`],
                  ["captions", t`Captions`],
                  ["answers", t`Answers`],
                  ["glossary", t`Glossary`],
                  ["easy-read", t`Easy Read`],
                ] as const
              ).map(([key, label]) => {
                const count =
                  key === "all"
                    ? pageFilteredEntries.length
                    : pageFilteredEntries.filter(
                        (e) => getEntryCategory(e.id, authoredElementAudioIds) === key,
                      ).length;
                if (key !== "all" && count === 0) return null;
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={hasTimestampDraft}
                    onClick={() => { if (!hasTimestampDraft) setCategoryFilter(key); }}
                    className={cn(
                      "text-xs h-7 px-3 rounded-md font-medium transition-colors cursor-pointer",
                      categoryFilter === key
                        ? "bg-foreground text-background"
                        : "bg-muted text-muted-foreground hover:bg-accent",
                    )}
                  >
                    {label}
                    <span
                      className={cn(
                        "ml-1 text-[10px] tabular-nums",
                        categoryFilter === key ? "opacity-60" : "opacity-50",
                      )}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Each banner is its own polite live region: the review runs
              asynchronously, so a screen-reader user would otherwise never hear
              the outcome. They are alternatives in practice, so at most one
              announces at a time. */}
          {!isSourceLang && !isSpeechStage && hasReviewResults && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-950"
            >
                <div className="flex flex-wrap items-center gap-2">
                  <Check className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                  <span className="font-medium text-emerald-900">
                    {reviewCounts.needsAttention > 0
                      ? reviewCounts.pendingSave > 0
                        ? t`Review complete: ${reviewCounts.acceptable} acceptable, ${reviewCounts.needsAttention} need attention, ${reviewCounts.pendingSave} pending save.`
                        : t`Review complete: ${reviewCounts.acceptable} acceptable, ${reviewCounts.needsAttention} need attention.`
                      : reviewCounts.pendingSave > 0
                        ? t`Review complete: ${reviewCounts.acceptable} acceptable, ${reviewCounts.pendingSave} pending save.`
                        : t`Review complete: all ${reviewCounts.total} reviewed translations are acceptable.`}
                  </span>
                  {reviewCounts.pendingSave > 0 && (
                    <span className="rounded bg-white/70 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800 ring-1 ring-emerald-200">
                      {t`${reviewCounts.pendingSave} pending save`}
                    </span>
                  )}
                  {reviewCounts.acceptedAnyway > 0 && (
                    <span className="rounded bg-white/70 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800 ring-1 ring-emerald-200">
                      {t`${reviewCounts.acceptedAnyway} accepted anyway`}
                    </span>
                  )}
                  <div className="ml-auto flex flex-wrap items-center gap-1">
                    {(
                      [
                        ["all", t`All`, reviewCounts.total],
                        [
                          "needs-attention",
                          t`Needs attention`,
                          reviewCounts.needsAttention,
                        ],
                        [
                          "pending-save",
                          t`Pending save`,
                          reviewCounts.pendingSave,
                        ],
                        ["acceptable", t`Acceptable`, reviewCounts.acceptable],
                        [
                          "accepted-anyway",
                          t`Accepted anyway`,
                          reviewCounts.acceptedAnyway,
                        ],
                      ] as const
                    ).map(([filter, label, count]) => {
                      if (filter !== "all" && count === 0) return null;
                      return (
                        <button
                          key={filter}
                          type="button"
                          onClick={() => showReviewFilter(filter)}
                          aria-pressed={reviewFilter === filter}
                          className={cn(
                            "h-6 rounded px-2 text-[11px] font-medium transition-colors",
                            reviewFilter === filter
                              ? "bg-emerald-700 text-white"
                              : "bg-white/80 text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-100",
                          )}
                        >
                          {label}
                          <span className="ml-1 opacity-70 tabular-nums">
                            {count}
                          </span>
                        </button>
                      );
                    })}
                    {reviewCounts.needsAttention > 0 && (
                      <button
                        type="button"
                        onClick={() => showReviewFilter("needs-attention", true)}
                        className="h-6 rounded bg-orange-100 px-2 text-[11px] font-medium text-orange-800 ring-1 ring-orange-200 hover:bg-orange-200"
                      >
                        {t`Next issue`}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

          {!isSourceLang && !isSpeechStage && activeEvaluationTask && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center gap-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-800"
            >
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>
                  {activeEvaluationTask.progressMessage ??
                    t`Translation review is running.`}
                </span>
                {typeof activeEvaluationTask.progressPercent === "number" && (
                  <span className="ml-auto tabular-nums">
                    {Math.round(activeEvaluationTask.progressPercent)}%
                  </span>
                )}
              </div>
            )}

          <DraftConflict error={draft.error ?? saveError} paths={draft.conflict?.paths} onResolve={draft.resolve} />
          {!isSourceLang && !isSpeechStage && evaluationStatus?.isStale && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
            >
              {t`The saved translation review is stale. Run Review again for the visible translations.`}
            </div>
          )}

          {!isSourceLang &&
            !isSpeechStage &&
            hasTranslationEvaluationRunFailure && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
              >
                {t`The last translation review failed before producing reliable item-level results. Run Review again for the visible translations.`}
              </div>
            )}

          {translationEvaluationEnabled &&
            !isSourceLang &&
            !isSpeechStage &&
            runTranslationReview.error && (
              <Alert variant="destructive" className="rounded-md">
                <AlertDescription className="text-xs whitespace-pre-wrap break-words">
                  {runTranslationReview.error.message}
                </AlertDescription>
              </Alert>
            )}

          {translationEvaluationEnabled &&
            !isSourceLang &&
            !isSpeechStage &&
            acceptAnyway.error && (
              <Alert variant="destructive" className="rounded-md">
                <AlertDescription className="text-xs whitespace-pre-wrap break-words">
                  {acceptAnyway.error.message}
                </AlertDescription>
              </Alert>
            )}

          {!isSourceLang &&
            !isSourceLanguagePending &&
            visibleEntries.length > 0 && (
              <div className="grid grid-cols-2 gap-3 px-3 py-1.5">
                <span className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider">
                  {displayLang(editingLanguage)}
                </span>
                <span className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider">
                  {selectedLang ? displayLang(selectedLang) : selectedLang}
                </span>
              </div>
            )}
        </div>

        {/* Entries */}
        {isSourceLanguagePending ? (
          <LoadingState
            stageSlug="translate"
            label={t`Resolving source language...`}
          />
        ) : hasReviewResults &&
          visibleEntries.length === 0 &&
          categoryFilteredEntries.length > 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
            <div className="w-12 h-12 rounded-full bg-emerald-50 flex items-center justify-center mb-3">
              <Check className="w-6 h-6 text-emerald-400" />
            </div>
            <p className="text-sm font-medium">
              {reviewFilter === "needs-attention"
                ? t`No translations need attention.`
                : reviewFilter === "acceptable"
                  ? t`No acceptable review results for this view.`
                  : reviewFilter === "pending-save"
                    ? t`No suggestions are pending save in this view.`
                    : reviewFilter === "accepted-anyway"
                      ? t`No translations were accepted anyway in this view.`
                      : t`No review results for this view.`}
            </p>
          </div>
        ) : selectedPageId &&
          visibleEntries.length === 0 &&
          entries.length > 0 ? (
          <StageEmptyState
            icon={isSpeechStage ? AudioLines : Languages}
            color={isSpeechStage ? "rose" : "pink"}
            title={
              isSpeechStage
                ? t`No audio for this page`
                : t`No translations for this page`
            }
            subtitle={
              isSpeechStage
                ? t`This page has no entries to synthesize`
                : t`This page has no translatable text entries`
            }
          />
        ) : (
          <div
            ref={scrollRef}
            className="flex-1 min-h-0 overflow-y-auto px-4 pb-4"
          >
            <div
              style={{
                height: virtualizer.getTotalSize(),
                width: "100%",
                position: "relative",
              }}
            >
              {virtualizer.getVirtualItems().map((virtualRow) => {
                const entry = visibleEntries[virtualRow.index];
                const translated = translatedMap.get(entry.id);
                const audio = audioMap.get(entry.id);
                const baseAudio = baseAudioMap.get(entry.id);
                const speechEntry = selectedSpeechMap.get(entry.id);
                const sourceSpeechEntry = sourceSpeechMap.get(entry.id);
                const isImg = isImageEntry(entry.id);
                const isAnswer = isAnswerEntry(entry.id);
                const evaluationItem = evaluationItemsByEntryId.get(entry.id);
                const exclusion = getEntryTtsExclusion(
                  entry.id,
                  ttsExclusionConfig,
                  authoredElementAudioIds,
                );
                // Easy Read variants inherit their source entry's mute — only the
                // source row can undo it, so lock the toggle on the variant row.
                const mutedViaSource =
                  exclusion.byId &&
                  isEasyReadEntry(entry.id) &&
                  !excludedTextIdSet.has(entry.id);
                const muteLockedReason = exclusion.byCategory
                  ? t`Muted by a content type switch in the Speech settings`
                  : mutedViaSource
                    ? t`Muted via its source text entry`
                    : undefined;
                const muteToggle = (
                  <TtsMuteToggle
                    muted={exclusion.excluded}
                    lockedReason={hasTimestampDraft ? languageSwitchReason : muteLockedReason}
                    onToggle={() => { if (!hasTimestampDraft) toggleEntryMuted(entry.id); }}
                  />
                );
                const audioReview = (language: string | null) => !isSpeechStage && language && !exclusion.excluded ? (
                  <OutputReview bookLabel={bookLabel} id={entry.id} kinds={["audio"]} language={language} voiceSlot={selectedVoiceSlot} dirty={hasOutputDraft} showMissing={showMissingSpeech} compact />
                ) : null;
                // Audio status for the selected language: a recorded failure shows
                // immediately (even mid-run); plain "no audio" only after a run has
                // finished. Muting an entry clears both — it no longer needs audio.
                const entryAudioFailure =
                  isSpeechStage && !isAnswer && !exclusion.excluded
                    ? failedAudioMap.get(entry.id)
                    : undefined;
                const audioFailure = audio ? undefined : entryAudioFailure;
                // The last run failed for this text, and the recording that
                // plays is the one from before it.
                const audioUpdateFailure = audio ? entryAudioFailure : undefined;
                const audioNotAttempted = notAttemptedAudioIds.has(entry.id);
                const audioMissing =
                  isSpeechStage &&
                  !isAnswer &&
                  !exclusion.excluded &&
                  !audio &&
                  !audioFailure &&
                  showMissingSpeech;
                // Word-highlighting failed but the audio itself is fine — the
                // clip plays, it just has no per-word timings. Only shown when
                // there's no more fundamental audio problem to report.
                const timestampFailure =
                  isSpeechStage &&
                  !isAnswer &&
                  !exclusion.excluded &&
                  !audioFailure &&
                  !audioMissing
                    ? failedTimestampMap.get(entry.id)
                    : undefined;
                const audioStatusBadges = (
                  <>
                    {audioFailure && (
                      <span
                        title={audioFailure}
                        className="ml-1.5 text-[9px] font-medium text-red-700 bg-red-100 rounded px-1 py-0.5 cursor-help"
                      >
                        {audioNotAttempted ? t`Not attempted` : t`Failed`}
                      </span>
                    )}
                    {audioUpdateFailure && (
                      <span
                        title={audioUpdateFailure}
                        className="ml-1.5 text-[9px] font-medium text-red-700 bg-red-100 rounded px-1 py-0.5 cursor-help"
                      >
                        {audioNotAttempted ? t`Update not attempted` : t`Update failed`}
                      </span>
                    )}
                    {audioMissing && (
                      <span className="ml-1.5 text-[9px] font-medium text-amber-700 bg-amber-100 rounded px-1 py-0.5">
                        {t`No audio`}
                      </span>
                    )}
                    {timestampFailure && (
                      <span
                        title={timestampFailure}
                        className="ml-1.5 text-[9px] font-medium text-orange-700 bg-orange-100 rounded px-1 py-0.5 cursor-help"
                      >
                        {t`Highlighting failed`}
                      </span>
                    )}
                    {isSpeechStage && audio?.timingEstimated && (
                      <span
                        title={t`None of this text's words were found in the page recording, so where its audio starts and ends was estimated from the texts around it. Listen to check it.`}
                        className="ml-1.5 text-[9px] font-medium text-orange-700 bg-orange-100 rounded px-1 py-0.5 cursor-help"
                      >
                        {t`Timing estimated`}
                      </span>
                    )}
                    {isSpeechStage && repeatedSpeechIds.has(entry.id) && (
                      <span
                        title={t`This text ID appears more than once in the book's speech list. It is narrated once.`}
                        className="ml-1.5 text-[9px] font-medium text-amber-700 bg-amber-100 rounded px-1 py-0.5 cursor-help"
                      >
                        {t`Repeated ID`}
                      </span>
                    )}
                  </>
                );

                return (
                  <div
                    key={entry.id}
                    data-index={virtualRow.index}
                    ref={virtualizer.measureElement}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      width: "100%",
                      transform: `translateY(${virtualRow.start}px)`,
                    }}
                  >
                    <div className="pb-1">
                      {isSpeechStage && <OutputReview bookLabel={bookLabel} id={entry.id} kinds={["audio", "timestamps"]} language={audioLang ?? undefined} voiceSlot={selectedVoiceSlot} dirty={hasOutputDraft} showMissing={showMissingSpeech} compact />}
                      {isSourceLang ? (
                        <div
                          className={cn(
                            "group px-3 py-2.5 rounded-md border",
                            isAnswer ? "bg-amber-50/60" : "bg-card",
                          )}
                        >
                          <div className="flex items-start gap-3">
                            {isImg && (
                              <img
                                src={`${BASE_URL}/books/${bookLabel}/images/${entry.id}`}
                                alt=""
                                className="shrink-0 w-16 h-12 rounded object-cover ring-1 ring-border cursor-zoom-in hover:ring-blue-500"
                                onClick={() =>
                                  setLightbox({
                                    src: `${BASE_URL}/books/${bookLabel}/images/${entry.id}`,
                                    caption: entry.text,
                                  })
                                }
                              />
                            )}
                            <div className="flex-1 min-w-0">
                              <div className="flex items-start justify-between gap-2">
                                <span className="text-[10px] text-muted-foreground">
                                  {entry.id}
                                  {isAnswer && (
                                    <span className="ml-1.5 text-[9px] font-medium text-amber-700 bg-amber-100 rounded px-1 py-0.5">{t`Answer`}</span>
                                  )}
                                  {exclusion.excluded && (
                                    <span className="ml-1.5 text-[9px] font-medium text-rose-700 bg-rose-100 rounded px-1 py-0.5">{t`Muted`}</span>
                                  )}
                                  {audioStatusBadges}
                                  <CoreTtsBadges entry={speechEntry} />
                                  {isSpeechStage &&
                                    audio &&
                                    (!exclusion.excluded || timestampDraftIds.has(entry.id)) && (
                                      <span className="ml-1.5 text-[9px] text-muted-foreground/60">
                                        {audio.fileName}
                                      </span>
                                    )}
                                  {muteToggle}
                                </span>
                                {audioReview(audioLang)}
                              </div>
                              <SpeechHighlightedText
                                text={entry.text}
                                timestamps={
                                  isSpeechStage ? selectedTimestampMap[entry.id] : undefined
                                }
                                currentTime={
                                  playingEntryId === entry.id ? playbackTime : 0
                                }
                                isPlaying={playingEntryId === entry.id}
                              />
                              {audioLang ? (
                                <CoreTtsSpeechEditor
                                      restoring={restoring}
                                  showSpeechStatus={isSpeechStage}
                                  dirty={hasOutputDraft}
                                  onEditingChange={onSpeechEditingChange}
                                  bookLabel={bookLabel}
                                  language={audioLang}
                                  version={speechCatalogFor(audioLang)?.version ?? 0}
                                  sourceSignature={speechCatalogFor(audioLang)?.sourceSignature ?? ""}
                                  displayText={entry.text}
                                  entry={speechEntry}
                                />
                              ) : null}
                            </div>
                          </div>
                          {isSpeechStage &&
                            !isAnswer &&
                            (!exclusion.excluded || timestampDraftIds.has(entry.id)) &&
                            (audio || !isRunning || timestampDraftIds.has(entry.id)) && (
                              <AudioAction
                                audio={audio}
                                audioLang={audioLang}
                                bookLabel={bookLabel}
                                textId={entry.id}
                                canGenerate={currentLanguageUsesGemini && !hasTimestampDraft}
                                hasGeminiKey={geminiTtsAvailable}
                                onGenerate={(id) => { if (!hasTimestampDraft) handleGenerateAudio(id); }}
                                isGenerating={
                                  generateAudioMutation.isPending &&
                                  generateAudioMutation.variables?.textId ===
                                    entry.id &&
                                  generateAudioMutation.variables?.language ===
                                    audioLang
                                }
                                onUpload={hasTimestampDraft ? undefined : handleUploadAudio}
                                isUploading={
                                  uploadAudioMutation.isPending &&
                                  uploadAudioMutation.variables?.textId ===
                                    entry.id &&
                                  uploadAudioMutation.variables?.language ===
                                    audioLang
                                }
                                errorMessage={
                                  uploadErrorById[entry.id] ??
                                  generateErrorById[entry.id]
                                }
                                onTimestampEditingChange={onSpeechEditingChange}
                                timestamps={selectedTimestampMap[entry.id]}
                                onTranscribe={hasTimestampDraft ? undefined : handleTranscribe}
                                isTranscribing={
                                  transcribeMutation.isPending &&
                                  transcribeMutation.variables?.textId ===
                                    entry.id
                                }
                                hasTranscriber={hasTranscriber}
                                onTimeUpdate={(time) => {
                                  setPlaybackTime(time);
                                  setPlayingEntryId(entry.id);
                                }}
                                onPlayingChange={(p) => {
                                  if (!p) setPlayingEntryId(null);
                                  else setPlayingEntryId(entry.id);
                                }}
                                onSaveTimestamps={(words, dur, guard) =>
                                  handleSaveTimestamps(entry.id, words, dur, guard)
                                }
                                isSavingTimestamps={
                                  saveTimestampsMutation.isPending &&
                                  saveTimestampsMutation.variables?.textId ===
                                    entry.id
                                }
                                timestampColumns={4}
                              />
                            )}
                        </div>
                      ) : (
                        <div
                          className={cn(
                            "group px-3 py-2.5 rounded-md border",
                            isAnswer ? "bg-amber-50/60" : "bg-card",
                          )}
                        >
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <div className="flex items-start gap-3">
                                {isImg && (
                                  <img
                                    src={`${BASE_URL}/books/${bookLabel}/images/${entry.id}`}
                                    alt=""
                                    className="shrink-0 w-16 h-12 rounded object-cover ring-1 ring-border cursor-zoom-in hover:ring-blue-500"
                                    onClick={() =>
                                      setLightbox({
                                        src: `${BASE_URL}/books/${bookLabel}/images/${entry.id}`,
                                        caption: entry.text,
                                      })
                                    }
                                  />
                                )}
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-start justify-between gap-2">
                                    <span className="text-[10px] text-muted-foreground">
                                      {entry.id}
                                      {isAnswer && (
                                        <span className="ml-1.5 text-[9px] font-medium text-amber-700 bg-amber-100 rounded px-1 py-0.5">{t`Answer`}</span>
                                      )}
                                      {exclusion.excluded && (
                                        <span className="ml-1.5 text-[9px] font-medium text-rose-700 bg-rose-100 rounded px-1 py-0.5">{t`Muted`}</span>
                                      )}
                                      <CoreTtsBadges entry={sourceSpeechEntry} />
                                      {isSpeechStage &&
                                        baseAudio &&
                                        (!exclusion.excluded || timestampDraftIds.has(entry.id)) && (
                                          <span className="ml-1.5 text-[9px] text-muted-foreground/60">
                                            {baseAudio.fileName}
                                          </span>
                                        )}
                                      {muteToggle}
                                    </span>
                                    {audioReview(editingLanguage)}
                                  </div>
                                  <p className="text-sm leading-relaxed mt-0.5">
                                    {entry.text}
                                  </p>
                                  {editingLanguage ? (
                                    <CoreTtsSpeechEditor
                                      restoring={restoring}
                                      showSpeechStatus={isSpeechStage}
                                      dirty={hasOutputDraft}
                                      onEditingChange={onSpeechEditingChange}
                                      bookLabel={bookLabel}
                                      language={editingLanguage}
                                      version={speechCatalogFor(editingLanguage)?.version ?? 0}
                                      sourceSignature={speechCatalogFor(editingLanguage)?.sourceSignature ?? ""}
                                      displayText={entry.text}
                                      entry={sourceSpeechEntry}
                                    />
                                  ) : null}
                                </div>
                              </div>
                              {isSpeechStage &&
                                !isAnswer &&
                                !exclusion.excluded &&
                                baseAudio &&
                                editingLanguage && (
                                  <WaveformPlayer
                                    key={`base-${baseAudio.storageLanguage ?? editingLanguage}:${baseAudio.fileName}:${baseAudio.cacheKey ?? ""}`}
                                    audioUrl={getAudioUrl(
                                      bookLabel,
                                      baseAudio.storageLanguage ?? editingLanguage,
                                      baseAudio.fileName,
                                      baseAudio.cacheKey,
                                    )}
                                  />
                                )}
                            </div>
                            <div>
                              <div className="flex items-start gap-3">
                                {isImg &&
                                  (() => {
                                    const translatedId = selectedLang
                                      ? translatedImageMap.get(
                                          `${entry.id}::${selectedLang}`,
                                        )
                                      : undefined;
                                    if (translatedId) {
                                      const url = `${BASE_URL}/books/${bookLabel}/images/${translatedId}`;
                                      return (
                                        <img
                                          src={url}
                                          alt=""
                                          className="shrink-0 w-16 h-12 rounded object-cover ring-1 ring-border cursor-zoom-in hover:ring-blue-500"
                                          onClick={() =>
                                            setLightbox({
                                              src: url,
                                              caption: translated || entry.text,
                                            })
                                          }
                                        />
                                      );
                                    }
                                    return (
                                      <div
                                        className="shrink-0 w-16 h-12 rounded ring-1 ring-dashed ring-border bg-muted/30 flex items-center justify-center"
                                        title={t`Image not translated for this language`}
                                      >
                                        <span className="text-[8px] text-muted-foreground uppercase tracking-wide">{t`No image`}</span>
                                      </div>
                                    );
                                  })()}
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-start justify-between gap-2">
                                    <span className="text-[10px] text-muted-foreground">
                                      &nbsp;
                                      {audioStatusBadges}
                                      <CoreTtsBadges entry={speechEntry} />
                                      {isSpeechStage &&
                                        audio &&
                                        (!exclusion.excluded || timestampDraftIds.has(entry.id)) && (
                                          <span className="text-[9px] text-muted-foreground/60">
                                            {audio.fileName}
                                          </span>
                                        )}
                                    </span>
                                    {!isSpeechStage && <div className="flex items-center gap-1">
                                      <OutputReview bookLabel={bookLabel} id={entry.id} kinds={["translation"]} language={selectedLang ?? undefined} dirty={hasOutputDraft}
                                        edited={!!pendingEntries && (translated ?? "") !== (savedTranslatedMap.get(entry.id) ?? "")} compact />
                                      {audioReview(audioLang)}
                                    </div>}
                                  </div>
                                  {isSpeechStage ? (
                                    <>
                                      <SpeechHighlightedText
                                        text={translated || ""}
                                        timestamps={selectedTimestampMap[entry.id]}
                                        currentTime={
                                          playingEntryId === entry.id
                                            ? playbackTime
                                            : 0
                                        }
                                        isPlaying={playingEntryId === entry.id}
                                      />
                                      {audioLang ? (
                                        <CoreTtsSpeechEditor
                                      restoring={restoring}
                                          showSpeechStatus={isSpeechStage}
                                          dirty={hasOutputDraft}
                                          onEditingChange={onSpeechEditingChange}
                                          bookLabel={bookLabel}
                                          language={audioLang}
                                          version={speechCatalogFor(audioLang)?.version ?? 0}
                                          sourceSignature={speechCatalogFor(audioLang)?.sourceSignature ?? ""}
                                          displayText={translated || ""}
                                          entry={speechEntry}
                                        />
                                      ) : null}
                                    </>
                                  ) : (
                                    <>
                                      <textarea
                                        value={translated ?? ""}
                                        onChange={(e) =>
                                          updateEntry(entry.id, e.target.value)
                                        }
                                        placeholder={t`Pending...`}
                                        className="w-full text-sm leading-relaxed mt-0.5 resize-none rounded border border-transparent bg-transparent p-1.5 -ml-1.5 hover:border-border hover:bg-muted/30 focus:border-ring focus:bg-white focus:outline-none focus:ring-1 focus:ring-ring transition-colors placeholder:text-muted-foreground placeholder:italic"
                                        style={
                                          {
                                            fieldSizing: "content",
                                          } as React.CSSProperties
                                        }
                                        rows={1}
                                      />
                                      {audioLang ? (
                                        <CoreTtsSpeechEditor
                                      restoring={restoring}
                                          showSpeechStatus={isSpeechStage}
                                          dirty={hasOutputDraft}
                                          onEditingChange={onSpeechEditingChange}
                                          bookLabel={bookLabel}
                                          language={audioLang}
                                          version={speechCatalogFor(audioLang)?.version ?? 0}
                                          sourceSignature={speechCatalogFor(audioLang)?.sourceSignature ?? ""}
                                          displayText={translated || ""}
                                          entry={speechEntry}
                                        />
                                      ) : null}
                                      {evaluationItem ? (
                                        <TranslationReviewInline
                                          item={evaluationItem}
                                          suggestionApplied={appliedSuggestionEntryIds.has(
                                            entry.id,
                                          )}
                                          onApplySuggestion={(suggestedText) =>
                                            applyReviewSuggestion(
                                              entry.id,
                                              suggestedText,
                                            )
                                          }
                                          onAcceptAnyway={() =>
                                            acceptAnyway.mutate(entry.id)
                                          }
                                          acceptingAnyway={
                                            acceptAnyway.isPending &&
                                            acceptAnyway.variables === entry.id
                                          }
                                        />
                                      ) : null}
                                    </>
                                  )}
                                </div>
                              </div>
                              {isSpeechStage &&
                                !isAnswer &&
                                (!exclusion.excluded || timestampDraftIds.has(entry.id)) &&
                                (audio || !isRunning || timestampDraftIds.has(entry.id)) && (
                                  <AudioAction
                                    audio={audio}
                                    audioLang={audioLang}
                                    bookLabel={bookLabel}
                                    textId={entry.id}
                                    canGenerate={currentLanguageUsesGemini && !hasTimestampDraft}
                                    hasGeminiKey={geminiTtsAvailable}
                                    onGenerate={(id) => { if (!hasTimestampDraft) handleGenerateAudio(id); }}
                                    isGenerating={
                                      generateAudioMutation.isPending &&
                                      generateAudioMutation.variables
                                        ?.textId === entry.id &&
                                      generateAudioMutation.variables
                                        ?.language === audioLang
                                    }
                                    onUpload={hasTimestampDraft ? undefined : handleUploadAudio}
                                    isUploading={
                                      uploadAudioMutation.isPending &&
                                      uploadAudioMutation.variables?.textId ===
                                        entry.id &&
                                      uploadAudioMutation.variables
                                        ?.language === audioLang
                                    }
                                    errorMessage={
                                      uploadErrorById[entry.id] ??
                                      generateErrorById[entry.id]
                                    }
                                    onTimestampEditingChange={onSpeechEditingChange}
                                timestamps={selectedTimestampMap[entry.id]}
                                    onTranscribe={hasTimestampDraft ? undefined : handleTranscribe}
                                    isTranscribing={
                                      transcribeMutation.isPending &&
                                      transcribeMutation.variables?.textId ===
                                        entry.id
                                    }
                                    hasTranscriber={hasTranscriber}
                                    onTimeUpdate={(time) => {
                                      setPlaybackTime(time);
                                      setPlayingEntryId(entry.id);
                                    }}
                                    onPlayingChange={(p) => {
                                      if (!p) setPlayingEntryId(null);
                                      else setPlayingEntryId(entry.id);
                                    }}
                                    onSaveTimestamps={(words, dur, guard) =>
                                      handleSaveTimestamps(entry.id, words, dur, guard)
                                    }
                                    isSavingTimestamps={
                                      saveTimestampsMutation.isPending &&
                                      saveTimestampsMutation.variables
                                        ?.textId === entry.id
                                    }
                                  />
                                )}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            {showAllButton}
          </div>
        )}
        {lightbox && (
          <ImageLightbox
            src={lightbox.src}
            caption={lightbox.caption}
            onClose={() => setLightbox(null)}
          />
        )}
      </div>
    </EditorBusyBoundary>
  );
}

/** Number of bars in the waveform visualisation */
const WAVEFORM_BARS = 120;

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * Decode audio data into an array of normalised amplitudes (0-1) for waveform rendering.
 * Falls back to a flat line on error so the player still works.
 */
async function decodeWaveform(url: string, bars: number): Promise<number[]> {
  try {
    const res = await fetch(url);
    const buf = await res.arrayBuffer();
    const ctx = new (
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext
    )();
    const decoded = await ctx.decodeAudioData(buf);
    const raw = decoded.getChannelData(0);
    const step = Math.floor(raw.length / bars);
    const amps: number[] = [];
    for (let i = 0; i < bars; i++) {
      let sum = 0;
      for (let j = 0; j < step; j++) {
        const v = raw[i * step + j];
        sum += v * v;
      }
      amps.push(Math.sqrt(sum / step));
    }
    const max = Math.max(...amps, 0.001);
    await ctx.close();
    return amps.map((a) => a / max);
  } catch {
    return Array(bars).fill(0.3) as number[];
  }
}

/** Global stop handle — only one waveform plays at a time */
let activePlayerStop: (() => void) | null = null;

function WaveformPlayer({
  audioUrl,
  onTimeUpdate,
  onPlayingChange,
}: {
  audioUrl: string;
  onTimeUpdate?: (time: number) => void;
  onPlayingChange?: (playing: boolean) => void;
}) {
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);
  const [waveform, setWaveform] = useState<number[] | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef<number>(0);
  const waveContainerRef = useRef<HTMLDivElement>(null);
  const onTimeUpdateRef = useRef(onTimeUpdate);
  onTimeUpdateRef.current = onTimeUpdate;
  const onPlayingChangeRef = useRef(onPlayingChange);
  onPlayingChangeRef.current = onPlayingChange;

  // Decode waveform on mount
  useEffect(() => {
    let cancelled = false;
    decodeWaveform(audioUrl, WAVEFORM_BARS).then((w) => {
      if (!cancelled) setWaveform(w);
    });
    return () => {
      cancelled = true;
    };
  }, [audioUrl]);

  // Time update loop
  const tick = useCallback(() => {
    const el = audioRef.current;
    if (el && !el.paused) {
      setProgress(el.currentTime);
      onTimeUpdateRef.current?.(el.currentTime);
      rafRef.current = requestAnimationFrame(tick);
    }
  }, []);

  const ensureAudio = useCallback(() => {
    if (!audioRef.current) {
      const el = new Audio(audioUrl);
      el.addEventListener("loadedmetadata", () => setDuration(el.duration));
      el.addEventListener("ended", () => {
        setPlaying(false);
        setProgress(0);
        onPlayingChangeRef.current?.(false);
        onTimeUpdateRef.current?.(0);
        cancelAnimationFrame(rafRef.current);
      });
      audioRef.current = el;
    }
    return audioRef.current;
  }, [audioUrl]);

  const stopThis = useCallback(() => {
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.currentTime = 0;
    }
    cancelAnimationFrame(rafRef.current);
    setPlaying(false);
    setProgress(0);
    onPlayingChangeRef.current?.(false);
    onTimeUpdateRef.current?.(0);
    if (activePlayerStop === stopThisRef.current) activePlayerStop = null;
  }, []);
  const stopThisRef = useRef(stopThis);
  stopThisRef.current = stopThis;

  const startPlaying = useCallback(
    (el: HTMLAudioElement) => {
      // Stop any other playing instance first
      if (activePlayerStop && activePlayerStop !== stopThisRef.current)
        activePlayerStop();
      activePlayerStop = stopThisRef.current;
      el.play();
      setPlaying(true);
      onPlayingChangeRef.current?.(true);
      rafRef.current = requestAnimationFrame(tick);
    },
    [tick],
  );

  const toggle = useCallback(() => {
    const el = ensureAudio();
    if (playing) {
      el.pause();
      cancelAnimationFrame(rafRef.current);
      setPlaying(false);
      onPlayingChangeRef.current?.(false);
      if (activePlayerStop === stopThisRef.current) activePlayerStop = null;
    } else {
      startPlaying(el);
    }
  }, [playing, ensureAudio, startPlaying]);

  const seek = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const el = ensureAudio();
      const rect = e.currentTarget.getBoundingClientRect();
      const ratio = Math.max(
        0,
        Math.min(1, (e.clientX - rect.left) / rect.width),
      );
      el.currentTime = ratio * (el.duration || 0);
      setProgress(el.currentTime);
      if (!playing) {
        startPlaying(el);
      }
    },
    [ensureAudio, playing, startPlaying],
  );

  useEffect(() => {
    return () => {
      cancelAnimationFrame(rafRef.current);
      if (activePlayerStop === stopThisRef.current) activePlayerStop = null;
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  const progressRatio = duration > 0 ? progress / duration : 0;

  return (
    <div className="flex items-center gap-2 mt-1.5 w-full">
      {/* Play / Pause */}
      <button
        type="button"
        onClick={toggle}
        className={cn(
          "shrink-0 flex items-center justify-center w-6 h-6 rounded-full transition-all cursor-pointer",
          playing
            ? "bg-pink-500 text-white hover:bg-pink-600 scale-110"
            : "bg-muted text-muted-foreground hover:bg-pink-100 hover:text-pink-600 hover:scale-110",
        )}
      >
        {playing ? (
          <Pause className="w-2.5 h-2.5" />
        ) : (
          <Play className="w-2.5 h-2.5 ml-0.5" />
        )}
      </button>

      {/* Waveform */}
      <div
        ref={waveContainerRef}
        onClick={seek}
        className="flex-1 flex items-center h-8 cursor-pointer"
      >
        {(waveform ?? (Array(WAVEFORM_BARS).fill(0.1) as number[])).map(
          (amp, i) => {
            const barRatio = (i + 0.5) / WAVEFORM_BARS;
            const isPast = barRatio <= progressRatio;
            const minH = 1;
            const maxH = 28;
            const h = Math.max(minH, amp * maxH);
            return (
              <div
                key={i}
                className={cn(
                  "flex-1 rounded-full transition-colors",
                  isPast ? "bg-pink-400" : "bg-gray-300",
                )}
                style={{ height: `${h}px`, minWidth: "1px" }}
              />
            );
          },
        )}
      </div>

      {/* Time */}
      <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground w-8 text-right">
        {duration > 0 ? formatTime(playing ? progress : duration) : ""}
      </span>
    </div>
  );
}

/** Editable timecode field with visible up/down clicker arrows, increments by 0.1.
 * Clamps to [min, max]. Flashes red briefly when the user attempts to push past
 * a bound. */
/** Per-entry read-aloud mute toggle. Locked (non-interactive) when the mute
 * comes from a content-type switch or is inherited from the source entry. */
function TtsMuteToggle({
  muted,
  lockedReason,
  onToggle,
}: {
  muted: boolean;
  lockedReason?: string;
  onToggle: () => void;
}) {
  const { t } = useLingui();
  const title =
    lockedReason ??
    (muted ? t`Include in read-aloud` : t`Exclude from read-aloud`);
  return (
    <button
      type="button"
      onClick={lockedReason ? undefined : onToggle}
      disabled={!!lockedReason}
      title={title}
      aria-label={title}
      className={cn(
        "ml-1.5 inline-flex items-center justify-center w-4 h-4 rounded align-middle transition-colors",
        muted
          ? "text-rose-600 hover:bg-rose-50"
          : "text-muted-foreground/40 hover:text-foreground hover:bg-muted",
        lockedReason ? "opacity-50 cursor-default" : "cursor-pointer",
      )}
    >
      {muted ? (
        <VolumeX className="w-3 h-3" />
      ) : (
        <Volume2 className="w-3 h-3" />
      )}
    </button>
  );
}

function AudioAction({
  audio: fetchedAudio,
  audioLang,
  bookLabel,
  textId,
  canGenerate,
  hasGeminiKey,
  onGenerate,
  isGenerating,
  onUpload,
  isUploading,
  errorMessage,
  timestamps: fetchedTimestamps,
  onTimestampEditingChange,
  onTranscribe,
  isTranscribing,
  hasTranscriber,
  onTimeUpdate,
  onPlayingChange,
  onSaveTimestamps,
  isSavingTimestamps,
  timestampColumns = 2,
}: {
  audio?: { fileName: string; voice: string; cacheKey?: string; storageLanguage?: string };
  audioLang: string | null;
  bookLabel: string;
  textId: string;
  canGenerate: boolean;
  hasGeminiKey: boolean;
  onGenerate: (textId: string) => void;
  isGenerating: boolean;
  onUpload?: (textId: string, file: File) => void;
  isUploading?: boolean;
  errorMessage?: string;
  timestamps?: WordTimestampEntry;
  onTimestampEditingChange?: (id: string, language: string, editing: boolean) => void;
  onTranscribe?: (textId: string) => void;
  isTranscribing?: boolean;
  hasTranscriber?: boolean;
  onTimeUpdate?: (time: number) => void;
  onPlayingChange?: (playing: boolean) => void;
  onSaveTimestamps?: (words: WordTimestamp[], duration: number, guard: WordTimestampEditGuard) => Promise<WordTimestampSaveResponse>;
  isSavingTimestamps?: boolean;
  timestampColumns?: number;
}) {
  const { t } = useLingui();
  const [timingDraft, setTimingDraft] = useState(false);
  const retained = useRef({ audio: fetchedAudio, timestamps: fetchedTimestamps });
  if (!timingDraft) retained.current = { audio: fetchedAudio, timestamps: fetchedTimestamps };
  const { audio, timestamps } = retained.current;
  const timestampEditing = useCallback((id: string, language: string, editing: boolean) => {
    setTimingDraft(editing);
    onTimestampEditingChange?.(id, language, editing);
  }, [onTimestampEditingChange]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.currentTarget.value = "";
    if (!file || !onUpload) return;
    onUpload(textId, file);
  };

  const uploadButton =
    onUpload && audioLang ? (
      <>
        <input
          ref={fileInputRef}
          type="file"
          accept=".mp3,.wav,.ogg,audio/mpeg,audio/wav,audio/ogg"
          className="hidden"
          onChange={handleFileChange}
        />
        <Button
          type="button"
          variant={audio ? "ghost" : "outline"}
          size="sm"
          className="h-7 px-2 text-[10px]"
          disabled={isUploading}
          onClick={() => fileInputRef.current?.click()}
          title={
            audio ? t`Replace this audio file` : t`Upload your own audio file`
          }
        >
          {isUploading ? (
            <Loader2 className={cn("h-3 w-3 animate-spin", !audio && "mr-1")} />
          ) : (
            <Upload className={cn("h-3 w-3", !audio && "mr-1")} />
          )}
          {!audio && t({ message: "Upload", context: "audio upload button" })}
        </Button>
      </>
    ) : null;

  if (audio && audioLang) {
    return (
      <div>
        {uploadButton && (
          <div className="mb-1 flex justify-end">{uploadButton}</div>
        )}
        <WaveformPlayer
          key={`${audio.storageLanguage ?? audioLang}:${audio.fileName}:${audio.cacheKey ?? ""}`}
          audioUrl={getAudioUrl(
            bookLabel,
            audio.storageLanguage ?? audioLang,
            audio.fileName,
            audio.cacheKey,
          )}
          onTimeUpdate={onTimeUpdate}
          onPlayingChange={onPlayingChange}
        />
        {timestamps ? (
          <WordTimestampViewer
            bookLabel={bookLabel}
            onEditingChange={timestampEditing}
            key={`${bookLabel}:${audioLang}:${textId}:${timestamps.voiceSlot ?? "primary"}`}
            timestamps={timestamps}
            onSave={
              onSaveTimestamps
                ? (words, duration, guard) => onSaveTimestamps(words, duration, guard)
                : undefined
            }
            isSaving={isSavingTimestamps}
            columns={timestampColumns}
          />
        ) : (
          onTranscribe && (
            <button
              type="button"
              onClick={() => onTranscribe(textId)}
              disabled={isTranscribing || !hasTranscriber}
              className="mt-1 flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground transition-colors disabled:opacity-40 cursor-pointer disabled:cursor-default"
              title={
                hasTranscriber
                  ? t`Generate word timestamps`
                  : t`Transcription provider required`
              }
            >
              {isTranscribing ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Type className="h-3 w-3" />
              )}
              {t`Timestamps`}
            </button>
          )
        )}
        {errorMessage && (
          <p className="mt-1 max-w-52 text-[10px] leading-tight text-red-500 text-right ml-auto">
            {errorMessage}
          </p>
        )}
      </div>
    );
  }

  if (!canGenerate && !uploadButton) {
    return null;
  }

  return (
    <div className="flex flex-col items-end gap-1 shrink-0">
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        {canGenerate && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2 text-[10px]"
            disabled={isGenerating || !hasGeminiKey}
            onClick={() => onGenerate(textId)}
            title={
              hasGeminiKey
                ? t`Generate missing Gemini audio`
                : t`Set a Gemini API key to generate audio`
            }
          >
            {isGenerating ? (
              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
            ) : (
              <WandSparkles className="mr-1 h-3 w-3" />
            )}
            {t`Generate`}
          </Button>
        )}
        {uploadButton}
      </div>
      {errorMessage && (
        <p className="max-w-44 text-[10px] leading-tight text-red-500 text-right">
          {errorMessage}
        </p>
      )}
    </div>
  );
}
