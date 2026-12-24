import { collectSpentSectionIds, retireSectionIds } from "@adt/pipeline"
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import fs from "node:fs"
import path from "node:path"
import os from "node:os"
import { createBookStorage, openBookDb } from "@adt/storage"
import type { Storage } from "@adt/storage"
import { formatSectionId, parseVoiceSlotEntryId } from "@adt/types"
import { Hono } from "hono"
import { sourceAssessmentWarning } from "@adt/pipeline"
import { retireSectionIdsForClearedSectioning, makeBeforeRun, createStageRoutes } from "./stages.js"
import { extractedPage, sourcePageId, writeAssessment, putSourcePage } from "../services/__tests__/source-assessment-fixtures.js"
import { createBookEventBus } from "../services/book-event-bus.js"
import { createPageErrorDecisions } from "../services/page-error-decisions.js"
import type { StageService } from "../services/stage-service.js"
import { ADT_IMPORT_CURRENT_FILE } from "../services/adt-import/source.js"

/** Explicit source retirement retains uploads. Ordinary Sectioning preparation
 * now preserves the selected source and reconciles stable IDs at publication. */
describe("retireSectionIdsForClearedSectioning", () => {
  let tmpDir: string
  const label = "rerun-book"
  const pageId = `${label}_p1`

  /** Sparse on purpose: a dense seed would pass even against reuse. */
  function seedSectioning(seqs: number[]): void {
    withStorage((storage) => {
      storage.putNodeData("page-sectioning", pageId, {
        reasoning: "seed",
        sections: seqs.map((seq) => ({
          sectionId: formatSectionId(pageId, seq),
          nodes: [],
        })),
      })
    })
  }

  function withStorage<T>(fn: (storage: Storage) => T): T {
    const storage = createBookStorage(label, tmpDir)
    try {
      return fn(storage)
    } finally {
      storage.close()
    }
  }

  /** A `tts` manifest row plus the audio files its entries name. */
  function seedTts(
    language: string,
    entries: Array<{ textId: string; manual?: boolean }>,
    failed: string[] = []
  ): void {
    const audioDir = path.join(tmpDir, label, "audio", language)
    fs.mkdirSync(audioDir, { recursive: true })
    withStorage((storage) => {
      storage.putNodeData("tts", language, {
        entries: entries.map(({ textId, manual }) => {
          fs.writeFileSync(path.join(audioDir, `${textId}.mp3`), "fake-audio")
          return {
            textId,
            language,
            fileName: `${textId}.mp3`,
            voice: manual ? "uploaded" : "alloy",
            model: manual ? "uploaded" : "tts-1",
            cached: false,
            provider: manual ? "manual" : "openai",
            voiceSlot: "primary" as const,
          }
        }),
        ...(failed.length > 0
          ? { failed: failed.map((textId) => ({ textId, error: "boom" })) }
          : {}),
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
    })
  }

  function seedTimestamps(language: string, keys: string[], failed: string[] = []): void {
    withStorage((storage) => {
      storage.putNodeData("tts-timestamps", language, {
        entries: Object.fromEntries(
          keys.map((key) => [
            key,
            {
              ...parseVoiceSlotEntryId(key),
              language,
              words: [{ word: "hi", start: 0, end: 1 }],
              duration: 1,
            },
          ])
        ),
        ...(failed.length > 0
          ? { failed: failed.map((textId) => ({ textId, error: "boom" })) }
          : {}),
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
    })
  }

  function ttsTextIds(language: string): string[] {
    return withStorage((storage) => {
      const row = storage.getLatestNodeData("tts", language)
      const data = row?.data as { entries?: Array<{ textId: string }> } | undefined
      return (data?.entries ?? []).map((entry) => entry.textId)
    })
  }

  function ttsFailedIds(language: string): string[] {
    return withStorage((storage) => {
      const row = storage.getLatestNodeData("tts", language)
      const data = row?.data as { failed?: Array<{ textId: string }> } | undefined
      return (data?.failed ?? []).map((entry) => entry.textId)
    })
  }

  function timestampKeys(language: string): string[] {
    return withStorage((storage) => {
      const row = storage.getLatestNodeData("tts-timestamps", language)
      const data = row?.data as { entries?: Record<string, unknown> } | undefined
      return Object.keys(data?.entries ?? {})
    })
  }

  function audioExists(language: string, fileName: string): boolean {
    return fs.existsSync(path.join(tmpDir, label, "audio", language, fileName))
  }

  function sectionIdsByVideo(): Map<string, string | null> {
    return withStorage(
      (storage) => new Map(storage.getSignLanguageVideos().map((v) => [v.videoId, v.sectionId]))
    )
  }

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stages-routes-"))
    withStorage((storage) => {
      storage.putExtractedPage({
        pageId,
        pageNumber: 1,
        text: "Page one text content",
        pageImage: {
          imageId: `${pageId}_page`,
          buffer: Buffer.from("fake-png-data"),
          format: "png" as const,
          hash: "abc123",
          width: 800,
          height: 600,
        },
        images: [],
      })
    })
    seedSectioning([1, 3])
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it("explicit source retirement unassigns a video without deleting the upload", () => {
    withStorage((storage) => {
      storage.putSignLanguageVideo("vid-1", Buffer.from("a"), "one.mp4", "video/mp4")
      storage.assignSignLanguageVideo("vid-1", formatSectionId(pageId, 3))
    })

    const retired = withStorage((storage) =>
      retireSectionIdsForClearedSectioning(storage, "extract", "speech")
    )

    expect(retired.videos).toBe(1)
    expect(sectionIdsByVideo().get("vid-1")).toBeNull()
    // Unassigned, never deleted — the upload is the user's to reattach.
    expect(withStorage((storage) => storage.getSignLanguageVideoPath("vid-1"))).not.toBeNull()
  })

  it("counts ids from history versions, not just the current sectioning", () => {
    // `_sec003` is retired by a later edit, but a video is still pinned to it.
    withStorage((storage) => {
      storage.putSignLanguageVideo("vid-old", Buffer.from("a"), "old.mp4", "video/mp4")
      storage.assignSignLanguageVideo("vid-old", formatSectionId(pageId, 3))
    })
    seedSectioning([1])

    const retired = withStorage((storage) =>
      retireSectionIdsForClearedSectioning(storage, "extract", "speech")
    )

    expect(retired.videos).toBe(1)
    expect(sectionIdsByVideo().get("vid-old")).toBeNull()
  })

  it("leaves glossary assignments alone — they are a separate id namespace", () => {
    withStorage((storage) => {
      storage.putSignLanguageVideo("vid-gl", Buffer.from("a"), "gl.mp4", "video/mp4")
      storage.assignSignLanguageVideo("vid-gl", "gl001")
    })

    const retired = withStorage((storage) =>
      retireSectionIdsForClearedSectioning(storage, "extract", "speech")
    )

    expect(retired.videos).toBe(0)
    expect(sectionIdsByVideo().get("vid-gl")).toBe("gl001")
  })

  it("leaves assignments alone when the rerun does not clear sectioning", () => {
    withStorage((storage) => {
      storage.putSignLanguageVideo("vid-1", Buffer.from("a"), "one.mp4", "video/mp4")
      storage.assignSignLanguageVideo("vid-1", formatSectionId(pageId, 3))
    })

    // Rerunning from storyboard re-renders but keeps `page-sectioning`, so the
    // ids — and everything pinned to them — stay valid.
    const retired = withStorage((storage) =>
      retireSectionIdsForClearedSectioning(storage, "storyboard", "speech")
    )

    expect(retired.videos).toBe(0)
    expect(sectionIdsByVideo().get("vid-1")).toBe(formatSectionId(pageId, 3))
  })

  it("keeps assignments across a storyboard rerun that clears fixed-layout sectioning", () => {
    // A storyboard rerun does clear `fixed-layout-sectioning`, but that node's
    // id is derived from the pageId rather than allocated, so it regenerates
    // identically and nothing pinned to it is at risk. Retiring it would detach
    // every video on a fixed-layout book, and here it would also retire a
    // `_sec001` that the untouched `page-sectioning` still owns.
    withStorage((storage) => {
      storage.putNodeData("fixed-layout-sectioning", pageId, {
        sections: [{ sectionId: formatSectionId(pageId, 1), nodes: [] }],
      })
      storage.putSignLanguageVideo("vid-1", Buffer.from("a"), "one.mp4", "video/mp4")
      storage.assignSignLanguageVideo("vid-1", formatSectionId(pageId, 1))
    })

    const retired = withStorage((storage) =>
      retireSectionIdsForClearedSectioning(storage, "storyboard", "speech")
    )

    expect(retired.videos).toBe(0)
    expect(sectionIdsByVideo().get("vid-1")).toBe(formatSectionId(pageId, 1))
  })

  it("drops the manual recording for a re-minted id, keeping the file on disk", () => {
    const retiredSection = formatSectionId(pageId, 3)
    seedTts("en", [
      { textId: `${retiredSection}_ans_a`, manual: true },
      { textId: `${retiredSection}_ans_b` },
      { textId: "pg001_t001" },
    ])

    const retired = withStorage((storage) =>
      retireSectionIdsForClearedSectioning(storage, "extract", "speech")
    )

    expect(retired.speechEntries).toBe(2)
    expect(retired.detachedRecordings).toHaveLength(1)
    expect(ttsTextIds("en")).toEqual(["pg001_t001"])
    // The upload is the user's: only the association goes, never the bytes.
    expect(audioExists("en", `${retiredSection}_ans_a.mp3`)).toBe(true)
  })

  it("drops timestamps for every slot and suffix of a retired answer", () => {
    const retiredSection = formatSectionId(pageId, 3)
    seedTimestamps(
      "en",
      [
        `${retiredSection}_ans_a`,
        // Slot-qualified: a bare key comparison would leave this behind.
        `${retiredSection}_ans_a--secondary`,
        `${retiredSection}_ans_a_easy_read`,
        "pg001_t001",
      ],
      [`${retiredSection}_ans_a`]
    )

    const retired = withStorage((storage) =>
      retireSectionIdsForClearedSectioning(storage, "extract", "speech")
    )

    expect(retired.wordTimestamps).toBe(3)
    expect(timestampKeys("en")).toEqual(["pg001_t001"])
    expect(
      withStorage((storage) => storage.getLatestNodeData("tts-timestamps", "en")?.data),
    ).not.toHaveProperty("failed")
  })

  it("treats the `_ans_` separator as the boundary, not a bare id prefix", () => {
    const retiredSection = formatSectionId(pageId, 3)
    seedTts("en", [
      // Shares the section id as a prefix but is not an answer of it.
      { textId: `${retiredSection}_answer`, manual: true },
      { textId: "gl001_def" },
      { textId: "qz001_que" },
    ])

    const retired = withStorage((storage) =>
      retireSectionIdsForClearedSectioning(storage, "extract", "speech")
    )

    expect(retired.speechEntries).toBe(0)
    expect(ttsTextIds("en")).toEqual([`${retiredSection}_answer`, "gl001_def", "qz001_que"])
  })

  it("does not let a legacy `_s1` id swallow `_s11`'s answers", () => {
    // The agent tools once minted variable-length `_sN` ids, so the separator is
    // the only thing keeping `_s1` from matching `_s11`'s answers.
    withStorage((storage) => {
      storage.putNodeData("page-sectioning", pageId, {
        reasoning: "legacy",
        sections: [{ sectionId: `${pageId}_s1`, nodes: [] }],
      })
    })
    seedTts("en", [
      { textId: `${pageId}_s1_ans_a`, manual: true },
      { textId: `${pageId}_s11_ans_a`, manual: true },
    ])

    const retired = withStorage((storage) =>
      retireSectionIdsForClearedSectioning(storage, "extract", "speech")
    )

    expect(retired.speechEntries).toBe(1)
    expect(ttsTextIds("en")).toEqual([`${pageId}_s11_ans_a`])
  })

  it("drops the failed entry for a retired answer too", () => {
    const retiredSection = formatSectionId(pageId, 3)
    seedTts("en", [{ textId: "pg001_t001" }], [`${retiredSection}_ans_a`, "pg001_t002"])

    withStorage((storage) =>
      retireSectionIdsForClearedSectioning(storage, "extract", "speech")
    )

    expect(ttsFailedIds("en")).toEqual(["pg001_t002"])
  })

  it("drops the `failed` key entirely once its last entry is retired", () => {
    // Rebuilding with `{...parsed.data, entries, ...(failed.length ? {failed} : {})}`
    // silently keeps the *original* array when the filter empties it. Asserted on
    // the `tts` loop as well as the timestamps one — they are structurally
    // identical but written separately.
    const retiredSection = formatSectionId(pageId, 3)
    seedTts("en", [{ textId: "pg001_t001" }], [`${retiredSection}_ans_a`])
    withStorage((storage) => storage.markStepCompleted("tts"))

    withStorage((storage) =>
      retireSectionIdsForClearedSectioning(storage, "extract", "speech")
    )

    expect(
      withStorage((storage) => storage.getLatestNodeData("tts", "en")?.data)
    ).not.toHaveProperty("failed")
    // Retiring the last failed identity changes active membership, not history:
    // catalog freshness accounts for remaining work without erasing the attempt.
    expect(withStorage((storage) => storage.getStepRuns().map((run) => run.step))).toContain("tts")
  })

  it("sectioning preparation retains current source, recordings, timings and video assignments", () => {
    const section = formatSectionId(pageId, 3)
    const textId = `${section}_ans_a`
    seedTts("en", [{ textId, manual: true }])
    seedTimestamps("en", [textId])
    withStorage((storage) => {
      storage.putSignLanguageVideo("kept", Buffer.from("video"), "video.mp4", "video/mp4")
      storage.assignSignLanguageVideo("kept", section)
    })
    const source = withStorage((storage) => storage.getLatestNodeData("page-sectioning", pageId))
    const run = makeBeforeRun(label, "sectioning", "speech", tmpDir)
    run()
    expect(withStorage((storage) => storage.getLatestNodeData("page-sectioning", pageId))).toEqual(source)
    expect(ttsTextIds("en")).toEqual([textId])
    expect(timestampKeys("en")).toEqual([textId])
    expect(sectionIdsByVideo().get("kept")).toBe(section)
    expect(audioExists("en", `${textId}.mp3`)).toBe(true)
    const after = withStorage((storage) => storage.getNodeVersionFingerprint())
    run()
    expect(withStorage((storage) => storage.getNodeVersionFingerprint())).toEqual(after)
  })

  it("rejects unsupported full extraction before touching source, references or media", () => {
    const textId = `${formatSectionId(pageId, 3)}_ans_a`
    seedTts("en", [{ textId, manual: true }])
    // SPEC-0021 AC-31 (a): the book's source assessment versions are among what the refusal keeps.
    const assessments = () => withStorage((storage) => storage.getAllNodeVersions("source-assessment", "book"))
    withStorage((storage) => {
      storage.putNodeData("source-assessment", "book", { trigger: "extract" })
      storage.putNodeData("source-assessment", "book", { trigger: "reassess" })
    })
    const versions = assessments()
    expect(versions).toHaveLength(2)
    const before = withStorage((storage) => storage.getNodeVersionFingerprint())
    expect(makeBeforeRun(label, "extract", "speech", tmpDir)).toThrow("SECTIONING_REGENERATION_BLOCKED")
    expect(withStorage((storage) => storage.getNodeVersionFingerprint())).toEqual(before)
    expect(assessments()).toEqual(versions)
    expect(audioExists("en", `${textId}.mp3`)).toBe(true)
  })

  it("AC-16: poor readiness never disables run or export", () => {
    // The book's only page has no usable text layer, so its assessment is graded poor.
    const { assessment } = withStorage((storage) => writeAssessment(storage))
    expect(assessment.summary).toMatchObject({ readiness: "poor", counts: { critical: 1 } })
    const assessments = () => withStorage((storage) => storage.getAllNodeVersions("source-assessment", "book"))
    const versions = assessments()

    // Sectioning alone, Sectioning through to the export, and the export alone are all prepared.
    for (const [from, to] of [["sectioning", "sectioning"], ["sectioning", "package"], ["package", "package"]] as const) {
      expect(makeBeforeRun(label, from, to, tmpDir)).not.toThrow()
    }
    // Preparing a run reads nothing from the assessment and writes nothing to it.
    expect(assessments()).toEqual(versions)
  })

  it("preserves unrelated step records inside an exact catalog review range", () => {
    withStorage(storage => {
      storage.markStepCompleted("image-captioning")
      storage.markStepCompleted("glossary")
      storage.markStepCompleted("toc-generation")
      storage.markStepCompleted("catalog-translation")
      storage.markStepCompleted("tts")
    })
    makeBeforeRun(label, "captions", "speech", tmpDir, { selection: { identities: [
      { kind: "caption", id: "image" }, { kind: "audio", id: "phrase", language: "en" },
    ] } })()
    expect(withStorage(storage => storage.getStepRuns().map(run => run.step))).toEqual(expect.arrayContaining(["glossary", "toc-generation", "catalog-translation"]))
    expect(withStorage(storage => storage.getStepRuns().map(run => run.step))).not.toContain("image-captioning")
    expect(withStorage(storage => storage.getStepRuns().map(run => run.step))).not.toContain("tts")
  })

  it("keeps current sections, recordings and assignments during preparation, without moving files", () => {
    const section = formatSectionId(pageId, 3)
    const textId = `${section}_ans_a`
    seedTts("en", [{ textId, manual: true }, { textId: "pg001_t001" }])
    seedTimestamps("en", [textId])
    withStorage((storage) => {
      storage.putSignLanguageVideo("vid", Buffer.from("video"), "video.mp4", "video/mp4")
      storage.assignSignLanguageVideo("vid", section)
    })
    const before = withStorage((storage) => storage.getLatestNodeData("page-sectioning", pageId))
    const copy = vi.spyOn(fs, "copyFileSync").mockImplementation(() => { throw new Error("No backup should be attempted") })
    const prepare = makeBeforeRun(label, "sectioning", "speech", tmpDir)
    try { expect(prepare).not.toThrow(); expect(copy).not.toHaveBeenCalled() } finally { copy.mockRestore() }
    expect(withStorage((storage) => storage.getLatestNodeData("page-sectioning", pageId))).toEqual(before)
    expect(ttsTextIds("en")).toEqual([textId, "pg001_t001"])
    expect(timestampKeys("en")).toEqual([textId])
    expect(sectionIdsByVideo().get("vid")).toBe(section)
    expect(audioExists("en", `${textId}.mp3`)).toBe(true)
    const completed = withStorage((storage) => storage.getNodeVersionFingerprint())
    prepare()
    expect(withStorage((storage) => storage.getNodeVersionFingerprint())).toEqual(completed)
  })
  it.each(["extract"] as const)(
    "blocks unsafe %s regeneration before retirement, backup or deletion",
    (fromStage) => {
      const section = formatSectionId(pageId, 3)
      const textId = `${section}_ans_a`
      seedTts("en", [{ textId, manual: true }])
      seedTimestamps("en", [textId])
      withStorage((storage) => {
        storage.putSignLanguageVideo("kept-video", Buffer.from("video"), "kept.mp4", "video/mp4")
        storage.assignSignLanguageVideo("kept-video", section)
      })
      const before = withStorage((storage) => storage.getNodeVersionFingerprint())
      const run = makeBeforeRun(label, fromStage, "speech", tmpDir)
      const copy = vi.spyOn(fs, "copyFileSync")
      try {
        expect(run).toThrow(/manual or unknown-origin/)
        expect(run).toThrow(/manual or unknown-origin/)
        expect(copy).not.toHaveBeenCalled()
      } finally { copy.mockRestore() }
      expect(withStorage((storage) => storage.getNodeVersionFingerprint())).toEqual(before)
      expect(sectionIdsByVideo().get("kept-video")).toBe(section)
      expect(ttsTextIds("en")).toEqual([textId])
      expect(timestampKeys("en")).toEqual([textId])
      expect(fs.readFileSync(path.join(tmpDir, label, "audio", "en", `${textId}.mp3`), "utf8")).toBe("fake-audio")
    },
  )

  it("reconciles both the canonical and legacy language row spellings", () => {
    const retiredSection = formatSectionId(pageId, 3)
    seedTts("pt-BR", [{ textId: `${retiredSection}_ans_a`, manual: true }])
    seedTts("pt_BR", [{ textId: `${retiredSection}_ans_a`, manual: true }])

    const retired = withStorage((storage) =>
      retireSectionIdsForClearedSectioning(storage, "extract", "speech")
    )

    expect(retired.speechEntries).toBe(2)
    expect(ttsTextIds("pt-BR")).toEqual([])
    expect(ttsTextIds("pt_BR")).toEqual([])
  })

  it("keeps a valid manual recording when the rerun does not clear sectioning", () => {
    const section = formatSectionId(pageId, 3)
    seedTts("en", [{ textId: `${section}_ans_a`, manual: true }])

    // Rerunning from storyboard keeps `page-sectioning`, so the ids stay valid
    // and the recording still describes the text it was made for.
    const retired = withStorage((storage) =>
      retireSectionIdsForClearedSectioning(storage, "storyboard", "speech")
    )

    expect(retired.speechEntries).toBe(0)
    expect(retired.detachedRecordings).toHaveLength(0)
    expect(ttsTextIds("en")).toEqual([`${section}_ans_a`])
    expect(audioExists("en", `${section}_ans_a.mp3`)).toBe(true)
  })

  it("keeps recordings across a storyboard rerun that clears fixed-layout sectioning", () => {
    // Same scoping as the video case above, but here over-retiring would destroy
    // a real recording rather than merely detach a pin.
    withStorage((storage) => {
      storage.putNodeData("fixed-layout-sectioning", pageId, {
        sections: [{ sectionId: formatSectionId(pageId, 1), nodes: [] }],
      })
    })
    seedTts("en", [{ textId: `${formatSectionId(pageId, 1)}_ans_a`, manual: true }])

    const retired = withStorage((storage) =>
      retireSectionIdsForClearedSectioning(storage, "storyboard", "speech")
    )

    expect(retired.speechEntries).toBe(0)
    expect(ttsTextIds("en")).toEqual([`${formatSectionId(pageId, 1)}_ans_a`])
  })

  it("prunes speech entries even when no video is pinned", () => {
    // The fast path used to bail on "nothing pinned", which skipped the speech
    // manifests entirely.
    seedTts("en", [{ textId: `${formatSectionId(pageId, 3)}_ans_a`, manual: true }])

    const retired = withStorage((storage) =>
      retireSectionIdsForClearedSectioning(storage, "extract", "speech")
    )

    expect(retired.detachedRecordings).toHaveLength(1)
    expect(ttsTextIds("en")).toEqual([])
  })

  it("skips the history scan for a book whose audio names no section", () => {
    // A `tts` row alone must not be enough to pay for the scan — otherwise the
    // fast path is dead for every book that has ever run speech.
    seedTts("en", [{ textId: "pg001_t001", manual: true }, { textId: "gl001_def" }])
    seedTimestamps("en", ["pg001_t001"])

    const retired = withStorage((storage) =>
      retireSectionIdsForClearedSectioning(storage, "extract", "speech")
    )

    expect(retired).toEqual({
      videos: 0,
      speechEntries: 0,
      detachedRecordings: [],
      wordTimestamps: 0,
    })
    expect(ttsTextIds("en")).toEqual(["pg001_t001", "gl001_def"])
  })

  it("does not scan sectioning history when nothing points at a section id", () => {
    withStorage((storage) => {
      storage.putSignLanguageVideo("vid-loose", Buffer.from("a"), "loose.mp4", "video/mp4")
    })

    const retired = withStorage((storage) =>
      retireSectionIdsForClearedSectioning(storage, "extract", "speech")
    )

    expect(retired).toEqual({
      videos: 0,
      speechEntries: 0,
      detachedRecordings: [],
      wordTimestamps: 0,
    })
    expect(sectionIdsByVideo().get("vid-loose")).toBeNull()
  })

  it("unassigns on a full extract rerun, which clears every node", () => {
    withStorage((storage) => {
      storage.putSignLanguageVideo("vid-1", Buffer.from("a"), "one.mp4", "video/mp4")
      storage.assignSignLanguageVideo("vid-1", formatSectionId(pageId, 1))
    })

    const retired = withStorage((storage) =>
      retireSectionIdsForClearedSectioning(storage, "extract", "speech")
    )

    expect(retired.videos).toBe(1)
    expect(sectionIdsByVideo().get("vid-1")).toBeNull()
  })
})

/** SPEC-0021 PR 4c: the `extract` step's warning in `GET step-status` is derived
 * from the latest source assessment on every read and is never stored. */
describe("GET step-status: the derived source-assessment warning", () => {
  let booksDir: string
  let configPath: string
  const label = "assessed-book"

  beforeEach(() => {
    booksDir = fs.mkdtempSync(path.join(os.tmpdir(), "stages-source-assessment-"))
    configPath = path.join(booksDir, "global-config.yaml")
    fs.writeFileSync(configPath, "structure_types: {}\nrole_types: {}\n")
  })
  afterEach(() => fs.rmSync(booksDir, { recursive: true, force: true }))

  const withStorage = <T,>(run: (storage: Storage) => T): T => {
    const storage = createBookStorage(label, booksDir)
    try { return run(storage) } finally { storage.close() }
  }
  /** Three stored pages; page 2 has no text layer unless `clean`. */
  const seed = (options: { clean?: boolean; extract?: "done" | "running" | "none" } = {}) => withStorage((storage) => {
    putSourcePage(storage, extractedPage(1))
    putSourcePage(storage, options.clean ? extractedPage(2) : extractedPage(2, ""))
    putSourcePage(storage, extractedPage(3))
    if ((options.extract ?? "done") === "done") storage.markStepCompleted("extract")
    if (options.extract === "running") storage.markStepStarted("extract")
  })
  const stepStatus = async () => {
    const bus = createBookEventBus()
    const service: StageService = { getStatus: () => ({ active: null, queue: [] }), getQueuedStages: () => [], startStageRun: () => ({ status: "started", id: "unused" }) } as unknown as StageService
    const app = new Hono().route("/", createStageRoutes(service, bus, createPageErrorDecisions(bus), booksDir, "", "", configPath))
    const response = await app.request(`/books/${label}/step-status`)
    expect(response.status).toBe(200)
    return await response.json() as { steps: Record<string, string>; stepWarnings: Record<string, unknown[]> | null; stepWarningSources: Record<string, string> | null }
  }
  const storedExtractRow = () => withStorage((storage) => storage.getStepRuns().find((run) => run.step === "extract"))
  /** The step's row as the database holds it, completion stamp and envelope included. */
  const rawExtractRow = () => {
    const db = openBookDb(path.join(booksDir, label, `${label}.db`))
    try { return db.all("SELECT status, completed_at, message, warnings FROM step_runs WHERE step = 'extract'")[0] } finally { db.close() }
  }

  it("AC-11: extract step warning appears only with warning or critical findings or partial coverage", async () => {
    seed()
    // No assessment: nothing is derived.
    expect((await stepStatus()).stepWarnings).toBeNull()

    // Findings: the counts of the latest version.
    const first = withStorage((storage) => writeAssessment(storage))
    const expected = sourceAssessmentWarning(first.assessment)
    expect(expected).toMatchObject({ kind: "source-assessment", incompletePages: 0 })
    expect(first.assessment.summary.counts.warning + first.assessment.summary.counts.critical).toBeGreaterThan(0)
    const before = rawExtractRow()
    const status = await stepStatus()
    expect(status.stepWarnings).toEqual({ extract: [expected] })
    // The step itself recorded no warning: this app completed it.
    expect(status.stepWarningSources).toEqual({ extract: "recorded" })
    // Never stored: the step's row is as the run left it, completion stamp included.
    expect(storedExtractRow()).toMatchObject({ status: "done", warnings: null })
    expect(storedExtractRow()?.message ?? null).toBeNull()
    expect(rawExtractRow()).toEqual(before)
  })

  it("AC-32: partial coverage with zero findings is amber everywhere and exits 0 (the step warning)", async () => {
    seed({ clean: true })
    withStorage((storage) => writeAssessment(storage, { signals: null }))
    expect((await stepStatus()).stepWarnings).toEqual({ extract: [{ kind: "source-assessment", warning: 0, critical: 0, incompletePages: 3 }] })

    // The same book assessed in full has nothing to warn about: a plain green pill.
    withStorage((storage) => writeAssessment(storage))
    expect((await stepStatus()).stepWarnings).toBeNull()
  })

  it("AC-25: GET step-status follows the latest assessment version", async () => {
    seed()
    const first = withStorage((storage) => writeAssessment(storage))
    expect((await stepStatus()).stepWarnings).toEqual({ extract: [sourceAssessmentWarning(first.assessment)] })

    const second = withStorage((storage) => writeAssessment(storage, { signals: null }))
    expect(sourceAssessmentWarning(second.assessment)).not.toEqual(sourceAssessmentWarning(first.assessment))
    expect((await stepStatus()).stepWarnings).toEqual({ extract: [sourceAssessmentWarning(second.assessment)] })
  })

  it("AC-43: an assessment of pages the book no longer has is never shown as current (the step warning)", async () => {
    seed()
    withStorage((storage) => writeAssessment(storage))
    withStorage((storage) => storage.deletePage(sourcePageId(3)))

    // The outdated marker in place of the counts, so the pill is amber and names no number from that version.
    expect((await stepStatus()).stepWarnings).toEqual({ extract: [{ kind: "source-assessment-outdated" }] })

    // A version built from the stored pages brings the counts back.
    const second = withStorage((storage) => writeAssessment(storage))
    expect((await stepStatus()).stepWarnings).toEqual({ extract: [sourceAssessmentWarning(second.assessment)] })
  })

  it("derives nothing for an extract step that is not done, and never fails on a node it cannot use", async () => {
    seed({ extract: "running" })
    withStorage((storage) => writeAssessment(storage))
    expect((await stepStatus())).toMatchObject({ steps: { extract: "running" }, stepWarnings: null })

    withStorage((storage) => {
      storage.markStepCompleted("extract")
      storage.putNodeData("source-assessment", "book", { schemaVersion: 1, summary: {} })
    })
    expect((await stepStatus())).toMatchObject({ steps: { extract: "done" }, stepWarnings: null })
  })

  it("derives nothing for a book whose working source is an imported ADT bundle", async () => {
    seed()
    const first = withStorage((storage) => writeAssessment(storage))
    expect((await stepStatus()).stepWarnings).toEqual({ extract: [sourceAssessmentWarning(first.assessment)] })

    // An imported revision drives the book now: no panel, no badge and no pill warning (decision 21).
    fs.writeFileSync(path.join(booksDir, label, ADT_IMPORT_CURRENT_FILE), "{}")
    expect((await stepStatus()).stepWarnings).toBeNull()
  })

  it("adds the derived warning after the warnings the step recorded", async () => {
    seed({ extract: "none" })
    const first = withStorage((storage) => writeAssessment(storage))
    const recorded = { kind: "pages-skipped" as const, count: 1, pageIds: [sourcePageId(2)] }
    withStorage((storage) => storage.markStepCompleted("extract", "1 page skipped", [recorded]))

    const status = await stepStatus()
    expect(status.stepWarningSources).toEqual({ extract: "recorded" })
    expect(status.stepWarnings).toEqual({ extract: [recorded, sourceAssessmentWarning(first.assessment)] })
  })

  it("adds the derived warning to a step an older app completed", async () => {
    seed({ extract: "none" })
    const first = withStorage((storage) => writeAssessment(storage))
    // An older app's completion: no envelope in the row.
    withStorage((storage) => storage.markStepCompleted("extract"))
    const db = openBookDb(path.join(booksDir, label, `${label}.db`))
    try { db.run("UPDATE step_runs SET warnings = NULL WHERE step = 'extract'") } finally { db.close() }

    const status = await stepStatus()
    expect(status.stepWarningSources).toEqual({ extract: "legacy" })
    expect(status.stepWarnings).toEqual({ extract: [sourceAssessmentWarning(first.assessment)] })
  })
})
