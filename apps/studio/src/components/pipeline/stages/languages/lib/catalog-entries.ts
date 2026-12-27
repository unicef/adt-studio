/**
 * Classifies a text-catalog entry by its id pattern. Catalog entries cover
 * regular text, image captions, quiz answers, and glossary terms — each
 * stage's UI surfaces these as separate sub-categories.
 *
 * Classification is shared with the pipeline via `getTextCatalogCategory`
 * in @adt/types so read-aloud exclusions resolve identically in the UI and
 * during TTS generation/packaging.
 */
import {
  getTextCatalogCategory,
  isAuthoredElementAudioId,
  isImageId,
  isTtsExcluded,
  sectionIdOfAnswerTextId,
  type AuthoredElementAudioIds,
  type TextCatalogCategory,
  type TtsExclusionConfig,
  type TextCatalogEntry,
} from "@adt/types"

const GLOSSARY_ID_RE = /^gl(?:\d{3}|_manual_)/
const EASY_READ_ID_RE = /_easy_read$/

/** Authored element audio is speech-only and has its own inspector; it must
 *  not appear as a text/translation/Core TTS row in the Languages stage.
 *  The artifact-derived set decides what is authored, never the id suffix. */
export function isElementAudioCatalogEntry(
  id: string,
  authoredElementAudioIds: AuthoredElementAudioIds,
): boolean {
  return isAuthoredElementAudioId(id, authoredElementAudioIds)
}

export type CatalogCategory = "all" | TextCatalogCategory

export function isImageEntry(id: string): boolean {
  // The shared rule, not a local regex: the row's thumbnail and its category
  // must agree (#970).
  return isImageId(id)
}

export function isAnswerEntry(id: string): boolean {
  // Shares @adt/types' definition rather than a local regex: answer ids are the
  // one catalog id derived from a sectionId, and retirement resolves the owner
  // with the same function.
  return sectionIdOfAnswerTextId(id) !== null
}

export function isGlossaryEntry(id: string): boolean {
  return GLOSSARY_ID_RE.test(id)
}

export function isEasyReadEntry(id: string): boolean {
  return EASY_READ_ID_RE.test(id)
}

export function getEntryCategory(
  id: string,
  authoredElementAudioIds: AuthoredElementAudioIds,
): CatalogCategory {
  return getTextCatalogCategory(id, authoredElementAudioIds)
}

export function entryBelongsToPage(entry: TextCatalogEntry, pageId: string): boolean {
  return entry.locations ? entry.locations.some((location) => location.pageId === pageId) : entry.id.startsWith(`${pageId}_`)
}

/** Read-aloud exclusion state of an entry, split by cause so the UI can
 * distinguish an individually muted entry (toggleable per row) from one
 * muted by its content type in the speech settings. */
export interface EntryTtsExclusion {
  excluded: boolean
  /** Muted via speech settings' content-type switches */
  byCategory: boolean
  /** Muted individually (its own id, or its source entry for easy-read variants) */
  byId: boolean
}

export function getEntryTtsExclusion(
  id: string,
  config: TtsExclusionConfig | null | undefined,
  authoredElementAudioIds: AuthoredElementAudioIds,
): EntryTtsExclusion {
  const byId = isTtsExcluded(id, {
    excluded_text_ids: config?.excluded_text_ids,
  }, authoredElementAudioIds)
  const byCategory =
    !byId &&
    isTtsExcluded(id, { excluded_categories: config?.excluded_categories }, authoredElementAudioIds)
  return { excluded: byId || byCategory, byCategory, byId }
}
