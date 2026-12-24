import { describe, expect, it } from "vitest"
import {
  MIN_TEXT_LAYER_CHARS,
  SOURCE_FINDING_KINDS,
  SOURCE_SEVERITY_ORDER,
  SourceAssessment,
  SourceAssessmentOutdatedStepWarning,
  SourceAssessmentStepWarning,
  SourceFinding,
  SourceFindingKind,
  SourcePageRollup,
  SourcePageSignals,
  SourceParam,
  SourceRecommendation,
  SourceSeverity,
  TextProfile,
} from "../source-assessment.js"
import * as barrel from "../index.js"

/** The smallest assessment the contract accepts: an assessed book with no pages or findings. */
function minimalAssessment(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    generatedAt: "2026-11-23T00:00:00.000Z",
    rulesVersion: 1,
    trigger: "extract",
    assessedExtraction: null,
    source: {
      producer: null,
      creator: null,
      format: null,
      encryption: null,
      totalPagesInPdf: 0,
      bytes: 0,
      producerFamily: "other",
      permissions: null,
      structure: null,
    },
    settings: {
      figureExtractionMode: "auto",
      removeWatermarks: false,
      spreadMode: false,
      spreadPairs: [],
      startPage: null,
      endPage: null,
      editingLanguage: null,
      segmentationEnabled: false,
    },
    summary: {
      readiness: "ready",
      pageCount: 0,
      pagesWithText: 0,
      pagesWithFindings: 0,
      counts: { info: 0, warning: 0, critical: 0 },
      textProfile: "text-rich",
      incomplete: [],
      coverage: "complete",
      incompletePages: 0,
    },
    findings: [],
    pages: [],
  }
}

function finding(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "text-layer-empty",
    kind: "text-layer-empty",
    severity: "critical",
    pageIds: ["pg001"],
    params: { count: 1, total: 1, ratio: 1 },
    evidence: [{ pageId: "pg001" }],
    recommendation: { type: "action", action: "get-text-pdf" },
    ...overrides,
  }
}

describe("SourceAssessment", () => {
  it("parses a minimal assessment", () => {
    expect(SourceAssessment.safeParse(minimalAssessment()).success).toBe(true)
  })

  it("parses findings, page rollups, signals and incomplete entries", () => {
    const signals = {
      inkFraction: 0.1234,
      unmappedGlyphs: 0,
      totalGlyphs: 10,
      invisibleGlyphs: 0,
      replacementChars: 0,
      imageDecodeFailed: 0,
      figureRenderFailed: 0,
      orientationNotApplied: 0,
      rotate: 0,
      cropBoxDiffers: false,
      trimBoxDiffers: true,
      occludedRasters: [{ imageId: "pg001_im001", coveredRatio: 0.4, byKind: "fill" }],
      rasters: [{ imageId: "pg001_im001", colorClass: "cmyk", imageMask: false, softMask: true }],
      annotations: 0,
      truncated: ["raster-occluded"],
    }
    expect(SourcePageSignals.safeParse(signals).success).toBe(true)
    // The text-stamp count is optional: a version written before PR 3c has none.
    expect(SourcePageSignals.parse({ ...signals, textWatermarkSignatures: 2 }).textWatermarkSignatures).toBe(2)
    expect(SourcePageSignals.safeParse({ ...signals, textWatermarkSignatures: 1.5 }).success).toBe(false)

    const base = minimalAssessment()
    const parsed = SourceAssessment.safeParse({
      ...base,
      summary: {
        ...(base.summary as Record<string, unknown>),
        readiness: "poor",
        incomplete: [{ kind: "raster-occluded", reason: "budget", pageIds: ["pg001"] }],
        coverage: "partial",
        incompletePages: 1,
      },
      findings: [finding()],
      pages: [
        {
          pageId: "pg001",
          pageNumber: 1,
          evidenceHash: "3f1c0a",
          textChars: 0,
          imageCount: 1,
          pageType: "scanned",
          kinds: ["text-layer-empty"],
          severity: "critical",
          unevaluated: ["raster-occluded"],
          signals,
        },
        {
          pageId: "pg002",
          pageNumber: 2,
          evidenceHash: "9b77e2",
          textChars: 900,
          imageCount: 0,
          pageType: "digital",
          kinds: [],
          severity: null,
          unevaluated: [],
          signals: null,
        },
      ],
    })
    expect(parsed.success).toBe(true)
  })

  it("rejects an unknown schema version, trigger or page type", () => {
    expect(SourceAssessment.safeParse({ ...minimalAssessment(), schemaVersion: 2 }).success).toBe(false)
    expect(SourceAssessment.safeParse({ ...minimalAssessment(), trigger: "manual" }).success).toBe(false)
    expect(SourcePageRollup.safeParse({
      pageId: "pg001",
      pageNumber: 1,
      textChars: 0,
      imageCount: 0,
      pageType: "photo",
      kinds: [],
      severity: null,
      unevaluated: [],
      signals: null,
    }).success).toBe(false)
  })

  it("requires nullable fields to be present, as null", () => {
    const base = minimalAssessment()
    const without = (key: string, inner?: string): Record<string, unknown> => {
      if (!inner) {
        const { [key]: _dropped, ...rest } = base
        return rest
      }
      const { [inner]: _dropped, ...rest } = base[key] as Record<string, unknown>
      return { ...base, [key]: rest }
    }
    expect(SourceAssessment.safeParse(without("assessedExtraction")).success).toBe(false)
    expect(SourceAssessment.safeParse(without("source", "permissions")).success).toBe(false)
    expect(SourceAssessment.safeParse(without("source", "structure")).success).toBe(false)
    expect(SourceAssessment.safeParse(without("settings", "startPage")).success).toBe(false)
    expect(SourceAssessment.safeParse(without("settings", "editingLanguage")).success).toBe(false)
    const rollup = { pageId: "pg001", pageNumber: 1, evidenceHash: "3f1c0a", textChars: 0, imageCount: 0, pageType: "digital", kinds: [], unevaluated: [] }
    expect(SourcePageRollup.safeParse({ ...rollup, severity: null, signals: null }).success).toBe(true)
    expect(SourcePageRollup.safeParse({ ...rollup, signals: null }).success).toBe(false)
    expect(SourcePageRollup.safeParse({ ...rollup, severity: null }).success).toBe(false)
  })

  it("rejects fractional counts, unknown reasons and families, and more than 20 layer names", () => {
    const base = minimalAssessment()
    const summary = base.summary as Record<string, unknown>
    const source = base.source as Record<string, unknown>
    expect(SourceAssessment.safeParse({ ...base, summary: { ...summary, incompletePages: 0.5 } }).success).toBe(false)
    expect(SourceAssessment.safeParse({ ...base, rulesVersion: 1.5 }).success).toBe(false)
    expect(SourceAssessment.safeParse({
      ...base, summary: { ...summary, incomplete: [{ kind: "raster-occluded", reason: "skipped", pageIds: [] }] },
    }).success).toBe(false)
    expect(SourceAssessment.safeParse({ ...base, source: { ...source, producerFamily: "latex" } }).success).toBe(false)
    const structure = {
      layers: 21, layersOffByDefault: 0, xfa: false, needsRendering: false, portfolio: false,
      embeddedFiles: 0, tagged: false, repaired: false,
    }
    const names = (count: number) => Array.from({ length: count }, (_, i) => `Layer ${i}`)
    expect(SourceAssessment.safeParse({ ...base, source: { ...source, structure: { ...structure, layerNames: names(20) } } }).success).toBe(true)
    expect(SourceAssessment.safeParse({ ...base, source: { ...source, structure: { ...structure, layerNames: names(21) } } }).success).toBe(false)
  })

  it("requires coverage beside readiness in the summary", () => {
    const base = minimalAssessment()
    const { coverage: _coverage, ...summary } = base.summary as Record<string, unknown>
    expect(SourceAssessment.safeParse({ ...base, summary }).success).toBe(false)
  })
})

describe("SourceRecommendation", () => {
  it("parses a setting recommendation without a value", () => {
    const parsed = SourceRecommendation.safeParse({ type: "setting", key: "editing_language" })
    expect(parsed.success).toBe(true)
  })

  it("parses setting values and action params", () => {
    expect(SourceRecommendation.safeParse({ type: "setting", key: "figure_extraction_mode", value: "auto" }).success).toBe(true)
    expect(SourceRecommendation.safeParse({ type: "setting", key: "remove_watermarks", value: true }).success).toBe(true)
    expect(SourceRecommendation.safeParse({ type: "action", action: "mark-spreads", params: { leads: [2, 4] } }).success).toBe(true)
    expect(SourceRecommendation.safeParse({ type: "action", action: "none" }).success).toBe(true)
  })

  it("rejects an unknown setting key or action", () => {
    expect(SourceRecommendation.safeParse({ type: "setting", key: "spread_mode", value: true }).success).toBe(false)
    expect(SourceRecommendation.safeParse({ type: "action", action: "re-extract" }).success).toBe(false)
  })

  it("rejects a recommendation that mixes the two shapes", () => {
    expect(SourceRecommendation.safeParse({ type: "setting", action: "none" }).success).toBe(false)
    expect(SourceRecommendation.safeParse({ type: "action", key: "remove_watermarks" }).success).toBe(false)
  })
})

describe("SourceFinding", () => {
  it("accepts 50 evidence entries and rejects 51", () => {
    const evidence = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ pageId: `pg${String(index + 1).padStart(3, "0")}` }))
    expect(SourceFinding.safeParse(finding({ evidence: evidence(50) })).success).toBe(true)
    expect(SourceFinding.safeParse(finding({ evidence: evidence(51) })).success).toBe(false)
  })

  it("rejects a kind outside the enum", () => {
    expect(SourceFinding.safeParse(finding({ kind: "font-risk" })).success).toBe(false)
  })
})

describe("SourceParam", () => {
  it("accepts scalars and flat lists", () => {
    for (const value of [3, "auto", true, [1, 2, 3], ["Layer 1", "Layer 2"]]) {
      expect(SourceParam.safeParse(value).success).toBe(true)
    }
  })

  it("rejects objects, nulls and string lists longer than 20", () => {
    expect(SourceParam.safeParse({ text: 1, image: 2 }).success).toBe(false)
    expect(SourceParam.safeParse([{ pageId: "pg001" }]).success).toBe(false)
    expect(SourceParam.safeParse(null).success).toBe(false)
    expect(SourceParam.safeParse(Array.from({ length: 21 }, (_, index) => `layer ${index}`)).success).toBe(false)
  })
})

describe("source assessment constants", () => {
  it("lists the 25 finding kinds from the enum", () => {
    expect(SOURCE_FINDING_KINDS).toHaveLength(25)
    expect(SOURCE_FINDING_KINDS).toEqual(SourceFindingKind.options)
    // Studio's message tables and stored nodes key on these names: a rename is a contract change.
    expect([...SOURCE_FINDING_KINDS]).toEqual([
      "text-layer-empty", "ink-without-text", "blank-page", "text-unmapped-glyphs", "script-mismatch",
      "hidden-text-layer", "mixed-page-types",
      "raster-overlay-split", "raster-tiles", "raster-occluded", "figure-render-holes", "whole-page-figure",
      "low-resolution-raster", "needs-convert-colorspace", "layered-artwork", "image-decode-failed", "duplicate-images",
      "page-geometry", "spreads-unmarked", "watermark-detected", "pdf-encrypted", "optional-content",
      "pdf-container", "book-scale", "shape-flood",
    ])
    expect(new Set(SOURCE_FINDING_KINDS).size).toBe(25)
  })

  it("orders severities from least to most severe", () => {
    expect(SOURCE_SEVERITY_ORDER).toEqual(["info", "warning", "critical"])
    expect([...SOURCE_SEVERITY_ORDER].sort()).toEqual([...SourceSeverity.options].sort())
  })

  it("fixes the text-layer threshold and the text profiles", () => {
    expect(MIN_TEXT_LAYER_CHARS).toBe(20)
    expect(TextProfile.options).toEqual(["image-only", "weak", "text-rich"])
  })
})

describe("SourcePageRollup", () => {
  const rollup = {
    pageId: "pg004",
    pageNumber: 4,
    evidenceHash: "3f1c0a",
    textChars: 120,
    imageCount: 2,
    pageType: "digital",
    kinds: [],
    severity: null,
    unevaluated: [],
    signals: null,
  }

  it("AC-43: a page rollup records the fingerprint of the page's stored extraction output", () => {
    expect(SourcePageRollup.parse(rollup).evidenceHash).toBe("3f1c0a")
  })

  it("AC-43: a page rollup without a fingerprint, or with one that is not text, is rejected", () => {
    const { evidenceHash: _omitted, ...withoutHash } = rollup
    expect(SourcePageRollup.safeParse(withoutHash).success).toBe(false)
    expect(SourcePageRollup.safeParse({ ...rollup, evidenceHash: null }).success).toBe(false)
    expect(SourcePageRollup.safeParse({ ...rollup, evidenceHash: 42 }).success).toBe(false)
  })

  it("AC-43: an assessment whose page has no fingerprint does not parse", () => {
    const { evidenceHash: _omitted, ...withoutHash } = rollup
    expect(SourceAssessment.safeParse({ ...minimalAssessment(), pages: [rollup] }).success).toBe(true)
    expect(SourceAssessment.safeParse({ ...minimalAssessment(), pages: [withoutHash] }).success).toBe(false)
  })
})

describe("SourceAssessmentOutdatedStepWarning", () => {
  it("AC-43: parses the warning that stands in when the pages changed after the assessment", () => {
    expect(SourceAssessmentOutdatedStepWarning.parse({ kind: "source-assessment-outdated" })).toEqual({ kind: "source-assessment-outdated" })
  })

  it("AC-43: carries no counts, so an out-of-date grade cannot travel with it", () => {
    const parsed = SourceAssessmentOutdatedStepWarning.parse({ kind: "source-assessment-outdated", warning: 2, critical: 1, incompletePages: 0 })
    expect(parsed).toEqual({ kind: "source-assessment-outdated" })
  })

  it("AC-43: is a different member from the source-assessment warning", () => {
    expect(SourceAssessmentOutdatedStepWarning.safeParse({ kind: "source-assessment", warning: 2, critical: 1, incompletePages: 0 }).success).toBe(false)
    expect(SourceAssessmentStepWarning.safeParse({ kind: "source-assessment-outdated", warning: 2, critical: 1, incompletePages: 0 }).success).toBe(false)
  })
})

describe("SourceAssessmentStepWarning", () => {
  it("parses the extract step's warning member", () => {
    const warning = { kind: "source-assessment", warning: 2, critical: 1, incompletePages: 0 }
    expect(SourceAssessmentStepWarning.parse(warning)).toEqual(warning)
  })

  it("rejects another kind or a missing count", () => {
    expect(SourceAssessmentStepWarning.safeParse({ kind: "pages-skipped", warning: 0, critical: 0, incompletePages: 0 }).success).toBe(false)
    expect(SourceAssessmentStepWarning.safeParse({ kind: "source-assessment", warning: 1, critical: 0 }).success).toBe(false)
    expect(SourceAssessmentStepWarning.safeParse({ kind: "source-assessment", warning: 1.5, critical: 0, incompletePages: 0 }).success).toBe(false)
  })
})

describe("index exports", () => {
  it("re-exports the source assessment contract", () => {
    expect(barrel.SourceAssessment).toBe(SourceAssessment)
    expect(barrel.SourceAssessmentStepWarning).toBe(SourceAssessmentStepWarning)
    expect(barrel.SourceAssessmentOutdatedStepWarning).toBe(SourceAssessmentOutdatedStepWarning)
    expect(barrel.SourcePageRollup).toBe(SourcePageRollup)
    expect(barrel.SOURCE_FINDING_KINDS).toBe(SOURCE_FINDING_KINDS)
    expect(barrel.SOURCE_SEVERITY_ORDER).toBe(SOURCE_SEVERITY_ORDER)
    expect(barrel.MIN_TEXT_LAYER_CHARS).toBe(MIN_TEXT_LAYER_CHARS)
    expect(barrel.TextProfile).toBe(TextProfile)
  })
})
