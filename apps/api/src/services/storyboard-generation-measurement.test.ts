import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHash } from "node:crypto"
import { expect, it, vi } from "vitest"
import { z } from "zod"
import { createProviderRegistry, type StructuredTextRequest } from "@adt/llm"
import { createBookStorage, openBookDb, type Storage } from "@adt/storage"
import { PageSectioningOutput } from "@adt/types"
import { readStoryboardProtection } from "@adt/pipeline"
import { reRenderPage, reRenderPages } from "./page-edit-service.js"
import { readStoryboardGenerationPlan } from "./storyboard-generation-run.js"

vi.mock("@adt/pipeline", async () => ({
  ...await vi.importActual<typeof import("@adt/pipeline")>("@adt/pipeline"),
  createScreenshotRenderer: async () => ({ screenshot: async () => "aGVsbG8=", close: async () => {} }),
}))
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex")

it.runIf(Boolean(process.env.ADT_STORYBOARD_MEASUREMENT_DIR)).each([11, 95])("AC-28: records the complete %i-page repeat/edit/fresh/cache-clear protocol on disposable books", async count => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-measurement-")), label = "replica"
  const promptsDir = path.join(root, "prompts"), webAssetsDir = path.resolve(process.env.ADT_MEASUREMENT_ASSETS_DIR ?? path.join(root, "assets")), configPath = path.join(root, "global.yaml")
  fs.mkdirSync(promptsDir); if (!process.env.ADT_MEASUREMENT_ASSETS_DIR) fs.mkdirSync(webAssetsDir)
  const config = "role_types: {}\nstructure_types: {}\ndefault_model: fixture:render\ndefault_render_strategy: llm\nrender_strategies:\n  llm:\n    render_type: llm\n    config:\n      prompt: render\n      max_retries: 1\n      visual_refinement:\n        enabled: true\n        prompt: review\n        max_iterations: 2\n  activity:\n    render_type: activity\n    config:\n      prompt: render\n      answer_prompt: answers\n      max_retries: 1\nsection_render_strategies:\n  activity_test: activity\n"
  fs.writeFileSync(configPath, config)
  const prompt = '{% chat role: "user" %}{"section_id":{{ section_id | json }},"section_type":{{ section_type | json }},"leaf_texts":{{ leaf_texts | json }}}{% endchat %}'
  fs.writeFileSync(path.join(promptsDir, "render.liquid"), prompt)
  fs.writeFileSync(path.join(promptsDir, "review.liquid"), '{% chat role: "system" %}review fixture{% endchat %}')
  fs.writeFileSync(path.join(promptsDir, "answers.liquid"), '{% chat role: "user" %}answers fixture {{ section_id }}{% endchat %}')
  const ids = Array.from({ length: count }, (_, i) => `pg${String((count === 11 ? 23 : 1) + i).padStart(3, "0")}`)
  const read = <T>(fn: (storage: Storage) => T) => { const s = createBookStorage(label, root); try { return fn(s) } finally { s.close() } }
  const trees = ids.map((pageId, pageIndex) => ({ pageId, data: PageSectioningOutput.parse({ reasoning: "fixture", sections: [1, 2].map(n => ({
    sectionId: `${pageId}_sec00${n}`, sectionType: n === 2 ? "activity_test" : "text", pageNumber: pageIndex + 1,
    backgroundColor: "white", textColor: "black", isPruned: false,
    nodes: [{ nodeId: `${pageId}_t${n}`, role: "text", text: `Text ${pageId}/${n}`, isPruned: false }],
  })) }) }))
  read(storage => { for (const [i, { pageId, data }] of trees.entries()) {
    storage.putExtractedPage({ pageId, pageNumber: i + 1, text: "fixture", images: [], pageImage: { imageId: `${pageId}_page`, buffer: Buffer.from("pixels"), hash: "pixels", width: 100, height: 100, format: "png" } })
    storage.putNodeData("page-sectioning", pageId, data)
    storage.putNodeData("web-rendering", pageId, { ...(i === 0 ? { source: "manual" } : i === 1 ? {} : { source: "ai" }),
      sections: data.sections.map((section, sectionIndex) => ({ sectionId: section.sectionId, sectionIndex, sectionType: section.sectionType, reasoning: "prior", html: `<section data-section-id="${section.sectionId}">Prior ${pageId}</section>` })) })
  } })
  let retrySent = false, invalidReviewSent = false
  const registry = createProviderRegistry().register({ manifest: {
    id: "fixture", displayName: "Recording fixture", modalities: ["structured-text"], credentialFields: [],
    capabilities: { "structured-text": { strategies: ["native-schema", "json-mode"], recursiveSchemas: true, imageInput: true, temperature: true } },
  }, credentialSchema: z.object({}), cacheFingerprint: () => ({ adapterVersion: "measurement-v1" }),
  createStructuredTextBackend: () => ({ generateStructured: async <T>(request: StructuredTextRequest) => {
    const text = request.messages.map(message => typeof message.content === "string" ? message.content : message.content.filter(p => p.type === "text").map(p => p.text).join("")).join("\n")
    let object: unknown
    if (request.system === "review fixture") {
      const invalid = !invalidReviewSent && text.includes("pg027_sec001")
      if (invalid) invalidReviewSent = true
      object = { approved: !invalid, reasoning: invalid ? "invalid revision fixture" : "review accepted", content: invalid ? "<div>missing required content</div>" : "" }
    } else if (text.startsWith("answers fixture")) object = { reasoning: "answers", answers: [{ id: "answer", value: true }] }
    else {
      const first = request.messages[0].content
      const raw = typeof first === "string" ? first : first.filter(p => p.type === "text").map(p => p.text).join("")
      const context = JSON.parse(raw) as { section_id: string; section_type: string; leaf_texts: Array<{ text_id: string; text: string }> }
      const invalid = !retrySent && context.section_id === "pg027_sec001"
      if (invalid) retrySent = true
      object = { reasoning: "render fixture", content: invalid ? "<div>requires retry</div>" : `<section data-section-id="${context.section_id}" data-section-type="${context.section_type}">${context.leaf_texts.map(leaf => `<p data-id="${leaf.text_id}">${leaf.text}</p>`).join("")}</section>` }
    }
    return { object: object as T, usage: { inputTokens: 5, outputTokens: 8 } }
  } }) }).freeze()
  const options = { label, booksDir: root, promptsDir, configPath, webAssetsDir, credentials: {}, registry }
  const state = () => read(storage => Object.fromEntries(ids.map(id => { const row = storage.getLatestNodeData("web-rendering", id)!; return [id, { version: row.version, hash: digest(row.data) }] })))
  const logs = () => {
    const db = openBookDb(path.join(root, label, `${label}.db`))
    try { return (db.all("SELECT data FROM llm_log ORDER BY id") as Array<{ data: string }>).map(row => JSON.parse(row.data)) }
    finally { db.close() }
  }
  const records: unknown[] = []
  const runtimeSource = path.resolve(webAssetsDir, "../../apps/adt-runtime/src")
  const realAssetPresence = { bundle: fs.existsSync(path.join(webAssetsDir, "base.bundle.min.js")), runtimeSource: fs.existsSync(runtimeSource) }
  if (process.env.ADT_MEASUREMENT_ASSETS_DIR) {
    expect(realAssetPresence).toEqual({ bundle: true, runtimeSource: true })
    expect(fs.statSync(path.join(webAssetsDir, "base.bundle.min.js")).size).toBeGreaterThan(0)
    expect(fs.readdirSync(runtimeSource).length).toBeGreaterThan(0)
  }
  let assetReads = 0, assetBytes = 0
  const readFile = fs.readFileSync
  // Count without a mock retaining every returned asset buffer.
  fs.readFileSync = ((...args: Parameters<typeof fs.readFileSync>) => {
    const result = readFile(...args)
    const file = path.resolve(String(args[0]))
    if (file.startsWith(`${webAssetsDir}${path.sep}`) || file.startsWith(`${runtimeSource}${path.sep}`)) {
      assetReads++; assetBytes += typeof result === "string" ? Buffer.byteLength(result) : result.byteLength
    }
    return result
  }) as typeof fs.readFileSync
  const measure = async (name: string, explicit = false) => {
    const earlierAssetReads = assetReads, earlierAssetBytes = assetBytes
    const before = state(), earlier = logs().length, memoryBefore = process.memoryUsage(), started = performance.now()
    const { snapshot, plan } = read(storage => readStoryboardGenerationPlan({ ...options, storage }))
    if (explicit) {
      const consentSnapshot = read(storage => readStoryboardProtection(storage, label, root, configPath, promptsDir))
      const page = consentSnapshot.pages.find(page => page.pageId === "pg027")!
      await reRenderPage({ ...options, pageId: "pg027", sectionIndex: 0, targetSectionId: "pg027_sec001",
        origin: { kind: "section-rerender", scope: "section", userInstruction: "Keep the content" },
        consent: { action: "section", inputReceipt: consentSnapshot.inputReceipt, pages: [page], sectionIds: ["pg027_sec001"] } })
    } else await reRenderPages(plan.work.map(page => ({ ...options, pageId: page.pageId })))
    const elapsedMs = performance.now() - started, after = state(), attempts = logs().slice(earlier).filter(entry => !entry.skippedReason)
    const changed = ids.filter(id => before[id].version !== after[id].version)
    const record = { name, considered: count, protected: snapshot.pages.filter(p => p.classification !== "ai").length,
      computed: explicit ? 1 : plan.work.length, plannedKept: explicit ? count - 1 : count - plan.work.length,
      plannedReusedGenerated: explicit ? null : snapshot.pages.filter(p => p.classification === "ai" && !plan.work.some(work => work.pageId === p.pageId)).length,
      runtimeAssetReads: assetReads - earlierAssetReads, runtimeAssetBytes: assetBytes - earlierAssetBytes,
      memoryBefore, memoryAfter: process.memoryUsage(), maxRssKiB: process.resourceUsage().maxRSS,
      observedUnchangedPages: ids.filter(id => digest(before[id]) === digest(after[id])).length,
      publishedContentVersions: changed.length, changedPageIds: changed, elapsedMs,
      calls: attempts.filter(a => !a.cacheHit).length, cacheHits: attempts.filter(a => a.cacheHit).length,
      retryAttempts: attempts.filter(a => a.attempt > 0).length, reviewAttempts: attempts.filter(a => a.taskType === "visual-review").length,
      tokens: attempts.reduce((sum, a) => ({ input: sum.input + (a.usage?.inputTokens ?? 0), output: sum.output + (a.usage?.outputTokens ?? 0) }), { input: 0, output: 0 }),
      paidCost: null, costBasis: "not measured; recording transport makes no paid calls; tokens synthetic", cancelledSpentCalls: null, cancellationBasis: "not exercised in this protocol; separate cancellation regression", outputs: after }
    if (name === "accepted-baseline" && process.env.ADT_MEASUREMENT_ASSETS_DIR) expect(record.runtimeAssetReads).toBeGreaterThan(0)
    records.push(record)
    for (const id of ids.slice(0, 2)) expect(after[id]).toEqual(before[id])
    if (name.includes("unchanged") || name === "after-source-edit") { expect(record.calls).toBe(0); expect(after).toEqual(before) }
    if (name === "one-source-edit") { expect(record.computed).toBe(1); expect(changed).toEqual(["pg027"]) }
    if (explicit) { expect(record.calls).toBeGreaterThan(0); expect(changed.every(id => id === "pg027")).toBe(true) }
  }
  try {
    await measure("accepted-baseline")
    await measure("unchanged-1"); await measure("unchanged-2")
    read(storage => { const tree = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", "pg027")!.data); tree.sections[0].nodes[0].text += " edited"; storage.putNodeData("page-sectioning", "pg027", tree) })
    await measure("one-source-edit"); await measure("after-source-edit")
    await measure("fresh-identical-instructions-1", true); await measure("fresh-identical-instructions-2", true)
    fs.rmSync(path.join(root, label, ".cache"), { recursive: true, force: true })
    read(storage => storage.clearStepRuns(["web-rendering"]))
    await measure("unchanged-after-cache-clear-1"); await measure("unchanged-after-cache-clear-2")
    expect(retrySent).toBe(true); expect(invalidReviewSent).toBe(true)
    const report = { fixture: `controlled-${count}-page-replica`, originalBooksUsed: false, referenceBaseHead: "3fef211880b89ce42c23abc5502a809f900b730e",
      baselineHead: process.env.ADT_MEASUREMENT_HEAD ?? "local-test-invocation", baselineBasis: "accepted baseline on candidate; no old-code timing comparison",
      candidateHead: process.env.ADT_MEASUREMENT_HEAD ?? "local-test-invocation", fixtureChecksum: digest({ trees, config, prompt }), activeWindow: ids,
      runtime: { node: process.version, platform: os.platform(), arch: os.arch(), cpu: os.cpus()[0]?.model },
      runtimeAssets: { directory: webAssetsDir, sourceDirectory: runtimeSource, realistic: Boolean(process.env.ADT_MEASUREMENT_ASSETS_DIR), presence: realAssetPresence,
        counterScope: "selected web-assets and runtime source reads; excludes tw-animate-css and package metadata" },
      config, prompt, model: "fixture:render / recording adapter measurement-v1", records }
    if (process.env.ADT_STORYBOARD_MEASUREMENT_DIR) {
      fs.mkdirSync(process.env.ADT_STORYBOARD_MEASUREMENT_DIR, { recursive: true })
      fs.writeFileSync(path.join(process.env.ADT_STORYBOARD_MEASUREMENT_DIR, `replica-${count}.json`), JSON.stringify(report, null, 2))
    }
  } finally { fs.readFileSync = readFile; fs.rmSync(root, { recursive: true, force: true }) }
}, 360_000)
