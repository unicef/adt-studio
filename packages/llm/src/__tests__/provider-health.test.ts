import { describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { ProviderHealthResponse, type LocalizedText, type ProviderManifest } from "@adt/types"
import { createProviderRegistry } from "../registry.js"
import { checkProviderConnection } from "../provider-health.js"
import { ModelDiscoveryError } from "../model-discovery.js"
import { AiProviderError } from "../ports/errors.js"
import type { AnyProviderModule, ProviderModule } from "../ports/index.js"
import {
  checkClaudeAgentConnection,
  type ClaudeVersionRunner,
} from "../providers/claude-agent/connection.js"
import type { ClaudeProcessResult } from "../providers/claude-agent/cli.js"
import {
  checkCodexConnection,
  type CodexStatusRunner,
} from "../providers/codex/connection.js"
import type { CodexProcessResult } from "../providers/codex/cli.js"

const label: LocalizedText = {
  en: "API key",
  "pt-BR": "Chave de API",
  es: "Clave de API",
  fr: "Clé d'API",
  sq: "Kyçi API",
  uk: "Ключ API",
}

function makeManifest(overrides: Partial<ProviderManifest> = {}): ProviderManifest {
  const id = overrides.id ?? "fake"
  return {
    id,
    displayName: "Fake",
    modalities: ["structured-text"],
    credentialFields: [
      {
        key: "apiKey",
        kind: "secret",
        label,
        required: true,
        header: `X-ADT-Provider-${id}-Key`,
        legacyHeaders: [],
        storageKey: `adt-studio-${id}-key`,
        legacyStorageKeys: [],
      },
    ],
    capabilities: {
      "structured-text": {
        strategies: ["json-mode"],
        recursiveSchemas: true,
        imageInput: false,
        temperature: true,
      },
    },
    defaultModels: { "structured-text": "fake-1" },
    ...overrides,
  }
}

function makeModule(overrides: Partial<AnyProviderModule> = {}): AnyProviderModule {
  const module: ProviderModule<{ apiKey?: string }> = {
    manifest: makeManifest(),
    credentialSchema: z.object({ apiKey: z.string().optional() }),
    cacheFingerprint: () => ({ adapterVersion: "fake-1", origin: "https://fake.test" }),
    createStructuredTextBackend: () => ({
      generateStructured: async () => {
        throw new Error("not used")
      },
    }),
  }
  return { ...(module as AnyProviderModule), ...overrides }
}

function registryWith(module: AnyProviderModule) {
  return createProviderRegistry().register(module).freeze()
}

const CREDENTIALS = { fake: { apiKey: "sk-fake" } }

describe("checkProviderConnection", () => {
  it("reports unsupported for an unknown provider", async () => {
    const registry = registryWith(makeModule())
    expect(await checkProviderConnection(registry, "nope")).toEqual({
      providerId: "nope",
      ok: false,
      code: "unsupported",
    })
  })

  it("returns a Zod-valid payload", async () => {
    const registry = registryWith(makeModule({ listModels: async () => [{ id: "a" }] }))
    const result = await checkProviderConnection(registry, "fake", {
      credentials: CREDENTIALS,
    })
    expect(ProviderHealthResponse.parse(result)).toEqual(result)
  })

  it("counts models when discovery is the only probe", async () => {
    const registry = registryWith(
      makeModule({ listModels: async () => [{ id: "a" }, { id: "b" }] }),
    )
    const result = await checkProviderConnection(registry, "fake", {
      credentials: CREDENTIALS,
    })
    expect(result).toEqual({ providerId: "fake", ok: true, code: "ok", modelCount: 2 })
  })

  it("reports a missing required credential without calling the provider", async () => {
    let called = false
    const registry = registryWith(
      makeModule({
        listModels: async () => {
          called = true
          return []
        },
      }),
    )
    const result = await checkProviderConnection(registry, "fake")
    expect(called).toBe(false)
    expect(result.ok).toBe(false)
    expect(result.code).toBe("missing-credential")
  })

  it("upgrades a rejected key from missing-credential to invalid-credential", async () => {
    const registry = registryWith(
      makeModule({
        listModels: async () => {
          throw new ModelDiscoveryError("missing-credential", "HTTP 401")
        },
      }),
    )
    const result = await checkProviderConnection(registry, "fake", {
      credentials: CREDENTIALS,
    })
    expect(result.code).toBe("invalid-credential")
    expect(result.detail).toBe("HTTP 401")
  })

  it("maps transport failures to unreachable", async () => {
    const registry = registryWith(
      makeModule({
        listModels: async () => {
          throw new ModelDiscoveryError("unreachable", "Could not reach http://127.0.0.1:11434/v1/models")
        },
      }),
    )
    const result = await checkProviderConnection(registry, "fake", {
      credentials: CREDENTIALS,
    })
    expect(result).toEqual({
      providerId: "fake",
      ok: false,
      code: "unreachable",
      detail: "Could not reach http://127.0.0.1:11434/v1/models",
    })
  })

  it("never echoes an unexpected error message", async () => {
    const registry = registryWith(
      makeModule({
        listModels: async () => {
          throw new Error("boom sk-leaked")
        },
      }),
    )
    const result = await checkProviderConnection(registry, "fake", {
      credentials: CREDENTIALS,
    })
    expect(result).toEqual({ providerId: "fake", ok: false, code: "unreachable" })
  })

  it("maps an AiProviderError to its health code", async () => {
    const registry = registryWith(
      makeModule({
        listModels: async () => {
          throw AiProviderError.invalidCredential("fake", [
            { path: ["apiKey"], code: "custom" },
          ])
        },
      }),
    )
    const result = await checkProviderConnection(registry, "fake", {
      credentials: CREDENTIALS,
    })
    expect(result.code).toBe("invalid-credential")
  })

  it("does not expose a rejected credential value in health details", async () => {
    const received = "credential-value-that-must-not-leak"
    const registry = registryWith(
      makeModule({
        credentialSchema: z.object({ apiKey: z.enum(["expected-value"]) }),
      }),
    )

    const result = await checkProviderConnection(registry, "fake", {
      credentials: { fake: { apiKey: received } },
    })

    expect(result).toMatchObject({
      code: "invalid-credential",
      detail: expect.stringContaining("apiKey: invalid_enum_value"),
    })
    expect(result.detail).not.toContain(received)
  })

  it("prefers checkConnection over discovery", async () => {
    const registry = registryWith(
      makeModule({
        listModels: async () => {
          throw new Error("discovery must not run")
        },
        checkConnection: async () => ({ ok: true, code: "local-login" }),
      }),
    )
    const result = await checkProviderConnection(registry, "fake", {
      credentials: CREDENTIALS,
    })
    expect(result).toEqual({
      providerId: "fake",
      ok: true,
      code: "local-login",
      modelCount: undefined,
    })
  })

  it("truncates an over-long detail to the DTO limit", async () => {
    const registry = registryWith(
      makeModule({
        checkConnection: async () => ({
          ok: false,
          code: "unreachable",
          detail: "x".repeat(500),
        }),
      }),
    )
    const result = await checkProviderConnection(registry, "fake", {
      credentials: CREDENTIALS,
    })
    expect(result.detail).toHaveLength(200)
    expect(() => ProviderHealthResponse.parse(result)).not.toThrow()
  })

  it("reports configured when no probe exists but credentials are required", async () => {
    const registry = registryWith(makeModule())
    const result = await checkProviderConnection(registry, "fake", {
      credentials: CREDENTIALS,
    })
    expect(result).toEqual({ providerId: "fake", ok: true, code: "configured" })
  })

  it("reports unsupported when there is nothing to verify at all", async () => {
    const registry = registryWith(
      makeModule({ manifest: makeManifest({ credentialFields: [] }) }),
    )
    const result = await checkProviderConnection(registry, "fake")
    expect(result).toEqual({ providerId: "fake", ok: false, code: "unsupported" })
  })
})

describe("checkClaudeAgentConnection", () => {
  const context = { providerId: "claude-agent", credentials: {} as { apiKey?: string } }
  const resolveCli = () => "/usr/local/bin/claude"

  function versionRunner(result: Partial<ClaudeProcessResult> = {}): ClaudeVersionRunner {
    return () =>
      Promise.resolve({ stdout: "2.1.247 (Claude Code)\n", stderr: "", exitCode: 0, ...result })
  }

  it("verifies an API key against the model catalogue", async () => {
    const result = await checkClaudeAgentConnection(
      { ...context, credentials: { apiKey: "sk-ant-test" } },
      {
        resolveExecutable: resolveCli,
        runCommand: versionRunner(),
        listModels: async () => [{ id: "claude-sonnet-4-5" }, { id: "claude-opus-4-6" }],
      },
    )
    expect(result).toEqual({ ok: true, code: "ok", modelCount: 2 })
  })

  it("accepts the local Claude Code login when no key is set", async () => {
    const result = await checkClaudeAgentConnection(context, {
      resolveExecutable: resolveCli,
      runCommand: versionRunner(),
      hasLogin: () => true,
    })
    expect(result).toEqual({ ok: true, code: "local-login", detail: "Claude Code 2.1.247" })
  })

  it("reports not-logged-in when no login file exists", async () => {
    const result = await checkClaudeAgentConnection(context, {
      resolveExecutable: resolveCli,
      runCommand: versionRunner(),
      hasLogin: () => false,
    })
    expect(result).toEqual({ ok: false, code: "not-logged-in" })
  })

  it("reports cli-not-found when no executable can be resolved", async () => {
    const result = await checkClaudeAgentConnection(context, {
      resolveExecutable: () => undefined,
      hasLogin: () => true,
    })
    expect(result.ok).toBe(false)
    expect(result.code).toBe("cli-not-found")
    expect(result.detail).toContain("CLAUDE_AGENT_EXECUTABLE")
  })

  it("reports cli-not-found when the executable cannot be spawned", async () => {
    const result = await checkClaudeAgentConnection(context, {
      resolveExecutable: resolveCli,
      runCommand: () =>
        Promise.reject(new Error("spawn failed", { cause: { code: "ENOENT" } })),
      hasLogin: () => true,
    })
    expect(result.ok).toBe(false)
    expect(result.code).toBe("cli-not-found")
  })

  it("refuses a CLI older than the verified flag contract", async () => {
    const result = await checkClaudeAgentConnection(context, {
      resolveExecutable: resolveCli,
      runCommand: versionRunner({ stdout: "1.0.17 (Claude Code)\n" }),
      hasLogin: () => true,
    })
    expect(result.ok).toBe(false)
    expect(result.code).toBe("cli-not-found")
    expect(result.detail).toContain("claude update")
  })

  it("reports unreachable when the CLI reports no version", async () => {
    const result = await checkClaudeAgentConnection(context, {
      resolveExecutable: resolveCli,
      runCommand: versionRunner({ stdout: "garbage", exitCode: 1 }),
      hasLogin: () => true,
    })
    expect(result).toMatchObject({ ok: false, code: "unreachable" })
  })

  it("reports cli-not-found before spending an API-key catalogue call", async () => {
    const listModels = vi.fn()
    const result = await checkClaudeAgentConnection(
      { ...context, credentials: { apiKey: "sk-ant-test" } },
      { resolveExecutable: () => undefined, listModels },
    )
    expect(result.code).toBe("cli-not-found")
    expect(listModels).not.toHaveBeenCalled()
  })
})

describe("checkCodexConnection", () => {
  const context = { providerId: "codex", credentials: {} as { apiKey?: string } }

  interface StatusCall {
    executable: string
    args: string[]
    env: Record<string, string>
  }

  function fakeStatus(result: Partial<CodexProcessResult> = {}): {
    runCommand: CodexStatusRunner
    calls: StatusCall[]
  } {
    const calls: StatusCall[] = []
    return {
      calls,
      runCommand: (executable, args, env) => {
        calls.push({ executable, args, env })
        return Promise.resolve({ stdout: "", stderr: "", exitCode: 0, ...result })
      },
    }
  }

  it("asks the CLI for its own login verdict", async () => {
    const fake = fakeStatus({ stdout: "Logged in using ChatGPT\n" })
    const result = await checkCodexConnection(context, {
      runCommand: fake.runCommand,
      executable: "codex",
    })
    expect(fake.calls[0].args).toEqual(["login", "status"])
    expect(result).toEqual({ ok: true, code: "local-login", detail: "ChatGPT account" })
  })

  it("reads the login line the CLI prints on stderr", async () => {
    const fake = fakeStatus({ stderr: "Logged in using ChatGPT\n" })
    const result = await checkCodexConnection(context, {
      runCommand: fake.runCommand,
      executable: "codex",
    })
    expect(result).toEqual({ ok: true, code: "local-login", detail: "ChatGPT account" })
  })

  it("never echoes the masked key the CLI prints", async () => {
    const fake = fakeStatus({ stderr: "Logged in using an API key - sk-proj-***b_60A\n" })
    const result = await checkCodexConnection(
      { ...context, credentials: { apiKey: "sk-proj-secret" } },
      { runCommand: fake.runCommand, executable: "codex" },
    )
    expect(result).toEqual({ ok: true, code: "ok", detail: "API key" })
    expect(JSON.stringify(result)).not.toContain("sk-proj")
  })

  it("reports not-logged-in on a non-zero exit", async () => {
    const fake = fakeStatus({ stdout: "Not logged in\n", exitCode: 1 })
    const result = await checkCodexConnection(context, {
      runCommand: fake.runCommand,
      executable: "codex",
    })
    expect(result).toEqual({ ok: false, code: "not-logged-in" })
  })

  it("reports cli-not-found when the executable is absent", async () => {
    const result = await checkCodexConnection(context, {
      executable: "adt-codex-does-not-exist",
    })
    expect(result.ok).toBe(false)
    expect(result.code).toBe("cli-not-found")
    expect(result.detail).toContain("adt-codex-does-not-exist")
  })

  it("keeps an ambient key out of the probe environment", async () => {
    const fake = fakeStatus()
    process.env.OPENAI_API_KEY = "sk-ambient"
    try {
      await checkCodexConnection(context, {
        executable: "codex",
        runCommand: fake.runCommand,
      })
    } finally {
      delete process.env.OPENAI_API_KEY
    }
    expect(fake.calls[0].env.OPENAI_API_KEY).toBeUndefined()
    expect(fake.calls[0].env.CODEX_API_KEY).toBeUndefined()
  })
})

// The "key rejected" warnings in Studio fire on `invalid-credential` only. A
// 403 from the model listing is a working key that can't list models (an
// OpenAI restricted key, an Anthropic `permission_error`), so the connection
// check must answer `unsupported` and never `invalid-credential`.
describe("checkProviderConnection — HTTP status of the model listing", () => {
  const fetchMock = vi.fn()
  const respond = (status: number) => fetchMock.mockResolvedValue(
    new Response(JSON.stringify({ error: { message: "nope" } }), { status, headers: { "Content-Type": "application/json" } }),
  )

  async function check(providerId: "openai" | "anthropic") {
    const { openaiProvider, anthropicProvider } = await import("../providers/index.js")
    const module = (providerId === "openai" ? openaiProvider : anthropicProvider) as AnyProviderModule
    vi.stubGlobal("fetch", fetchMock)
    try {
      return await checkProviderConnection(registryWith(module), providerId, {
        credentials: { [providerId]: { apiKey: "sk-test" } },
      })
    } finally {
      vi.unstubAllGlobals()
      fetchMock.mockReset()
    }
  }

  it.each(["openai", "anthropic"] as const)("reports a 403 from %s as unsupported, not a rejected key", async (providerId) => {
    respond(403)
    expect((await check(providerId)).code).toBe("unsupported")
  })

  it.each(["openai", "anthropic"] as const)("reports a 401 from %s as a rejected key", async (providerId) => {
    respond(401)
    expect((await check(providerId)).code).toBe("invalid-credential")
  })
})
