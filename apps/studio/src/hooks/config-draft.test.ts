import { describe, expect, it } from "vitest"
import { applyConfigPatch, readConfigPath, sameSetting, stageConfigPatch } from "./config-draft"

const saved = { toc_mode: "extract", output_languages: ["en", "es"], speech: { word_highlighting: false, default_provider: "openai" } }
const savedValue = (path: string) => readConfigPath(saved, path)

describe("config draft", () => {
  it("keeps only what differs, and drops a setting that is put back", () => {
    const changed = stageConfigPatch({}, { toc_mode: "generate" }, savedValue)
    expect(changed).toEqual({ toc_mode: "generate" })
    expect(stageConfigPatch(changed, { toc_mode: "extract" }, savedValue)).toEqual({})
  })

  it("compares an object setting entry by entry", () => {
    const changed = stageConfigPatch({}, { speech: { word_highlighting: true, default_provider: "openai" } }, savedValue)
    expect(changed).toEqual({ speech: { word_highlighting: true } })
    expect(stageConfigPatch(changed, { speech: { word_highlighting: false } }, savedValue)).toEqual({})
  })

  it("leaves out what a start page sends along as the book has it, though the defaults add to it", () => {
    const book = { speech: { word_highlighting: false, providers: { openai: { voice: "nova" } } } }
    const withDefaults = (path: string) => (path === "speech.providers" ? { azure: {}, openai: { voice: "nova" } } : savedValue(path))
    const changed = stageConfigPatch({}, { speech: { ...book.speech, word_highlighting: true } }, withDefaults, book)
    expect(changed).toEqual({ speech: { word_highlighting: true } })
    expect(stageConfigPatch(changed, { speech: book.speech }, withDefaults, book)).toEqual({})
  })

  it("takes no notice of the order of languages, but does of other lists", () => {
    expect(stageConfigPatch({}, { output_languages: ["es", "en"] }, savedValue)).toEqual({})
    expect(sameSetting("glossary_seed_terms", ["a", "b"], ["b", "a"])).toBe(false)
  })

  it("treats empty and unset as the same", () => {
    expect(stageConfigPatch({}, { glossary_user_prompt: "", glossary_seed_terms: [] }, savedValue)).toEqual({})
  })

  it("saves over the newest settings without losing the entries beside a change", () => {
    const newest = { ...saved, speech: { ...saved.speech, excluded_text_ids: ["t1"] } }
    expect(applyConfigPatch(newest, { speech: { word_highlighting: true } }).speech).toEqual({ word_highlighting: true, default_provider: "openai", excluded_text_ids: ["t1"] })
  })
})
