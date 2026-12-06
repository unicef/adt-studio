import type { AdtImportedActivityReview, AdtImportNotKeptString } from "@adt/types"

export interface ImportedAdtSeedResult {
  label: string
  title: string
  sourceFileName: string | null
  createdAt: string
  coverBase64: string | null
  sourceLanguage: string
  outputLanguages: string[]
  runtimeFeatures: Record<string, boolean>
  pageCount: number
  catalogEntryCount: number
  glossaryEntryCount: number
  tocEntryCount: number
  translationLanguageCount: number
  recoveredHtmlEntryCount: number
  ignoredHtmlEntryCount: number
  contentChanged: boolean
  /** Strings the import did not keep, and why (SPEC-0031 D3). */
  notKept: AdtImportNotKeptString[]
}



export interface AdtImportInProgressMarker {
  version: 1
  createdAt: string
  sourceLabel: string
  sourceFileName: string | null
  /** The seeding process; absent on markers written before it was recorded. */
  pid?: number
  hostname?: string
}
