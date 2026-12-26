export { indexPreservedEntries, isProtectedContent, stampManualEdits, mergePreservingManual } from "./manual-edits.js"

export {
  type Progress,
  nullProgress,
  createConsoleProgress,
} from "./progress.js"
export { processWithConcurrency, createSemaphore, type Semaphore } from "./concurrency.js"
export { collectSpentQuizIds, assertQuizGenerationCapacity, saveQuizOutput } from "./quiz-ids.js"
export {
  extractPDF,
  reextractPDF,
  resolveFigureExtractionMode,
  figureExtractionFlags,
  type ExtractOptions,
} from "./pdf-extraction.js"
export {
  detectSpreads,
  type SpreadEdgeSample,
  type SpreadSuggestion,
  type SpreadDetectionOptions,
} from "./spread-detection.js"
export {
  sectionPage,
  runValidator as validatePageSectioning,
  finalizePageSectioning,
  flattenTreeToText,
  mapLeafTexts,
  countLeafTexts,
  buildPageSectioningConfig,
  type PageSectioningConfig,
  type PageSectioningInput,
} from "./page-sectioning.js"
export {
  classifyPageImages,
  buildImageClassifyConfig,
  type ImageClassifyConfig,
} from "./image-filtering.js"
export {
  filterPageImageMeaningfulness,
  buildHashDedupPlan,
  sentInFirstRound,
  settleHashDedup,
  type HashDedupPlan,
  buildMeaningfulnessConfig,
  addFigureExtractionContext,
  buildMeaningfulnessImages,
  deduplicateAutoFigureCandidates,
  dedupAutoFigureCandidatesInStorage,
  type MeaningfulnessConfig,
  type MeaningfulnessImageInput,
  type MeaningfulnessPageInput,
} from "./image-meaningfulness.js"
export {
  cropPageImages,
  applyCrops,
  applyCrop,
  buildCroppingConfig,
  getCroppedImageId,
  type AppliedCrop,
  type CroppingConfig,
  type CroppingPageInput,
} from "./image-cropping.js"
export {
  segmentPageImages,
  applySegmentation,
  segmentBoundsOnPage,
  buildSegmentationConfig,
  getSegmentedImageId,
  type AppliedSegment,
  type SegmentationConfig,
  type SegmentationPageInput,
} from "./image-segmentation.js"
export { grayscaleStdDev } from "./image-complexity.js"
export {
  extractMetadata,
  buildMetadataConfig,
  type MetadataConfig,
  type MetadataPageInput,
} from "./metadata-extraction.js"
export {
  generateBookSummary,
  buildBookSummaryConfig,
  type BookSummaryConfig,
  type BookSummaryPageInput,
} from "./book-summary.js"
export {
  generateBookOutline,
  buildBookOutlineConfig,
  readBookOutline,
  outlineContextForPage,
  BOOK_OUTLINE_NODE,
  BOOK_OUTLINE_ITEM,
  type BookOutlineConfig,
  type PageOutlineContext,
} from "./book-outline.js"
export {
  buildBookOutlineEvidence,
  buildHeadingCandidates,
  buildTocHierarchyEvidence,
  buildProofSheets,
  type BookOutlineEvidence,
  type BookOutlineEvidencePage,
  type HeadingCandidateEvidence,
  type BookOutlineProofSheet,
  type TocHierarchyEntryEvidence,
} from "./book-outline-evidence.js"
export {
  renderPage,
  buildRenderStrategyResolver,
  buildRenderContext,
  collectReferencedImageIds,
  collectSourcePageImages,
  GROUP_CONTAINER_STRUCTURES,
  type RenderConfig,
  type VisualRefinementConfig,
  type RenderPageInput,
  type RenderSectionInput,
  type RenderContext,
  type RenderNode,
  type LeafText,
  type ImageRef,
  type StoryboardDesignSnapshot,
} from "./web-rendering.js"
export { renderSectionLlm, type VisualRefinementDeps } from "./render-llm.js"
export {
  STORYBOARD_COMPONENT_REGISTRATION_SCRIPT,
  StoryboardCompositionError,
  componentDefinitionErrors,
  componentFromBuild,
  componentLibraryErrors,
  componentPlanErrors,
  plannedComponentsFromLLMOutput,
  type PlannedComponent,
  componentPromptEntries,
  componentTag,
  expandStoryboardComponents,
  expandedHostErrors,
  preExpandedHostErrors,
  renderedComponentUsage,
  selectComponentCandidates,
  storyboardComponentTags,
  type ComponentExpansionResult,
  type ComponentUse,
} from "./storyboard-components.js"
export {
  buildStoryboardDesignInventory,
  componentUsageScore,
  patternFrequencyBand,
  selectBatchPages,
  selectRepresentativePages,
  type StoryboardDesignInventory,
} from "./storyboard-design-inventory.js"
export {
  buildComponentBatch,
  buildStoryboardDesignConfig,
  designTokenErrors,
  generateStoryboardDesign,
  planComponentBatches,
  planStoryboardDesign,
  prepareStoryboardFoundation,
  selectAnchorComponents,
  validateComponentBatch,
  validateStoryboardDesignFoundation,
  validateStoryboardDesignPlan,
  type ComponentBuildBatch,
  type StoryboardDesignFoundation,
} from "./storyboard-design-generation.js"
export {
  readStoryboardDesign,
  resolveStoryboardDesign,
  storyboardComponentsEnabled,
  storyboardDesignAvailability,
  storyboardDesignFingerprint,
  storyboardDesignFallbackMessage,
  storyboardDesignSnapshot,
  type StoryboardDesignResolution,
  type ResolveStoryboardDesignOptions,
} from "./storyboard-design.js"
export { preparePartStoryboardDesign } from "./storyboard-design-parts.js"
export { createStoryboardPrompts, type StoryboardPrompts } from "./storyboard-prompts.js"
export {
  getBookStyleguidesDir,
  getBundledStyleguidesDir,
  getGeneratedStyleguideName,
  getStyleguideSearchDirs,
  getWritableStyleguidesDir,
  loadStyleguideContent,
  resolveInsideStyleguideDir,
  resolveStyleguideSource,
  type ResolvedStyleguideSource,
  type StyleguideSourceKind,
} from "./styleguide-source.js"
export {
  inspectOrderingActivityHtml,
  inspectOrderingSection,
  type OrderingContract,
  type OrderingInspection,
} from "./ordering-contract.js"
export {
  DEFAULT_VISUAL_REVIEW_MODEL_ID,
  resolveVisualReviewModelId,
  runVisualReviewLoop,
  type VisualReviewDeps,
  type RunVisualReviewLoopOptions,
  type VisualReviewResult,
  type VisualReviewValidation,
} from "./visual-review.js"
export { encodeLegacyEntities } from "./html-serialize.js"
export {
  createScreenshotRenderer,
  resolveScreenshotConcurrency,
  SCREENSHOT_VIEWPORTS,
  getViewportBreakpoints,
  type ScreenshotRenderer,
} from "./screenshot.js"
export { buildScreenshotHtml } from "./screenshot-html.js"
export {
  createTemplateEngine,
  renderSectionTemplate,
  type TemplateEngine,
} from "./render-template.js"
export {
  getBaseLanguage,
  normalizeLocale,
  resolveBookLanguage,
  resolvePageDirection,
  buildLanguageContext,
  buildTranslationLanguageContext,
  type LanguageContext,
  type TranslationLanguageContext,
} from "./language-context.js"
export { neutralizeDirectionMarkup, type NeutralizeOptions } from "./direction-neutral-html.js"
export {
  translatePageTree,
  buildTranslationConfig,
  shouldTranslate,
  type TranslationConfig,
} from "./translation.js"
export {
  captionPageImages,
  buildCaptionConfig,
  collectCaptionImageIds,
  groupGlossaryImageIdsByPage,
  extractImageIds,
  type CaptionConfig,
  type CaptionPageInput,
} from "./image-captioning.js"
export {
  generateGlossary,
  regenerateGlossaryPreservingEdits,
  generateGlossaryItem,
  buildGlossaryConfig,
  stripHtml,
  collectPageTexts,
  getGlossaryItemTextId,
  isManualGlossaryItem,
  isPrunedGlossaryItem,
  getPrunedGlossaryWords,
  mergeGeneratedGlossaryWithManualItems,
  type GlossaryConfig,
  type GenerateGlossaryOptions,
  type GenerateGlossaryItemOptions,
  type GeneratedGlossaryItemFields,
} from "./glossary.js"
export {
  generateToc,
  buildTocGenerationConfig,
  type TocGenerationConfig,
  type GenerateTocOptions,
} from "./toc-generation.js"
export { validateSectionHtml } from "./validate-html.js"
export { validateRetainedHeadingHierarchy } from "./validate-typography-hierarchy.js"
export {
  generateQuiz,
  generateAllQuizzes,
  buildQuizGenerationConfig,
  extractTextFromHtml,
  isContentPage,
  batchPages,
  type QuizConfig,
  type QuizPageInput,
} from "./quiz-generation.js"
export {
  buildTextCatalog,
  extractTextCatalogEntriesFromHtml,
  exportedActivityCatalogIds,
} from "./text-catalog.js"
export { collectElementAudioTextIds } from "./element-audio-ids.js"
export {
  projectImportedHtmlSection,
  createSafeImportedHtmlPreview,
  extractImportedHtmlPresentationAssets,
  inspectImportedHtmlContract,
  stampImportedSectionContract,
  removeExecutableImportedMarkup,
  ADT_EDITING_ALLOWED_ROOT_ENTRIES,
  type ImportedHtmlImageReference,
  type ImportedHtmlSectionProjection,
  type ImportedHtmlProjectionOptions,
  type ImportedHtmlPresentationAssets,
  type ImportedHtmlContractIssue,
  type ImportedHtmlContractIssueCode,
  type ImportedHtmlContractInspection,
  type ImportedHtmlContractOptions,
} from "./adt-round-trip/html.js"
export {
  projectImportedFixedLayoutPage,
  isImportedFixedLayoutPage,
  type ImportedFixedLayoutProjection,
} from "./adt-round-trip/fixed-layout.js"
export {
  recoverImportedActivityAnswers,
  recoverImportedQuiz,
  type ImportedQuizRecovery,
} from "./adt-round-trip/quiz.js"
export {
  inspectImportedActivity,
  restoreImportedCustomActivityScripts,
  KNOWN_ACTIVITY_SECTION_TYPES,
  ACTIVITY_CLASSIFICATION_GUIDE,
  type ImportedActivityInspection,
  type ImportedActivityControl,
  type ImportedActivityControlKind,
  type ImportedActivitySignal,
} from "./adt-round-trip/activity.js"
export {
  buildCoreTtsPreparationConfig,
  loadCoreTtsProfiles,
  resolveCoreTtsProfile,
  getCoreTtsPreparationLocales,
  prepareCoreTtsCatalog,
  getCoreTtsCatalog,
  getReadyCoreTtsEntries,
  buildCoreTtsSourceContext,
  createImportedCoreTtsCatalog,
  type CoreTtsProfiles,
  type ResolvedCoreTtsProfile,
  type CoreTtsPreparationLocale,
  type CoreTtsPreparationConfig,
} from "./core-tts.js"
export {
  buildEasyReadConfig,
  buildEasyReadSourceBlocks,
  buildPageEasyReadBlocks,
  createEmptyEasyReadOutput,
  generateEasyRead,
  rewriteBlockEasyRead,
  flattenEasyReadEntries,
  mergeEasyReadEntries,
  DEFAULT_EASY_READ_MODEL_ID,
  EMPTY_EASY_READ_GENERATED_AT,
  isDeterministicEmptyEasyReadOutput,
  type EasyReadConfig,
  type GenerateEasyReadOptions,
} from "./easy-read.js"
export {
  resolveVoice,
  resolveVoiceForSlot,
  resolveInstructions,
  resolveProviderForLanguage,
  resolveSpeechModel,
  resolveSpeechVoice,
  overlayPrimaryVoices,
  resolvedVoiceLabel,
  resolveNarratorLabel,
  resolveSpeechFormat,
  resolveGeminiTtsRateLimit,
  getDocumentedGeminiTtsRpm,
  type ResolvedGeminiTtsRateLimit,
  type ResolvedVoice,
  isSpeakableText,
  stripEmojis,
  loadVoicesConfig,
  loadSpeechInstructions,
  computeSpeechCacheKey,
  findAdjacentSpeechText,
  buildTtsLogEntry,
  buildWordTimestampsLogEntry,
  NO_SPEAKABLE_TEXT_REASON,
  elevenLabsVoiceSettingsFromConfig,
  buildElevenLabsTtsLogParams,
  classifyElevenLabsTtsError,
  classifyTtsError,
  elevenLabsTtsRetryDelayMs,
  openAiTtsRetryDelayMs,
  OPENAI_TTS_MAX_RETRIES,
  parseElevenLabsErrorStatus,
  ELEVENLABS_TTS_MAX_CONCURRENCY,
  ELEVENLABS_TTS_MAX_RATE_LIMIT_RETRIES,
  generateSpeechFile,
  generatePageSpeechFiles,
  generateWordTimestamps,
  type VoiceMaps,
  type InstructionsMap,
  type GenerateSpeechFileOptions,
  type GeneratePageSpeechFilesOptions,
  type GenerateWordTimestampsOptions,
  type GenerateWordTimestampsResult,
  type ProviderRouting,
} from "./speech.js"
export {
  parseWavHeader,
  wavDurationSeconds,
  sliceWav,
  findQuietCutSeconds,
  type WavInfo,
} from "./audio-wav.js"
export { supportsPageBatchedSpeech } from "./speech-batch.js"
export {
  translateCatalogBatch,
  buildCatalogTranslationConfig,
  getTargetLanguages,
  type CatalogTranslationConfig,
} from "./catalog-translation.js"
export {
  translateImage,
  buildImageTranslationConfig,
  type TranslateImageOptions,
  type TranslatedImageResult,
} from "./image-translation.js"
export {
  generateStyleguide,
  buildStyleguideGenerationConfig,
  type StyleguideGenerationConfig,
  type StyleguideGenerationInput,
} from "./styleguide-generation.js"
export {
  detectFontFormat,
  parseFontMetadata,
  type ParsedFontMetadata,
} from "./font-metadata.js"
export {
  resolveFontsCacheDir,
  readCachedGoogleFont,
  parseCss2FontFaces,
  fetchGoogleFontFaces,
  validateGoogleFamily,
  ensureGoogleFontsCached,
  ensureBookGoogleFontsCached,
  parseGoogleFontsCatalog,
  fetchGoogleFontsCatalog,
  type GoogleCatalogFamily,
  readBookFontRegistry,
  buildBookFontsPromptContext,
  type BookFontPromptEntry,
  bundleBookFontsIntoCss,
  type CachedGoogleFont,
  type EnsureCachedResult,
  type FontsCacheFetchers,
  type BundleBookFontsOptions,
} from "./fonts-bundle.js"
export {
  generateFontAssignment,
  buildFontAssignmentConfig,
  type FontAssignmentConfig,
  type FontAssignmentInput,
} from "./font-assignment.js"
export { applyFontToHtml, type FontScope } from "./font-apply.js"
export { loadConfig, loadConfigAsWritten, loadBookConfig, loadBookConfigOverrides, normalizePersistedSectioningMode, BookConfigError, deepMerge } from "./config.js"
export { runFullPipeline, type FullPipelineOptions } from "./pipeline-dag.js"
export {
  runDAG,
  runPipelineDAG,
  type DAGNode,
  type DAGResult,
  type NodeStatus,
  type StepExecutor,
  type PipelineDAGResult,
} from "./dag.js"
export {
  packageEpub,
  type PackageEpubOptions,
} from "./packaging/epub.js"
export { packageWebpub } from "./packaging/webpub.js"
export { readerSettingsFromConfig } from "./reader-settings.js"
export { packagePnld, type PackagePnldOptions } from "./packaging/pnld.js"
export { buildPreviewTailwindCss } from "./tailwind.js"
export { htmlToXhtml } from "./html-semantics.js"
export {
  packageAdtWeb,
  computePackagingInputHash,
  getWordTimestamps,
  buildRuntimeTimecodeMap,
  generateOfflinePreloader,
  type PackageAdtWebOptions,
  type PackageAdtWebResult,
  type ComputePackagingInputHashOptions,
  renderPageHtml,
  resolveReflowableFontChain,
  NAV_HTML,
  type RenderPageOptions,
  buildGlossaryJson,
  buildImageMap,
  buildPreferredImageAltMap,
  buildDecorativeImageIdSet,
  rewriteImageUrls,
  renderQuizHtml,
  type QuizStyle,
  buildQuizAnswers,
  pad3,
  convertLatexToMathml,
} from "./packaging/web.js"
export {
  adtTextFingerprint,
  buildAdtRoundTripManifest,
  collectTranslationBaselines,
  type BuildAdtRoundTripManifestOptions,
} from "./adt-round-trip/manifest.js"
export {
  detectBundleReflowableFont,
  reflowableBodyFontStyle,
} from "./adt-round-trip/font.js"
export {
  ADT_AGENT_GUIDE_VERSION,
  inspectAdtAgentGuide,
  readAdtAgentGuideTemplate,
  renderAdtAgentGuide,
  resolveAdtAgentGuideTemplatePath,
  type AdtAgentGuideContext,
  type AdtAgentGuideInspection,
} from "./adt-round-trip/agent-guide.js"
export {
  resolveQuizPalette,
  deriveQuizPalette,
  paletteWithAccent,
  DEFAULT_QUIZ_PALETTE,
  type QuizPalette,
} from "./quiz-palette.js"
export {
  tallyFontSizes,
  mergeTallies,
  deriveTypeScale,
  deriveTypeScaleFromHistogram,
  readTypeScale,
  TYPE_SCALE_NODE,
  TYPE_SCALE_ITEM,
} from "./type-scale.js"
export {
  readTypography,
  resolveDetectedTypography,
  buildTypographyCss,
  resolveTypographyCss,
  typographyPreservationErrors,
  TYPOGRAPHY_NODE,
  TYPOGRAPHY_ITEM,
} from "./typography.js"
export {
  runAccessibilityAssessment,
  type RunAccessibilityAssessmentOptions,
} from "./accessibility-assessment.js"
export {
  runBrowserAccessibilityAssessment,
  buildBrowserAccessibilityRecheckPlan,
  type RunBrowserAccessibilityAssessmentOptions,
  type BrowserAccessibilityRecheckTarget,
  type BuildBrowserAccessibilityRecheckPlanOptions,
} from "./browser-accessibility-assessment.js"
export { mergeAccessibilityResults } from "./accessibility-assessment-shared.js"
export { processFixedLayoutPages, isFixedLayoutBook } from "./fixed-layout-rendering.js"
export {
  getRenderSectioning,
  getRenderSectioningRow,
  getRenderSectioningSelection,
  getSemanticSectioning,
  renderedSectionId,
  withLegacyRenderingOwnership,
  renderingOwnershipSynchronization,
  withLegacyRenderingOwnership as withLegacyFixedLayoutOwnership,
  resolveRenderedSection,
  renderingOwnershipWarnings,
  FIXED_LAYOUT_SECTIONING_NODE,
  PAGE_SECTIONING_NODE,
} from "./render-sectioning.js"
export {
  createSectionIdFactory,
  collectSpentSectionIds,
  retireSectionIds,
  unassignSignLanguageVideos,
  SectionIdExhaustedError,
  NOTHING_RETIRED,
  type SectionIdRetirementResult,
  type DetachedRecording,
} from "./section-ids.js"
export {
  resolveReadingOrder,
  readReadingOrderQuizzes,
  defaultReadingOrder,
  toPageEntry,
  readingOrderHref,
  type ResolvedItem,
  type ResolvedReadingOrder,
  type PageEntry,
} from "./reading-order.js"
export { orderTocEntries } from "./toc-reading-order.js"
export {
  extractEditableActivity,
  supportsEditableActivity,
  type ExtractResult,
} from "./extract-editable-activity.js"
export { buildActivityOutline, applyActivityHeader } from "./activity-outline.js"
export {
  readEditableActivities,
  enabledEditableActivity,
  remapEditableActivities,
  maskStepperPayloads,
  resolveEditableActivityImages,
  renderEditableActivityHtml,
  renderEditableActivityStaticHtml,
  replaceStepperShellsWithStaticHtml,
  expandImportedStepperShell,
  STEPPER_VARIANT,
  type EditableActivitiesRow,
  type ResolveEditableActivityImageOptions,
  type StepperPayload,
} from "./render-editable-activity.js"
export {
  generateActivityFeedback,
  type ActivityFeedbackConfig,
} from "./activity-feedback.js"

export { inputSignature, outputEvidence, outputIdentityKey, deriveOutputStatus, selectedOutput, summarizeOutputs, summarizeOutputScopes, needsOutputGeneration } from "./output-freshness.js"

export { buildTextCatalogSnapshot, buildElementLocationIndex, findIntroducedCatalogConflict } from "./text-catalog.js"
export type { ElementAudioLocation } from "./text-catalog.js"
export { assignActivityIds, reconcileActivityIds, reconcileTextCatalog, buildImageInventory } from "./catalog-reconciliation.js"

export { coreTtsInputBasis, preparationNeighbors, resolveCoreTtsSpeechCatalog } from "./core-tts.js"
export { reconcileSpeechInputs } from "./speech-inputs.js"

export { withOutputLocations, selectedForGeneration } from "./output-freshness.js"

export { translationInputSignature, translateCatalog } from "./catalog-translation.js"

export { easyReadInputSignature } from "./easy-read.js"

export { readOutputCatalog, captionInputSignature } from "./output-catalog.js"

export { assertOutputPublication } from "./output-freshness.js"

export { computePageSpeechInputSignature, speechPageId, isBatchableSpeechEntry, isPageBatchableSpeech } from "./speech.js"

export { timestampInputSignature } from "./output-catalog.js"

export { scopeLegacyActivityIds } from "./catalog-reconciliation.js"

export { retainedCoreTts, retainedEasyRead, activeEasyRead, retainedTranslation } from "./retained-catalog.js"


export { outputSkipped } from "./output-freshness.js"

export { captureOutputReferences } from "./output-references.js"

export { buildOutputSources, firstCatalogEntries, translatedDisplayEntries } from "./output-sources.js"

export { OutputPublicationConflict } from "./output-freshness.js"

export { materializeGlossaryIds, projectMaterializedGlossary, reconcileGlossaryEditIds } from "./glossary.js"

export { reconcileSectioningIdentities, collectSpentContentIds } from "./sectioning-identity.js"
export { cloneRenderedIdentities, rewriteRenderedIdentityReferences, stampRenderedOwner } from "./rendered-identity.js"

export { indexEasyReadEntries } from "./easy-read.js"

export { diagnoseBook, diagnoseBooks, formatDiagnosis, hasFindings, type BookDiagnosis, type UnownedRendering, type OwnerCandidate } from "./book-doctor.js"
export { reportExtract, reportExtracts, formatExtractReport, hasExtractFindings, diffExtractReports, formatExtractReportDiff, extractReportCsv, type ExtractReport, type ExtractReportDiff, type TaskStats, type PageRow } from "./extract-report.js"
export { formatStepWarnings, pagesSkippedWarning, persistStepCompletion, sectioningUnreadableWarning } from "./step-warnings.js"
export { sourceGenerationBasis, putSourceNodeData, preserveRenderedOwnership, putReflowableRendering, withSourceGenerationTracking, captureSourceGeneration, publishSourceGeneration, getSourceGenerationUpdates, markSourceGenerationNeedsUpdate, keepSourceGeneration, currentSourceInputSignature } from "./source-generation-state.js"

export { collectQuizPages } from "./quiz-generation.js"

export { assertReflowableSectioning, hasFixedLayoutSectioning } from "./render-sectioning.js"

export { renderedContentIds, renderedTextIds, sourceTextIds, sourceContentIds, findIntroducedBlankContentId, findIntroducedDerivedIdCollision, findIntroducedImageAudioCollision } from "./content-ids.js"
export { effectiveSectioningMode, sectioningInvalidationSteps, assertSectioningReplacementSafe, prepareSectioningRun, completeSectioning } from "./sectioning-lifecycle.js"
export { decideExtractRerun, readExtractRerunStatus, type ExtractRerunInput, type ExtractionRecordState } from "./extraction-rerun.js"
export {
  SOURCE_RULES_VERSION,
  SOURCE_THRESHOLDS,
  assessSource,
  pageEvidenceHashes,
  pageInputFromExtractedPage,
  pageInputFromStorage,
  reusableSignals,
  scriptHistogram,
  sourceAssessmentFreshness,
  sourceAssessmentWarning,
  withEvidenceHashes,
  type AssessmentBounds,
  type AssessmentFigure,
  type AssessmentImage,
  type AssessmentTextBlock,
  type PageAssessmentInput,
  type PageEvidenceHash,
  type PageExtractionSettings,
  type PageInputWithoutFingerprint,
  type SourceAssessmentFreshness,
  type SourceAssessmentInput,
  type SourcePageFacts,
  type SourceRule,
  type SourceRuleContext,
  type SourceRuleResult,
} from "./source-assessment.js"
export { SectioningSafetyError } from "./sectioning-errors.js"
export { requiredPartRange, activeSectioningPages, partScopedPages } from "./sectioning-window.js"
export { admitSectioningRun } from "./sectioning-admission.js"
export { sectioningReplacementSignature } from "./sectioning-replacement-signature.js"
export { createStoryboardPublication } from "./storyboard-publication.js"

export { extractionOptionsFromConfig, assessmentSettingsFromConfig, prepareExtractionAdmission, currentExtractionInputs } from "./extraction-admission.js"

export { protectedAuthoredRecords, assertAuthoredReplacement, replacementConfirmed, selectSectioningPages, assertSectioningIdentityHistory, resetSectioningStoryboard, AuthoredReplacementError } from "./authored-output.js"

export { storyboardCoverage, storyboardCoverageByPage, missingStoryboardInputMessage } from "./storyboard-coverage.js"
export { retainedPackageOwnership, PACKAGE_OWNERS_FILE } from "./packaging/bundle-ownership.js"
export { publishedAdtDirectory } from "./packaging/publication-directory.js"
export { packageFilesAvailable, assertPackageFilesAvailable, type MissingPackageAsset, type PackageFilesOptions } from "./packaging/bundle-files.js"
export { isPublicOutputId, publicOutputOwners, ambiguousPublicOutputIds, ambiguousPublicOutputIdsFromOwners, invalidPublicOutputIdentity } from "./public-output-identity.js"

export { storyboardSourceWarnings, captureStoryboardSource, publishSynchronizedStoryboardText } from "./storyboard-source-state.js"

export { assertDerivedPackageFilesAvailable } from "./packaging/derived-bundle-files.js"
// Auto mode (issue #333): the setup recommender.
export { recommendSetup, type RecommendSetupOptions } from "./setup-recommender/index.js"

export {
  createReviewApplicationContext,
  defaultReviewResourceSource,
  projectReviewDescriptor,
  readStoryboardReviewDescriptor,
  prepareStoryboardReviewResources,
  releasePreparedReviewResources,
  validatePreparedReviewResources,
  storyboardReviewEnabled,
  ReviewResourcesUnavailableError,
  type PreparedReviewResources,
  type ReviewResourceFacts,
  type ReviewResourcesUnavailableReason,
} from "./storyboard-review-resources.js"
export { isScreenshotReviewResources, ScreenshotResourcesNotFrozenError, type ScreenshotReviewResources } from "./screenshot-resources.js"

export { ReviewApplicationContextError, type ReviewApplicationContext, type ReviewApplicationContextErrorReason } from "./review-application-context.js"

// API-owned Storyboard input and held-review bindings.
export type { StoryboardInputSources } from "./storyboard-captured-inputs.js"
export type { StoryboardReviewSeam } from "./storyboard-review-seam.js"
export { storyboardScreenshotStagingDir } from "./storyboard-render-dependencies.js"
export { prepareAndAdmitStoryboardOperation } from "./storyboard-operation.js"

export { preparedStoryboardPageFailure, isStoryboardMissingPromptPreparation, prepareStoryboardContextEvidence } from "./storyboard-context-preparation.js"
export { readStoryboardProtection, selectStoryboardPages, assertStoryboardRenderRequest, assertStoryboardConsent } from "./storyboard-admission.js"

export { markStoryboardMerge, storyboardContentEqual } from "./storyboard-preservation.js"

export { readStoryboardSettingsInputs, readStoryboardSettingsPreview, assertStoryboardSettingsConfirmation } from "./storyboard-settings.js"
export { prepareStoryboardSettingsContextPreview, prepareStoryboardSettingsContextTransition, validateStoryboardSettingsContextTransition, finishStoryboardSettingsContextTransition } from "./storyboard-settings-context.js"
export { prepareAndAdmitStoryboardGeneration } from "./storyboard-generation-policy.js"
export { renderOrdinaryStoryboardPage } from "./storyboard-reuse.js"

export { observeStoryboardProtection } from "./storyboard-admission.js"
export { readStoryboardGenerationPlan } from "./storyboard-generation-run.js"
export { storyboardReviewsScreenshots } from "./storyboard-render-dependencies.js"
