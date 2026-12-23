import { describe, it, expect } from "vitest"
import type { ProviderDescriptor } from "@adt/types"
import { isAiOperationAvailable } from "@/api/provider-credentials"
import { isProviderOptionDisabled } from "./provider-availability"

const onlyOpenAI = (_modality: "tts", model: string) => model === "openai:default"

function providerDescriptor(id: string, serverFields: string[]): ProviderDescriptor {
  const keys = id === "azure" ? ["apiKey", "region"] : ["apiKey"]
  return {
    manifest: {
      id,
      displayName: id,
      modalities: ["tts"],
      credentialFields: keys.map((key) => ({
        key,
        kind: key === "region" ? "text" : "secret",
        label: { en: key, "pt-BR": key, es: key, fr: key, sq: key, uk: key },
        required: true,
        header: `X-ADT-Provider-${id}-${key}`,
        legacyHeaders: [],
        storageKey: `${id}-${key}`,
        legacyStorageKeys: [],
      })),
      capabilities: { tts: { formats: ["mp3"], voices: [], languages: [], instructions: false, rateLimitMode: "fixed" } },
      defaultModels: {},
    },
    configuredOnServer: keys.every((key) => serverFields.includes(key)),
    fieldStatus: keys.map((key) => ({ key, configuredOnServer: serverFields.includes(key) })),
  }
}

describe("isProviderOptionDisabled", () => {
  it("enables a provider whose key is present", () => {
    expect(isProviderOptionDisabled("openai", "openai", onlyOpenAI)).toBe(false)
    expect(isProviderOptionDisabled("openai", "azure", onlyOpenAI)).toBe(false)
  })

  it("disables a provider with no key", () => {
    expect(isProviderOptionDisabled("elevenlabs", "openai", onlyOpenAI)).toBe(true)
    expect(isProviderOptionDisabled("azure", "openai", onlyOpenAI)).toBe(true)
    expect(isProviderOptionDisabled("gemini", "openai", onlyOpenAI)).toBe(true)
  })

  it("keeps the currently saved provider selectable even with no key", () => {
    // An imported book carries its speech config but not the author's keys, so
    // the saved provider must stay visible and re-selectable rather than being
    // greyed out of the user's own configuration.
    expect(isProviderOptionDisabled("elevenlabs", "elevenlabs", onlyOpenAI)).toBe(false)
  })

  it("disables everything but the current provider when no keys are held", () => {
    const none = () => false
    expect(isProviderOptionDisabled("gemini", "gemini", none)).toBe(false)
    for (const other of ["openai", "azure", "elevenlabs"]) {
      expect(isProviderOptionDisabled(other, "gemini", none)).toBe(true)
    }
  })

  it.each(["openai", "gemini", "elevenlabs", "azure"])("enables %s when the Run check reports server credentials", (provider) => {
    const descriptor = providerDescriptor(provider, ["apiKey", "region"])
    const isAvailable = (modality: "tts", model: string) =>
      isAiOperationAvailable([descriptor], {}, {}, modality, model)
    expect(isProviderOptionDisabled(provider, "another-provider", isAvailable)).toBe(false)
  })

  it("requires a region as well as a key for Azure", () => {
    const descriptor = providerDescriptor("azure", ["apiKey"])
    const isAvailable = (modality: "tts", model: string) =>
      isAiOperationAvailable([descriptor], {}, {}, modality, model)
    expect(isProviderOptionDisabled("azure", "openai", isAvailable)).toBe(true)
    const withRegion = (modality: "tts", model: string) =>
      isAiOperationAvailable([descriptor], { azure: { region: "westeurope" } }, {}, modality, model)
    expect(isProviderOptionDisabled("azure", "openai", withRegion)).toBe(false)
  })

  it("treats an unknown provider id as unavailable", () => {
    expect(isProviderOptionDisabled("not-a-provider", "openai", onlyOpenAI)).toBe(true)
  })
})
