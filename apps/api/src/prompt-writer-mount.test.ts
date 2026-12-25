import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { pathToFileURL } from "node:url"
import { afterEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { createBookStorage } from "@adt/storage"

const roots: string[] = []
afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }) })
const write = (file: string, value: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, value) }
function snapshot(root: string): Record<string, string> {
  const result: Record<string, string> = {}
  const walk = (dir: string) => { for (const name of fs.readdirSync(dir).sort()) {
    const file = path.join(dir, name), stat = fs.lstatSync(file)
    if (stat.isSymbolicLink()) result[path.relative(root, file)] = `link:${fs.readlinkSync(file)}`
    else if (stat.isDirectory()) walk(file)
    else if (!name.endsWith(".db") && name !== ".book-writer.json") result[path.relative(root, file)] = fs.readFileSync(file).toString("base64")
  } }
  walk(root); return result
}
async function setup(mode = "direct") {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "prompt-write-scope-"))); roots.push(root)
  const physicalBooks = mode === "extent" ? path.join(root, "prompts", ".versions", "family", "books") : path.join(root, "books")
  fs.mkdirSync(physicalBooks, { recursive: true })
  const label = mode === "logical-alias" ? "logical" : "book"
  const physicalBook = path.join(physicalBooks, mode === "logical-alias" ? "physical" : label)
  if (mode === "logical-alias") { fs.mkdirSync(physicalBook); fs.symlinkSync(physicalBook, path.join(physicalBooks, label), "dir") }
  createBookStorage(label, physicalBooks).close()
  const bookPrompts = path.join(physicalBook, "prompts"), bookTemplates = path.join(physicalBook, "templates")
  write(path.join(bookPrompts, "web_generation_html.liquid"), "shipped")
  write(path.join(bookPrompts, ".models.json"), "[]")
  write(path.join(bookTemplates, "plain.liquid"), "old template")
  let books = physicalBooks, prompts = bookPrompts
  if (mode === "extent") { prompts = path.join(root, "prompts"); write(path.join(prompts, "family.liquid"), "shipped family") }
  if (mode === "prompt-alias") { const alias = path.join(root, "book-source-alias"); fs.symlinkSync(physicalBook, alias, "dir"); prompts = path.join(alias, "prompts") }
  if (mode === "books-alias") { books = path.join(root, "book-root-alias"); fs.symlinkSync(physicalBooks, books, "dir"); prompts = path.join(books, label, "prompts") }
  if (["nested-targets", "outside-prefix", "nonbook", "pointer", "family"].includes(mode)) {
    prompts = mode === "outside-prefix" ? path.join(root, "books-private", "prompts") : mode === "nonbook" ? path.join(physicalBooks, "shared", "prompts") : path.join(root, "global", "prompts")
    write(path.join(prompts, "web_generation_html.liquid"), "shipped")
    write(path.join(path.dirname(prompts), "templates", "plain.liquid"), "old template")
    if (mode === "nonbook") write(path.join(physicalBooks, "shared", "unrelated.db"), "not a registered book")
    if (mode === "nested-targets") {
      fs.mkdirSync(path.join(bookPrompts, ".versions"), { recursive: true })
      fs.symlinkSync(path.join(bookPrompts, ".versions"), path.join(prompts, ".versions"), "dir")
      fs.symlinkSync(path.join(bookPrompts, ".models.json"), path.join(prompts, ".models.json"))
      fs.unlinkSync(path.join(path.dirname(prompts), "templates", "plain.liquid"))
      fs.symlinkSync(path.join(bookTemplates, "plain.liquid"), path.join(path.dirname(prompts), "templates", "plain.liquid"))
    }
  }
  const config = path.join(root, "config.yaml"); write(config, "structure_types: {}\nrole_types: {}\n")
  for (const [key, value] of Object.entries({ PROJECT_ROOT: root, BOOKS_DIR: books, PROMPTS_DIR: prompts, CONFIG_PATH: config, WEB_ASSETS_DIR: root, ADT_RESOURCES_ZIP: "" })) vi.stubEnv(key, value)
  vi.resetModules()
  const app = (await import("./app.js")).default
  const send = (url: string, method = "PUT", body: unknown = { content: "saved" }) => app.request(`/api${url}`, { method, headers: { "Content-Type": "application/json" }, ...(method === "DELETE" ? {} : { body: JSON.stringify(body) }) })
  return { root, books, label, book: physicalBook, prompts, bookPrompts, app, send }
}
async function lease(book: string, run: (bytes: Buffer) => Promise<void>) {
  const moduleUrl = pathToFileURL(path.resolve("packages/storage/dist/book-writer.js")).href
  const child = spawn(process.execPath, ["--input-type=module", "-e", `import {withBookWriter} from ${JSON.stringify(moduleUrl)};await withBookWriter(${JSON.stringify(book)},async()=>{process.send('ready');await new Promise(resolve=>process.once('message',resolve))});process.disconnect();`], { stdio: ["ignore", "pipe", "pipe", "ipc"] })
  let stderr = ""; child.stderr?.on("data", chunk => { stderr += String(chunk) })
  try {
    const ready = await Promise.race([once(child, "message"), once(child, "exit").then(() => { throw new Error(`Lease child exited: ${stderr}`) })])
    expect(ready[0]).toBe("ready")
    await run(fs.readFileSync(path.join(book, ".book-writer.json")))
  } finally {
    if (child.exitCode === null && child.signalCode === null) { const exited = once(child, "exit"); child.send("release"); await exited }
  }
}
const versionOf = async (response: Response) => z.object({ version: z.string() }).parse(await response.json()).version

it.each(["direct", "prompt-alias", "books-alias", "logical-alias", "nested-targets"])("all five global mutations honor the foreign original book lease and work after release (%s)", async mode => {
  const f = await setup(mode)
  const base = "/prompts/web_generation_html", bookUrl = `/books/${f.label}/prompts/web_generation_html`
  const first = await versionOf(await f.send(base, "PUT", { content: "first" }))
  const second = await versionOf(await f.send(base, "PUT", { content: "second" }))
  expect((await f.send(`${base}/versions/${first}/current`)).status).toBe(200)
  const before = snapshot(f.book)
  const mutations = () => [
    f.send(base, "PUT", { content: "blocked" }),
    f.send(`${base}/versions/${second}/current`),
    f.send("/prompt-models", "PUT", { models: ["ollama:fixture"] }),
    f.send("/templates/plain", "PUT", { content: "new template" }),
    f.send(base, "DELETE"),
  ]
  await lease(f.book, async bytes => {
    for (const method of ["PUT", "DELETE"]) expect((await f.send(bookUrl, method)).status).toBe(409)
    for (const response of await Promise.all(mutations())) {
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ code: "BOOK_BUSY" })
    }
    expect(snapshot(f.book)).toEqual(before)
    expect(fs.readFileSync(path.join(f.book, ".book-writer.json"))).toEqual(bytes)
  })
  // Select the existing alternate before Reset removes the version family.
  expect((await f.send(`${base}/versions/${second}/current`)).status).toBe(200)
  expect((await f.send(base, "PUT", { content: "after release" })).status).toBe(200)
  expect((await f.send("/prompt-models", "PUT", { models: ["ollama:fixture"] })).status).toBe(200)
  expect((await f.send("/templates/plain", "PUT", { content: "new template" })).status).toBe(200)
  expect((await f.send(base, "DELETE")).status).toBe(200)
  expect((await f.send(bookUrl, "PUT", { content: "book after release" })).status).toBe(200)
  expect(snapshot(f.book)).not.toEqual(before)
})

it.each(["outside-prefix", "nonbook"])("verified ordinary global roots remain writable while a different book is leased (%s)", async mode => {
  const f = await setup(mode), base = "/prompts/web_generation_html"
  const version = await versionOf(await f.send(base, "PUT", { content: "before" }))
  const before = snapshot(f.book)
  await lease(f.book, async bytes => {
    expect((await f.send(base, "PUT", { content: "outside write" })).status).toBe(200)
    expect((await f.send(`${base}/versions/${version}/current`)).status).toBe(200)
    expect((await f.send("/prompt-models", "PUT", { models: ["ollama:fixture"] })).status).toBe(200)
    expect((await f.send("/templates/plain", "PUT", { content: "outside template" })).status).toBe(200)
    expect((await f.send(base, "DELETE")).status).toBe(200)
    expect(snapshot(f.book)).toEqual(before)
    expect(fs.readFileSync(path.join(f.book, ".book-writer.json"))).toEqual(bytes)
    expect(fs.existsSync(path.join(path.dirname(f.prompts), ".book-writer.json"))).toBe(false)
  })
})

it.each(["pointer", "family"])("actual nested %s target is guarded, but Reset unlinks an outside entry without deleting the leased target", async mode => {
  const f = await setup(mode), base = "/prompts/web_generation_html"
  const bookVersion = await versionOf(await f.send(`/books/${f.label}/prompts/web_generation_html`, "PUT", { content: "book selected" }))
  const family = path.join(f.prompts, ".versions", "web_generation_html")
  fs.mkdirSync(path.dirname(family), { recursive: true })
  if (mode === "family") fs.symlinkSync(path.join(f.bookPrompts, ".versions", "web_generation_html"), family, "dir")
  else {
    fs.mkdirSync(family)
    write(path.join(family, bookVersion), "global existing version")
    fs.symlinkSync(path.join(f.bookPrompts, ".versions", "web_generation_html", ".current"), path.join(family, ".current"))
  }
  const before = snapshot(f.book)
  await lease(f.book, async bytes => {
    expect((await f.send(base)).status).toBe(409)
    expect((await f.send(`${base}/versions/${bookVersion}/current`)).status).toBe(409)
    expect((await f.send(base, "DELETE")).status).toBe(200)
    expect(fs.existsSync(family)).toBe(false)
    expect(snapshot(f.book)).toEqual(before)
    expect(fs.readFileSync(path.join(f.book, ".book-writer.json"))).toEqual(bytes)
  })
})

it("dangling targets and unsafe book evidence refuse without manufacturing an unlocked owner", async () => {
  const f = await setup("outside-prefix")
  fs.symlinkSync(".models.json", path.join(f.prompts, ".models.json"))
  expect((await f.send("/prompt-models", "PUT", { models: ["ollama:fixture"] })).status).toBe(409)
  expect(fs.readlinkSync(path.join(f.prompts, ".models.json"))).toBe(".models.json")
  fs.unlinkSync(path.join(f.prompts, ".models.json"))
  const family = path.join(f.prompts, ".versions", "web_generation_html"); fs.mkdirSync(family, { recursive: true })
  write(path.join(family, "20261224T000000000Z-000.liquid"), "existing")
  fs.symlinkSync(".current", path.join(family, ".current"))
  const before = snapshot(f.prompts)
  expect((await f.send("/prompts/web_generation_html")).status).toBe(409)
  expect((await f.send("/prompts/web_generation_html/versions/20261224T000000000Z-000.liquid/current")).status).toBe(409)
  expect(snapshot(f.prompts)).toEqual(before)
  fs.unlinkSync(path.join(f.book, `${f.label}.db`))
  fs.symlinkSync("missing.db", path.join(f.book, `${f.label}.db`))
  write(path.join(f.book, `${f.label}.pdf`), "PDF evidence cannot hide unsafe existing DB")
  const { createPromptRoutes } = await import("./routes/prompts.js")
  const { errorHandler } = await import("./middleware/error-handler.js")
  const unsafe = createPromptRoutes(f.bookPrompts, f.books).onError(errorHandler)
  const response = await unsafe.request("/prompt-models", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ models: ["ollama:fixture"] }) })
  expect(response.status).toBe(404)
  expect(fs.existsSync(path.join(f.book, ".book-writer.json"))).toBe(false)
  expect(fs.readFileSync(path.join(f.bookPrompts, ".models.json"), "utf8")).toBe("[]")
})

it("a real PDF-only book is mapped without opening storage to classify the global write", async () => {
  const f = await setup()
  fs.unlinkSync(path.join(f.book, `${f.label}.db`))
  write(path.join(f.book, `${f.label}.pdf`), "%PDF fixture")
  expect(fs.existsSync(path.join(f.book, `${f.label}.db`))).toBe(false)
  await lease(f.book, async () => {
    expect(fs.existsSync(path.join(f.book, `${f.label}.db`))).toBe(false)
    expect((await f.send("/prompt-models", "PUT", { models: ["ollama:fixture"] })).status).toBe(409)
    expect(fs.readFileSync(path.join(f.bookPrompts, ".models.json"), "utf8")).toBe("[]")
  })
  expect((await f.send("/prompt-models", "PUT", { models: ["ollama:fixture"] })).status).toBe(200)
})

it("Reset cannot recursively remove the configured books root, while adjacent global Save remains usable", async () => {
  const f = await setup("extent")
  expect((await f.send("/prompts/family", "PUT", { content: "adjacent global version" })).status).toBe(200)
  const before = snapshot(f.book)
  await lease(f.book, async bytes => {
    const response = await f.send("/prompts/family", "DELETE")
    console.log("RESET_EXTENT", { status: response.status, bookStillExists: fs.existsSync(f.book) })
    expect(response.status).toBe(409)
    expect(snapshot(f.book)).toEqual(before)
    expect(fs.readFileSync(path.join(f.book, ".book-writer.json"))).toEqual(bytes)
  })
  expect((await f.send("/prompts/family", "DELETE")).status).toBe(409)
  expect((await f.send("/prompts/family", "PUT", { content: "still supported after release" })).status).toBe(200)
})
