import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"

import {
  ADT_EDITING_CONTRACT_VERSION,
  ADT_ROUND_TRIP_FORMAT_VERSION,
  AdtRoundTripManifest,
  type AdtExportLineage,
  type ContentFrame,
  type TextCatalogOutput,
} from "@adt/types"
import { DomUtils, parseDocument } from "htmlparser2"
import { canonicalJson } from "@adt/types/fingerprint"

import { getBaseLanguage } from "../language-context.js"
import { inspectImportedActivity } from "./activity.js"
import { isImportedFixedLayoutPage } from "./fixed-layout.js"
import { inspectImportedHtmlContract } from "./html.js"
import { readContentFrame } from "./content-frame.js"

export interface AdtRoundTripManifestPage {
  section_id: string
  href: string
}

export interface BuildAdtRoundTripManifestOptions {
  adtDir: string
  contentDir: string
  label: string
  title: string
  language: string
  outputLanguages: string[]
  pageList: readonly AdtRoundTripManifestPage[]
  catalog: TextCatalogOutput
  catalogVersion: number | null
  easyReadEntries: ReadonlyArray<{ id: string }>
  glossaryVersion: number | null
  tocVersion: number | null
  translationBaselines: Record<string, number>
  lineage?: AdtExportLineage
  /** Called for each page the importer would refuse, so the packager can say
   * so instead of shipping a bundle that silently fails re-import. */
  onContractIssues?: (href: string, issueCodes: string[]) => void
}

function hashBuffer(value: Uint8Array): string {
  return createHash("sha256").update(value).digest("hex")
}

function fingerprintIds(ids: Iterable<string>): string {
  return createHash("sha256")
    .update(JSON.stringify([...new Set(ids)].sort((a, b) => a.localeCompare(b))))
    .digest("hex")
}

/**
 * Fingerprint of one exported display text, recorded per locale in
 * `frozen.textFingerprints` and recomputed by import to tell which entries
 * changed after export. Truncated: it detects edits, it does not secure them.
 */
export function adtTextFingerprint(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16)
}

function readTextFingerprints(contentDir: string, languages: readonly string[]): Record<string, Record<string, string>> {
  const fingerprints: Record<string, Record<string, string>> = {}
  for (const language of new Set(languages)) {
    const filePath = path.join(contentDir, "i18n", language, "texts.json")
    if (!fs.existsSync(filePath)) continue
    const texts: unknown = JSON.parse(fs.readFileSync(filePath, "utf-8"))
    if (!texts || typeof texts !== "object" || Array.isArray(texts)) continue
    const locale: Record<string, string> = {}
    for (const [id, text] of Object.entries(texts)) {
      if (typeof text === "string") locale[id] = adtTextFingerprint(text)
    }
    fingerprints[language] = locale
  }
  return fingerprints
}

function hashJsonFile(filePath: string): string {
  return hashBuffer(Buffer.from(canonicalJson(JSON.parse(fs.readFileSync(filePath, "utf-8")))))
}

/** Baseline versions for every non-source translation the book currently has,
 * so an import can tell which languages moved since this export. */
export function collectTranslationBaselines(
  language: string,
  outputLanguages: string[],
  getRow: (language: string) => { version: number } | null | undefined,
): Record<string, number> {
  const baselines: Record<string, number> = {}
  for (const lang of outputLanguages) {
    if (getBaseLanguage(lang) === getBaseLanguage(language)) continue
    const row = getRow(lang) ?? getRow(lang.replace("-", "_"))
    if (row) baselines[lang] = row.version
  }
  return baselines
}

/**
 * Build the `manifest.json` editing contract for an exported ADT bundle.
 *
 * Written after every supported projection is final but before the offline
 * preloader snapshots JSON resources, because it fingerprints the page HTML as
 * it will actually ship. The declared data-ids are collected with the same
 * inspection the importer re-runs, so the contract stays self-consistent
 * across a round trip.
 */
export function buildAdtRoundTripManifest(
  options: BuildAdtRoundTripManifestOptions,
): AdtRoundTripManifest {
  const {
    adtDir, contentDir, label, title, language, outputLanguages, pageList,
    catalog, catalogVersion, easyReadEntries, glossaryVersion, tocVersion,
    translationBaselines, lineage, onContractIssues,
  } = options

  const sourceTextsPath = path.join(contentDir, "i18n", language, "texts.json")
  const pageHtmlFingerprints: Record<string, string> = {}
  const contentFrames: Record<string, ContentFrame | null> = {}
  const pageDataIds: Record<string, string[]> = {}
  const activities: Array<{ sectionId: string; href: string; type: string }> = []
  const nonActivities: Array<{ sectionId: string; href: string }> = []

  const imageAltFingerprints: Record<string, string> = {}
  const pageByHref = new Map(pageList.map((page) => [page.href, page]))
  for (const [href, page] of pageByHref) {
    const filePath = path.join(adtDir, href)
    if (!fs.existsSync(filePath)) continue
    pageHtmlFingerprints[href] = hashBuffer(fs.readFileSync(filePath))
    const html = fs.readFileSync(filePath, "utf8")
    contentFrames[href] = readContentFrame(html)
    for (const image of DomUtils.findAll(
      (el) => el.name === "img" && Boolean(el.attribs?.["data-id"]),
      parseDocument(html).children,
    )) {
      const imageId = image.attribs["data-id"]
      if (!Object.hasOwn(imageAltFingerprints, imageId)) {
        imageAltFingerprints[imageId] = adtTextFingerprint(image.attribs.alt ?? "")
      }
    }
    const allowSectionDataId = page.section_id.startsWith("qz")
    // A fixed-layout page has no semantic <section>; its data-ids hang directly
    // off #content.
    const fixedLayoutPage = isImportedFixedLayoutPage(html)
    const contract = inspectImportedHtmlContract(
      html,
      page.section_id,
      { allowSectionDataId, fixedLayoutPage },
    )
    pageDataIds[href] = contract.dataIds
    if (contract.issues.length > 0) {
      onContractIssues?.(href, contract.issues.map((issue) => issue.code))
    }
    const activity = inspectImportedActivity(html, page.section_id, { allowSectionDataId })
    if (activity.isActivity && activity.sectionType) {
      activities.push({ sectionId: page.section_id, href, type: activity.sectionType })
    } else if (activity.explicitNonActivity || activity.signals.length > 0) {
      // Interactive reader controls are not necessarily learning activities.
      // Record that negative classification so a future import does not ask the
      // user or an agent to classify the same page again.
      nonActivities.push({ sectionId: page.section_id, href })
    }
  }

  return AdtRoundTripManifest.parse({
    formatVersion: ADT_ROUND_TRIP_FORMAT_VERSION,
    editingContract: {
      version: ADT_EDITING_CONTRACT_VERSION,
      pageOrder: pageList.map((page) => ({ sectionId: page.section_id, href: page.href })),
      pageDataIds,
      activities,
      nonActivities,
    },
    book: { label, title },
    ...(lineage ? { lineage } : {}),
    languages: { source: language, output: outputLanguages },
    baselines: {
      glossary: glossaryVersion,
      tocGeneration: tocVersion,
      textCatalogTranslations: translationBaselines,
    },
    textCatalog: {
      version: catalogVersion,
      idFingerprint: fingerprintIds(catalog.entries.map((entry) => entry.id)),
    },
    translatableText: {
      idFingerprint: fingerprintIds([
        ...catalog.entries.map((entry) => entry.id),
        ...easyReadEntries.map((entry) => entry.id),
      ]),
    },
    frozen: {
      ...(fs.existsSync(sourceTextsPath)
        ? { sourceTextsFingerprint: hashJsonFile(sourceTextsPath) }
        : {}),
      pageHtmlFingerprints,
      textFingerprints: readTextFingerprints(contentDir, [language, ...outputLanguages]),
      imageAltFingerprints,
      contentFrames,
    },
  })
}
