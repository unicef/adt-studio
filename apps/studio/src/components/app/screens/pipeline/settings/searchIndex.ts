/**
 * Anchor ids on settings rows. Deep links (`…/settings/<tab>#<anchor>`) scroll the
 * step settings dialog to the row and flash it (see useSettingsAnchor).
 */
export const STEP_SETTINGS_ANCHORS = {
  extractEditingLanguage: "step-extract-editing-language",
  extractImageFilters: "step-extract-image-filters",
  extractImageSize: "step-extract-image-size",
  extractMinComplexity: "step-extract-min-complexity",
  extractMeaningfulness: "step-extract-meaningfulness",
  extractCropping: "step-extract-cropping",
  extractSegmentation: "step-extract-segmentation",
  extractSegmentationMinSide: "step-extract-segmentation-min-side",
  quizzesPagesPerQuiz: "step-quizzes-pages-per-quiz",
  quizzesMatchStyle: "step-quizzes-match-style",
  quizzesSectionTypes: "step-quizzes-section-types",
  easyReadTemplate: "step-easy-read-template",
  easyReadBatchSize: "step-easy-read-batch-size",
  storyboardStyleguide: "step-storyboard-styleguide",
  storyboardTemperature: "step-storyboard-temperature",
  storyboardDisplay: "step-storyboard-display",
  storyboardMatchDesign: "step-storyboard-match-design",
  storyboardMaxIterations: "step-storyboard-max-iterations",
} as const
