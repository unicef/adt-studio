// @vitest-environment jsdom
import React from "react"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { CoreTtsCatalogEntry } from "@/api/client"
// Cross-tier: the mounted editor talks to the real route and storage guards.
import { createTextCatalogRoutes } from "../../../../../../../api/src/routes/text-catalog"
import { createBookStorage } from "../../../../../../../api/node_modules/@adt/storage"

// Pipeline's Tailwind module resolves a file URL at import time, which the
// jsdom transform cannot provide. The text-catalog route never builds CSS.
vi.mock("../../../../../../../../packages/pipeline/dist/tailwind.js", () => {
  const unused = () => { throw new Error("Tailwind is not used by the text-catalog route") }
  return {
    buildTailwindCss: unused, toPosix: unused, buildPreviewTailwindCss: unused, compileTailwindCss: unused,
    previewPackageResolutionBase: unused, DEFAULT_TAILWIND_INPUT_CSS: "", previewRuntimeSourceDir: unused,
    previewSourceDirectives: unused, appendTypographyCss: unused, tailwindToolchainVersions: unused,
  }
})
const server = vi.hoisted(() => ({ app: null as null | { request: (url: string, init?: RequestInit) => Response | Promise<Response> } }))
const translate = (strings: TemplateStringsArray, ...values: unknown[]) =>
  strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "")

vi.mock("@lingui/core/macro", () => ({
  msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ message: translate(strings, ...values) }),
}))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: translate, i18n: { locale: "en", _: (value: { message: string }) => value.message } }),
}))
vi.mock("@/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/client")>()
  return {
    ...actual,
    BASE_URL: "",
    api: {
      updateCoreTtsEntry: async (label: string, language: string, id: string, speechText: string, baseVersion: number, sourceSignature: string) => {
        const res = await server.app!.request(`/books/${label}/core-tts-catalog/${language}/${id}`, {
          method: "PUT", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ speechText, baseVersion, sourceSignature }),
        })
        if (!res.ok) throw new actual.ApiError(await res.text(), res.status)
        return res.json()
      },
      getOutputs: async () => ({ outputs: [] }),
      getOutputSummary: async () => ({ legacyBaselineRevision: 0, stages: {}, stagesWithoutMissing: {}, missingStages: [] }),
    },
  }
})
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: undefined }) }))
vi.mock("@/hooks/use-stage-status", () => ({ useStageStatus: () => ({ isRunning: false }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ isRunning: false }) }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (value: string) => value }))

const { CoreTtsSpeechEditor } = await import("./CoreTtsSpeechEditor")
const { FloatingSaveProvider, useFloatingSaveLeaveAction } = await import("../../../components/floating-save")
const { TooltipProvider } = await import("@/components/ui/tooltip")

const LABEL = "real-guard"
const ID = "pg001_t001"
let tmpDir: string
let client: QueryClient
let leave: ReturnType<typeof useFloatingSaveLeaveAction>

function Probe() {
  leave = useFloatingSaveLeaveAction()
  return null
}

function Providers({ children }: { children: React.ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <FloatingSaveProvider>{children}<Probe /></FloatingSaveProvider>
      </TooltipProvider>
    </QueryClientProvider>
  )
}

type Read = {
  version: number
  translations: Record<string, { version: number; sourceSignature: string }>
  speechTexts: Record<string, { version: number; sourceSignature: string; entries: CoreTtsCatalogEntry[] }>
}

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-speech-real-guard-"))
  const storage = createBookStorage(LABEL, tmpDir)
  try {
    storage.putExtractedPage({
      pageId: "pg001", pageNumber: 1, text: "Page text", positionedText: { drawItems: [], pageWidth: 8, pageHeight: 6, renderWidth: 8, renderHeight: 6 },
      pageImage: { pageId: "pg001", imageId: "pg001_page", buffer: Buffer.from("fake"), format: "png", hash: "h", width: 8, height: 6 },
      images: [],
    })
    storage.putNodeData("page-sectioning", "pg001", { reasoning: "", sections: [{ sectionId: "pg001_sec001", sectionType: "content", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false, nodes: [] }] })
    storage.putNodeData("web-rendering", "pg001", { sections: [{ sectionIndex: 0, sectionId: "pg001_sec001", sectionType: "content", reasoning: "", html: `<p data-id="${ID}">Hello world</p>` }] })
    storage.putNodeData("text-catalog-translation", "es", { entries: [{ id: ID, text: "Hola mundo" }], generatedAt: "2026-08-05T00:00:00.000Z" })
    storage.putNodeData("core-tts-catalog", "es", {
      language: "es", generatedAt: "2026-08-05T00:00:00.000Z",
      entries: [{
        id: ID, displayText: "Hola mundo", speechText: "Hola mundo", changed: false, transformations: [], status: "ready",
        generation: { mode: "unchanged", generatedAt: "2026-08-05T00:00:00.000Z", enabledTransformations: [], sourceTextHash: "s", contextHash: "c" },
      }],
    })
  } finally { storage.close() }
  fs.writeFileSync(path.join(tmpDir, LABEL, "config.yaml"), "output_languages: [en, es]\n")
  server.app = createTextCatalogRoutes(tmpDir)
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(["books", LABEL, "outputs", "summary"], { legacyBaselineRevision: 0, stages: {}, stagesWithoutMissing: {}, missingStages: [] })
})

afterEach(() => {
  cleanup()
  client.clear()
  server.app = null
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

const read = async () => await (await server.app!.request(`/books/${LABEL}/text-catalog`)).json() as Read
const editorProps = (r: Read) => ({
  bookLabel: LABEL, language: "es", displayText: "Hola mundo",
  entry: r.speechTexts.es.entries.find(entry => entry.id === ID)!,
  version: r.speechTexts.es.version, sourceSignature: r.speechTexts.es.sourceSignature,
})
const speechRows = () => {
  const storage = createBookStorage(LABEL, tmpDir)
  try {
    return storage.getAllNodeVersions("core-tts-catalog", "es").map(row => ({
      version: row.version,
      entry: (row.data as { entries: CoreTtsCatalogEntry[] }).entries.find(entry => entry.id === ID),
    }))
  } finally { storage.close() }
}

/** The display translation wins the aggregate Save race. */
async function saveTranslationFirst(opened: Read) {
  const res = await server.app!.request(`/books/${LABEL}/text-catalog-translation/es`, {
    method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ entries: [{ id: ID, text: "Hola mundo entero" }], baseVersion: opened.translations.es.version, sourceVersion: opened.version, sourceSignature: opened.translations.es.sourceSignature }),
  })
  expect(res.status).toBe(200)
}

async function openDraftAndLoseRace() {
  const opened = await read()
  const view = render(<CoreTtsSpeechEditor {...editorProps(opened)} />, { wrapper: Providers })
  fireEvent.click(screen.getByRole("button", { name: "Edit speech text" }))
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Mine" } })
  await saveTranslationFirst(opened)
  await act(async () => { await expect(leave.saveAndStay()).rejects.toThrow("Source or settings changed") })
  expect(speechRows().map(row => row.version)).toEqual([1])
  return view
}

it("saves the retained draft on an explicit retry after the translation won the race", async () => {
  const view = await openDraftAndLoseRace()
  view.rerender(<CoreTtsSpeechEditor {...editorProps(await read())} />)
  await act(async () => { await leave.saveAndStay() })
  const rows = speechRows()
  expect(rows.map(row => row.version)).toEqual([1, 2])
  expect(rows[1].entry).toMatchObject({ speechText: "Mine", status: "ready", source: "manual", generation: { mode: "manual" } })
})

it("refuses the retry without overwriting another writer's same-text change to the entry", async () => {
  const view = await openDraftAndLoseRace()
  const storage = createBookStorage(LABEL, tmpDir)
  try {
    const current = storage.getLatestNodeData("core-tts-catalog", "es")!.data as { entries: CoreTtsCatalogEntry[] }
    storage.putNodeData("core-tts-catalog", "es", { ...current, entries: current.entries.map(entry => ({ ...entry, review: { signature: "sig", contentHash: "hash", action: "checked" } })) })
  } finally { storage.close() }
  const refreshed = await read()
  expect(refreshed.speechTexts.es.version).toBe(2)
  view.rerender(<CoreTtsSpeechEditor {...editorProps(refreshed)} />)

  await act(async () => { await expect(leave.saveAndStay()).rejects.toThrow("Speech text changed") })
  const rows = speechRows()
  expect(rows.map(row => row.version)).toEqual([1, 2])
  expect(rows[1].entry).toMatchObject({ speechText: "Hola mundo", review: { action: "checked" } })
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Mine")
})
