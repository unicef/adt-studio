import { afterEach, describe, expect, it, vi } from "vitest"
import { getDefaultStore } from "jotai"
import { appConfigAtom } from "@/shared/state/config.atoms"
import { elementAudioIdsAtom } from "@/features/language/state/language.atoms"
import { loadTranslations } from "./i18n"

// #1157: a book with one narrator has no audio_voices.json.
describe("loadTranslations optional files", () => {
  const store = getDefaultStore()
  const initialConfig = store.get(appConfigAtom)

  afterEach(() => {
    vi.unstubAllGlobals()
    store.set(appConfigAtom, initialConfig)
  })

  const requested = async (features: Record<string, boolean>) => {
    const fetchMock = vi.fn().mockImplementation(async () => new Response("{}"))
    vi.stubGlobal("fetch", fetchMock)
    store.set(appConfigAtom, { ...initialConfig, features })
    await loadTranslations("en")
    return fetchMock.mock.calls.map(([url]) => String(url))
  }

  it("does not request audio_voices.json when the export says there are no voice variants", async () => {
    expect((await requested({ voiceVariants: false })).some((url) => url.includes("audio_voices.json"))).toBe(false)
  })

  it("still requests it when an older config doesn't say", async () => {
    expect((await requested({})).some((url) => url.includes("audio_voices.json"))).toBe(true)
  })
})

// SPEC-0014: the loader must hand the optional manifest to the runtime, or
// every book loses its triggers and badges.
describe("loadTranslations element_audio.json", () => {
  const store = getDefaultStore()

  afterEach(() => {
    vi.unstubAllGlobals()
    store.set(elementAudioIdsAtom, [])
  })

  const load = async (manifest: Response) => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async (url: string) =>
      String(url).includes("element_audio.json") ? manifest.clone() : new Response("{}"),
    ))
    await loadTranslations("en")
  }

  it("AC-20: stores the authored element ids", async () => {
    await load(new Response(JSON.stringify(["pg001_im001", "pg002_im003"])))
    expect(store.get(elementAudioIdsAtom)).toEqual(["pg001_im001", "pg002_im003"])
  })

  it("uses an empty set when the book has no manifest", async () => {
    store.set(elementAudioIdsAtom, ["stale"])
    await load(new Response("", { status: 404 }))
    expect(store.get(elementAudioIdsAtom)).toEqual([])
  })
})
