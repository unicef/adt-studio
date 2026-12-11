import { msg } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"
import { i18n } from "@lingui/core"
import type { StepName } from "@adt/types"

/**
 * Stage label messages keyed by stage slug.
 * Use with useLingui()'s `_` in React components, or `i18n._` outside React.
 */
export const STAGE_LABEL_MESSAGES: Record<string, MessageDescriptor> = {
  book: msg`Book`,
  extract: msg`Extract`,
  sectioning: msg`Sectioning`,
  storyboard: msg`Storyboard`,
  quizzes: msg`Quizzes`,
  captions: msg`Image descriptions`,
  glossary: msg`Glossary`,
  toc: msg`Table of contents`,
  "easy-read": msg`Easy Read`,
  translate: msg`Languages`,
  speech: msg`Read aloud`,
  package: msg`Package`,
  "sign-language": msg`Sign language`,
  validation: msg`Accessibility check`,
  preview: msg`Preview`,
  publish: msg`Sharing`,
  export: msg`Export`,
}

export const STAGE_RUNNING_LABEL_MESSAGES: Record<string, MessageDescriptor> = {
  book: msg`Loading Book...`,
  extract: msg`Extracting...`,
  sectioning: msg`Sectioning Pages...`,
  storyboard: msg`Building Storyboard...`,
  quizzes: msg`Writing quizzes…`,
  captions: msg`Describing images…`,
  glossary: msg`Writing the glossary…`,
  toc: msg`Making the table of contents…`,
  "easy-read": msg`Writing Easy Read text…`,
  translate: msg`Translating…`,
  speech: msg`Recording read aloud…`,
  "sign-language": msg`Adding sign language…`,
  validation: msg`Checking the book…`,
  preview: msg`Building Preview...`,
  publish: msg`Sharing...`,
  export: msg`Exporting...`,
}

export const STAGE_DESCRIPTION_MESSAGES: Record<string, MessageDescriptor> = {
  extract: msg`Extract text and images from each page of the PDF using AI-powered analysis.`,
  sectioning: msg`Structure each page into a content tree of sections and nodes for downstream rendering.`,
  storyboard: msg`Arrange extracted content into a structured storyboard with pages, sections, and layouts.`,
  quizzes: msg`Generate comprehension quizzes and activities based on the book content.`,
  captions: msg`Write a short description of every image to improve accessibility.`,
  glossary: msg`Build a glossary of key terms and definitions found in the text.`,
  toc: msg`Generate and customize the table of contents for the book navigation.`,
  "easy-read": msg`Generate and edit Easy Read text blocks for the ADT accessibility toggle.`,
  translate: msg`Translate the book content to output languages.`,
  speech: msg`Generate audio narration for the book content.`,
  "sign-language": msg`Upload and assign sign language videos to book pages.`,
  validation: msg`Run whole-book validation checks and configure accessibility assessment settings.`,
  preview: msg`Package and preview the final ADT web application.`,
  publish: msg`Put the book online for readers and reviewers, and manage the link.`,
  export: msg`Export the packaged book and related artifacts for delivery.`,
}

export const STEP_LABEL_MESSAGES: Record<StepName, MessageDescriptor> = {
  extract: msg`PDF Extraction`,
  metadata: msg`Metadata`,
  "book-summary": msg`Book Summary`,
  "book-outline": msg`Book Outline`,
  "image-filtering": msg`Image Filtering`,
  "image-segmentation": msg`Image Segmentation`,
  "image-cropping": msg`Image Cropping`,
  "image-meaningfulness": msg`Image Meaningfulness`,
  translation: msg`Translation`,
  "page-sectioning": msg`Page Sectioning`,
  "web-rendering": msg`Web Rendering`,
  "quiz-generation": msg`Quiz Generation`,
  "image-captioning": msg`Describing images`,
  glossary: msg`Glossary Generation`,
  "toc-generation": msg`Table of Contents`,
  "text-catalog": msg`Text Catalog`,
  "easy-read": msg`Easy Read`,
  "catalog-translation": msg`Catalog Translation`,
  "core-tts-catalog": msg`Speech Preparation`,
  "image-translation": msg`Image Translation`,
  tts: msg`Speech Generation`,
  "word-timestamps": msg`Word Highlighting`,
  "package-web": msg`Web Package`,
  "accessibility-assessment": msg`Accessibility Assessment`,
}

export const STEP_DESCRIPTION_MESSAGES: Record<string, MessageDescriptor> = {
  extract: msg`Extracts text and image data from each page of the PDF.`,
  metadata: msg`Pulls the book's metadata — title, author, language — from the PDF.`,
  "book-summary": msg`Generates a short summary of the book used to seed downstream prompts.`,
  "book-outline": msg`Analyzes the complete book to identify a consistent heading hierarchy.`,
  "image-filtering": msg`Filters out decorative or non-content images on each page.`,
  "image-segmentation": msg`Groups image regions into discrete illustrations on each page.`,
  "image-meaningfulness": msg`Scores each image for how much it contributes to the book's meaning.`,
  "image-cropping": msg`Crops each image to its visible bounding box.`,
  "page-sectioning": msg`Structures each page into a tree of sections and nodes.`,
  translation: msg`Translates extracted page text into the target languages.`,
  "web-rendering": msg`Renders each page into the storyboard layout used by the web reader.`,
  "quiz-generation": msg`Generates comprehension questions and activities from the book.`,
  "image-captioning": msg`Generates descriptive alt-text for images so screen readers can describe them.`,
  glossary: msg`Builds a glossary of key terms and definitions found in the text.`,
  "toc-generation": msg`Builds the table of contents from the book's sections.`,
  "text-catalog": msg`Collects all translatable text into a single catalog.`,
  "catalog-translation": msg`Translates the catalog into each target language.`,
  "image-translation": msg`Translates text embedded in images — labels, captions, signs.`,
  tts: msg`Synthesizes narration audio for each page.`,
  "word-timestamps": msg`Aligns narration with text to enable word-level highlighting.`,
  "package-web": msg`Bundles the rendered book into a deployable web package.`,
  "accessibility-assessment": msg`Runs accessibility checks against the packaged book.`,
}

/** Labels for the stage groups (`StageGroup` in stage-config), keyed by group. */
export const STAGE_GROUP_LABEL_MESSAGES: Record<string, MessageDescriptor> = {
  convert: msg`Core Pipeline`,
  enhancements: msg`Enhancements`,
  localization: msg`Localization`,
  packaging: msg`Packaging`,
}

/**
 * Status words for a stage, exposed to screen readers (the sidebar otherwise
 * conveys status only via icon color and a spinner ring).
 */
export const STAGE_STATUS_LABEL_MESSAGES: Record<string, MessageDescriptor> = {
  idle: msg`not started`,
  queued: msg`queued`,
  running: msg`in progress`,
  done: msg`done`,
  error: msg`failed`,
  "needs-update": msg`needs update`,
  "output-available": msg`output available`,
}

/** Resolve a stage label message descriptor to a translated string. Safe to call outside React. */
export const FRIENDLY_STAGE_LABEL_MESSAGES: Record<string, MessageDescriptor> = {
  captions: msg`Image descriptions`,
  speech: msg`Read aloud`,
  translate: msg`Languages`,
  validation: msg`Accessibility check`,
}

const FRIENDLY_STAGE_RUNNING_LABEL_MESSAGES: Record<string, MessageDescriptor> = {
  captions: msg`Describing the images…`,
  speech: msg`Creating the audio…`,
  translate: msg`Translating…`,
  validation: msg`Checking accessibility…`,
}

const FRIENDLY_STAGE_DESCRIPTION_MESSAGES: Record<string, MessageDescriptor> = {
  captions: msg`Written descriptions of every picture, read out by screen readers.`,
  speech: msg`Every text read aloud, with words highlighted as they are spoken.`,
  translate: msg`Translate the book into other languages, like Portuguese or Spanish.`,
  validation: msg`An accessibility check of the finished book. Readers never see it.`,
}

const FRIENDLY_STEP_LABEL_MESSAGES: Record<string, MessageDescriptor> = {
  extract: msg`Reading the PDF`,
  "page-sectioning": msg`Finding text and pictures`,
  translation: msg`Translating page text`,
  "web-rendering": msg`Laying out pages`,
  "image-captioning": msg`Describing images`,
  "catalog-translation": msg`Translating text`,
  "image-translation": msg`Translating images`,
  tts: msg`Recording audio`,
  "word-timestamps": msg`Highlighting words`,
  "package-web": msg`Packaging the book`,
  "accessibility-assessment": msg`Checking accessibility`,
}

let friendlyStageNames: () => boolean = () => false

export function setFriendlyStageNames(isOn: () => boolean) {
  friendlyStageNames = isOn
}

export function usesFriendlyStageNames(): boolean {
  return friendlyStageNames()
}

export function getStageLabelI18n(slug: string): string {
  const descriptor = (friendlyStageNames() && FRIENDLY_STAGE_LABEL_MESSAGES[slug]) || STAGE_LABEL_MESSAGES[slug]
  return descriptor ? i18n._(descriptor) : slug
}

/** Resolve a stage group key (convert/enhancements/localization/packaging) to a translated label. */
export function getStageGroupLabelI18n(group: string): string {
  const descriptor = STAGE_GROUP_LABEL_MESSAGES[group]
  return descriptor ? i18n._(descriptor) : group
}

/** Resolve a stage status (idle/queued/running/done/error/needs-update) to a translated word. */
export function getStageStatusLabelI18n(status: string): string {
  const descriptor = STAGE_STATUS_LABEL_MESSAGES[status]
  return descriptor ? i18n._(descriptor) : status
}

/** Resolve a stage running label message descriptor to a translated string. Safe to call outside React. */
export function getStageRunningLabelI18n(slug: string): string {
  const descriptor = (friendlyStageNames() && FRIENDLY_STAGE_RUNNING_LABEL_MESSAGES[slug]) || STAGE_RUNNING_LABEL_MESSAGES[slug]
  return descriptor ? i18n._(descriptor) : slug
}

/** Resolve a stage description message descriptor to a translated string. Safe to call outside React. */
export function getStageDescriptionI18n(slug: string): string | undefined {
  const descriptor = (friendlyStageNames() && FRIENDLY_STAGE_DESCRIPTION_MESSAGES[slug]) || STAGE_DESCRIPTION_MESSAGES[slug]
  return descriptor ? i18n._(descriptor) : undefined
}

/** Resolve a step label message descriptor to a translated string. Safe to call outside React. */
export function getStepLabelI18n(slug: string): string {
  const descriptor = (friendlyStageNames() && FRIENDLY_STEP_LABEL_MESSAGES[slug]) || STEP_LABEL_MESSAGES[slug as StepName]
  return descriptor ? i18n._(descriptor) : slug
}

/** Resolve a step description message descriptor to a translated string. Safe to call outside React. */
export function getStepDescriptionI18n(slug: string): string | undefined {
  const descriptor = STEP_DESCRIPTION_MESSAGES[slug]
  return descriptor ? i18n._(descriptor) : undefined
}
