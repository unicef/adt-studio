import { withPromptMutationWriters } from "../utils/prompt-mutation-writer.js"
import path from "node:path"
import fs from "node:fs"
import { Hono, type Context } from "hono"
import { HTTPException } from "hono/http-exception"
import { buildCroppingConfig, buildMeaningfulnessConfig, buildMetadataConfig, buildRenderStrategyResolver, buildSegmentationConfig, captureEasyReadPromptInput, LEGACY_PROMPT_PRECEDENCE, loadBookConfig, loadBookConfigOverrides, loadConfig, mergeBookConfig, resolveRenderStrategyIdentity, resolveVisualReviewModelId } from "@adt/pipeline"
import { isFixedLayoutBook } from "@adt/pipeline"
import { DEFAULT_BASE_PROMPT_MODEL_ID, DEFAULT_LLM_MODEL_ID, isPromptModelRegistrationId, normalizePromptModelRegistrationId, parseBookLabel, PromptFamilyResetRequest, PromptFamilyRestoreRequest, PromptFamilyRestoreTarget, PromptFamilySaveRequest, PromptModelsWriteOptions, PromptRevision, RenderStrategyPromptInputTask, resolveTaskModel, STEP_TASK_MODEL_TARGETS, type AppConfig, type PromptFamilyOperation, type PromptFamilyRequestContext } from "@adt/types"
import { initializePromptModelRegistrations, readPromptModelRegistrations, savePromptModelRegistrations, type PromptModelsSource } from "@adt/storage"
import { captureTaskPromptInput, PromptInputUnavailableError, resolvePromptModelId, type FrozenPromptInput } from "@adt/llm"
import { familyContext, familyErrorBody, familyReadMetadata, familyRefusal, familyRestoreInventory, familyRestorePreview, familyRoot, familySuccessBody, familyVersionContent, familyVersions, isActivatedPromptFamily, readFamily, readFamilyCoherently, writeFamily, type FamilyWrite, type FamilyWriteFailure } from "../services/page-sectioning-prompt-family.js"

const VALID_NAME = /^[a-zA-Z0-9_]+$/
const PROMPT_VERSIONS_DIR = ".versions"
const PROMPT_CURRENT_VERSION_FILE = ".current"
const VALID_VERSION_FILE = /^\d{8}T\d{9}Z-\d{3}\.liquid$/
const BUILT_IN_PROMPT_MODEL_OWNERS = new Map<string, string>([
  ["openai_gpt_6_1_sol", "openai:gpt-6.1-sol"],
  ["openai_gpt_6_luna", "openai:gpt-6-luna"],
  ["openai_gpt_5_6_sol", "openai:gpt-5.6-sol"],
  ["openai_gpt_5_5", "openai:gpt-5.5"],
])

/** The custom prompt models of this books folder, and the shipped prompts
 * folder whose older `.models.json` they may still have to be imported from. */
export const promptModelsSource = (promptsDir: string, booksDir: string): PromptModelsSource =>
  ({ booksRoot: booksDir, promptsDir, builtInOwners: BUILT_IN_PROMPT_MODEL_OWNERS })

interface PromptSummary {
  name: string
  variants: string[]
  variantSources: Record<string, "file" | "version" | "file+version">
}

interface PromptVersionSummary {
  version: string
  createdAt: string | null
  content: string
  isCurrent: boolean
}

export function createPromptRoutes(
  promptsDir: string,
  booksDir: string,
  configPath?: string,
) {
  const app = new Hono()
  const templatesDir = path.join(path.dirname(promptsDir), "templates")
  const basePromptModelId = (): string => {
    if (!configPath || !fs.existsSync(configPath)) return DEFAULT_BASE_PROMPT_MODEL_ID
    try {
      const parsed = loadConfig(configPath, booksDir)
      return parsed.base_prompt_model ?? DEFAULT_BASE_PROMPT_MODEL_ID
    } catch {
      return DEFAULT_BASE_PROMPT_MODEL_ID
    }
  }

  // ── SPEC-0011 slice D (#1368): the activated book family (`page_sectioning`) ──
  // Every other name keeps its legacy handler below unchanged.

  /**
   * The family's base prompt model: the book-merged config's, exactly as the Sectioning stage admits and
   * captures it (`loadBookConfig`). Read once per operation and passed on; an invalid book config throws
   * (`BOOK_CONFIG_INVALID`), it never falls back to the global base.
   */
  const dBase = (label: string): string => loadBookConfig(label, booksDir, configPath).base_prompt_model ?? DEFAULT_BASE_PROMPT_MODEL_ID

  /** The book exists (its database does). Read-only: no read path creates anything in the book. */
  function dBookPrompts(label: string): boolean {
    const bookDir = path.join(path.resolve(booksDir), label)
    return fs.existsSync(path.join(bookDir, `${label}.db`))
  }

  /** The admitted request context: `requestedModelId` is the request's model as the route resolved it (null: none, or the base). */
  const dContext = (label: string, name: string, modelId: string | null, effectiveModelId: string): PromptFamilyRequestContext =>
    ({ book: label, family: name, requestedModelId: modelId, effectiveModelId })

  /**
   * One coherent read of the family for one effective model: the legacy prompt response content with
   * `revision` and `family` (`PromptFamilyReadMetadata`) of the same observation beside it. `extend`
   * derives further content from that same read (the task read's capture); a second read must report the
   * same revision, else the read fails and issues no revision.
   */
  function dView(
    label: string,
    name: string,
    modelId: string | null,
    base: string,
    effectiveModelId?: string,
    extend?: (prompt: NonNullable<ReturnType<typeof readPrompt>>, read: ReturnType<typeof readFamily>) => Record<string, unknown>,
  ) {
    const effective = effectiveModelId ?? modelId ?? base
    const { read, value } = readFamilyCoherently(familyRoot(booksDir, label), familyContext(promptsDir, effective, base), (read) => {
      const state = read.state
      let prompt: ReturnType<typeof readPrompt>
      if (state.state === "legacy") {
        prompt = readPrompt({ promptsDir, booksDir, label, name, modelId })
      } else if (state.state === "materialized") {
        // Inherit: this model's Use default from the prompts root alone.
        prompt = state.selected
          ? { name, resolvedName: promptNameForResolvedModel(name, modelId), content: state.selected.content, source: "book", modelId, version: state.selected.metadata.versionId }
          : readPrompt({ promptsDir, name, modelId })
      } else {
        // Unresolved (§111): a scoped migration conflict, not a chosen version. `content` is what runs send
        // under the book-family capture's compatibility rule (the model's candidate, else the generic one, else inherited), with no
        // version claim; `family.candidates` is the record's snapshot verbatim. Only an explicit action resolves it.
        // Display only, compared canonically on both sides (the capture in `@adt/llm` owns the rule).
        const canonical = (id: string) => resolvePromptModelId(id, base) ?? base
        const served = state.snapshot.find((entry) => entry.candidate.kind === "model" && canonical(entry.candidate.modelId) === canonical(effective))
          ?? state.snapshot.find((entry) => entry.candidate.kind === "generic") ?? null
        prompt = served
          ? { name, resolvedName: promptNameForResolvedModel(name, modelId), content: served.content, source: "book", modelId }
          : readPrompt({ promptsDir, name, modelId })
      }
      if (!prompt) return null
      return extend ? extend(prompt, read) : prompt
    })
    if (!value) return null
    return { ...value, ...familyReadMetadata(dContext(label, name, modelId, effective), read) }
  }
  /** A separate read for an error's `details.current` or a write's later read: absent (never null) when it fails. */
  const dSafeView = (label: string, name: string, modelId: string | null, base: string) => {
    try { return dView(label, name, modelId, base) ?? undefined } catch { return undefined }
  }
  function dUnavailable(c: Context, error: unknown) {
    const code = (error as { code?: unknown }).code
    if (code === "BOOK_PROMPT_FAMILY_UNAVAILABLE" || error instanceof PromptInputUnavailableError) {
      return c.json({ error: "The book's prompt files cannot be read safely.", code: "BOOK_PROMPT_FAMILY_UNAVAILABLE" }, 409)
    }
    throw error
  }

  async function dBody(c: Context): Promise<unknown> {
    try {
      return await c.req.json()
    } catch {
      return undefined
    }
  }

  /**
   * Save, Use default and Restore of the activated family, on the typed `@adt/types` prompt-family wire. Every body is validated
   * with the shared schemas before it is sent.
   * - 200 (`PromptFamilyWriteSuccessMetadata`): the later read's content, `revision` and `family` (all
   *   absent when that read failed) beside `publication`, the write's own outcome: `published` with the
   *   receipt from the store's committed state and the admitted request, or `noop`; both with the same
   *   call's `postCommit`.
   * - 428 / 409 / 400 / 404 / 500 (`PromptFamilyWriteErrorBody`): `details.publication` (`refused` or
   *   `unknown`) and, when a separate read succeeded, `details.current`. Nothing else is in `details`.
   */
  function dWrite(
    c: Context,
    label: string,
    name: string,
    modelId: string | null,
    base: string,
    operation: PromptFamilyOperation,
    raw: unknown,
    toWrite: (body: Record<string, unknown>) => { write: FamilyWrite; acceptLegacyChanges: boolean } | { invalid: string },
  ) {
    const effective = modelId ?? base
    const context = dContext(label, name, modelId, effective)
    const fail = (outcome: FamilyWriteFailure, withCurrent = true) =>
      c.json(familyErrorBody(outcome.publication, withCurrent ? dSafeView(label, name, modelId, base) : undefined), outcome.httpStatus)
    if (!dBookPrompts(label)) {
      return fail(familyRefusal({ context, operation }, 404, "BOOK_NOT_FOUND", "Book not found"), false)
    }
    const body = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw as Record<string, unknown> : null
    if (body === null || body.expectedRevision === undefined) {
      // No token presented: none is fabricated.
      return fail(familyRefusal({ context, operation }, 428, "PROMPT_REVISION_REQUIRED", "Reload the prompt before saving: a loaded revision is required."))
    }
    const presented = PromptRevision.safeParse(body.expectedRevision)
    const request = { context, operation, ...(presented.success ? { expectedRevision: presented.data } : {}) }
    const mapped = toWrite(body)
    if ("invalid" in mapped || !presented.success) {
      return fail(familyRefusal(request, 400, "PROMPT_INVALID_INPUT", "invalid" in mapped ? mapped.invalid : "Invalid expectedRevision"))
    }
    const outcome = writeFamily(familyRoot(booksDir, label), familyContext(promptsDir, effective, base), { ...request, expectedRevision: presented.data }, mapped.write, mapped.acceptLegacyChanges)
    if (outcome.status === "failed") return fail(outcome)
    return c.json(familySuccessBody(outcome.publication, dSafeView(label, name, modelId, base)), 200)
  }

  /** A strict shared request schema's first issue, as a refusal message. */
  const invalidBody = (error: { issues: ReadonlyArray<{ path: PropertyKey[]; message: string }> }): { invalid: string } => {
    const issue = error.issues[0]
    return { invalid: issue ? `Invalid ${issue.path.map(String).join(".") || "body"}: ${issue.message}`.slice(0, 4096) : "Invalid body" }
  }

  const VERSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

  // GET /prompt-models - list additional globally configured prompt model IDs
  app.get("/prompt-models", (c) => {
    return c.json(readPromptModelRegistrations(promptModelsSource(promptsDir, booksDir)).response)
  })

  // POST /prompt-models/initialize - explicit retry of the set-up the host runs at start
  app.post("/prompt-models/initialize", (c) => {
    return c.json(initializePromptModelRegistrations(promptModelsSource(promptsDir, booksDir)))
  })

  // PUT /prompt-models - replace additional globally configured prompt model IDs
  app.put("/prompt-models", async (c) => {
    const body = await c.req.json<{ models?: unknown }>()
    if (!Array.isArray(body.models)) {
      return c.json({ error: "Missing models array" }, 400)
    }

    const models: string[] = []
    const modelFolders = new Map(BUILT_IN_PROMPT_MODEL_OWNERS)
    for (const value of body.models) {
      if (typeof value !== "string") {
        return c.json({ error: "Invalid model id" }, 400)
      }
      const modelId = normalizePromptModelRegistrationId(value)
      if (!modelId) continue
      if (!isPromptModelRegistrationId(modelId)) {
        return c.json({ error: "Invalid model id" }, 400)
      }
      const folderName = promptModelFolderName(modelId)
      const existingModel = modelFolders.get(folderName)
      if (existingModel && existingModel !== modelId) {
        return c.json({ error: "Model id collides with another prompt model" }, 400)
      }
      modelFolders.set(folderName, modelId)
      if (!models.includes(modelId)) models.push(modelId)
    }

    const options = PromptModelsWriteOptions.safeParse(body)
    if (!options.success) {
      return c.json({ error: options.error.issues[0]?.message ?? "Invalid request" }, 400)
    }
    const { expectedRegistrationRevision: expectedRevision, settleLegacy, legacyAction } = options.data
    if (expectedRevision == null) {
      return c.json({ error: "Reload the custom models before saving them.", code: "SETTINGS_REVISION_REQUIRED" }, 428)
    }
    return c.json(savePromptModelRegistrations(promptModelsSource(promptsDir, booksDir), {
      models,
      expectedRevision,
      ...(settleLegacy && legacyAction ? { settle: { sha256: settleLegacy, action: legacyAction } } : {}),
    }))
  })

  // GET /prompts - list global prompt template names and model variants
  app.get("/prompts", (c) => {
    return c.json({ prompts: listPrompts(promptsDir) })
  })

  // GET /prompts/:name/versions - list versioned global prompt overrides
  app.get("/prompts/:name/versions", (c) => {
    const name = c.req.param("name")
    if (!VALID_NAME.test(name)) {
      return c.json({ error: "Invalid prompt name" }, 400)
    }
    const modelId = resolvePromptModelId(c.req.query("model"), basePromptModelId())
    if (!isValidPromptModelId(promptsDir, booksDir, modelId)) {
      return c.json({ error: "Invalid model id" }, 400)
    }

    if (!basePromptExists(promptsDir, name)) {
      return c.json({ error: "Prompt not found" }, 404)
    }

    return c.json(listPromptVersions({ root: promptsDir, promptsDir, name, modelId }))
  })

  // PUT /prompts/:name/versions/:version/current - select active global prompt version
  app.put("/prompts/:name/versions/:version/current", (c) => {
    const name = c.req.param("name")
    const version = c.req.param("version")
    if (!VALID_NAME.test(name)) {
      return c.json({ error: "Invalid prompt name" }, 400)
    }
    if (!VALID_VERSION_FILE.test(version)) {
      return c.json({ error: "Invalid prompt version" }, 400)
    }
    const modelId = resolvePromptModelId(c.req.query("model"), basePromptModelId())
    if (!isValidPromptModelId(promptsDir, booksDir, modelId)) {
      return c.json({ error: "Invalid model id" }, 400)
    }

    if (!basePromptExists(promptsDir, name)) {
      return c.json({ error: "Prompt not found" }, 404)
    }

    const resolvedName = promptNameForResolvedModel(name, modelId)
    const versionDir = path.join(promptsDir, PROMPT_VERSIONS_DIR, resolvedName)
    const versionPath = path.join(versionDir, version)
    if (!fs.existsSync(versionPath)) {
      return c.json({ error: "Prompt version not found" }, 404)
    }

    return withPromptMutationWriters(booksDir, [{ path: versionPath }, { path: path.join(versionDir, PROMPT_CURRENT_VERSION_FILE) }], () => {
      if (!fs.existsSync(versionPath)) return c.json({ error: "Prompt version not found" }, 404)
      writeCurrentPromptVersion(versionDir, version)
      const prompt = readPrompt({ promptsDir, name, modelId })
      if (!prompt) {
        return c.json({ error: "Prompt not found" }, 404)
      }

      return c.json(prompt)
    })
  })

  // GET /prompts/:name - read global prompt template content
  app.get("/prompts/:name", (c) => {
    const name = c.req.param("name")
    if (!VALID_NAME.test(name)) {
      return c.json({ error: "Invalid prompt name" }, 400)
    }
    const modelId = resolvePromptModelId(c.req.query("model"), basePromptModelId())
    if (!isValidPromptModelId(promptsDir, booksDir, modelId)) {
      return c.json({ error: "Invalid model id" }, 400)
    }

    const prompt = readPrompt({ promptsDir, name, modelId })
    if (!prompt) {
      return c.json({ error: "Prompt not found" }, 404)
    }

    return c.json(prompt)
  })

  // PUT /prompts/:name - update global prompt template content
  app.put("/prompts/:name", async (c) => {
    const name = c.req.param("name")
    if (!VALID_NAME.test(name)) {
      return c.json({ error: "Invalid prompt name" }, 400)
    }
    const modelId = resolvePromptModelId(c.req.query("model"), basePromptModelId())
    if (!isValidPromptModelId(promptsDir, booksDir, modelId)) {
      return c.json({ error: "Invalid model id" }, 400)
    }

    const body = await c.req.json<{ content: string }>()
    if (typeof body.content !== "string") {
      return c.json({ error: "Missing content field" }, 400)
    }

    if (!basePromptExists(promptsDir, name)) {
      return c.json({ error: "Prompt not found" }, 404)
    }

    const resolvedName = promptNameForResolvedModel(name, modelId)
    const versionDir = path.join(promptsDir, PROMPT_VERSIONS_DIR, resolvedName)
    const version = createPromptVersionName(versionDir)
    return withPromptMutationWriters(booksDir, [{ path: versionDir }, { path: path.join(versionDir, version) }, { path: path.join(versionDir, PROMPT_CURRENT_VERSION_FILE) }], () => {
      fs.mkdirSync(versionDir, { recursive: true })
      fs.writeFileSync(path.join(versionDir, version), body.content, "utf-8")
      writeCurrentPromptVersion(versionDir, version)
      return c.json({ name, resolvedName, content: body.content, source: "global", modelId, version })
    })
  })

  // DELETE /prompts/:name - reset global prompt to its shipped flat-file default
  app.delete("/prompts/:name", (c) => {
    const name = c.req.param("name")
    if (!VALID_NAME.test(name)) {
      return c.json({ error: "Invalid prompt name" }, 400)
    }
    const modelId = resolvePromptModelId(c.req.query("model"), basePromptModelId())
    if (!isValidPromptModelId(promptsDir, booksDir, modelId)) {
      return c.json({ error: "Invalid model id" }, 400)
    }

    if (!basePromptExists(promptsDir, name)) {
      return c.json({ error: "Prompt not found" }, 404)
    }

    const resolvedName = promptNameForResolvedModel(name, modelId)
    const versionDir = path.join(promptsDir, PROMPT_VERSIONS_DIR, resolvedName)
    return withPromptMutationWriters(booksDir, [{ path: versionDir, entry: true, removeTree: true }], () => {
      if (fs.existsSync(versionDir)) {
        fs.rmSync(versionDir, { recursive: true, force: true })
      }

      const prompt = readPrompt({ promptsDir, name, modelId })
      if (!prompt) {
        return c.json({ error: "Prompt not found" }, 404)
      }

      return c.json(prompt)
    })
  })

  // GET /books/:label/prompts/:name/versions - list versioned book prompt overrides
  app.get("/books/:label/prompts/:name/versions", (c) => {
    let label: string
    try {
      label = parseBookLabel(c.req.param("label"))
    } catch {
      return c.json({ error: "Invalid book label" }, 400)
    }
    const name = c.req.param("name")
    if (!VALID_NAME.test(name)) {
      return c.json({ error: "Invalid prompt name" }, 400)
    }
    const modelId = resolvePromptModelId(c.req.query("model"), basePromptModelId())
    if (!isValidPromptModelId(promptsDir, booksDir, modelId)) {
      return c.json({ error: "Invalid model id" }, 400)
    }

    if (!basePromptExists(promptsDir, name)) {
      return c.json({ error: "Prompt not found" }, 404)
    }

    if (isActivatedPromptFamily(name) && dBookPrompts(label)) {
      const base = dBase(label)
      const familyModelId = resolvePromptModelId(c.req.query("model"), base)
      if (!isValidPromptModelId(promptsDir, booksDir, familyModelId)) return c.json({ error: "Invalid model id" }, 400)
      try {
        // The legacy Versions list shape, with `revision` / `family` of the same coherent read. Restore
        // targets and previews are the typed `restore-inventory` / `restore-preview` routes.
        const body = dView(label, name, familyModelId, base, undefined, (prompt, read) => {
          if (read.state.state === "legacy") {
            return listPromptVersions({ root: path.join(booksDir, label, "prompts"), promptsDir, booksDir, label, name, modelId: familyModelId }) as unknown as Record<string, unknown>
          }
          const selectedId = (prompt as { version?: string }).version ?? null
          const versions = familyVersions(familyRoot(booksDir, label)).map((metadata) => ({
            version: metadata.versionId,
            createdAt: metadata.createdAt,
            content: familyVersionContent(familyRoot(booksDir, label), metadata.versionId),
            isCurrent: metadata.versionId === selectedId,
            origin: metadata.origin,
            savedModel: metadata.savedModel,
            ...(metadata.legacySource ? { legacySource: metadata.legacySource } : {}),
          })).reverse()
          return { name, resolvedName: prompt.resolvedName, modelId: familyModelId, fallbackContent: null, fallbackResolvedName: null, currentVersion: selectedId, versions }
        })
        return body ? c.json(body) : c.json({ error: "Prompt not found" }, 404)
      } catch (error) {
        return dUnavailable(c, error)
      }
    }

    const bookPromptsDir = path.join(booksDir, label, "prompts")
    return c.json(listPromptVersions({
      root: bookPromptsDir,
      promptsDir,
      booksDir,
      label,
      name,
      modelId,
    }))
  })

  // PUT /books/:label/prompts/:name/versions/:version/current - select active book prompt version
  app.put("/books/:label/prompts/:name/versions/:version/current", async (c) => {
    let label: string
    try {
      label = parseBookLabel(c.req.param("label"))
    } catch {
      return c.json({ error: "Invalid book label" }, 400)
    }
    const name = c.req.param("name")
    const version = c.req.param("version")
    if (!VALID_NAME.test(name)) {
      return c.json({ error: "Invalid prompt name" }, 400)
    }
    if (isActivatedPromptFamily(name)) {
      const base = dBase(label)
      const modelId = resolvePromptModelId(c.req.query("model"), base)
      if (!isValidPromptModelId(promptsDir, booksDir, modelId)) return c.json({ error: "Invalid model id" }, 400)
      if (!basePromptExists(promptsDir, name)) return c.json({ error: "Prompt not found" }, 404)
      // `PromptFamilyRestoreRequest`: `:version` is the target version's id (`target.kind: "version"` with
      // that id) or `legacy` (`target.kind: "legacy"`, any location, with the literal acceptance). The target
      // is mapped again inside the writer gate; a gone one is refused, with no same-name fallback.
      return dWrite(c, label, name, modelId, base, "restore", await dBody(c), (body) => {
        const parsed = PromptFamilyRestoreRequest.safeParse(body)
        if (!parsed.success) return invalidBody(parsed.error)
        const target = parsed.data.target
        const matches = target.kind === "version" ? VERSION_ID.test(version) && target.versionId === version : version === "legacy"
        if (!matches) return { invalid: "The restore target must match the URL: a version id, or legacy for a legacy file" }
        return { write: { kind: "restore", target }, acceptLegacyChanges: parsed.data.acceptLegacyChanges === true }
      })
    }
    if (!VALID_VERSION_FILE.test(version)) {
      return c.json({ error: "Invalid prompt version" }, 400)
    }
    const modelId = resolvePromptModelId(c.req.query("model"), basePromptModelId())
    if (!isValidPromptModelId(promptsDir, booksDir, modelId)) {
      return c.json({ error: "Invalid model id" }, 400)
    }

    if (!basePromptExists(promptsDir, name)) {
      return c.json({ error: "Prompt not found" }, 404)
    }

    const resolvedName = promptNameForResolvedModel(name, modelId)
    const versionDir = path.join(booksDir, label, "prompts", PROMPT_VERSIONS_DIR, resolvedName)
    const versionPath = path.join(versionDir, version)
    if (!fs.existsSync(versionPath)) {
      return c.json({ error: "Prompt version not found" }, 404)
    }

    writeCurrentPromptVersion(versionDir, version)
    const prompt = readPrompt({ promptsDir, booksDir, label, name, modelId })
    if (!prompt) {
      return c.json({ error: "Prompt not found" }, 404)
    }

    return c.json(prompt)
  })

  /** The activated family's request preamble for the typed Restore routes; a Response on refusal. */
  function dRestoreRequest(c: Context): { label: string; name: string; modelId: string | null; base: string } | Response {
    let label: string
    try {
      label = parseBookLabel(c.req.param("label") ?? "")
    } catch {
      return c.json({ error: "Invalid book label" }, 400)
    }
    const name = c.req.param("name") ?? ""
    if (!VALID_NAME.test(name) || !isActivatedPromptFamily(name)) return c.json({ error: "Restore inventory is only available for the managed Sectioning prompt" }, 404)
    const base = dBase(label)
    const modelId = resolvePromptModelId(c.req.query("model"), base)
    if (!isValidPromptModelId(promptsDir, booksDir, modelId)) return c.json({ error: "Invalid model id" }, 400)
    if (!basePromptExists(promptsDir, name)) return c.json({ error: "Prompt not found" }, 404)
    if (!dBookPrompts(label)) return c.json({ error: "Book not found" }, 404)
    return { label, name, modelId, base }
  }

  // GET /books/:label/prompts/page_sectioning/restore-inventory - `PromptFamilyRestoreInventory` of one coherent read
  app.get("/books/:label/prompts/:name/restore-inventory", (c) => {
    const admitted = dRestoreRequest(c)
    if (admitted instanceof Response) return admitted
    const { label, name, modelId, base } = admitted
    const effective = modelId ?? base
    try {
      return c.json(familyRestoreInventory(familyRoot(booksDir, label), familyContext(promptsDir, effective, base), dContext(label, name, modelId, effective)))
    } catch (error) {
      return dUnavailable(c, error)
    }
  })

  // POST /books/:label/prompts/page_sectioning/restore-preview - body: `PromptFamilyRestoreTarget`; answers `PromptFamilyRestorePreview`
  app.post("/books/:label/prompts/:name/restore-preview", async (c) => {
    const admitted = dRestoreRequest(c)
    if (admitted instanceof Response) return admitted
    const { label, name, modelId, base } = admitted
    const target = PromptFamilyRestoreTarget.safeParse(await dBody(c))
    if (!target.success) return c.json({ error: "Invalid restore target", code: "PROMPT_INVALID_INPUT" }, 400)
    const effective = modelId ?? base
    const { httpStatus, preview } = familyRestorePreview(familyRoot(booksDir, label), familyContext(promptsDir, effective, base), dContext(label, name, modelId, effective), target.data)
    return c.json(preview, httpStatus)
  })

  // GET /books/:label/prompts/:name - read book override, fall back to global
  app.get("/books/:label/prompts/:name", (c) => {
    let label: string
    try {
      label = parseBookLabel(c.req.param("label"))
    } catch {
      return c.json({ error: "Invalid book label" }, 400)
    }
    const name = c.req.param("name")
    if (!VALID_NAME.test(name)) {
      return c.json({ error: "Invalid prompt name" }, 400)
    }
    const task = c.req.query("task")
    if (task !== undefined) {
      if (c.req.query("model") !== undefined) return c.json({ error: "Use either task or model, not both" }, 400)
      return readTaskPrompt(c, label, name, task)
    }
    const modelId = resolvePromptModelId(c.req.query("model"), basePromptModelId())
    if (!isValidPromptModelId(promptsDir, booksDir, modelId)) {
      return c.json({ error: "Invalid model id" }, 400)
    }

    if (isActivatedPromptFamily(name) && dBookPrompts(label)) {
      const base = dBase(label)
      const familyModelId = resolvePromptModelId(c.req.query("model"), base)
      if (!isValidPromptModelId(promptsDir, booksDir, familyModelId)) return c.json({ error: "Invalid model id" }, 400)
      try {
        const view = dView(label, name, familyModelId, base)
        return view ? c.json(view) : c.json({ error: "Prompt not found" }, 404)
      } catch (error) {
        return dUnavailable(c, error)
      }
    }

    const prompt = readPrompt({ promptsDir, booksDir, label, name, modelId })
    if (!prompt) {
      return c.json({ error: "Prompt not found" }, 404)
    }

    return c.json(prompt)
  })

  /**
   * SPEC-0011 C (#1367): `?task=` reads the prompt the task executes, through
   * the same producer, book config and model inheritance as the task's runs.
   * Opt-in and additive: the historical `?model=` read above is unchanged.
   * Accepted tasks: Easy Read, whose runs use that producer, and Sectioning
   * (`page_sectioning`), whose stage still renders through its live prompt
   * engine; the legacy capture is that engine's model-first lookup over the
   * same book and prompts roots for the stage's model (its own, else the
   * default). Sectioning serves the prompts it owns in `STEP_TASK_MODEL_TARGETS`
   * (its configured prompt and the extra prompts without a picker, such as the
   * shared reviewer), all with the Sectioning model.
   *
   * C2: an editor previews its unsaved fields with `draftModel` (the task's own
   * model field; empty means unset, so the task inherits) and `draftPrompt`
   * (the prompt name field, which must be `:name`). They are applied to the
   * book's persisted overrides exactly as the task's settings Save writes them
   * (Sectioning has no prompt name field, so only its model applies), then resolved through the same merge, inheritance and capture as a
   * run. Nothing is written; without them the read is the persisted config's.
   *
   * A render strategy (`render_strategies.<name>`, its `TaskModelEntry.id`) is
   * read as the Storyboard editor edits it: the book's default strategy. Its
   * model is `buildRenderStrategyResolver`'s (the strategy's own, else the
   * default), with `draftModel` applied to the strategy's `config.model` as
   * Settings Save writes it, and its prompts are captured under that identity
   * exactly as an agent render captures them (render-section.ts).
   *
   * Storyboard's visual reviewer (`visual_review`) is read with the model the
   * review runs with (`resolveVisualReviewModelId`: its own, else the default)
   * over the same legacy model-first lookup Storyboard admission captures it
   * with. Its prompt field is the top-level `visual_review_prompt` (the task's
   * `promptKey`), which `draftPrompt` sets as Settings Save writes it.
   *
   * Extract's image cropping (`image_cropping`) is read with the model and
   * prompt the cropping step runs with (`buildCroppingConfig`: its own model,
   * else Image Meaningfulness's, else the default) over the same legacy
   * model-first lookup as the Extract stage's prompt engine. Like Sectioning it
   * has no prompt name field, so only `draftModel` applies. When the config does
   * not run cropping (`buildCroppingConfig` returns null: not enabled, or no
   * model), there is no execution to match and the read is the historical
   * model-less one (the `?model=` read without a model).
   *
   * Extract's Image Meaningfulness (`image_meaningfulness`) is read the same
   * way with `buildMeaningfulnessConfig` (its own model, else the default; it
   * runs unless `image_filters.meaningfulness` is false), and Image
   * Segmentation (`image_segmentation`) with `buildSegmentationConfig` (its own
   * model, else the default, else the built-in default; it runs only when
   * `image_filters.segmentation` is true, otherwise the read is model-less).
   *
   * Extract's Metadata step (`metadata`) is read with `buildMetadataConfig`'s
   * model and prompt (its own model, else the default, else the built-in
   * default). It always runs, so there is no model-less branch; an effective
   * model the capture rejects (a configured empty `metadata.model`) fails
   * through the capture's request validation, as for every task.
   *
   * With `reviewContext` (a `section_render_strategies` section type, or empty
   * for the default strategy) it reads the review that context runs, as
   * Storyboard admission resolves it (`buildRenderStrategyResolver`: the
   * top-level `visual_review_prompt`, else the strategy's
   * `visual_refinement.prompt`, else the built-in); `draftPrompt` is ignored
   * there, so a prompt name cannot stand in for the context. With it,
   * `draftDefaultStrategy` is the Settings' unsaved default render strategy,
   * applied as Storyboard Settings Save writes it (empty: the book's own
   * default is removed, so the global default applies).
   */
  function readTaskPrompt(c: Context, label: string, name: string, task: string) {
    const strategy = RenderStrategyPromptInputTask.safeParse(task).success ? task.slice(RENDER_STRATEGY_TASK_PREFIX.length) : null
    if (task !== "easy_read" && task !== "page_sectioning" && task !== "visual_review" && task !== "image_cropping" && task !== "image_meaningfulness" && task !== "image_segmentation" && task !== "metadata" && strategy === null) return c.json({ error: "Task prompt reads support only easy_read, page_sectioning, visual_review, image_cropping, image_meaningfulness, image_segmentation, metadata and render strategies" }, 400)
    const draftModel = c.req.query("draftModel")
    // A strategy context reads what that context runs: no prompt-name preview.
    const reviewContext = c.req.query("reviewContext")
    if (reviewContext !== undefined && task !== "visual_review") return c.json({ error: "reviewContext applies only to visual_review" }, 400)
    const draftPrompt = reviewContext === undefined ? c.req.query("draftPrompt") : undefined
    const draftDefaultStrategy = c.req.query("draftDefaultStrategy")
    if (draftDefaultStrategy !== undefined && reviewContext === undefined) return c.json({ error: "draftDefaultStrategy applies only with reviewContext" }, 400)
    if (draftPrompt !== undefined && draftPrompt !== name) return c.json({ error: "draftPrompt must be the prompt being read" }, 400)
    if (draftModel !== undefined && draftModel.length > 256) return c.json({ error: "Invalid draftModel" }, 400)
    const bookDir = path.join(path.resolve(booksDir), label)
    if (!fs.existsSync(path.join(bookDir, `${label}.db`))) return c.json({ error: "Book not found" }, 404)
    if (strategy !== null) return readRenderStrategyPrompt(c, bookDir, label, name, strategy, draftModel)
    const stepTask = task as StepPromptTask
    const imageStep = stepTask === "image_cropping" || stepTask === "image_meaningfulness" || stepTask === "image_segmentation" ? stepTask : null
    const config = draftModel === undefined && draftPrompt === undefined && draftDefaultStrategy === undefined
      ? loadBookConfig(label, booksDir, configPath)
      : mergeBookConfig(label, withDefaultRenderStrategyDraft(withTaskDraft(loadBookConfigOverrides(label, booksDir), stepTask, draftModel, task === "page_sectioning" || task === "metadata" || imageStep ? undefined : draftPrompt), draftDefaultStrategy), configPath, booksDir)
    if (draftDefaultStrategy && !Object.hasOwn(config.render_strategies ?? {}, draftDefaultStrategy)) return c.json({ error: `Unknown render strategy ${JSON.stringify(draftDefaultStrategy)}` }, 400)
    const imageStepConfig = imageStep === "image_cropping" ? buildCroppingConfig(config)
      : imageStep === "image_meaningfulness" ? buildMeaningfulnessConfig(config)
        : imageStep === "image_segmentation" ? buildSegmentationConfig(config) : null
    if (imageStep && imageStepConfig === null) {
      const prompt = readPrompt({ promptsDir, booksDir, label, name, modelId: null })
      return prompt ? c.json(prompt) : c.json({ error: "Prompt not found" }, 404)
    }
    const metadataConfig = stepTask === "metadata" ? buildMetadataConfig(config) : null
    const promptNames = imageStepConfig ? [imageStepConfig.promptName]
      : metadataConfig ? [metadataConfig.promptName]
      : reviewContext === undefined ? taskPromptNames(config, stepTask) : reviewContextPromptNames(config, reviewContext)
    if (typeof promptNames === "string") return c.json({ error: promptNames }, 400)
    if (!promptNames.includes(name)) return c.json({ error: `Task ${task} renders ${promptNames.join(", ")}` }, 400)
    const roots = { book: path.join(bookDir, "prompts"), prompts: promptsDir }
    if (task === "page_sectioning" && isActivatedPromptFamily(name) && dBookPrompts(label)) return readSectioningFamilyTaskPrompt(c, config, label, name, roots)
    let frozen: FrozenPromptInput
    try {
      frozen = task === "easy_read" ? captureEasyReadPromptInput(config, roots)
        : task === "visual_review" ? captureVisualReviewPromptInput(config, name, roots)
          : imageStep && imageStepConfig ? captureExtractStepPromptInput(config, imageStep, imageStepConfig.modelId, name, roots)
            : metadataConfig ? captureExtractStepPromptInput(config, "metadata", metadataConfig.modelId, name, roots)
            : captureSectioningPromptInput(config, name, roots)
    } catch (error) {
      if (error instanceof PromptInputUnavailableError && error.reason === "missing") return c.json({ error: "Prompt not found" }, 404)
      throw error
    }
    return taskPromptResponse(c, name, frozen)
  }

  /**
   * D: the Sectioning task read of the activated family, as its runs capture
   * it: the task model, namespace precedence over the committed family (legacy
   * while it has none), plus the family revision for that same model.
   */
  function readSectioningFamilyTaskPrompt(c: Context, config: AppConfig, label: string, name: string, roots: { book: string; prompts: string }) {
    const model = resolveTaskModel(config, "page_sectioning", config.default_model ?? DEFAULT_LLM_MODEL_ID)
    try {
      // The capture runs inside the same coherent read as `revision` / `family`.
      // The family context is canonical, exactly as a `?model=` read or write resolves it; the capture keeps the configured id.
      // One base for both: this read's book-merged config, as the stage's.
      const base = config.base_prompt_model ?? DEFAULT_BASE_PROMPT_MODEL_ID
      const requested = resolvePromptModelId(model.model, base)
      const view = dView(label, name, requested, base, requested ?? base, (prompt, read) => {
        const frozen = captureTaskPromptInput({
          name,
          task: "page_sectioning",
          model: { effective: model.model, source: model.source },
          basePromptModelId: base,
          roots,
          precedence: read.state.state === "legacy" ? LEGACY_PROMPT_PRECEDENCE : { mode: "namespace", bookRootId: label },
        })
        const { input } = frozen
        return { ...prompt, content: frozen.content, input, resolvedName: input.selection.resolvedName, modelId: input.selection.resolvedName === name ? null : input.model.promptModelId }
      })
      if (!view) return c.json({ error: "Prompt not found" }, 404)
      return c.json(view)
    } catch (error) {
      if (error instanceof PromptInputUnavailableError && error.reason === "missing") return c.json({ error: "Prompt not found" }, 404)
      return dUnavailable(c, error)
    }
  }

  function readRenderStrategyPrompt(c: Context, bookDir: string, label: string, name: string, strategy: string, draftModel: string | undefined) {
    const config = draftModel === undefined
      ? loadBookConfig(label, booksDir, configPath)
      : mergeBookConfig(label, withRenderStrategyModelDraft(loadBookConfigOverrides(label, booksDir), strategy, draftModel), configPath, booksDir)
    // The strategy as the book's default, the one the Storyboard editor edits.
    const asDefault: AppConfig = { ...config, default_render_strategy: strategy, section_render_strategies: {} }
    // A strategy that is not configured is refused, never read as the hard-default render.
    const identity = config.render_strategies?.[strategy] ? resolveRenderStrategyIdentity(asDefault, "content") : null
    if (identity === null) return c.json({ error: `Render strategy ${strategy} has no LLM prompt` }, 400)
    const render = buildRenderStrategyResolver(asDefault)("content")
    const promptNames = [render.promptName, ...(render.renderType === "activity" && render.answerPromptName ? [render.answerPromptName] : [])]
    if (!promptNames.includes(name)) return c.json({ error: `Task ${identity.task} renders ${promptNames.join(", ")}` }, 400)
    let frozen: FrozenPromptInput
    try {
      frozen = captureTaskPromptInput({
        name,
        task: identity.task,
        model: { effective: render.modelId, source: identity.modelSource },
        basePromptModelId: config.base_prompt_model ?? DEFAULT_BASE_PROMPT_MODEL_ID,
        roots: { book: path.join(bookDir, "prompts"), prompts: promptsDir },
        precedence: LEGACY_PROMPT_PRECEDENCE,
      })
    } catch (error) {
      if (error instanceof PromptInputUnavailableError && error.reason === "missing") return c.json({ error: "Prompt not found" }, 404)
      throw error
    }
    return taskPromptResponse(c, name, frozen)
  }

  function taskPromptResponse(c: Context, name: string, frozen: FrozenPromptInput) {
    const { input } = frozen
    const resolvedName = input.selection.resolvedName
    return c.json({
      name,
      resolvedName,
      content: frozen.content,
      source: input.selection.tier === "book" ? "book" : "global",
      modelId: resolvedName === name ? null : input.model.promptModelId,
      ...(input.selection.kind === "legacy-file" && input.selection.version ? { version: input.selection.version } : {}),
      input,
    })
  }

  // DELETE /books/:label/prompts/:name - reset book prompt override to global fallback
  app.delete("/books/:label/prompts/:name", async (c) => {
    let label: string
    try {
      label = parseBookLabel(c.req.param("label"))
    } catch {
      return c.json({ error: "Invalid book label" }, 400)
    }
    const name = c.req.param("name")
    if (!VALID_NAME.test(name)) {
      return c.json({ error: "Invalid prompt name" }, 400)
    }
    const modelId = resolvePromptModelId(c.req.query("model"), basePromptModelId())
    if (!isValidPromptModelId(promptsDir, booksDir, modelId)) {
      return c.json({ error: "Invalid model id" }, 400)
    }

    if (!basePromptExists(promptsDir, name)) {
      return c.json({ error: "Prompt not found" }, 404)
    }

    // Non-destructive Use default: a new selection; every saved version and legacy file stays.
    if (isActivatedPromptFamily(name)) {
      const base = dBase(label)
      const familyModelId = resolvePromptModelId(c.req.query("model"), base)
      if (!isValidPromptModelId(promptsDir, booksDir, familyModelId)) return c.json({ error: "Invalid model id" }, 400)
      return dWrite(c, label, name, familyModelId, base, "reset", await dBody(c), (body) => {
        const parsed = PromptFamilyResetRequest.safeParse(body)
        return parsed.success ? { write: { kind: "reset" }, acceptLegacyChanges: parsed.data.acceptLegacyChanges === true } : invalidBody(parsed.error)
      })
    }

    const resolvedName = promptNameForResolvedModel(name, modelId)
    const bookPromptsDir = path.join(booksDir, label, "prompts")
    const versionDir = path.join(bookPromptsDir, PROMPT_VERSIONS_DIR, resolvedName)
    if (fs.existsSync(versionDir)) {
      fs.rmSync(versionDir, { recursive: true, force: true })
    }

    const legacyFlatPath = path.join(bookPromptsDir, `${resolvedName}.liquid`)
    if (fs.existsSync(legacyFlatPath)) {
      fs.rmSync(legacyFlatPath, { force: true })
    }

    if (modelId) {
      const folderPath = path.join(bookPromptsDir, promptModelFolderName(modelId), `${name}.liquid`)
      if (fs.existsSync(folderPath)) {
        fs.rmSync(folderPath, { force: true })
      }
    }

    const prompt = readPrompt({ promptsDir, booksDir, label, name, modelId })
    if (!prompt) {
      return c.json({ error: "Prompt not found" }, 404)
    }

    return c.json(prompt)
  })

  // PUT /books/:label/prompts/:name - save book-level override
  app.put("/books/:label/prompts/:name", async (c) => {
    let label: string
    try {
      label = parseBookLabel(c.req.param("label"))
    } catch {
      return c.json({ error: "Invalid book label" }, 400)
    }
    const name = c.req.param("name")
    if (!VALID_NAME.test(name)) {
      return c.json({ error: "Invalid prompt name" }, 400)
    }
    const modelId = resolvePromptModelId(c.req.query("model"), basePromptModelId())
    if (!isValidPromptModelId(promptsDir, booksDir, modelId)) {
      return c.json({ error: "Invalid model id" }, 400)
    }

    if (isActivatedPromptFamily(name)) {
      if (!fs.existsSync(path.join(promptsDir, `${name}.liquid`))) return c.json({ error: "Prompt not found" }, 404)
      const base = dBase(label)
      const familyModelId = resolvePromptModelId(c.req.query("model"), base)
      if (!isValidPromptModelId(promptsDir, booksDir, familyModelId)) return c.json({ error: "Invalid model id" }, 400)
      // `PromptFamilySaveRequest`; `savedModel` stays server-derived from the model query.
      return dWrite(c, label, name, familyModelId, base, "save", await dBody(c), (body) => {
        const parsed = PromptFamilySaveRequest.safeParse(body)
        return parsed.success
          ? { write: { kind: "save", content: parsed.data.content, savedModel: familyModelId }, acceptLegacyChanges: parsed.data.acceptLegacyChanges === true }
          : invalidBody(parsed.error)
      })
    }

    const body = await c.req.json<{ content: string }>()
    if (typeof body.content !== "string") {
      return c.json({ error: "Missing content field" }, 400)
    }

    // Verify the prompt exists globally (so we don't create random files)
    const globalPath = path.join(promptsDir, `${name}.liquid`)
    if (!fs.existsSync(globalPath)) {
      return c.json({ error: "Prompt not found" }, 404)
    }

    return c.json(writeBookPromptOverride(booksDir, label, name, modelId, body.content))
  })

  // --- Render templates (Liquid layout templates used by template-based strategies) ---

  // GET /templates - list available template names
  app.get("/templates", (c) => {
    if (!fs.existsSync(templatesDir)) {
      return c.json({ templates: [] })
    }
    const files = fs.readdirSync(templatesDir)
    const names = files
      .filter((f) => f.endsWith(".liquid"))
      .map((f) => f.replace(/\.liquid$/, ""))
    return c.json({ templates: names })
  })

  // GET /templates/:name - read global template
  app.get("/templates/:name", (c) => {
    const name = c.req.param("name")
    if (!VALID_NAME.test(name)) {
      return c.json({ error: "Invalid template name" }, 400)
    }

    const filePath = path.join(templatesDir, `${name}.liquid`)
    if (!fs.existsSync(filePath)) {
      return c.json({ error: "Template not found" }, 404)
    }

    const content = fs.readFileSync(filePath, "utf-8")
    return c.json({ name, content })
  })

  // PUT /templates/:name - update global template
  app.put("/templates/:name", async (c) => {
    const name = c.req.param("name")
    if (!VALID_NAME.test(name)) {
      return c.json({ error: "Invalid template name" }, 400)
    }

    const body = await c.req.json<{ content: string }>()
    if (typeof body.content !== "string") {
      return c.json({ error: "Missing content field" }, 400)
    }

    const filePath = path.join(templatesDir, `${name}.liquid`)
    if (!fs.existsSync(filePath)) {
      return c.json({ error: "Template not found" }, 404)
    }

    return withPromptMutationWriters(booksDir, [{ path: filePath }], () => {
        fs.writeFileSync(filePath, body.content, "utf-8")
        return c.json({ name, content: body.content })
    })
  })

  // GET /books/:label/templates/:name - read book override, fall back to global
  app.get("/books/:label/templates/:name", (c) => {
    let label: string
    try {
      label = parseBookLabel(c.req.param("label"))
    } catch {
      return c.json({ error: "Invalid book label" }, 400)
    }
    const name = c.req.param("name")
    if (!VALID_NAME.test(name)) {
      return c.json({ error: "Invalid template name" }, 400)
    }

    const bookPath = path.join(booksDir, label, "templates", `${name}.liquid`)
    if (fs.existsSync(bookPath)) {
      const content = fs.readFileSync(bookPath, "utf-8")
      return c.json({ name, content, source: "book" })
    }

    const globalPath = path.join(templatesDir, `${name}.liquid`)
    if (!fs.existsSync(globalPath)) {
      return c.json({ error: "Template not found" }, 404)
    }

    const content = fs.readFileSync(globalPath, "utf-8")
    return c.json({ name, content, source: "global" })
  })

  // PUT /books/:label/templates/:name - save book-level template override
  app.put("/books/:label/templates/:name", async (c) => {
    let label: string
    try {
      label = parseBookLabel(c.req.param("label"))
    } catch {
      return c.json({ error: "Invalid book label" }, 400)
    }
    const name = c.req.param("name")
    if (!VALID_NAME.test(name)) {
      return c.json({ error: "Invalid template name" }, 400)
    }

    const body = await c.req.json<{ content: string }>()
    if (typeof body.content !== "string") {
      return c.json({ error: "Missing content field" }, 400)
    }

    const globalPath = path.join(templatesDir, `${name}.liquid`)
    if (!fs.existsSync(globalPath)) {
      return c.json({ error: "Template not found" }, 404)
    }

    return c.json(writeBookTemplateOverride(booksDir, label, name, body.content))
  })

  return app
}

function listPrompts(promptsDir: string): PromptSummary[] {
  const names = new Set<string>()
  const variantMap = new Map<string, Set<string>>()
  const variantSourceMap = new Map<string, Map<string, Set<"file" | "version">>>()

  const addVariant = (baseName: string, variantName: string, source: "file" | "version") => {
    if (!variantMap.has(baseName)) variantMap.set(baseName, new Set())
    variantMap.get(baseName)!.add(variantName)
    if (!variantSourceMap.has(baseName)) variantSourceMap.set(baseName, new Map())
    const sources = variantSourceMap.get(baseName)!
    if (!sources.has(variantName)) sources.set(variantName, new Set())
    sources.get(variantName)!.add(source)
  }

  if (fs.existsSync(promptsDir)) {
    for (const file of fs.readdirSync(promptsDir, { withFileTypes: true })) {
      if (!file.isFile() || !file.name.endsWith(".liquid")) continue
      const name = file.name.replace(/\.liquid$/, "")
      const [baseName] = name.split("__")
      if (!baseName) continue
      if (name.includes("__")) {
        addVariant(baseName, name, "file")
      } else {
        names.add(name)
      }
    }

  }

  const versionsRoot = path.join(promptsDir, PROMPT_VERSIONS_DIR)
  if (fs.existsSync(versionsRoot)) {
    for (const name of fs.readdirSync(versionsRoot)) {
      const [baseName] = name.split("__")
      if (!baseName) continue
      if (name.includes("__")) {
        addVariant(baseName, name, "version")
      } else {
        names.add(name)
      }
    }
  }

  if (fs.existsSync(promptsDir)) {
    const rootPromptNames = new Set(names)
    for (const entry of fs.readdirSync(promptsDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !isPromptModelFolder(entry.name)) continue
      for (const file of fs.readdirSync(path.join(promptsDir, entry.name), { withFileTypes: true })) {
        if (!file.isFile() || !file.name.endsWith(".liquid")) continue
        const promptName = file.name.replace(/\.liquid$/, "")
        if (!VALID_NAME.test(promptName) || !rootPromptNames.has(promptName)) continue
        const variantName = `${promptName}__${entry.name}`
        addVariant(promptName, variantName, "file")
      }
    }
  }

  return [...names]
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({
      name,
      variants: [...(variantMap.get(name) ?? new Set<string>())].sort((a, b) => a.localeCompare(b)),
      variantSources: Object.fromEntries(
        [...(variantSourceMap.get(name) ?? new Map<string, Set<"file" | "version">>()).entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([variantName, sources]) => [
            variantName,
            sources.size > 1 ? "file+version" : [...sources][0],
          ]),
      ),
    }))
}

type StepPromptTask = "easy_read" | "page_sectioning" | "visual_review" | "image_cropping" | "image_meaningfulness" | "image_segmentation" | "metadata"

/**
 * The book overrides the task's settings Save would write for these unsaved
 * fields: `<task>.model` is the trimmed field or absent (inherit), and
 * `<task>.prompt` the prompt name when the task has that field (a task with a
 * top-level prompt setting, its `promptKey`, has it there instead). Every other
 * override is kept as is.
 */
function withTaskDraft(
  overrides: Record<string, unknown> | null,
  task: StepPromptTask,
  draftModel: string | undefined,
  draftPrompt: string | undefined,
): Record<string, unknown> {
  const existing = overrides?.[task]
  const step: Record<string, unknown> = existing && typeof existing === "object" && !Array.isArray(existing) ? { ...existing } : {}
  if (draftModel !== undefined) {
    const model = draftModel.trim()
    if (model) step.model = model
    else delete step.model
  }
  // A task whose prompt field is a top-level setting (`promptKey`) keeps it there.
  const promptKey = STEP_TASK_MODEL_TARGETS.find((entry) => entry.configKey === task)?.promptKey
  if (draftPrompt !== undefined && !promptKey) step.prompt = draftPrompt
  return { ...overrides, [task]: step, ...(draftPrompt !== undefined && promptKey ? { [promptKey]: draftPrompt } : {}) }
}

/** The unsaved default render strategy, applied as Storyboard Settings Save writes it (empty: removed). */
function withDefaultRenderStrategyDraft(overrides: Record<string, unknown>, draftDefaultStrategy: string | undefined): Record<string, unknown> {
  if (draftDefaultStrategy === undefined) return overrides
  const { default_render_strategy: _replaced, ...rest } = overrides
  return draftDefaultStrategy ? { ...rest, default_render_strategy: draftDefaultStrategy } : rest
}

const RENDER_STRATEGY_TASK_PREFIX = "render_strategies."

/** A render strategy's unsaved model field, applied as Storyboard Settings Save writes it. */
function withRenderStrategyModelDraft(overrides: Record<string, unknown> | null, strategy: string, draftModel: string): Record<string, unknown> {
  const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? { ...value as Record<string, unknown> } : {}
  const strategies = record(overrides?.render_strategies)
  const entry = record(strategies[strategy])
  const config = record(entry.config)
  const model = draftModel.trim()
  if (model) config.model = model
  else delete config.model
  return { ...overrides, render_strategies: { ...strategies, [strategy]: { ...entry, config } } }
}

/** The prompts a task renders: its configured prompt, plus (Sectioning) the owned prompts without a picker. */
function taskPromptNames(config: AppConfig, task: StepPromptTask): string[] {
  if (task === "easy_read") return [config.easy_read?.prompt ?? "easy_read"]
  if (task === "visual_review") {
    // Storyboard admission's review prompts (storyboard-captured-inputs.ts): the
    // selected one, plus the user-directed prompt a strict review swaps to.
    const selected = config.visual_review_prompt ?? VISUAL_REVIEW_STRICT_PROMPT
    return selected === VISUAL_REVIEW_STRICT_PROMPT ? [selected, VISUAL_REVIEW_USER_DIRECTED_PROMPT] : [selected]
  }
  const owner = STEP_TASK_MODEL_TARGETS.find((entry) => entry.configKey === task)!
  return [config.page_sectioning?.prompt ?? owner.defaultPrompt, ...owner.extraPrompts]
}

const VISUAL_REVIEW_STRICT_PROMPT = "visual_review"
const VISUAL_REVIEW_USER_DIRECTED_PROMPT = "visual_review_flexible"

/**
 * The review prompts Storyboard admission requests for one strategy context
 * (storyboard-captured-inputs.ts): a `section_render_strategies` section type,
 * or `""` for the default strategy, resolved by the render strategy resolver.
 * A string is the reason the context runs no review.
 */
function reviewContextPromptNames(config: AppConfig, reviewContext: string): string[] | string {
  const mapping = config.section_render_strategies ?? {}
  if (reviewContext === "" ? "" in mapping : !Object.hasOwn(mapping, reviewContext)) return `Unknown review context ${JSON.stringify(reviewContext)}`
  const render = buildRenderStrategyResolver(config)(reviewContext)
  const review = render.visualRefinement
  if (isFixedLayoutBook(config) || (render.renderType !== "llm" && render.renderType !== "activity") || !review?.enabled) {
    return `Review context ${JSON.stringify(reviewContext)} runs no visual review`
  }
  return review.promptName === VISUAL_REVIEW_STRICT_PROMPT ? [review.promptName, VISUAL_REVIEW_USER_DIRECTED_PROMPT] : [review.promptName]
}

/**
 * A Storyboard review prompt as Storyboard admission requests it: at the
 * reviewer model (`resolveVisualReviewModelId`: `visual_review.model`, else the
 * default) through the legacy model-first lookup over the book and prompts roots.
 */
function captureVisualReviewPromptInput(config: AppConfig, name: string, roots: { book: string; prompts: string }): FrozenPromptInput {
  const { source } = resolveTaskModel(config, "visual_review", config.default_model ?? DEFAULT_LLM_MODEL_ID)
  return captureTaskPromptInput({
    name,
    task: "visual_review",
    model: { effective: resolveVisualReviewModelId(config), source },
    basePromptModelId: config.base_prompt_model ?? DEFAULT_BASE_PROMPT_MODEL_ID,
    roots,
    precedence: LEGACY_PROMPT_PRECEDENCE,
  })
}

/**
 * An Extract step's prompt (cropping, meaningfulness, segmentation or metadata)
 * as the Extract stage requests it: at its config builder's model
 * (`buildCroppingConfig` / `buildMeaningfulnessConfig` /
 * `buildSegmentationConfig` / `buildMetadataConfig`, passed in, the only
 * resolver) through the legacy model-first lookup its prompt engine uses over
 * the book and prompts roots. Only the source is looked up from the shared
 * metadata: for a non-empty model the builder returns, every earlier link of
 * its chain is unset (`??`) or empty (segmentation's `||`, the same truthiness
 * `resolveTaskModel` checks), so `resolveTaskModel`'s first set link is the
 * same one. An empty
 * model (only `buildMetadataConfig` can return one, from a configured empty
 * `metadata.model`) is rejected by the capture's model validation before any
 * read, so no source is reported for it.
 */
function captureExtractStepPromptInput(config: AppConfig, task: "image_cropping" | "image_meaningfulness" | "image_segmentation" | "metadata", modelId: string, name: string, roots: { book: string; prompts: string }): FrozenPromptInput {
  return captureTaskPromptInput({
    name,
    task,
    model: { effective: modelId, source: resolveTaskModel(config, task, modelId).source },
    basePromptModelId: config.base_prompt_model ?? DEFAULT_BASE_PROMPT_MODEL_ID,
    roots,
    precedence: LEGACY_PROMPT_PRECEDENCE,
  })
}

/**
 * A Sectioning-owned prompt as the Sectioning stage resolves it: the stage's
 * model (`page_sectioning.model`, else `default_model`, else the built-in
 * default; see buildPageSectioningConfig) through the legacy model-first
 * lookup its prompt engine uses over the book and prompts roots.
 */
function captureSectioningPromptInput(config: AppConfig, name: string, roots: { book: string; prompts: string }): FrozenPromptInput {
  const model = resolveTaskModel(config, "page_sectioning", config.default_model ?? DEFAULT_LLM_MODEL_ID)
  return captureTaskPromptInput({
    name,
    task: "page_sectioning",
    model: { effective: model.model, source: model.source },
    basePromptModelId: config.base_prompt_model ?? DEFAULT_BASE_PROMPT_MODEL_ID,
    roots,
    precedence: LEGACY_PROMPT_PRECEDENCE,
  })
}

function isValidPromptModelId(promptsDir: string, booksDir: string, modelId: string | null): boolean {
  if (modelId == null) return true
  if (!isPromptModelRegistrationId(modelId)) return false

  const folderName = promptModelFolderName(modelId)
  const builtInOwner = BUILT_IN_PROMPT_MODEL_OWNERS.get(folderName)
  if (builtInOwner) return builtInOwner === modelId

  const { response } = readPromptModelRegistrations(promptModelsSource(promptsDir, booksDir))
  // With nothing saved, an unreadable list may name this folder's owner.
  if (!response.complete && (response.legacyChange?.status === "unreadable" || response.legacyChange?.status === "too-large")) {
    throw new HTTPException(409, { message: "The list of custom models in the prompts folder (.models.json) cannot be read. Repair that file or move it aside, then retry." })
  }
  for (const existingModelId of response.models) {
    if (
      existingModelId !== modelId
      && promptModelFolderName(existingModelId) === folderName
    ) {
      return false
    }
  }

  return true
}

function listPromptVersions(options: {
  root: string
  promptsDir: string
  booksDir?: string
  label?: string
  name: string
  modelId: string | null
}): {
  name: string
  resolvedName: string
  modelId: string | null
  fallbackContent: string | null
  fallbackResolvedName: string | null
  currentVersion: string | null
  versions: PromptVersionSummary[]
} {
  const { root, promptsDir, booksDir, label, name, modelId } = options
  const resolvedName = promptNameForResolvedModel(name, modelId)
  const fallback = readPromptVersionFallback({ root, promptsDir, booksDir, label, name, modelId })
  const versionDir = path.join(root, PROMPT_VERSIONS_DIR, resolvedName)
  const currentVersion = readCurrentPromptVersion(versionDir) ?? latestVersionFile(root, resolvedName)
  if (!fs.existsSync(versionDir)) {
    return {
      name,
      resolvedName,
      modelId,
      fallbackContent: fallback?.content ?? null,
      fallbackResolvedName: fallback?.resolvedName ?? null,
      currentVersion: null,
      versions: [],
    }
  }

  const versions = fs
    .readdirSync(versionDir)
    .filter((file) => file.endsWith(".liquid"))
    .sort()
    .reverse()
    .map((version) => ({
      version,
      createdAt: createdAtFromPromptVersion(version),
      content: fs.readFileSync(path.join(versionDir, version), "utf-8"),
      isCurrent: version === currentVersion,
    }))

  return {
    name,
    resolvedName,
    modelId,
    fallbackContent: fallback?.content ?? null,
    fallbackResolvedName: fallback?.resolvedName ?? null,
    currentVersion,
    versions,
  }
}

/** A committed family version's bytes, as listed (the store's history lists only verified versions). */
function basePromptExists(promptsDir: string, name: string): boolean {
  return fs.existsSync(path.join(promptsDir, `${name}.liquid`))
    || latestVersionFile(promptsDir, name) != null
}

function readPrompt(options: {
  promptsDir: string
  booksDir?: string
  label?: string
  name: string
  modelId: string | null
}): {
  name: string
  resolvedName: string
  content: string
  source: "book" | "global"
  modelId: string | null
  version?: string
} | null {
  const { promptsDir, booksDir, label, name, modelId } = options
  const resolvedName = promptNameForResolvedModel(name, modelId)
  if (resolvedName !== name) {
    const variant = readModelPrompt({ promptsDir, booksDir, label, name, resolvedName, modelId })
    if (variant) {
      return { ...variant, name, resolvedName }
    }
  }

  return readBasePrompt({ promptsDir, booksDir, label, name, modelId: null })
}

function readPromptVersionFallback(options: {
  root: string
  promptsDir: string
  booksDir?: string
  label?: string
  name: string
  modelId: string | null
}): { content: string; resolvedName: string } | null {
  const { root, promptsDir, booksDir, label, name, modelId } = options
  const resolvedName = promptNameForResolvedModel(name, modelId)

  if (modelId && resolvedName !== name) {
    const rootModelPrompt = readModelPromptFallbackFromRoot(root, name, resolvedName, modelId)
    if (rootModelPrompt) return { ...rootModelPrompt, resolvedName }
    const modelPrompt = root === promptsDir
      ? null
      : readModelPromptFallbackFromRoot(promptsDir, name, resolvedName, modelId)
    if (modelPrompt) return { ...modelPrompt, resolvedName }
  }

  const rootFlatPath = path.join(root, `${name}.liquid`)
  if (fs.existsSync(rootFlatPath)) {
    return { content: fs.readFileSync(rootFlatPath, "utf-8"), resolvedName: name }
  }

  if (booksDir && label) {
    const globalPrompt = readPrompt({ promptsDir, name, modelId })
    if (globalPrompt) {
      return { content: globalPrompt.content, resolvedName: globalPrompt.resolvedName }
    }
  }

  const flatPath = path.join(promptsDir, `${name}.liquid`)
  if (!fs.existsSync(flatPath)) return null
  return { content: fs.readFileSync(flatPath, "utf-8"), resolvedName: name }
}

function readModelPrompt(options: {
  promptsDir: string
  booksDir?: string
  label?: string
  name: string
  resolvedName: string
  modelId: string | null
}): {
  name: string
  resolvedName: string
  content: string
  source: "book" | "global"
  modelId: string | null
  version?: string
} | null {
  const { promptsDir, booksDir, label, name, resolvedName, modelId } = options
  if (booksDir && label) {
    const bookPrompt = readModelPromptFromRoot(path.join(booksDir, label, "prompts"), name, resolvedName, modelId)
    if (bookPrompt) {
      return {
        name,
        resolvedName,
        content: bookPrompt.content,
        source: "book",
        modelId,
        version: bookPrompt.version,
      }
    }
  }

  const globalPrompt = readModelPromptFromRoot(promptsDir, name, resolvedName, modelId)
  if (globalPrompt) {
    return {
      name,
      resolvedName,
      content: globalPrompt.content,
      source: "global",
      modelId,
      version: globalPrompt.version,
    }
  }

  return null
}

function readBasePrompt(options: {
  promptsDir: string
  booksDir?: string
  label?: string
  name: string
  modelId: string | null
}): {
  name: string
  resolvedName: string
  content: string
  source: "book" | "global"
  modelId: string | null
  version?: string
} | null {
  const { promptsDir, booksDir, label, name, modelId } = options
  if (booksDir && label) {
    const bookPrompt = readPromptFromRoot(path.join(booksDir, label, "prompts"), name)
    if (bookPrompt) {
      return {
        name,
        resolvedName: name,
        content: bookPrompt.content,
        source: "book",
        modelId,
        version: bookPrompt.version,
      }
    }
  }

  const globalPrompt = readPromptFromRoot(promptsDir, name)
  if (globalPrompt) {
    return {
      name,
      resolvedName: name,
      content: globalPrompt.content,
      source: "global",
      modelId,
      version: globalPrompt.version,
    }
  }

  return null
}

function readPromptFromRoot(
  root: string,
  promptName: string,
): { content: string; version?: string } | null {
  const version = latestVersionFile(root, promptName)
  if (version) {
    return {
      content: fs.readFileSync(path.join(root, PROMPT_VERSIONS_DIR, promptName, version), "utf-8"),
      version,
    }
  }

  const flatPath = path.join(root, `${promptName}.liquid`)
  if (!fs.existsSync(flatPath)) return null
  return { content: fs.readFileSync(flatPath, "utf-8") }
}

function readModelPromptFromRoot(
  root: string,
  promptName: string,
  resolvedName: string,
  modelId: string | null,
): { content: string; version?: string } | null {
  const version = latestVersionFile(root, resolvedName)
  if (version) {
    return {
      content: fs.readFileSync(path.join(root, PROMPT_VERSIONS_DIR, resolvedName, version), "utf-8"),
      version,
    }
  }

  if (modelId) {
    const folderPath = path.join(root, promptModelFolderName(modelId), `${promptName}.liquid`)
    if (fs.existsSync(folderPath)) {
      return { content: fs.readFileSync(folderPath, "utf-8") }
    }
  }

  const legacyFlatPath = path.join(root, `${resolvedName}.liquid`)
  if (fs.existsSync(legacyFlatPath)) {
    return { content: fs.readFileSync(legacyFlatPath, "utf-8") }
  }

  return null
}

function readModelPromptFallbackFromRoot(
  root: string,
  promptName: string,
  resolvedName: string,
  modelId: string,
): { content: string } | null {
  const folderPath = path.join(root, promptModelFolderName(modelId), `${promptName}.liquid`)
  if (fs.existsSync(folderPath)) {
    return { content: fs.readFileSync(folderPath, "utf-8") }
  }

  const legacyFlatPath = path.join(root, `${resolvedName}.liquid`)
  if (fs.existsSync(legacyFlatPath)) {
    return { content: fs.readFileSync(legacyFlatPath, "utf-8") }
  }

  return null
}

function latestVersionFile(root: string, promptName: string): string | null {
  const versionDir = path.join(root, PROMPT_VERSIONS_DIR, promptName)
  if (!fs.existsSync(versionDir)) return null

  const versions = fs
    .readdirSync(versionDir)
    .filter((file) => file.endsWith(".liquid"))
    .sort()
  const currentVersion = readCurrentPromptVersion(versionDir)
  if (currentVersion && versions.includes(currentVersion)) return currentVersion
  return versions.at(-1) ?? null
}

function readCurrentPromptVersion(versionDir: string): string | null {
  const currentPath = path.join(versionDir, PROMPT_CURRENT_VERSION_FILE)
  if (!fs.existsSync(currentPath)) return null

  const currentVersion = fs.readFileSync(currentPath, "utf-8").trim()
  if (!VALID_VERSION_FILE.test(currentVersion)) return null
  if (!fs.existsSync(path.join(versionDir, currentVersion))) return null
  return currentVersion
}

function writeCurrentPromptVersion(versionDir: string, version: string) {
  fs.writeFileSync(path.join(versionDir, PROMPT_CURRENT_VERSION_FILE), `${version}\n`, "utf-8")
}

function createPromptVersionName(versionDir: string): string {
  const timestamp = new Date().toISOString().replace(/[-:]/g, "").replace(".", "")
  for (let index = 0; index < 1000; index += 1) {
    const candidate = `${timestamp}-${String(index).padStart(3, "0")}.liquid`
    if (!fs.existsSync(path.join(versionDir, candidate))) return candidate
  }
  throw new Error("Unable to create unique prompt version name")
}

function createdAtFromPromptVersion(version: string): string | null {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z-\d{3}\.liquid$/.exec(version)
  if (!match) return null

  const [, year, month, day, hour, minute, second, millisecond] = match
  return `${year}-${month}-${day}T${hour}:${minute}:${second}.${millisecond}Z`
}

function isPromptModelFolder(name: string): boolean {
  return name !== PROMPT_VERSIONS_DIR
    && name !== "node_modules"
    && VALID_NAME.test(name)
}

function promptNameForResolvedModel(
  promptName: string,
  modelId: string | null,
): string {
  return modelId
    ? `${promptName}__${promptModelFolderName(modelId)}`
    : promptName
}

function promptModelFolderName(modelId: string): string {
  return modelId
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
}

/** Shared by existing book routes and the aggregate Storyboard Settings save.
 * Validation has no writes; callers retain their existing writer admission. */
export function validateBookPromptOverride(promptsDir: string, booksDir: string, name: string, model: string | null, baseModel: string): { modelId: string | null; resolvedName: string } {
  if (!VALID_NAME.test(name)) throw new HTTPException(400, { message: "Invalid prompt name" })
  const modelId = resolvePromptModelId(model ?? undefined, baseModel)
  if (!isValidPromptModelId(promptsDir, booksDir, modelId)) throw new HTTPException(400, { message: "Invalid model id" })
  if (!fs.existsSync(path.join(promptsDir, `${name}.liquid`))) throw new HTTPException(404, { message: "Prompt not found" })
  return { modelId, resolvedName: promptNameForResolvedModel(name, modelId) }
}
export function validateBookTemplateOverride(templatesDir: string, name: string): void {
  if (!VALID_NAME.test(name)) throw new HTTPException(400, { message: "Invalid template name" })
  if (!fs.existsSync(path.join(templatesDir, `${name}.liquid`))) throw new HTTPException(404, { message: "Template not found" })
}
export function writeBookPromptOverride(booksDir: string, label: string, name: string, modelId: string | null, content: string) {
  const resolvedName = promptNameForResolvedModel(name, modelId)
  const versionDir = path.join(booksDir, parseBookLabel(label), "prompts", PROMPT_VERSIONS_DIR, resolvedName)
  fs.mkdirSync(versionDir, { recursive: true })
  const version = createPromptVersionName(versionDir)
  fs.writeFileSync(path.join(versionDir, version), content, "utf-8")
  writeCurrentPromptVersion(versionDir, version)
  return { name, resolvedName, content, source: "book", modelId, version }
}
export function writeBookTemplateOverride(booksDir: string, label: string, name: string, content: string) {
  const bookTemplatesDir = path.join(booksDir, parseBookLabel(label), "templates")
  fs.mkdirSync(bookTemplatesDir, { recursive: true })
  fs.writeFileSync(path.join(bookTemplatesDir, `${name}.liquid`), content, "utf-8")
  return { name, content, source: "book" }
}
