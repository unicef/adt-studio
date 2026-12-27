import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { createBookStorage, ownsBookWriter, writeSectioningLifecycle } from "@adt/storage"
import { PageSectioningOutput } from "@adt/types"
import { createBookRoutes } from "../src/routes/books.js"
import { createPageRoutes } from "../src/routes/pages.js"
import { createStageRoutes } from "../src/routes/stages.js"
import { createStageRunner } from "../src/services/stage-runner.js"
import { createStageService } from "../src/services/stage-service.js"
import { createBookEventBus } from "../src/services/book-event-bus.js"
import { createPageErrorDecisions } from "../src/services/page-error-decisions.js"
import { errorHandler } from "../src/middleware/error-handler.js"

export type LlmPackage = typeof import("@adt/llm")
export type StructuredRequest = import("@adt/llm").StructuredTextRequest

/** Real server/storage bootstrap used only by the client↔HTTP contract fixture.
 * No fixture module is imported by an application entry point. */
export function createTargetedContractBook() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "targeted-client-contract-")), label = "book"
  const prompts = path.join(root, "prompts"), config = path.join(root, "config.yaml")
  fs.mkdirSync(prompts)
  fs.writeFileSync(config, "structure_types: {}\nrole_types: {}\ndefault_model: ollama:render\ndefault_render_strategy: page\nrender_strategies:\n  page:\n    render_type: llm\n    config:\n      prompt: web_generation_html\n      max_retries: 0\n")
  fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), '{% chat role: "system" %}instructions=[{{ user_instructions }}] target=[{{ section_type }}|{{ section_id }}|{% for leaf in leaf_texts %}{{ leaf.text_id }}~{{ leaf.text }};{% endfor %}]{% endchat %}')
  const storage = createBookStorage(label, root)
  for (const n of [1, 2]) {
    const pageId = `p${n}`
    storage.putExtractedPage({ pageId, pageNumber: n, text: "Words", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, images: [], pageImage: { pageId, imageId: `${pageId}_page`, buffer: Buffer.from("pixels"), hash: "fixture", width: 10, height: 20, format: "png" } })
    const sections = [1, 2].map(index => ({ sectionId: `${pageId}_sec00${index}`, sectionType: "text", pageNumber: n, isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: `${pageId}_text${index}`, role: "text", text: `Words ${n}.${index}`, isPruned: false }] }))
    storage.putNodeData("page-sectioning", pageId, PageSectioningOutput.parse({ reasoning: "fixture", sections }))
    storage.putNodeData("web-rendering", pageId, { source: "manual", sections: sections.map((section, sectionIndex) => ({ sectionId: section.sectionId, sectionIndex, sectionType: section.sectionType, reasoning: "retained", html: `<section data-section-id="${section.sectionId}">Original ${section.sectionId}</section>` })) })
  }
  writeSectioningLifecycle(path.join(root, label), "page", true)
  const bus = createBookEventBus(), decisions = createPageErrorDecisions(bus), service = createStageService(createStageRunner(), bus, decisions)
  const app = new Hono().onError(errorHandler).route("/", createBookRoutes(root, undefined, config, undefined, undefined, prompts)).route("/", createStageRoutes(service, bus, decisions, root, prompts, "", config)).route("/", createPageRoutes(root, prompts, "", config))
  return { app, label, storage, assertWriter: () => assert(ownsBookWriter(path.join(root, label)), "Actual provider must run under the original writer"),
    close: () => { storage.close(); fs.rmSync(root, { recursive: true, force: true }) } }
}
