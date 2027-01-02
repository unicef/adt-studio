import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Hono } from "hono"
import { createBookStorage } from "@adt/storage"
import { inputSignature, loadBookConfig, readOutputCatalog } from "@adt/pipeline"
import { CapturedPromptInput, type TranslatedImageAsset } from "@adt/types"
import { createStageRunner } from "./stage-runner.js"
import { createDebugRoutes } from "../routes/debug.js"

// SPEC-0011 S01/AC-12 (#1367): static image-translation prompts in a
// Translate run use the inputs captured at run admission, and an
// unavailable prompt is reported precisely before its provider call
// (SPEC-0011 "Stage and CLI runs use valid committed selections"). Offline:
// a temporary book, a stubbed transport, no provider or network.

const hooks = vi.hoisted(() => ({
  afterAdmission: null as null | (() => void),
  duringProvider: null as null | (() => void),
}))

// Observation point only: the text-catalog rebuild that opens `runTranslateStep`'s
// work, which is after the run's admission (its config snapshot) and before the
// image step's before-read, render and publication read.
vi.mock("@adt/pipeline", async () => {
  const actual = await vi.importActual<typeof import("@adt/pipeline")>("@adt/pipeline")
  return {
    ...actual,
    buildTextCatalog: (...args: Parameters<typeof actual.buildTextCatalog>) => {
      hooks.afterAdmission?.()
      hooks.afterAdmission = null
      return actual.buildTextCatalog(...args)
    },
  }
})

const LABEL = "image-book"
const ADMITTED = "ADMITTED image-translation prompt: translate labels, keep the diagram."
const EDITED = "EDITED after admission: this text must not be sent."

function pngBuffer(): Buffer {
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAGCAYAAADkOT91AAAAH0lEQVR4AV3BwREAMAiAMMr+O1ufHsmbxSEhISEh8QGPSwQIxMxWxQAAAABJRU5ErkJggg==",
    "base64",
  )
}

function seedImageBook(booksDir: string): void {
  const storage = createBookStorage(LABEL, booksDir)
  try {
    storage.putExtractedPage({
      pageId: "pg001",
      pageNumber: 1,
      text: "Page text",
      positionedText: { drawItems: [], pageWidth: 800, pageHeight: 600, renderWidth: 800, renderHeight: 600 },
      pageImage: { imageId: "pg001_page", pageId: "pg001", buffer: Buffer.from("fake-page-image"), format: "png", hash: "hash-page", width: 800, height: 600 },
      images: [{ imageId: "pg001_im001", pageId: "pg001", buffer: Buffer.from("fake-image"), format: "png", hash: "hash-image", width: 400, height: 300 }],
    })
    storage.putNodeData("page-sectioning", "pg001", { reasoning: "", sections: [{ sectionId: "pg001_sec001", sectionType: "content", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false, nodes: [] }] })
    storage.putNodeData("web-rendering", "pg001", {
      sections: [{ sectionIndex: 0, sectionId: "pg001_sec001", sectionType: "content", reasoning: "", html: '<section><img data-id="pg001_im001" src="x" /></section>' }],
    })
  } finally { storage.close() }
}

describe("image translation prompt admission (stage runner, actual caller)", () => {
  let tmpDir: string
  let promptsDir: string
  let bookPrompt: string
  let legacyId: string
  let legacyBefore: unknown
  let sourceBefore: string
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "image-translation-admission-"))
    promptsDir = path.join(tmpDir, "shared-prompts")
    fs.mkdirSync(promptsDir)
    fs.writeFileSync(path.join(tmpDir, "config.yaml"), `
structure_types: {}
role_types: {}
default_model: google:gemini-2.5-flash
default_image_generation_model: google:gemini-3.1-flash-image
output_languages: [fr, es]
image_translation:
  enabled: true
  selected_image_ids: [pg001_im001]
`)
    fs.writeFileSync(path.join(promptsDir, "core_tts_preparation.liquid"), "Test prompt")
    seedImageBook(tmpDir)
    bookPrompt = path.join(tmpDir, LABEL, "prompts", "image_translation.liquid")
    fs.mkdirSync(path.dirname(bookPrompt), { recursive: true })
    const storage = createBookStorage(LABEL, tmpDir)
    try {
      fs.writeFileSync(path.join(tmpDir, LABEL, storage.getImageMeta("pg001_im001")!.relativePath), pngBuffer())
      // An existing French variant: prior output that every case must preserve.
      legacyId = storage.putTranslatedImage({ sourceImageId: "pg001_im001", pageId: "pg001", languageCode: "fr", buffer: pngBuffer(), width: 4, height: 6 })
      legacyBefore = storage.getLatestNodeData("image-translation", legacyId)
      sourceBefore = storage.getImageBase64("pg001_im001")!
    } finally { storage.close() }
    vi.stubEnv("OPENAI_API_KEY", "")
    vi.stubEnv("GOOGLE_API_KEY", "")
    vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "")
    fetchMock.mockReset().mockImplementation(async () => {
      hooks.duringProvider?.()
      hooks.duringProvider = null
      return Response.json({ status: "completed", steps: [
        { type: "model_output", content: [{ type: "image", mime_type: "image/png", data: pngBuffer().toString("base64") }] },
      ] })
    })
    vi.stubGlobal("fetch", fetchMock)
    hooks.afterAdmission = null
    hooks.duringProvider = null
  })

  afterEach(() => {
    hooks.afterAdmission = null
    hooks.duringProvider = null
    if (fs.existsSync(bookPrompt)) fs.chmodSync(bookPrompt, 0o644)
    fs.rmSync(tmpDir, { recursive: true, force: true })
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  function run() {
    return createStageRunner().run(LABEL, {
      booksDir: tmpDir, promptsDir, configPath: path.join(tmpDir, "config.yaml"),
      fromStage: "translate", toStage: "translate", credentials: { google: { apiKey: "google-test" } },
    }, { emit: () => undefined })
  }

  /** Text of every image request the stubbed transport received. */
  function sentPrompts(): string[] {
    return fetchMock.mock.calls.map(([, init]) => {
      const body = JSON.parse(init!.body as string)
      expect(body.model).toBe("gemini-3.1-flash-image")
      expect(body.input[1].data).toBe(pngBuffer().toString("base64"))
      return body.input[0].text as string
    })
  }

  const configPath = () => path.join(tmpDir, "config.yaml")
  const esId = "pg001_im001_tr_es"

  /** The live catalog status (no admitted inputs) of the Spanish variant. */
  function liveEs() {
    const storage = createBookStorage(LABEL, tmpDir)
    try {
      const statuses = readOutputCatalog({ storage, config: loadBookConfig(LABEL, tmpDir, configPath()), bookDir: path.join(tmpDir, LABEL), booksRoot: tmpDir,
        promptsDir, configDir: path.join(tmpDir, "config"), kinds: ["image-translation"] })
      return statuses.find((status) => status.identity.id === "pg001_im001" && status.identity.language === "es")!
    } finally { storage.close() }
  }

  function storedEs(): TranslatedImageAsset | undefined {
    const storage = createBookStorage(LABEL, tmpDir)
    try { return storage.getLatestNodeData("image-translation", esId)?.data as TranslatedImageAsset | undefined }
    finally { storage.close() }
  }

  function expectPriorOutputPreserved(): void {
    const storage = createBookStorage(LABEL, tmpDir)
    try {
      expect(storage.getLatestNodeData("image-translation", legacyId)).toEqual(legacyBefore)
      expect(storage.getImageBase64("pg001_im001")).toBe(sourceBefore)
    } finally { storage.close() }
  }

  /** Every stored Spanish version, newest first, through the existing server-owned debug reader. */
  async function esVersions(): Promise<Array<{ version: number; data: TranslatedImageAsset | null }>> {
    const response = await new Hono().route("/", createDebugRoutes(tmpDir, promptsDir, configPath()))
      .request(`/books/${LABEL}/debug/versions/image-translation/${esId}?includeData=true`)
    expect(response.status).toBe(200)
    return (await response.json() as { versions: Array<{ version: number; data: TranslatedImageAsset | null }> }).versions
  }

  const sha256 = (text: string) => createHash("sha256").update(text).digest("hex")

  /** The record a static admission of the book prompt `text` derives (AC-12; C4's INTERFACE semantics). */
  function expectAdmittedRecord(record: TranslatedImageAsset["promptInput"], text: string, source: "own" | "default" = "default", effective = "google:gemini-3.1-flash-image") {
    expect(CapturedPromptInput.parse(record)).toEqual(record)
    expect(record).toMatchObject({
      format: 1, name: "image_translation", task: "image-translation", precedence: "legacy",
      model: { effective, source: { kind: source } },
      namespace: { status: "not-observed" }, projection: null, provenance: { shippedBase: { status: "unknown" } },
      selection: { kind: "legacy-file", tier: "book", sourceId: "0:image_translation.liquid", resolvedName: "image_translation", version: null },
      content: { sha256: sha256(text) },
    })
  }

  it("control: an unchanged prompt is sent once for the missing language and reused on rerun", async () => {
    fs.writeFileSync(bookPrompt, ADMITTED)
    await run()
    // The stored evidence equals the live catalog signature of the same inputs.
    expect(liveEs().current).toBe(true)
    expect(storedEs()?.input?.signature).toBe(liveEs().signature)
    await run()
    const prompts = sentPrompts()
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toContain("Target language: es")
    expect(prompts[0]).toContain(ADMITTED)
    // AC-12: the operation's derived record is on the published version the debug reader returns.
    const [published, ...older] = await esVersions()
    expect(older).toEqual([])
    expectAdmittedRecord(published.data?.promptInput, ADMITTED)
    expect(published.data?.input?.signature).toBe(liveEs().signature)
    // Prior output (a version without output evidence) gains no record.
    expect((legacyBefore as { data: TranslatedImageAsset }).data.promptInput).toBeUndefined()
    expectPriorOutputPreserved()
  })

  it("records the image model's own pin as its model source", async () => {
    fs.writeFileSync(bookPrompt, ADMITTED)
    fs.appendFileSync(configPath(), "  image_model: google:gemini-2.5-flash-image\n")
    await run()
    const body = JSON.parse(fetchMock.mock.calls[0][1]!.body as string)
    expect(body.model).toBe("gemini-2.5-flash-image")
    expectAdmittedRecord(storedEs()?.promptInput, ADMITTED, "own", "google:gemini-2.5-flash-image")
  })

  it("sends and signs the prompt bytes admitted with the run; the edit affects the next operation", async () => {
    fs.writeFileSync(bookPrompt, ADMITTED)
    let admittedSignature: string | undefined
    hooks.afterAdmission = () => {
      admittedSignature = liveEs().signature
      fs.writeFileSync(bookPrompt, EDITED)
    }
    await run()
    const prompts = sentPrompts()
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toContain(ADMITTED)
    expect(prompts[0]).not.toContain(EDITED)
    // Published with the signature of what was sent, so the edit shows as stale.
    expect(storedEs()?.input?.signature).toBe(admittedSignature)
    // The record names the admitted bytes, not the edit.
    const first = storedEs()?.promptInput
    expectAdmittedRecord(first, ADMITTED)
    expect(liveEs().current).toBe(false)
    expectPriorOutputPreserved()
    // The next operation admits the edit.
    await run()
    const next = sentPrompts()
    expect(next).toHaveLength(2)
    expect(next[1]).toContain(EDITED)
    expect(liveEs().current).toBe(true)
    // The next operation's version carries its own record; the earlier version keeps its own.
    const [edited, admitted] = await esVersions()
    expectAdmittedRecord(edited.data?.promptInput, EDITED)
    expect(edited.data?.promptInput?.revision).not.toBe(first?.revision)
    expect(admitted.data?.promptInput).toEqual(first)
    // An unchanged rerun is a no-op.
    await run()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(await esVersions()).toHaveLength(2)
  })

  it("keeps the admitted effective model for transport and signature after a mid-run config change", async () => {
    fs.writeFileSync(bookPrompt, ADMITTED)
    let admittedSignature: string | undefined
    hooks.afterAdmission = () => {
      admittedSignature = liveEs().signature
      const config = fs.readFileSync(configPath(), "utf8")
      fs.writeFileSync(configPath(), config.replace("google:gemini-3.1-flash-image", "google:gemini-2.5-flash-image"))
    }
    await run()
    // sentPrompts() asserts the admitted model on every request.
    expect(sentPrompts()).toHaveLength(1)
    expect(storedEs()?.input?.signature).toBe(admittedSignature)
    // A later operation sees the global change.
    expect(liveEs().current).toBe(false)
    expectPriorOutputPreserved()
  })

  it("keeps the live output and manual guard: a concurrent non-generated variant is not replaced", async () => {
    fs.writeFileSync(bookPrompt, ADMITTED)
    let concurrent: unknown
    hooks.duringProvider = () => {
      const storage = createBookStorage(LABEL, tmpDir)
      try {
        storage.putTranslatedImage({ sourceImageId: "pg001_im001", pageId: "pg001", languageCode: "es", buffer: Buffer.from("concurrent"), width: 4, height: 6 })
        concurrent = storage.getLatestNodeData("image-translation", esId)
      } finally { storage.close() }
    }
    await run()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const storage = createBookStorage(LABEL, tmpDir)
    try { expect(storage.getLatestNodeData("image-translation", esId)).toEqual(concurrent) }
    finally { storage.close() }
    expect(storedEs()?.promptInput).toBeUndefined()
    expect(liveEs().protected).toBe(true)
    expectPriorOutputPreserved()
  })

  it("keeps the live exclusion guard: an image deselected during generation is not published", async () => {
    fs.writeFileSync(bookPrompt, ADMITTED)
    hooks.duringProvider = () => {
      const config = fs.readFileSync(configPath(), "utf8")
      fs.writeFileSync(configPath(), config.replace("selected_image_ids: [pg001_im001]", "selected_image_ids: []"))
    }
    await run()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(storedEs()).toBeUndefined()
    expectPriorOutputPreserved()
  })

  it("dynamic include: sends and signs the render admitted with the run; the edit affects the next operation", async () => {
    const partial = path.join(path.dirname(bookPrompt), "image_partial.liquid")
    fs.writeFileSync(bookPrompt, `${ADMITTED} {% assign part = "image_partial" %}{% include part %}`)
    fs.writeFileSync(partial, "PARTIAL v1")
    let admittedSignature: string | undefined
    hooks.afterAdmission = () => {
      admittedSignature = liveEs().signature
      fs.writeFileSync(partial, "PARTIAL v2")
    }
    await run()
    const prompts = sentPrompts()
    expect(prompts).toHaveLength(1)
    // The admitted render's bytes are sent, not the edit made after admission.
    expect(prompts[0]).toContain("PARTIAL v1")
    expect(prompts[0]).not.toContain("PARTIAL v2")
    // A render-time admission is not static: it supplies no record.
    expect(storedEs()?.promptInput).toBeUndefined()
    // Published with the content basis of what was sent: the dynamic target's
    // bytes are bound, so a later edit to it is reported as stale.
    expect(storedEs()?.input?.signature).toBe(admittedSignature)
    expect(liveEs().current).toBe(false)
    fs.writeFileSync(partial, "PARTIAL v3")
    expect(liveEs().current).toBe(false)
    // Restoring the admitted bytes restores currentness (content, not path or time).
    fs.writeFileSync(partial, "PARTIAL v1")
    expect(liveEs().current).toBe(true)
    // The same bytes reached through the shared root keep it current; other bytes do not.
    fs.rmSync(partial)
    fs.writeFileSync(path.join(promptsDir, "image_partial.liquid"), "PARTIAL v1")
    expect(liveEs().current).toBe(true)
    fs.writeFileSync(path.join(promptsDir, "image_partial.liquid"), "PARTIAL v2")
    expect(liveEs().current).toBe(false)
    expectPriorOutputPreserved()
    // The next operation admits the edit; an unchanged rerun is a no-op.
    await run()
    expect(sentPrompts()[1]).toContain("PARTIAL v2")
    expect(liveEs().current).toBe(true)
    await run()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("dynamic include: the catalog signs the actual image model's variant", async () => {
    const variant = path.join(path.dirname(bookPrompt), "image_translation__google_gemini_3_1_flash_image.liquid")
    fs.writeFileSync(bookPrompt, `BASE {% assign part = "base_partial" %}{% include part %}`)
    fs.writeFileSync(variant, `${ADMITTED} {% assign part = "variant_partial" %}{% include part %}`)
    fs.writeFileSync(path.join(path.dirname(bookPrompt), "base_partial.liquid"), "BASE PARTIAL")
    const variantPartial = path.join(path.dirname(bookPrompt), "variant_partial.liquid")
    fs.writeFileSync(variantPartial, "VARIANT PARTIAL v1")
    await run()
    expect(sentPrompts()[0]).toContain("VARIANT PARTIAL v1")
    expect(storedEs()?.input?.signature).toBe(liveEs().signature)
    // The base prompt's target is not what this model renders.
    fs.writeFileSync(path.join(path.dirname(bookPrompt), "base_partial.liquid"), "BASE PARTIAL edited")
    expect(liveEs().current).toBe(true)
    fs.writeFileSync(variantPartial, "VARIANT PARTIAL v2")
    expect(liveEs().current).toBe(false)
  })

  it("dynamic include: the catalog honours the configured base prompt model", async () => {
    fs.appendFileSync(configPath(), "base_prompt_model: google:gemini-3.1-flash-image\n")
    const variant = path.join(path.dirname(bookPrompt), "image_translation__google_gemini_3_1_flash_image.liquid")
    fs.writeFileSync(bookPrompt, `${ADMITTED} {% assign part = "base_partial" %}{% include part %}`)
    fs.writeFileSync(variant, `VARIANT {% assign part = "variant_partial" %}{% include part %}`)
    const basePartial = path.join(path.dirname(bookPrompt), "base_partial.liquid")
    fs.writeFileSync(basePartial, "BASE PARTIAL v1")
    fs.writeFileSync(path.join(path.dirname(bookPrompt), "variant_partial.liquid"), "VARIANT PARTIAL")
    await run()
    // The image model is the configured base: its base prompt is rendered and signed.
    expect(sentPrompts()[0]).toContain("BASE PARTIAL v1")
    expect(storedEs()?.input?.signature).toBe(liveEs().signature)
    fs.writeFileSync(path.join(path.dirname(bookPrompt), "variant_partial.liquid"), "VARIANT PARTIAL edited")
    expect(liveEs().current).toBe(true)
    fs.writeFileSync(basePartial, "BASE PARTIAL v2")
    expect(liveEs().current).toBe(false)
  })

  it("dynamic include whose admission render does not complete keeps the existing live render and missing-prompt signature", async () => {
    // Residual (pre-existing, retained): a target absent at admission is a
    // `missing-target` evaluation, never admitted; the existing live render
    // resolves it at render time and the catalog does not bind its bytes.
    const partial = path.join(path.dirname(bookPrompt), "image_partial.liquid")
    fs.writeFileSync(bookPrompt, `${ADMITTED} {% assign part = "image_partial" %}{% include part %}`)
    hooks.afterAdmission = () => fs.writeFileSync(partial, "PARTIAL v2")
    await run()
    expect(sentPrompts()[0]).toContain("PARTIAL v2")
    const missingPrompt = inputSignature({ sourceLanguage: "en", language: "es", model: "google:gemini-3.1-flash-image",
      prompt: inputSignature({ missingPrompt: "image_translation", model: "google:gemini-3.1-flash-image" }) })
    expect(storedEs()?.input?.signature).toBe(missingPrompt)
    // A later status read binds the bytes it can render, so it does not claim
    // that output current; the next operation admits and signs it.
    expect(liveEs().current).toBe(false)
    // (The identical request is served by the existing LLM-level cache.)
    await run()
    expect(storedEs()?.input?.signature).toBe(liveEs().signature)
    expect(storedEs()?.input?.signature).not.toBe(missingPrompt)
    expect(liveEs().current).toBe(true)
    expectPriorOutputPreserved()
  })

  it("an absent literal include target still fails at render: no provider call, no record", async () => {
    // The static derivation does not prove renderability; the existing render before the provider call does.
    fs.writeFileSync(bookPrompt, `${ADMITTED} {% include "absent_partial" %}`)
    await expect(run()).rejects.toThrow(/Failed to lookup "absent_partial"/)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(storedEs()).toBeUndefined()
    expectPriorOutputPreserved()
  })

  it("dynamic include whose admission render fails keeps the existing live render error before the provider call", async () => {
    fs.writeFileSync(bookPrompt, `${ADMITTED} {% assign part = "image_partial" %}{% include part %}`)
    fs.writeFileSync(path.join(path.dirname(bookPrompt), "image_partial.liquid"), "{% if %}")
    await expect(run()).rejects.toThrow()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(storedEs()).toBeUndefined()
    // The catalog's basis fails the same render: the existing missing-prompt signature.
    expect(liveEs().signature).toBe(inputSignature({ sourceLanguage: "en", language: "es", model: "google:gemini-3.1-flash-image",
      prompt: inputSignature({ missingPrompt: "image_translation", model: "google:gemini-3.1-flash-image" }) }))
    expectPriorOutputPreserved()
  })

  it("routes only the dynamic-include refusal to the basis: another fingerprint failure keeps the missing-prompt signature", () => {
    // A literal include target no root provides: `fingerprint` fails with its
    // own error ("Prompt partial not found"), not the dynamic-include refusal.
    fs.writeFileSync(bookPrompt, `${ADMITTED} {% include "absent_partial" %}`)
    expect(liveEs().signature).toBe(inputSignature({ sourceLanguage: "en", language: "es", model: "google:gemini-3.1-flash-image",
      prompt: inputSignature({ missingPrompt: "image_translation", model: "google:gemini-3.1-flash-image" }) }))
  })

  it("reports a missing prompt precisely before the image provider call", async () => {
    await expect(run()).rejects.toMatchObject({ code: "PROMPT_INPUT_UNAVAILABLE", reason: "missing", prompt: "image_translation" })
    expect(fetchMock).not.toHaveBeenCalled()
    expectPriorOutputPreserved()
  })

  it("keeps an unreadable admitted prompt unavailable even when it is restored and changed after admission", async () => {
    fs.writeFileSync(bookPrompt, ADMITTED)
    fs.chmodSync(bookPrompt, 0o000)
    hooks.afterAdmission = () => {
      fs.chmodSync(bookPrompt, 0o644)
      fs.writeFileSync(bookPrompt, EDITED)
    }
    await expect(run()).rejects.toMatchObject({ code: "PROMPT_INPUT_UNAVAILABLE", reason: "unreadable", prompt: "image_translation" })
    expect(fetchMock).not.toHaveBeenCalled()
    expectPriorOutputPreserved()
  })

  it("reports an unreadable prompt precisely before the image provider call", async () => {
    fs.writeFileSync(bookPrompt, ADMITTED)
    fs.chmodSync(bookPrompt, 0o000)
    await expect(run()).rejects.toMatchObject({ code: "PROMPT_INPUT_UNAVAILABLE", reason: "unreadable", prompt: "image_translation" })
    expect(fetchMock).not.toHaveBeenCalled()
    expectPriorOutputPreserved()
  })
})
