// Child processes import the BUILT modules (dist/). Build before running this
// file: after a source edit, `vitest run` alone drives the children against a
// stale build while the in-process cases use the source.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import crypto, { randomUUID } from "node:crypto"
import { spawn, spawnSync, type ChildProcess } from "node:child_process"
import { once } from "node:events"
import { pathToFileURL } from "node:url"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { GlobalPromptMutation, type GlobalPromptTarget, type PromptNamespaceState } from "@adt/types"
import * as adapter from "../global-prompt-mutations.js"
import {
  GlobalPromptOutcomeUnknownError, listGlobalPromptVersions, mutateGlobalPrompt, readGlobalPromptNamespace, type GlobalPromptGate,
} from "../global-prompt-mutations.js"
import { GlobalPromptBusyError, GlobalPromptReleaseError, ownsGlobalPromptWriter, withGlobalPromptWriter } from "../global-prompt-writer.js"
import * as barrel from "../index.js"

// SPEC-0011 slice B2 (#1366). Admission, recovery, scope and residue rules are
// the gate's and stay covered by global-prompt-writer.test.ts; this file covers
// what the adapter adds on top of the gate and the B1 primitives.

const LOCK = ".global-prompt-writer.json"
const FAMILY = "page_sectioning"
const GENERIC: GlobalPromptTarget = { family: FAMILY, candidate: { kind: "generic" } }
const MODEL: GlobalPromptTarget = { family: FAMILY, candidate: { kind: "model", modelId: "Sol-2" } }
const sha = (data: string | Buffer) => crypto.createHash("sha256").update(data).digest("hex")
const BOUND = sha("inherited inputs")
const dist = (file: string) => pathToFileURL(path.resolve(import.meta.dirname, "../../dist", file)).href

let base: string
let root: string
const children: ChildProcess[] = []
beforeEach(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "adt-global-mutations-")))
  root = path.join(base, "globals")
  fs.mkdirSync(root)
})
afterEach(async () => {
  vi.restoreAllMocks()
  for (const child of children.splice(0)) if (child.exitCode === null && child.signalCode === null) {
    const exited = once(child, "exit"); child.kill("SIGKILL"); await exited
  }
  fs.rmSync(base, { recursive: true, force: true })
})

const at = (rootDir = root, rootId = "global-1") => ({ rootDir, rootId })
const read = (target = GENERIC, where = at()) => readGlobalPromptNamespace(where, target, BOUND)
const list = (target = GENERIC, where = at()) => listGlobalPromptVersions(where, target)
const saveInput = (expectedRevision: string, content: string, intent: "save" | "create-variant" = "save"): GlobalPromptMutation => ({
  kind: "save",
  input: { expectedRevision, boundInputsDigest: BOUND, content, intent, savedModel: null, shippedBase: { status: "unknown" }, currentEffectiveContentSha256: null },
})
const save = (content: string, revision = read().revision, where = at(), target = GENERIC) =>
  mutateGlobalPrompt(where, target, true, () => saveInput(revision, content))
const selected = (state: PromptNamespaceState) => (state.state === "materialized" ? state.selected?.content : undefined)
const codeOf = (action: () => unknown): string => {
  try { action() } catch (error) { return String((error as { code?: unknown }).code ?? error) }
  return "no error"
}
function thrown<T>(action: () => unknown, type: abstract new (...args: never[]) => T): T {
  try { action() } catch (error) {
    if (error instanceof type) return error
    throw error
  }
  throw new Error("expected an error")
}
/** Every entry below a folder: directories, link targets and file bytes. */
function tree(folder = root, prefix = ""): Record<string, string> {
  const found: Record<string, string> = {}
  for (const name of fs.readdirSync(folder).sort()) {
    const file = path.join(folder, name), stat = fs.lstatSync(file)
    if (stat.isSymbolicLink()) found[`${prefix}${name}@`] = fs.readlinkSync(file)
    else if (stat.isDirectory()) Object.assign(found, { [`${prefix}${name}/`]: "" }, tree(file, `${prefix}${name}/`))
    else found[`${prefix}${name}`] = sha(fs.readFileSync(file))
  }
  return found
}
const lock = (dir = root) => path.join(dir, LOCK)
function refuseRelease(dir = root) {
  const unlink = fs.unlinkSync
  return vi.spyOn(fs, "unlinkSync").mockImplementation(file => {
    if (String(file) === lock(dir)) throw Object.assign(new Error("injected sharing violation"), { code: "EPERM" })
    return unlink(file)
  })
}

describe("mutations", () => {
  it("routes each kind to its primitive against the global candidate only, and releases", () => {
    const loaded = (target = GENERIC) => ({ expectedRevision: read(target).revision, boundInputsDigest: BOUND })
    const mutate = (target: GlobalPromptTarget, mutation: () => GlobalPromptMutation) =>
      mutateGlobalPrompt(at(), target, true, () => GlobalPromptMutation.parse(mutation()))
    expect(save("A").outcome).toBe("published")
    expect(save("A").outcome).toBe("noop")
    const [first] = list()
    expect(save("B").outcome).toBe("published")
    expect(selected(mutate(GENERIC, () => ({ kind: "restore", input: { ...loaded(), versionId: first!.versionId } })).state)).toBe("A")
    const reset = mutate(GENERIC, () => ({ kind: "reset", input: loaded() }))
    expect(reset.state.state === "materialized" && reset.state.selection.kind).toBe("shipped-default")
    expect(mutate(GENERIC, () => ({ kind: "reset", input: loaded() })).outcome).toBe("noop")
    expect(list().map(version => version.origin)).toEqual(["save", "save"])

    // Create prompt files: only a model candidate, materialized even when nothing differs.
    expect(codeOf(() => mutate(GENERIC, () => saveInput(loaded().expectedRevision, "copy", "create-variant")))).toBe("PROMPT_INVALID_INPUT")
    const variant = mutate(MODEL, () => saveInput(loaded(MODEL).expectedRevision, "copy", "create-variant"))
    expect(variant.state.state === "materialized" && variant.state.selection.cause).toBe("create-variant")
    const other: GlobalPromptTarget = { family: FAMILY, candidate: { kind: "model", modelId: "Luna-1" } }
    const entries = (candidate: GlobalPromptTarget["candidate"]) => [{ candidate, content: "legacy", savedModel: null }]
    expect(codeOf(() => mutate(other, () => ({ kind: "unresolved-snapshot", input: { ...loaded(other), entries: entries(MODEL.candidate) } })))).toBe("PROMPT_INVALID_INPUT")
    expect(mutate(other, () => ({ kind: "unresolved-snapshot", input: { ...loaded(other), entries: entries(other.candidate) } })).state.state).toBe("unresolved")

    expect(selected(read())).toBeUndefined()
    expect(selected(read(MODEL))).toBe("copy")
    const namespaces = fs.readdirSync(path.join(root, ".prompt-store")).sort()
    expect(namespaces).toEqual([FAMILY, `${FAMILY}__${sha("Luna-1")}`, `${FAMILY}__${sha("Sol-2")}`].sort())
    expect(fs.readdirSync(root)).toEqual([".prompt-store"])
    expect(ownsGlobalPromptWriter(root)).toBe(false)
  })

  it("conflicts on a stale revision, including a managed A→B→A, and keeps an unchanged Save a no-op", () => {
    const legacy = read().revision
    const a = save("A", legacy).state.revision
    save("B", a)
    const again = save("A").state
    expect(selected(again)).toBe("A")
    for (const stale of [legacy, a]) {
      const conflict = thrown(() => save("C", stale), adapter.PromptStoreError)
      expect(conflict.code).toBe("PROMPT_CONFLICT")
      expect(conflict.current).toEqual(again)
    }
    const noop = save("A", again.revision)
    expect(noop).toEqual({ outcome: "noop", state: again })
    // Saving A again after B is a new version; only the unchanged Save was a no-op.
    expect(list()).toHaveLength(3)
    expect(again.state === "materialized" && again.generation).toBe(3)
  })

  it("binds revisions to the logical root id, while the lock stays the physical directory's", async () => {
    const second = at(root, "global-2")
    expect(read(GENERIC, second).revision).not.toBe(read().revision)
    const before = tree()
    expect(codeOf(() => save("A", read(GENERIC, second).revision))).toBe("PROMPT_CONFLICT")
    expect(tree()).toEqual(before)

    let finish!: () => void
    const held = withGlobalPromptWriter(root, () => new Promise<void>(resolve => { finish = resolve }))
    // Another id names the same directory, and so the same lock.
    expect(codeOf(() => save("A", read(GENERIC, second).revision, second))).toBe("GLOBAL_PROMPTS_BUSY")
    // The same id names another directory, which has its own lock.
    const elsewhere = path.join(base, "elsewhere")
    fs.mkdirSync(elsewhere)
    expect(save("A", read(GENERIC, at(elsewhere)).revision, at(elsewhere)).outcome).toBe("published")
    finish(); await held
    expect(save("A", read(GENERIC, second).revision, second).outcome).toBe("published")
    expect(read(GENERIC, second).revision).not.toBe(read().revision)
    expect(selected(read())).toBe("A")
  })
})

describe("prepare", () => {
  it("runs synchronously inside the gate and is handed only the canonical root", () => {
    const alias = path.join(base, "alias")
    fs.symlinkSync(root, alias, "dir")
    let gate: GlobalPromptGate | undefined
    let owned = false
    const result = mutateGlobalPrompt(at(alias), GENERIC, true, given => {
      gate = given
      owned = ownsGlobalPromptWriter(root) && fs.existsSync(lock())
      return saveInput(read().revision, "A")
    })
    expect(result.outcome).toBe("published")
    expect(owned).toBe(true)
    expect(gate).toEqual({ canonicalRootDir: root })
    expect(Object.isFrozen(gate)).toBe(true)
    expect(selected(read())).toBe("A")
    expect(fs.readdirSync(root)).toEqual([".prompt-store"])
  })

  it("refuses an asynchronous, malformed or extra-keyed preparation before any write, leaving no unhandled rejection", async () => {
    const unhandled: unknown[] = []
    const listener = (reason: unknown) => { unhandled.push(reason) }
    process.on("unhandledRejection", listener)
    try {
      const revision = read().revision
      const refused: Array<() => unknown> = [
        async () => saveInput(revision, "async"),
        () => Promise.reject(new Error("rejected later")),
        () => ({ then: () => { throw new Error("hostile then") } }),
        () => ({ get then() { throw new Error("hostile getter") } }),
        () => undefined,
        () => ({ kind: "delete", input: {} }),
        () => ({ kind: "save", input: { then: () => {} } }),
        () => ({ ...saveInput(revision, "extra"), rootDir: base }),
        () => ({ ...saveInput(revision, "extra"), scope: "book" }),
        () => ({ ...saveInput(revision, "extra"), rootId: "global-2" }),
        () => [saveInput(revision, "array")],
      ]
      for (const prepare of refused) expect(codeOf(() => mutateGlobalPrompt(at(), GENERIC, true, prepare as never))).toBe("PROMPT_INVALID_INPUT")
      expect(codeOf(() => mutateGlobalPrompt(at(), GENERIC, true, () => { throw Object.assign(new Error("digest failed"), { code: "CALLER" }) }))).toBe("CALLER")
      expect(codeOf(() => mutateGlobalPrompt(at(), GENERIC, true, () => ({ kind: "reset", input: { boundInputsDigest: BOUND } }) as never))).toBe("PROMPT_REVISION_REQUIRED")
      expect(codeOf(() => mutateGlobalPrompt(at(), GENERIC, false as never, () => saveInput(revision, "A")))).toBe("PROMPT_INVALID_INPUT")
      expect(codeOf(() => mutateGlobalPrompt(at(), GENERIC, true, "prepare" as never))).toBe("PROMPT_INVALID_INPUT")
      await new Promise(resolve => setImmediate(resolve))
      await new Promise(resolve => setImmediate(resolve))
      expect(unhandled).toEqual([])
      expect(read().state).toBe("legacy")
      expect(fs.readdirSync(root)).toEqual([])
    } finally { process.off("unhandledRejection", listener) }
  })

  it("lets a trusted prepare publish on its own account, which makes the outer call's revision stale", () => {
    const loaded = read().revision
    const failure = thrown(() => mutateGlobalPrompt(at(), GENERIC, true, () => {
      expect(save("inner", loaded).outcome).toBe("published")
      return saveInput(loaded, "outer")
    }), adapter.PromptStoreError)
    expect(failure.code).toBe("PROMPT_CONFLICT")
    expect(selected(read())).toBe("inner")
    expect(fs.readdirSync(root)).toEqual([".prompt-store"])
  })

  it("joins a caller's scope: each call is its own publication and the last scope to settle releases", async () => {
    await withGlobalPromptWriter(root, async () => {
      const bytes = fs.readFileSync(lock())
      expect(save("A").outcome).toBe("published")
      await Promise.resolve()
      expect(save("B").outcome).toBe("published")
      expect(fs.readFileSync(lock())).toEqual(bytes)
    })
    expect(fs.readdirSync(root)).toEqual([".prompt-store"])
    expect(list()).toHaveLength(2)
  })
})

describe("the root", () => {
  it("refuses a missing root or a file, for reads and mutations, before any admission and creating nothing", () => {
    const missing = path.join(base, "missing")
    const file = path.join(base, "file")
    fs.writeFileSync(file, "not a folder")
    const before = tree(base)
    const prepare = vi.fn(() => saveInput(read().revision, "A"))
    for (const dir of [missing, file, path.join(file, "below")]) {
      expect(codeOf(() => mutateGlobalPrompt(at(dir), GENERIC, true, prepare))).toBe("PROMPT_INVALID_INPUT")
      expect(codeOf(() => read(GENERIC, at(dir)))).toBe("PROMPT_INVALID_INPUT")
      expect(codeOf(() => list(GENERIC, at(dir)))).toBe("PROMPT_INVALID_INPUT")
    }
    expect(prepare).not.toHaveBeenCalled()
    expect(tree(base)).toEqual(before)
  })

  it("accepts no book scope, traversing family or malformed root identity", () => {
    const prepare = vi.fn(() => saveInput(read().revision, "A"))
    const targets = [
      { scope: "book", family: FAMILY }, { family: FAMILY }, { family: "../escape", candidate: { kind: "generic" } },
      { family: FAMILY, candidate: { kind: "model", modelId: "../x" } }, { ...GENERIC, scope: "global" },
    ]
    for (const target of targets) expect(codeOf(() => mutateGlobalPrompt(at(), target as never, true, prepare))).toBe("PROMPT_INVALID_INPUT")
    for (const where of [{ rootDir: root }, { rootDir: root, rootId: "../x" }, { ...at(), bookDir: root }, { rootDir: "", rootId: "global-1" }]) {
      expect(codeOf(() => mutateGlobalPrompt(where as never, GENERIC, true, prepare))).toBe("PROMPT_INVALID_INPUT")
    }
    expect(prepare).not.toHaveBeenCalled()
    expect(fs.readdirSync(root)).toEqual([])
  })

  it("writes nothing through a linked store below the root", () => {
    const outside = path.join(base, "outside")
    fs.mkdirSync(outside)
    fs.symlinkSync(outside, path.join(root, ".prompt-store"), "dir")
    expect(codeOf(() => save("A", "pr1-" + "0".repeat(64)))).toBe("PROMPT_PATH_UNSAFE")
    expect(codeOf(() => read())).toBe("PROMPT_PATH_UNSAFE")
    expect(fs.readdirSync(outside)).toEqual([])
    expect(fs.readdirSync(root)).toEqual([".prompt-store"])
  })

  it.each(["directory", "link"])("refuses a root that prepare replaced with a %s, publishing in neither and recovering the admitted one later", kind => {
    const moved = path.join(base, "moved")
    const target = path.join(base, "target")
    fs.mkdirSync(target)
    let replacement: Record<string, string> | undefined
    const failure = thrown(() => mutateGlobalPrompt(at(), GENERIC, true, () => {
      const revision = read().revision
      fs.renameSync(root, moved)
      if (kind === "directory") fs.mkdirSync(root)
      else fs.symlinkSync(target, root, "dir")
      replacement = tree(kind === "directory" ? root : target)
      return saveInput(revision, "A")
    }), GlobalPromptReleaseError)
    // The admitted directory moved, so its lock could not be released either.
    expect(failure).not.toBeInstanceOf(GlobalPromptOutcomeUnknownError)
    expect("error" in failure.operation && (failure.operation.error as { code?: string }).code).toBe("PROMPT_PATH_UNSAFE")
    expect(tree(kind === "directory" ? root : target)).toEqual(replacement)
    expect(Object.keys(tree(moved))).toEqual([LOCK])
    expect(save("B", read(GENERIC, at(moved)).revision, at(moved)).outcome).toBe("published")
    expect(fs.readdirSync(moved)).toEqual([".prompt-store"])
  })

  it("refuses to publish once the lock names another token, leaving the successor's bytes", () => {
    const successor = JSON.stringify({ format: "adt-global-prompt-owner-v1", token: randomUUID(), pid: process.pid, host: os.hostname() })
    const failure = thrown(() => mutateGlobalPrompt(at(), GENERIC, true, () => {
      fs.writeFileSync(lock(), successor)
      return saveInput(read().revision, "A")
    }), GlobalPromptReleaseError)
    expect("error" in failure.operation && failure.operation.error).toBeInstanceOf(GlobalPromptBusyError)
    expect(fs.readdirSync(root)).toEqual([LOCK])
    expect(fs.readFileSync(lock(), "utf8")).toBe(successor)
  })

  it("passes on PROMPT_PATH_UNSAFE raised after the commit: the caller must re-read", () => {
    save("A")
    const selections = path.join(root, ".prompt-store", FAMILY, "selections")
    const aside = path.join(base, "selections-aside")
    const rename = fs.renameSync
    const spy = vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      rename(from, to)
      if (String(to).endsWith("current.json")) { rename(selections, aside); fs.symlinkSync(aside, selections, "dir") }
    })
    expect(codeOf(() => save("B"))).toBe("PROMPT_PATH_UNSAFE")
    spy.mockRestore()
    expect(fs.existsSync(lock())).toBe(false)
    fs.unlinkSync(selections)
    fs.renameSync(aside, selections)
    expect(selected(read())).toBe("B")
  })
})

describe("a lease release that fails", () => {
  it("after the primitive published is an unknown outcome carrying the result, never a busy refusal", () => {
    const spy = refuseRelease()
    const error = thrown(() => save("A"), GlobalPromptOutcomeUnknownError)
    expect(error.code).toBe("GLOBAL_PROMPT_OUTCOME_UNKNOWN")
    expect(error).not.toBeInstanceOf(GlobalPromptBusyError)
    expect(error.releaseFailure).toBeInstanceOf(GlobalPromptBusyError)
    expect(error.cause).toBe(error.releaseFailure)
    expect("result" in error.mutation && error.mutation.result.outcome).toBe("published")
    const evidence = fs.readFileSync(lock())
    expect(JSON.parse(evidence.toString("utf8")).pid).toBe(process.pid)
    expect(selected(read())).toBe("A")
    expect(fs.readFileSync(lock())).toEqual(evidence)
    spy.mockRestore()
    // This process's own unwound token is recovered by the next admission.
    expect(save("B").outcome).toBe("published")
    expect(fs.readdirSync(root)).toEqual([".prompt-store"])
  })

  it("after the primitive refused is still an unknown outcome, carrying that refusal", () => {
    const stale = read().revision
    save("A")
    refuseRelease()
    const error = thrown(() => save("B", stale), GlobalPromptOutcomeUnknownError)
    expect("error" in error.mutation && (error.mutation.error as { code?: string }).code).toBe("PROMPT_CONFLICT")
    expect(selected(read())).toBe("A")
  })

  it("before the primitive ran stays the gate's release failure, carrying this call's refusal", () => {
    refuseRelease()
    const error = thrown(() => mutateGlobalPrompt(at(), GENERIC, true, () => ({ ...saveInput(read().revision, "A"), extra: true }) as never), GlobalPromptReleaseError)
    expect(error).not.toBeInstanceOf(GlobalPromptOutcomeUnknownError)
    expect("error" in error.operation && (error.operation.error as { code?: string }).code).toBe("PROMPT_INVALID_INPUT")
    expect(error.releaseFailure).toBeInstanceOf(GlobalPromptBusyError)
    expect(fs.readdirSync(root)).toEqual([LOCK])
  })

  it("belongs to the caller's scope when the call joined one: the nested call returns its result", () => {
    refuseRelease()
    let nested: unknown
    const error = thrown(() => withGlobalPromptWriter(root, () => { nested = save("A"); return "outer" }), GlobalPromptReleaseError)
    expect(nested).toMatchObject({ outcome: "published" })
    expect(error.operation).toEqual({ result: "outer" })
    expect(selected(read())).toBe("A")
  })
})

describe("other processes", () => {
  /** A real process holding the gate until told to release. */
  async function holder() {
    const child = spawn(process.execPath, ["--input-type=module", "-e", `
      const { withGlobalPromptWriter } = await import(process.argv[1])
      await withGlobalPromptWriter(process.argv[2], async () => {
        process.send("held")
        await new Promise(resolve => process.once("message", resolve))
      })
      process.disconnect()
    `, dist("global-prompt-writer.js"), root], { stdio: ["ignore", "ignore", "inherit", "ipc"] })
    children.push(child)
    const [message] = await once(child, "message")
    expect(message).toBe("held")
    return child
  }

  it("refuses a live owner without running prepare or writing, while reads stay available", async () => {
    save("A")
    const child = await holder()
    const before = tree()
    const state = read()
    expect(list()).toHaveLength(1)
    const prepare = vi.fn(() => saveInput(state.revision, "B"))
    expect(codeOf(() => mutateGlobalPrompt(at(), GENERIC, true, prepare))).toBe("GLOBAL_PROMPTS_BUSY")
    expect(prepare).not.toHaveBeenCalled()
    expect(tree()).toEqual(before)
    const exited = once(child, "exit"); child.send("release"); await exited
    expect(save("B", state.revision).outcome).toBe("published")
  })

  it("reads under a dead owner's stranded lock without recovering it; the next mutation recovers it", () => {
    save("A")
    const stranded = JSON.stringify({ format: "adt-global-prompt-owner-v1", token: randomUUID(), pid: spawnSync(process.execPath, ["-e", ""]).pid, host: os.hostname() })
    fs.writeFileSync(lock(), stranded)
    expect(selected(read())).toBe("A")
    expect(list()).toHaveLength(1)
    expect(fs.readFileSync(lock(), "utf8")).toBe(stranded)
    expect(save("B").outcome).toBe("published")
    expect(fs.readdirSync(root)).toEqual([".prompt-store"])
  })

  it("publishes exactly one of six processes saving against the same revision", async () => {
    const revision = read().revision
    const replies = await Promise.all(Array.from({ length: 6 }, async (_, index) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", `
        const { mutateGlobalPrompt } = await import(process.argv[1])
        const [, , rootDir, revision, content, bound] = process.argv
        try {
          const result = mutateGlobalPrompt({ rootDir, rootId: "global-1" }, { family: ${JSON.stringify(FAMILY)}, candidate: { kind: "generic" } }, true, () => ({ kind: "save", input: {
            expectedRevision: revision, boundInputsDigest: bound, content, intent: "save", savedModel: null, shippedBase: { status: "unknown" }, currentEffectiveContentSha256: null } }))
          process.stdout.write(result.outcome)
        } catch (error) { process.stdout.write(String(error.code ?? error)) }
      `, dist("global-prompt-mutations.js"), root, revision, `content ${index}`, BOUND], { stdio: ["ignore", "pipe", "inherit"] })
      children.push(child)
      let out = ""
      child.stdout!.on("data", data => { out += data })
      await once(child, "exit")
      return out
    }))
    expect(replies.filter(reply => reply === "published")).toHaveLength(1)
    for (const reply of replies) expect(["published", "PROMPT_CONFLICT", "GLOBAL_PROMPTS_BUSY"]).toContain(reply)
    expect(list()).toHaveLength(1)
    expect(fs.readdirSync(root)).toEqual([".prompt-store"])
  }, 30_000)
})

describe("module boundary", () => {
  const packageRoot = path.resolve(import.meta.dirname, "../..")
  const text = fs.readFileSync(path.join(packageRoot, "src", "global-prompt-mutations.ts"), "utf8")

  it("exposes exactly the adapter, its two reads and its errors, privately", () => {
    expect(Object.keys(adapter).sort()).toEqual([
      "GlobalPromptOutcomeUnknownError", "PromptStoreError", "listGlobalPromptVersions", "mutateGlobalPrompt", "readGlobalPromptNamespace",
    ])
    for (const name of Object.keys(adapter)) if (name !== "PromptStoreError") expect(barrel).not.toHaveProperty(name)
    const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8"))
    expect(JSON.stringify(manifest.exports)).not.toMatch(/global-prompt|\*|\/"/)
    expect(fs.readFileSync(path.join(packageRoot, "src", "index.ts"), "utf8")).not.toMatch(/global-prompt/i)
  })

  it("reuses the gate and the primitives and nothing else: no environment, provisioning or lock of its own", () => {
    const specifiers = [...text.matchAll(/^} from "([^"]+)"$|^import .* from "([^"]+)"$/gm)].map(match => match[1] ?? match[2])
    expect(specifiers.sort()).toEqual(["./global-prompt-writer.js", "@adt/llm/internal/prompt-store", "@adt/types", "node:fs"])
    expect(text).not.toMatch(/process\.env|mkdir|PROMPT_OVERRIDES_DIR|writeFileSync|renameSync|rmSync|unlinkSync|cpSync|book-writer|AsyncLocalStorage/)
  })

  it("has no production importer", () => {
    const repo = path.resolve(packageRoot, "../..")
    const found: string[] = []
    const walk = (folder: string) => {
      for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        const file = path.join(folder, entry.name)
        if (entry.isDirectory()) {
          if (!/^(node_modules|dist.*|out|build|release|coverage|__tests__|\..*)$/.test(entry.name)) walk(file)
        } else if (/\.[cm]?[jt]sx?$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name) && entry.name !== "global-prompt-mutations.ts" &&
          /global-prompt-mutations|mutateGlobalPrompt|readGlobalPromptNamespace|listGlobalPromptVersions|GlobalPromptOutcomeUnknownError/.test(fs.readFileSync(file, "utf8"))) {
          found.push(path.relative(repo, file).split(path.sep).join("/"))
        }
      }
    }
    for (const tier of ["packages", "apps", "scripts"]) walk(path.join(repo, tier))
    expect(found).toEqual([])
  })
})
