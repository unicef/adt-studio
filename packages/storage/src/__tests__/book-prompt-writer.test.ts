import { afterEach, describe, expect, it, vi } from "vitest"
import { spawn, type ChildProcess } from "node:child_process"
import crypto from "node:crypto"
import { once } from "node:events"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { BookPromptMutation, type PromptNamespaceState } from "@adt/types"
import {
  BookPromptOutcomeUnknownError,
  listBookPromptVersions,
  mutateBookPrompt,
  readBookPromptNamespace,
  type BookPromptGate,
} from "../book-prompt-writer.js"
import { ownsBookWriter, retainBookDatabase, withBookWriter } from "../book-writer.js"

// SPEC-0011 slice B2 (#1366). Real directories and real child processes that
// import the built adapter, as `book-writer.test.ts` does. Admission, recovery
// and reaper predicates themselves stay covered by the book-writer suites; this
// file covers what the adapter adds on top of them.

const FAMILY = "page_sectioning"
const LOCK = ".book-writer.json"
const sha = (data: string | Buffer) => crypto.createHash("sha256").update(data).digest("hex")
const BOUND = sha("legacy inputs")
const posix = process.platform !== "win32"

const dirs: string[] = []
const children: ChildProcess[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const child of children.splice(0)) {
    if (child.exitCode === null && child.signalCode === null) { child.kill("SIGKILL"); await once(child, "exit") }
  }
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function fixture(withPrompts = true) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "adt-book-prompt-")))
  dirs.push(root)
  const bookDir = path.join(root, "book")
  const outside = path.join(root, "outside")
  fs.mkdirSync(bookDir)
  fs.mkdirSync(outside)
  if (withPrompts) fs.mkdirSync(path.join(bookDir, "prompts"))
  return { root, bookDir, outside, lock: path.join(bookDir, LOCK), store: path.join(bookDir, "prompts", ".prompt-store") }
}

const rootOf = (bookDir: string) => ({ bookDir, rootId: "book-1" })
const saveInput = (expectedRevision: string, content: string): BookPromptMutation => ({
  kind: "save",
  input: { expectedRevision, boundInputsDigest: BOUND, content, intent: "save", savedModel: null, shippedBase: { status: "unknown" }, currentEffectiveContentSha256: null },
})
const read = (bookDir: string) => readBookPromptNamespace(rootOf(bookDir), FAMILY, BOUND)
const list = (bookDir: string) => listBookPromptVersions(rootOf(bookDir), FAMILY)
const save = (bookDir: string, content: string, revision = read(bookDir).revision) =>
  mutateBookPrompt(rootOf(bookDir), FAMILY, true, () => saveInput(revision, content))
const content = (state: PromptNamespaceState) => (state.state === "materialized" ? state.selected?.content : undefined)
const generation = (state: PromptNamespaceState) => (state.state === "legacy" ? 0 : state.generation)
const codeOf = (action: () => unknown): string => {
  try { action() } catch (error) { return String((error as { code?: unknown }).code ?? error) }
  return "no error"
}

/** Every entry below a directory with its type and bytes, so "nothing changed" includes lease evidence. */
function tree(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const full = path.join(entry.parentPath, entry.name)
    out[path.relative(dir, full)] = entry.isFile() ? sha(fs.readFileSync(full)) : entry.isSymbolicLink() ? "link" : "dir"
  }
  return out
}

const dist = (file: string) => JSON.stringify(pathToFileURL(path.resolve(import.meta.dirname, "../../dist", file)).href)
/** One independent process driving the built adapter: `save`, `hold` the gate (then `release`, optionally saving inside it). */
const DRIVER = `
  import fs from 'node:fs';
  import {withBookWriter} from ${dist("book-writer.js")};
  import {mutateBookPrompt} from ${dist("book-prompt-writer.js")};
  const bookDir = process.argv[1];
  const die = () => { process.kill(process.pid, 'SIGKILL'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); };
  function dieAt(at) {
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      const pointer = String(to).endsWith('current.json'), namespace = String(from).includes('.staging-');
      if ((at === 'before-pointer-rename' && pointer) || (at === 'before-namespace-rename' && namespace)) die();
      rename(from, to);
      if (at === 'after-pointer-rename' && pointer) die();
    };
  }
  const save = (m) => {
    const r = mutateBookPrompt({ bookDir, rootId: 'book-1' }, ${JSON.stringify(FAMILY)}, true, () => ({ kind: 'save', input: {
      expectedRevision: m.revision, boundInputsDigest: ${JSON.stringify(BOUND)}, content: m.content, intent: 'save',
      savedModel: null, shippedBase: { status: 'unknown' }, currentEffectiveContentSha256: null } }));
    return { outcome: r.outcome, revision: r.state.revision };
  };
  const attempt = (m) => { try { return save(m) } catch (error) { return { error: error.code ?? String(error) } } };
  let release;
  process.on('message', (m) => {
    if (m.op === 'save') { if (m.dieAt) dieAt(m.dieAt); process.send(attempt(m)); }
    else if (m.op === 'hold') withBookWriter(bookDir, async () => {
      process.send({ held: true });
      const next = await new Promise((resolve) => { release = resolve });
      return next.content ? attempt(next) : {};
    }).then((saved) => process.send({ released: true, ...saved }));
    else if (m.op === 'release') release(m);
    else process.disconnect();
  });
  process.send({ ready: true });
`
type Reply = { outcome?: string; revision?: string; error?: string; held?: boolean; released?: boolean }
async function driver(bookDir: string): Promise<ChildProcess> {
  const child = spawn(process.execPath, ["--input-type=module", "-e", DRIVER, bookDir], { stdio: ["ignore", "pipe", "inherit", "ipc"] })
  children.push(child)
  await once(child, "message")
  return child
}
async function ask(child: ChildProcess, message: Record<string, unknown>): Promise<Reply> {
  const reply = once(child, "message")
  child.send(message)
  return (await reply)[0] as Reply
}
async function killed(child: ChildProcess, message?: Record<string, unknown>): Promise<void> {
  const exit = once(child, "exit")
  if (message) child.send(message)
  else child.kill("SIGKILL")
  await exit
  expect(child.signalCode).toBe("SIGKILL")
}

describe("another process owns the book", () => {
  it("refuses a live owner without waiting, mutating or cleaning, and reads stay available", async () => {
    const f = fixture()
    save(f.bookDir, "A")
    const owner = await driver(f.bookDir)
    await ask(owner, { op: "hold" })
    const before = tree(f.bookDir)
    expect(codeOf(() => save(f.bookDir, "B"))).toBe("BOOK_BUSY")
    expect(content(read(f.bookDir))).toBe("A")
    expect(list(f.bookDir)).toHaveLength(1)
    expect(tree(f.bookDir)).toEqual(before)
    expect(JSON.parse(fs.readFileSync(f.lock, "utf8")).pid).toBe(owner.pid)
    expect(await ask(owner, { op: "release" })).toEqual({ released: true })
    expect(save(f.bookDir, "B").outcome).toBe("published")
  })

  it.skipIf(!posix)("never steals a paused owner, whose own mutation still publishes once it resumes", async () => {
    const f = fixture()
    const base = save(f.bookDir, "A").state.revision
    const owner = await driver(f.bookDir)
    await ask(owner, { op: "hold" })
    owner.kill("SIGSTOP")
    const before = tree(f.bookDir)
    expect(codeOf(() => save(f.bookDir, "thief"))).toBe("BOOK_BUSY")
    expect(content(read(f.bookDir))).toBe("A")
    expect(tree(f.bookDir)).toEqual(before)
    owner.kill("SIGCONT")
    expect(await ask(owner, { op: "release", revision: base, content: "owner" })).toMatchObject({ released: true, outcome: "published" })
    expect(content(read(f.bookDir))).toBe("owner")
    expect(generation(read(f.bookDir))).toBe(2)
  })

  it("reads under a dead owner's stranded lease without recovering it; the next mutation recovers and keeps history", async () => {
    const f = fixture()
    save(f.bookDir, "A")
    const owner = await driver(f.bookDir)
    await ask(owner, { op: "hold" })
    await killed(owner)
    const stranded = tree(f.bookDir)
    expect(stranded[LOCK]).toBeDefined()
    expect(content(read(f.bookDir))).toBe("A")
    expect(list(f.bookDir)).toHaveLength(1)
    expect(tree(f.bookDir)).toEqual(stranded)
    expect(save(f.bookDir, "B").outcome).toBe("published")
    expect(list(f.bookDir)).toHaveLength(2)
    expect(fs.readdirSync(f.bookDir)).toEqual(["prompts"])
  })

  function retainsEvidenceOf(record: { pid: number; host: string }) {
    const f = fixture()
    save(f.bookDir, "A")
    fs.writeFileSync(f.lock, JSON.stringify({ token: crypto.randomUUID(), coordinatedDatabases: [], ...record }))
    const before = tree(f.bookDir)
    expect(codeOf(() => save(f.bookDir, "B"))).toBe("BOOK_BUSY")
    expect(codeOf(() => save(f.bookDir, "B"))).toBe("BOOK_BUSY")
    expect(content(read(f.bookDir))).toBe("A")
    expect(tree(f.bookDir)).toEqual(before)
  }

  it("retains the evidence of an unverifiable foreign-host owner byte for byte", () => {
    retainsEvidenceOf({ pid: 4242, host: "another-machine.invalid" })
  })

  // PID 1 exists on POSIX and, for an unprivileged caller, answers EPERM: alive, never proven dead.
  it.skipIf(!posix)("retains the evidence of a live PID that carries no incarnation proof (EPERM) byte for byte", () => {
    if (process.getuid?.() !== 0) expect(codeOf(() => process.kill(1, 0))).toBe("EPERM")
    retainsEvidenceOf({ pid: 1, host: os.hostname() })
  })
})

describe("revisions across processes", () => {
  it("conflicts on a revision another process made stale, including A→B→A", async () => {
    const f = fixture()
    const loaded = save(f.bookDir, "A").state.revision
    const other = await driver(f.bookDir)
    const afterB = await ask(other, { op: "save", revision: loaded, content: "B" })
    expect(afterB.outcome).toBe("published")
    let conflict: { code?: string; current?: PromptNamespaceState } = {}
    try { save(f.bookDir, "mine", loaded) } catch (error) { conflict = error as typeof conflict }
    expect(conflict.code).toBe("PROMPT_CONFLICT")
    expect(content(conflict.current!)).toBe("B")

    expect((await ask(other, { op: "save", revision: afterB.revision, content: "A" })).outcome).toBe("published")
    expect(content(read(f.bookDir))).toBe("A")
    expect(codeOf(() => save(f.bookDir, "mine", loaded))).toBe("PROMPT_CONFLICT")
    expect(generation(read(f.bookDir))).toBe(3)
    expect(list(f.bookDir)).toHaveLength(3)
  })

  it("publishes exactly one of six processes saving against the same revision", async () => {
    const f = fixture()
    const revision = save(f.bookDir, "A").state.revision
    const contenders = await Promise.all(Array.from({ length: 6 }, () => driver(f.bookDir)))
    const replies = await Promise.all(contenders.map((child, index) => ask(child, { op: "save", revision, content: `contender ${index}` })))
    const winners = replies.filter((reply) => reply.outcome === "published")
    expect(winners).toHaveLength(1)
    for (const reply of replies) if (reply !== winners[0]) expect(["BOOK_BUSY", "PROMPT_CONFLICT"]).toContain(reply.error)
    const state = read(f.bookDir)
    expect(state.revision).toBe(winners[0]!.revision)
    expect(content(state)).toBe(`contender ${replies.indexOf(winners[0]!)}`)
    expect(generation(state)).toBe(2)
    expect(list(f.bookDir)).toHaveLength(2)
    expect(fs.readdirSync(f.bookDir)).toEqual(["prompts"])
  })
})

describe("a process killed during publication", () => {
  it.each([
    { dieAt: "before-pointer-rename", existing: true, survives: "A", generations: 1 },
    { dieAt: "after-pointer-rename", existing: true, survives: "B", generations: 2 },
    { dieAt: "before-namespace-rename", existing: false, survives: undefined, generations: 0 },
  ])("at $dieAt leaves the old or the new selection, never a partial one", async ({ dieAt, existing, survives, generations }) => {
    const f = fixture()
    if (existing) save(f.bookDir, "A")
    const victim = await driver(f.bookDir)
    await killed(victim, { op: "save", revision: read(f.bookDir).revision, content: "B", dieAt })

    const stranded = tree(f.bookDir)
    const state = read(f.bookDir)
    expect(content(state)).toBe(survives)
    expect(generation(state)).toBe(generations)
    expect(list(f.bookDir)).toHaveLength(generations)
    expect(tree(f.bookDir)).toEqual(stranded)

    // The dead writer's lease is recovered by the unchanged book-writer proof; its residue is never selected.
    expect(save(f.bookDir, "C").outcome).toBe("published")
    expect(content(read(f.bookDir))).toBe("C")
    expect(generation(read(f.bookDir))).toBe(generations + 1)
    expect(list(f.bookDir).map((version) => version.byteLength)).toHaveLength(generations + 1)
    expect(fs.readdirSync(f.bookDir)).toEqual(["prompts"])
  })
})

describe("inside one process", () => {
  it("runs prepare synchronously inside the gate and refuses another async context while it is held", async () => {
    const f = fixture()
    let gate: BookPromptGate | undefined
    let owned = false
    const result = mutateBookPrompt(rootOf(f.bookDir), FAMILY, true, (given) => {
      gate = given
      owned = ownsBookWriter(f.bookDir)
      return saveInput(read(f.bookDir).revision, "A")
    })
    expect(result.outcome).toBe("published")
    expect(owned).toBe(true)
    expect(gate).toEqual({ canonicalBookDir: f.bookDir, promptsDir: path.join(f.bookDir, "prompts") })
    expect(ownsBookWriter(f.bookDir)).toBe(false)

    let finish!: () => void
    const held = withBookWriter(f.bookDir, () => new Promise<void>((resolve) => { finish = resolve }))
    const before = tree(f.bookDir)
    expect(codeOf(() => save(f.bookDir, "racing"))).toBe("BOOK_BUSY")
    expect(tree(f.bookDir)).toEqual(before)
    finish()
    await held
    expect(save(f.bookDir, "B").outcome).toBe("published")
  })

  it("routes each mutation kind to its primitive against the book target only", () => {
    const f = fixture()
    const mutate = (prepare: () => BookPromptMutation) => mutateBookPrompt(rootOf(f.bookDir), FAMILY, true, () => BookPromptMutation.parse(prepare()))
    const loaded = () => ({ expectedRevision: read(f.bookDir).revision, boundInputsDigest: BOUND })
    const snapshot = mutate(() => ({ kind: "unresolved-snapshot", input: { ...loaded(), entries: [{ candidate: { kind: "generic" }, content: "legacy", savedModel: null }] } }))
    expect(snapshot.state.state).toBe("unresolved")
    save(f.bookDir, "A")
    const [legacy] = list(f.bookDir)
    expect(content(mutate(() => ({ kind: "restore", input: { ...loaded(), versionId: legacy!.versionId } })).state)).toBe("legacy")
    const reset = mutate(() => ({ kind: "reset", input: loaded() }))
    expect(reset.state.state === "materialized" && reset.state.selection.kind).toBe("inherit")
    expect(mutate(() => ({ kind: "reset", input: loaded() })).outcome).toBe("noop")
    expect(generation(read(f.bookDir))).toBe(4)
    expect(list(f.bookDir)).toHaveLength(2)
  })

  it("admits a commit guard only for materialize or a managed change of a D-materialized family, refusing before any write", () => {
    const f = fixture()
    let ran = 0
    const guard = () => { ran++ }
    const loaded = () => ({ expectedRevision: read(f.bookDir).revision, boundInputsDigest: BOUND })
    // Legacy (no namespace), then a book namespace published without marker evidence (not D-materialized).
    expect(codeOf(() => mutateBookPrompt(rootOf(f.bookDir), FAMILY, true, () => saveInput(read(f.bookDir).revision, "A"), guard))).toBe("PROMPT_INVALID_INPUT")
    expect(fs.existsSync(f.store)).toBe(false)
    save(f.bookDir, "A")
    const before = tree(f.store)
    for (const mutation of [saveInput(read(f.bookDir).revision, "B"), { kind: "reset", input: loaded() }, { kind: "restore", input: { ...loaded(), versionId: list(f.bookDir)[0]!.versionId } }] as BookPromptMutation[]) {
      expect(codeOf(() => mutateBookPrompt(rootOf(f.bookDir), FAMILY, true, () => mutation, guard))).toBe("PROMPT_INVALID_INPUT")
    }
    expect(codeOf(() => mutateBookPrompt(rootOf(f.bookDir), FAMILY, true, () => ({ kind: "unresolved-snapshot", input: { ...loaded(), entries: [] } }) as never, guard))).toBe("PROMPT_INVALID_INPUT")
    expect(ran).toBe(0)
    expect(tree(f.store)).toEqual(before)
    // Without a guard the same namespace keeps its unguarded behaviour.
    expect(save(f.bookDir, "B").outcome).toBe("published")
  })

  it("refuses an asynchronous prepare before any write and leaves no unhandled rejection", async () => {
    const f = fixture()
    const unhandled: unknown[] = []
    const listener = (reason: unknown) => { unhandled.push(reason) }
    process.on("unhandledRejection", listener)
    try {
      const revision = read(f.bookDir).revision
      const thenables: Array<() => unknown> = [
        async () => saveInput(revision, "async"),
        () => Promise.reject(new Error("rejected later")),
        () => ({ then: () => { throw new Error("hostile then") } }),
        () => ({ get then() { throw new Error("hostile getter") } }),
      ]
      for (const prepare of thenables) {
        expect(codeOf(() => mutateBookPrompt(rootOf(f.bookDir), FAMILY, true, prepare as never))).toBe("PROMPT_INVALID_INPUT")
      }
      const malformed: Array<() => unknown> = [
        () => undefined,
        () => ({ kind: "delete", input: {} }),
        () => ({ kind: "save", input: { then: () => {} } }),
        // The top level is strict: a valid mutation carrying any other key is refused, not trimmed.
        () => ({ ...saveInput(revision, "extra"), rootDir: f.outside }),
        () => ({ ...saveInput(revision, "extra"), scope: "global" }),
        () => [saveInput(revision, "array")],
        () => ({ kind: "save" }),
      ]
      for (const prepare of malformed) {
        expect(codeOf(() => mutateBookPrompt(rootOf(f.bookDir), FAMILY, true, prepare as never))).toBe("PROMPT_INVALID_INPUT")
      }
      expect(codeOf(() => mutateBookPrompt(rootOf(f.bookDir), FAMILY, true, () => { throw Object.assign(new Error("digest failed"), { code: "CALLER" }) }))).toBe("CALLER")
      expect(codeOf(() => mutateBookPrompt(rootOf(f.bookDir), FAMILY, true, () => ({ kind: "reset", input: { boundInputsDigest: BOUND } }) as never))).toBe("PROMPT_REVISION_REQUIRED")
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(unhandled).toEqual([])
      expect(read(f.bookDir).state).toBe("legacy")
      expect(fs.readdirSync(f.bookDir)).toEqual(["prompts"])
      expect(fs.readdirSync(path.join(f.bookDir, "prompts"))).toEqual([])
    } finally { process.off("unhandledRejection", listener) }
  })

  it("refuses to publish once a successor's token replaced its own, and leaves the successor's lease alone", () => {
    const f = fixture()
    save(f.bookDir, "A")
    const before = tree(path.join(f.bookDir, "prompts"))
    let successor = Buffer.alloc(0)
    let failure: (Error & { code?: string }) | undefined
    try {
      mutateBookPrompt(rootOf(f.bookDir), FAMILY, true, () => {
        const owner = JSON.parse(fs.readFileSync(f.lock, "utf8"))
        fs.writeFileSync(f.lock, JSON.stringify({ ...owner, token: crypto.randomUUID() }))
        successor = fs.readFileSync(f.lock)
        return saveInput(read(f.bookDir).revision, "B")
      })
    } catch (error) { failure = error as typeof failure }
    // The release also refuses to unlink a lease it no longer owns; it is not an unknown outcome, as nothing was invoked.
    expect(failure?.code).toBe("BOOK_BUSY")
    expect((failure?.cause as { code?: string }).code).toBe("BOOK_BUSY")
    expect(fs.readFileSync(f.lock)).toEqual(successor)
    expect(tree(path.join(f.bookDir, "prompts"))).toEqual(before)
    expect(content(read(f.bookDir))).toBe("A")
  })
})

describe("an admission that is already held", () => {
  it("joins an outer writer scope: each call is its own publication and the outer scope releases the lease", () => {
    const f = fixture()
    withBookWriter(f.bookDir, () => {
      const lease = fs.readFileSync(f.lock)
      const first = read(f.bookDir).revision
      expect(save(f.bookDir, "A").outcome).toBe("published")
      expect(save(f.bookDir, "B").outcome).toBe("published")
      expect(codeOf(() => save(f.bookDir, "C", first))).toBe("PROMPT_CONFLICT")
      expect(ownsBookWriter(f.bookDir)).toBe(true)
      expect(fs.readFileSync(f.lock)).toEqual(lease)
    })
    expect(ownsBookWriter(f.bookDir)).toBe(false)
    expect(content(read(f.bookDir))).toBe("B")
    expect(generation(read(f.bookDir))).toBe(2)
    expect(list(f.bookDir)).toHaveLength(2)
    expect(fs.readdirSync(f.bookDir)).toEqual(["prompts"])
  })

  it("lets a trusted prepare mutate on its own account, which makes the outer call's revision stale", () => {
    const f = fixture()
    const loaded = save(f.bookDir, "A").state.revision
    let inner: string | undefined
    const outer = codeOf(() => mutateBookPrompt(rootOf(f.bookDir), FAMILY, true, () => {
      inner = save(f.bookDir, "inner", loaded).outcome
      return saveInput(loaded, "outer")
    }))
    // The nested call published and stays published; only the outer call's own invocation was refused.
    expect(inner).toBe("published")
    expect(outer).toBe("PROMPT_CONFLICT")
    expect(content(read(f.bookDir))).toBe("inner")
    expect(generation(read(f.bookDir))).toBe(2)
    expect(list(f.bookDir)).toHaveLength(2)
    expect(fs.readdirSync(f.bookDir)).toEqual(["prompts"])
  })

  it("borrows the lease pinned by an open book database and leaves it to the pin", () => {
    const f = fixture()
    const releasePin = retainBookDatabase(path.join(f.bookDir, "book.db"))
    try {
      const pinned = fs.readFileSync(f.lock)
      expect(JSON.parse(pinned.toString("utf8"))).toMatchObject({ pid: process.pid, coordinatedDatabases: ["book.db"] })
      // A pin alone is not an admitted writer; the mutation takes its own scope on the pinned lease.
      expect(ownsBookWriter(f.bookDir)).toBe(false)
      const first = read(f.bookDir).revision
      expect(save(f.bookDir, "A").outcome).toBe("published")
      expect(codeOf(() => save(f.bookDir, "B", first))).toBe("PROMPT_CONFLICT")
      expect(ownsBookWriter(f.bookDir)).toBe(false)
      expect(fs.readFileSync(f.lock)).toEqual(pinned)
    } finally { releasePin() }
    expect(fs.readdirSync(f.bookDir)).toEqual(["prompts"])
    expect(save(f.bookDir, "B").outcome).toBe("published")
    expect(content(read(f.bookDir))).toBe("B")
    expect(fs.readdirSync(f.bookDir)).toEqual(["prompts"])
  })
})

describe("a lease release that fails after the primitive was invoked", () => {
  function refuseRelease(lock: string) {
    const unlink = fs.unlinkSync
    return vi.spyOn(fs, "unlinkSync").mockImplementation((file) => {
      if (String(file) === lock) throw Object.assign(new Error("injected sharing violation"), { code: "EPERM" })
      return unlink(file)
    })
  }
  function unknownOutcome(action: () => unknown): BookPromptOutcomeUnknownError {
    try { action() } catch (error) {
      if (error instanceof BookPromptOutcomeUnknownError) return error
      throw error
    }
    throw new Error("the failed release was reported as success")
  }

  it("is an unknown outcome carrying the committed result, never success, and keeps the lease evidence", () => {
    const f = fixture()
    const spy = refuseRelease(f.lock)
    const error = unknownOutcome(() => save(f.bookDir, "A"))
    expect(error.code).toBe("BOOK_PROMPT_OUTCOME_UNKNOWN")
    expect((error.releaseFailure as { code?: string }).code).toBe("BOOK_BUSY")
    expect(error.cause).toBe(error.releaseFailure)
    expect("result" in error.mutation && error.mutation.result.outcome).toBe("published")
    const evidence = fs.readFileSync(f.lock)
    expect(JSON.parse(evidence.toString("utf8")).pid).toBe(process.pid)
    // The caller must re-read: the publication did commit.
    expect(content(read(f.bookDir))).toBe("A")
    expect(fs.readFileSync(f.lock)).toEqual(evidence)

    spy.mockRestore()
    expect(save(f.bookDir, "B").outcome).toBe("published")
    expect(fs.readdirSync(f.bookDir)).toEqual(["prompts"])
  })

  it("also wraps a primitive refusal, so the caller re-reads instead of trusting either error", () => {
    const f = fixture()
    const stale = read(f.bookDir).revision
    save(f.bookDir, "A")
    refuseRelease(f.lock)
    const error = unknownOutcome(() => save(f.bookDir, "B", stale))
    expect("error" in error.mutation && (error.mutation.error as { code?: string }).code).toBe("PROMPT_CONFLICT")
    expect(content(read(f.bookDir))).toBe("A")
    expect(fs.existsSync(f.lock)).toBe(true)
  })

  it("belongs to the outer scope when the call joined one: the nested call returns and the outer release fails", () => {
    const f = fixture()
    refuseRelease(f.lock)
    let nested: string | undefined
    expect(codeOf(() => withBookWriter(f.bookDir, () => { nested = save(f.bookDir, "A").outcome }))).toBe("BOOK_BUSY")
    expect(nested).toBe("published")
    expect(content(read(f.bookDir))).toBe("A")
    expect(fs.existsSync(f.lock)).toBe(true)
  })
})

describe("PROMPT_PATH_UNSAFE is an unknown outcome", () => {
  it("can be raised by the primitive after its commit, so it never means the change was not saved", () => {
    const f = fixture()
    save(f.bookDir, "A")
    const selections = path.join(f.store, FAMILY, "selections")
    const aside = path.join(f.root, "selections-aside")
    const rename = fs.renameSync
    const spy = vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      rename(from, to)
      // Immediately after the pointer rename committed the selection, make the read-back cross a link.
      if (String(to).endsWith("current.json")) { rename(selections, aside); fs.symlinkSync(aside, selections, "dir") }
    })
    const failure = codeOf(() => save(f.bookDir, "B"))
    spy.mockRestore()
    // The same code the adapter raises before any write (see containment), with nothing to tell them apart.
    expect(failure).toBe("PROMPT_PATH_UNSAFE")
    expect(fs.existsSync(f.lock)).toBe(false)
    expect(codeOf(() => read(f.bookDir))).toBe("PROMPT_PATH_UNSAFE")

    fs.unlinkSync(selections)
    fs.renameSync(aside, selections)
    expect(content(read(f.bookDir))).toBe("B")
    expect(generation(read(f.bookDir))).toBe(2)
    expect(list(f.bookDir)).toHaveLength(2)
  })
})

describe("containment", () => {
  const refusals = (bookDir: string) => [codeOf(() => save(bookDir, "X", `pr1-${"0".repeat(64)}`)), codeOf(() => read(bookDir)), codeOf(() => list(bookDir))]

  it("reads a missing prompts directory as legacy, refuses a managed change there, and never creates it", () => {
    const f = fixture(false)
    // SPEC-0011 slice D: absence is legacy with no namespace for gate-free reads; only a first
    // materialization creates the directory, under the lease (book-prompt-family suite).
    expect(refusals(f.bookDir)).toEqual(["PROMPT_INVALID_INPUT", "no error", "no error"])
    expect(read(f.bookDir).state).toBe("legacy")
    expect(list(f.bookDir)).toEqual([])
    expect(fs.readdirSync(f.bookDir)).toEqual([])
    expect(codeOf(() => read(path.join(f.root, "no-such-book")))).toBe("PROMPT_INVALID_INPUT")
    expect(codeOf(() => save(path.join(f.root, "no-such-book"), "X", `pr1-${"0".repeat(64)}`))).toBe("PROMPT_INVALID_INPUT")
    expect(fs.readdirSync(f.root).sort()).toEqual(["book", "outside"])
  })

  it("refuses a book path that is a regular file as invalid input, taking no admission", () => {
    const f = fixture()
    const file = path.join(f.root, "book.txt")
    fs.writeFileSync(file, "not a book")
    expect(refusals(file)).toEqual(["PROMPT_INVALID_INPUT", "PROMPT_INVALID_INPUT", "PROMPT_INVALID_INPUT"])
    expect(fs.readFileSync(file, "utf8")).toBe("not a book")
    expect(fs.readdirSync(f.root).sort()).toEqual(["book", "book.txt", "outside"])
  })

  it.each(["prompts-link", "prompts-file", "store-link"])("writes nothing outside the book through a %s", (shape) => {
    const f = fixture(shape === "store-link")
    if (shape === "prompts-link") fs.symlinkSync(f.outside, path.join(f.bookDir, "prompts"), "dir")
    else if (shape === "prompts-file") fs.writeFileSync(path.join(f.bookDir, "prompts"), "not a directory")
    else fs.symlinkSync(f.outside, f.store, "dir")
    expect(refusals(f.bookDir)).toEqual(["PROMPT_PATH_UNSAFE", "PROMPT_PATH_UNSAFE", "PROMPT_PATH_UNSAFE"])
    expect(fs.readdirSync(f.outside)).toEqual([])
    expect(fs.readdirSync(f.bookDir)).toEqual(["prompts"])
  })

  // Real filesystem, no mock: APFS and NTFS ignore case by default, so `prompts` resolves to a stored `Prompts`.
  it("refuses a stored Prompts directory that answers to prompts only because the filesystem ignores case", (ctx) => {
    const legacy = read(fixture().bookDir).revision
    const f = fixture(false)
    const stored = path.join(f.bookDir, "Prompts")
    fs.mkdirSync(stored)
    // A filesystem that respects case has no `prompts` here: that is the missing-directory case, covered above.
    if (!fs.existsSync(path.join(f.bookDir, "prompts"))) return ctx.skip()
    expect(fs.readdirSync(f.bookDir)).toEqual(["Prompts"])
    const prepare = vi.fn(() => saveInput(legacy, "X"))
    expect(codeOf(() => mutateBookPrompt(rootOf(f.bookDir), FAMILY, true, prepare))).toBe("PROMPT_PATH_UNSAFE")
    expect(prepare).not.toHaveBeenCalled()
    expect(codeOf(() => read(f.bookDir))).toBe("PROMPT_PATH_UNSAFE")
    expect(codeOf(() => list(f.bookDir))).toBe("PROMPT_PATH_UNSAFE")
    expect(fs.readdirSync(f.bookDir)).toEqual(["Prompts"])
    expect(fs.readdirSync(stored)).toEqual([])
  })

  it("hands prepare the canonical book and prompts paths when the book is named through a link to its parent", () => {
    const f = fixture()
    fs.symlinkSync(f.root, path.join(f.outside, "parent"), "dir")
    const aliased = path.join(f.outside, "parent", "book")
    expect(aliased).not.toBe(f.bookDir)
    expect(fs.realpathSync(aliased)).toBe(f.bookDir)
    let gate: BookPromptGate | undefined
    const result = mutateBookPrompt(rootOf(aliased), FAMILY, true, (given) => {
      gate = given
      return saveInput(read(aliased).revision, "A")
    })
    expect(result.outcome).toBe("published")
    expect(gate).toEqual({ canonicalBookDir: f.bookDir, promptsDir: path.join(f.bookDir, "prompts") })
    expect(content(read(f.bookDir))).toBe("A")
    expect(list(aliased)).toHaveLength(1)
    expect(fs.readdirSync(f.bookDir)).toEqual(["prompts"])
    expect(fs.readdirSync(f.outside)).toEqual(["parent"])
  })

  it("re-checks after prepare, which could have replaced the prompts directory with a link", () => {
    const f = fixture()
    const prompts = path.join(f.bookDir, "prompts")
    const revision = read(f.bookDir).revision
    expect(codeOf(() => mutateBookPrompt(rootOf(f.bookDir), FAMILY, true, () => {
      fs.rmdirSync(prompts)
      fs.symlinkSync(f.outside, prompts, "dir")
      return saveInput(revision, "escaped")
    }))).toBe("PROMPT_PATH_UNSAFE")
    expect(fs.readdirSync(f.outside)).toEqual([])
    expect(fs.readdirSync(f.bookDir)).toEqual(["prompts"])
  })

  it("refuses a real directory that prepare swapped in for prompts, by device and inode", () => {
    const f = fixture()
    const prompts = path.join(f.bookDir, "prompts")
    const moved = path.join(f.bookDir, "prompts-moved")
    // A byte-identical copy has the same revision (B1 contract 2), so only its identity tells it apart.
    const revision = save(f.bookDir, "A").state.revision
    const before = tree(prompts)
    expect(codeOf(() => mutateBookPrompt(rootOf(f.bookDir), FAMILY, true, () => {
      fs.renameSync(prompts, moved)
      fs.cpSync(moved, prompts, { recursive: true })
      expect(read(f.bookDir).revision).toBe(revision)
      return saveInput(revision, "into the copy")
    }))).toBe("PROMPT_PATH_UNSAFE")
    expect(tree(prompts)).toEqual(before)
    expect(tree(moved)).toEqual(before)

    // Removed outright during prepare: refused the same way and not recreated.
    fs.rmSync(prompts, { recursive: true })
    fs.renameSync(moved, prompts)
    expect(codeOf(() => mutateBookPrompt(rootOf(f.bookDir), FAMILY, true, () => {
      fs.renameSync(prompts, moved)
      return saveInput(revision, "into nothing")
    }))).toBe("PROMPT_PATH_UNSAFE")
    expect(fs.readdirSync(f.bookDir)).toEqual(["prompts-moved"])
    expect(tree(moved)).toEqual(before)
  })

  it("accepts no caller-chosen root, scope or traversing family", () => {
    const f = fixture()
    const prepare = () => saveInput(read(f.bookDir).revision, "X")
    for (const family of ["../outside", "a/b", "..", "", "page_sectioning__model", ".prompt-store"]) {
      expect(codeOf(() => mutateBookPrompt(rootOf(f.bookDir), family, true, prepare))).toBe("PROMPT_INVALID_INPUT")
      expect(codeOf(() => readBookPromptNamespace(rootOf(f.bookDir), family, BOUND))).toBe("PROMPT_INVALID_INPUT")
    }
    const roots = [{ ...rootOf(f.bookDir), rootDir: f.outside }, { ...rootOf(f.bookDir), scope: "global" }, { bookDir: f.bookDir, rootId: "../x" }]
    for (const root of roots) expect(codeOf(() => mutateBookPrompt(root as never, FAMILY, true, prepare))).toBe("PROMPT_INVALID_INPUT")
    expect(codeOf(() => mutateBookPrompt(rootOf(f.bookDir), FAMILY, false as never, prepare))).toBe("PROMPT_INVALID_INPUT")
    expect(codeOf(() => mutateBookPrompt(rootOf(f.bookDir), FAMILY, true, () => ({ ...saveInput(read(f.bookDir).revision, "X"), input: { ...saveInput(read(f.bookDir).revision, "X").input, intent: "create-variant" } }) as never))).toBe("PROMPT_INVALID_INPUT")
    expect(fs.readdirSync(f.outside)).toEqual([])
    expect(fs.readdirSync(path.join(f.bookDir, "prompts"))).toEqual([])
  })
})

const REPO = path.resolve(import.meta.dirname, "../../../..")
// The dormant adapters are the store's only mutation importers; the global one's own suite pins that it has none.
const STORE_ADAPTERS = ["packages/storage/src/book-prompt-writer.ts", "packages/storage/src/global-prompt-mutations.ts"]
const STORE_MODULES = ["packages/llm/src/prompt-store.ts", "packages/llm/src/prompt-store-internal.ts", "packages/llm/src/prompt-store-read.ts"]
/** SPEC-0011 slice D's book-family service: the one source besides its tests that may use the book writer. */
const FAMILY_SERVICE = "packages/storage/src/book-prompt-family.ts"
/**
 * The consumers of the service, for `page_sectioning` only: the API seam (reads, managed writes, the one
 * admission migration) and the pipeline's read-only capture, each through the internal subpath only.
 */
const FAMILY_CONSUMERS: Record<string, RegExp> = {
  "apps/api/src/services/page-sectioning-prompt-family.ts": /^import \{[^}]*\} from "@adt\/storage\/internal\/book-prompt-family"$/m,
  "packages/pipeline/src/page-sectioning-prompts.ts": /^import \{ captureBookPrompts, type BookPromptCapture \} from "@adt\/storage\/internal\/book-prompt-family"$/m,
}
/**
 * SPEC-0011 C's one read capability: the committed-namespace read, through the
 * read-only facade, by the one consumer that may hold it. Exactly this static
 * named import; no other store binding is permitted in that file.
 */
const READ_CAPABILITY = { file: "packages/llm/src/prompt-inputs.ts", statement: 'import { readPromptNamespace } from "./prompt-store-read.js"' }
// Any store module specifier (`.prompt-store` directory names and comments are not specifiers).
const STORE_REFERENCE = /internal\/prompt-store|(?<![.\w-])prompt-store(?:-internal|-read)?(?:\.[cm]?[jt]sx?)?["'`]/

/** Why a production source breaks the dormant-store boundary, or null. Pure, so fixtures can probe it. */
function storeBoundaryViolation(relative: string, source: string): string | null {
  if (STORE_MODULES.includes(relative)) return null
  let rest = source
  if (relative === READ_CAPABILITY.file) {
    if (source.split(READ_CAPABILITY.statement).length !== 2) return "read capability must be imported exactly once, as its named static import"
    rest = source.replace(READ_CAPABILITY.statement, "")
  }
  if (!STORE_ADAPTERS.includes(relative) && STORE_REFERENCE.test(rest)) return "prompt store"
  if (relative !== STORE_ADAPTERS[0] && relative !== FAMILY_SERVICE && /book-prompt-writer/.test(rest)) return "book prompt writer"
  if (relative !== FAMILY_SERVICE && /book-prompt-family/.test(rest)) {
    const allowed = FAMILY_CONSUMERS[relative]
    const statement = allowed?.exec(rest)?.[0]
    if (!statement || rest.split("book-prompt-family").length !== 2) return "book prompt family service"
  }
  return null
}

function productionSources(): Array<{ relative: string; source: string }> {
  const out: Array<{ relative: string; source: string }> = []
  for (const tier of ["apps", "packages"]) {
    for (const project of fs.readdirSync(path.join(REPO, tier))) {
      const src = path.join(REPO, tier, project, "src")
      if (!fs.existsSync(src)) continue
      for (const entry of fs.readdirSync(src, { recursive: true, withFileTypes: true })) {
        const file = path.join(entry.parentPath, entry.name)
        if (!entry.isFile() || !/\.(ts|tsx|mts|js|mjs)$/.test(entry.name) || /__tests__|\.test\./.test(file)) continue
        out.push({ relative: path.relative(REPO, file).split(path.sep).join("/"), source: fs.readFileSync(file, "utf8") })
      }
    }
  }
  return out
}

it("stays dormant: no production source imports the store or writer, except C's one named read capability", () => {
  const sources = productionSources()
  const violations = sources.flatMap(({ relative, source }) => {
    const reason = storeBoundaryViolation(relative, source)
    return reason ? [`${relative}: ${reason}`] : []
  })
  expect(violations).toEqual([])
  // The capability is actually held (the rule above is not vacuous) and only there.
  expect(sources.filter(({ source }) => source.includes("prompt-store-read")).map(({ relative }) => relative)).toEqual([READ_CAPABILITY.file])
})

it("the read facade exposes exactly the committed-namespace read, and no barrel or export path exposes it", () => {
  const facade = fs.readFileSync(path.join(REPO, "packages/llm/src/prompt-store-read.ts"), "utf8")
  expect(facade.replace(/\/\*[\s\S]*?\*\//g, "").trim()).toBe('export { readPromptNamespace } from "./prompt-store.js"')
  const exportsMap = JSON.parse(fs.readFileSync(path.join(REPO, "packages/llm/package.json"), "utf8")).exports as Record<string, string>
  expect(Object.keys(exportsMap)).toEqual([".", "./internal/prompt-phases", "./internal/prompt-store"])
  expect(JSON.stringify(exportsMap)).not.toContain("prompt-store-read")
  expect(fs.readFileSync(path.join(REPO, "packages/llm/src/index.ts"), "utf8")).not.toMatch(/prompt-store/)
})

it("the boundary rule refuses mutations, wider or dynamic store access and barrels, from the consumer and from any source", () => {
  const consumer = READ_CAPABILITY.file
  const allowed = READ_CAPABILITY.statement
  // Positive control: the consumer holding exactly its capability (plus an unrelated `.prompt-store` comment).
  expect(storeBoundaryViolation(consumer, `${allowed}\n// the book's \`.prompt-store\` is not written\n`)).toBeNull()
  const refused: Array<[string, string]> = [
    // The consumer reaching for a write, the store module, the adapter subpath or a writer.
    [consumer, `${allowed}\nimport { savePromptVersion } from "./prompt-store.js"`],
    [consumer, 'import { readPromptNamespace, savePromptVersion } from "./prompt-store.js"'],
    [consumer, 'import { readPromptNamespace, publishUnresolvedSnapshot } from "./prompt-store-read.js"'],
    [consumer, 'import * as store from "./prompt-store-read.js"'],
    [consumer, 'import { readPromptNamespace as read } from "./prompt-store-read.js"'],
    [consumer, `${allowed}\n${allowed}`],
    [consumer, `${allowed}\nconst store = await import("./prompt-store.js")`],
    [consumer, 'const { readPromptNamespace } = await import("./prompt-store-read.js")'],
    [consumer, `${allowed}\nimport { resetPromptSelection } from "@adt/llm/internal/prompt-store"`],
    [consumer, `${allowed}\nexport { readPromptNamespace } from "./prompt-store-read.js"`],
    [consumer, `${allowed}\nimport { mutateBookPrompt } from "@adt/storage/src/book-prompt-writer.js"`],
    // Any other production source, even with the exact consumer statement.
    ["packages/pipeline/src/easy-read.ts", allowed],
    ["packages/llm/src/prompt.ts", 'import { readPromptNamespace } from "./prompt-store-read"'],
    ["apps/api/src/routes/prompts.ts", 'import { savePromptVersion } from "@adt/llm/internal/prompt-store"'],
    ["apps/api/src/services/stage-runner.ts", 'const store = require("@adt/llm/internal/prompt-store")'],
    ["packages/llm/src/index.ts", 'export * from "./prompt-store-read.js"'],
    ["packages/llm/src/index.ts", 'export { readPromptNamespace } from "./prompt-store.js"'],
    ["packages/storage/src/index.ts", 'export { mutateBookPrompt } from "./book-prompt-writer.js"'],
    ["packages/storage/src/global-prompt-mutations.ts", 'import { mutateBookPrompt } from "./book-prompt-writer.js"'],
    // The family service may use the writer; only its two named consumers may import the service.
    ["apps/api/src/routes/prompts.ts", 'import { materializeBookPromptFamily } from "@adt/storage/src/book-prompt-family.js"'],
    ["apps/api/src/routes/prompts.ts", 'import { readBookPromptFamily } from "@adt/storage/internal/book-prompt-family"'],
    ["packages/storage/src/index.ts", 'export * from "./book-prompt-family.js"'],
    // The pipeline consumer is read-only: a write import, or a second import, is refused.
    ["packages/pipeline/src/page-sectioning-prompts.ts", 'import { captureBookPrompts, materializeBookPromptFamily } from "@adt/storage/internal/book-prompt-family"'],
    ["packages/pipeline/src/page-sectioning-prompts.ts", 'import { captureBookPrompts, type BookPromptCapture } from "@adt/storage/internal/book-prompt-family"\nimport * as family from "@adt/storage/internal/book-prompt-family"'],
    ["apps/api/src/services/page-sectioning-prompt-family.ts", 'const family = await import("@adt/storage/internal/book-prompt-family")'],
  ]
  expect(storeBoundaryViolation(FAMILY_SERVICE, 'import { mutateBookPrompt } from "./book-prompt-writer.js"')).toBeNull()
  // The writer holds the store subpath, and only that: it may not reach back into the family service that consumes it.
  expect(storeBoundaryViolation(STORE_ADAPTERS[0], 'import { mutatePromptStore } from "@adt/llm/internal/prompt-store"')).toBeNull()
  expect(storeBoundaryViolation(STORE_ADAPTERS[0], 'import { captureBookPrompts } from "./book-prompt-family.js"')).toBe("book prompt family service")
  expect(storeBoundaryViolation("packages/pipeline/src/page-sectioning-prompts.ts", 'import { captureBookPrompts, type BookPromptCapture } from "@adt/storage/internal/book-prompt-family"')).toBeNull()
  for (const [file, source] of refused) expect(storeBoundaryViolation(file, source), `${file}: ${source}`).not.toBeNull()
})
