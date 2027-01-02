import { buildOutputSources, firstCatalogEntries, conflictingCatalogHashes, translatedDisplayEntries, currentTranslationEntries } from "./output-sources.js"
import { retainedCoreTts, retainedEasyRead } from "./retained-catalog.js"
import { buildImageTranslationConfig } from "./image-translation.js"
import { receiverBaselineSignature } from "./receiver-baseline.js"
import path from "node:path"
import { bookAssetExists, type Storage } from "@adt/storage"
import { createPromptEngine, renderedPromptContentBasis, type PromptEngine } from "@adt/llm"
import { isTtsExcluded, voiceSlotEntryId, EMPTY_AUTHORED_ELEMENT_AUDIO_IDS, isAuthoredElementAudioId, type AppConfig, type AuthoredElementAudioIds, type TextCatalogEntry, type TextCatalogOutput, type ImageCaptioningOutput, type TTSOutput, type WordTimestampOutput, type OutputStatus, type OutputMetadata, type TranslatedImageAsset } from "@adt/types"
import { buildCaptionConfig } from "./image-captioning.js"
import { buildCatalogTranslationConfig, getTargetLanguages, translationInputSignature, type CatalogTranslationConfig } from "./catalog-translation.js"
import { conflictingEasyReadHashes, buildEasyReadConfig, easyReadInputSignature, flattenEasyReadEntries, indexEasyReadEntries } from "./easy-read.js"
import { buildCoreTtsPreparationConfig, buildCoreTtsSourceContext, resolveCoreTtsSpeechCatalog, coreTtsInputBasis, preparationNeighbors, loadCoreTtsProfiles, resolveCoreTtsProfile, type CoreTtsPreparationConfig, type CoreTtsProfiles } from "./core-tts.js"
import { normalizeLocale, getBaseLanguage } from "./language-context.js"
import { deriveOutputStatus, inputSignature, outputIdentityKey, withOutputLocations } from "./output-freshness.js"
import { speechPageId, isBatchableSpeechEntry, isSpeakableText, computePageSpeechInputSignature, computeSpeechCacheKey, loadVoicesConfig, loadSpeechInstructions, resolveSpeechVoice, resolveSpeechFormat, resolveInstructions, stripEmojis, elevenLabsVoiceSettingsFromConfig, findAdjacentSpeechText } from "./speech.js"
import { collectElementAudioTextIds } from "./element-audio-ids.js"

/** The catalog id whose text is the adjacent ElevenLabs context, skipping
 * element-audio entries so a script can never become a real entry's context. */
export function adjacentSpeechContextId(
  entries: TextCatalogEntry[],
  index: number,
  direction: 1 | -1,
  text: string,
  authoredElementAudioIds: AuthoredElementAudioIds = EMPTY_AUTHORED_ELEMENT_AUDIO_IDS,
): string | undefined {
  for (let candidate = index + direction; candidate >= 0 && candidate < entries.length; candidate += direction) {
    if (isAuthoredElementAudioId(entries[candidate].id, authoredElementAudioIds)) continue
    if (stripEmojis(entries[candidate].text).trim() === text) return entries[candidate].id
  }
  return undefined
}

export function captionInputSignature(options: { language: string; summary?: string; config: ReturnType<typeof buildCaptionConfig>; prompt: string }): string {
  return inputSignature({ language: options.language,
    summary: options.summary, prompt: options.prompt, model: options.config.modelId,
    userPrompt: options.config.userPrompt, gradeLevel: options.config.gradeLevel })
}

/** Image-translation inputs one operation admitted: the effective prompt name,
 * model and source language, and an engine over the captured prompt bytes. For
 * a render-time (dynamic) target, `promptBasis` is the content basis of what
 * the admitted render read, signed in place of the engine's fingerprint. Pins
 * only the image-translation input signature; content, exclusion, manual
 * protection and every other kind stay live. */
export interface AdmittedImageTranslationInputs {
  name: string; modelId: string; sourceLanguage: string; prompts: PromptEngine; promptBasis?: string
}

/** Core TTS preparation inputs one operation admitted: its preparation config
 * (prompt name, model and flags), its speech profiles, and an engine over the
 * statically captured prompt bytes, which yields the prompt signature. Pins only
 * the preparation inputs; sources, context, outputs, manual protection and
 * exclusion stay live. */
export interface AdmittedCoreTtsPreparationInputs {
  config: CoreTtsPreparationConfig; profiles: CoreTtsProfiles; prompts: PromptEngine
}

/** Catalog-translation inputs one operation admitted: its translation config
 * (prompt name, model and source language) and an engine over the statically
 * captured prompt bytes, which yields the prompt signature. Pins only the
 * translation input signature; sources, upstream, outputs, conflicts, manual
 * protection and every other kind stay live. */
export interface AdmittedCatalogTranslationInputs {
  config: CatalogTranslationConfig; prompts: PromptEngine
}

/** Read-only projection. Expected work comes from sources, including inputs for
 * which no successful output exists. The caller owns storage and admission. */
export function readOutputCatalog(options: {
  storage: Storage; config: AppConfig; bookDir: string; promptsDir: string; configDir: string
  /** The books root whose Settings choices lay over the shipped Speech maps. */
  booksRoot: string
  onConflicts?: (conflicts: import("@adt/types").CatalogConflict[]) => void
  kinds?: import("@adt/types").OutputKind[]
  admittedImageTranslation?: AdmittedImageTranslationInputs
  admittedPreparation?: AdmittedCoreTtsPreparationInputs
  admittedCatalogTranslation?: AdmittedCatalogTranslationInputs
}): OutputStatus[] {
  // One synchronous SQLite read transaction avoids thousands of WASM file-lock
  // round trips and keeps versions consistent within the projection. No result
  // survives this read: the next request rechecks data, config and assets.
  return options.storage.readSnapshot(() => projectOutputCatalog(options))
}

function projectOutputCatalog(options: Parameters<typeof readOutputCatalog>[0]): OutputStatus[] {
  const { config, bookDir, promptsDir, configDir, booksRoot } = options
  // Source builders share the same rows within this synchronous projection.
  // Discard these lookups at return so edits/restores never see a stale view.
  const nodes = new Map<string, ReturnType<Storage["getLatestNodeData"]>>()
  const images = new Map<string, ReturnType<Storage["getImageMeta"]>>()
  const storage: Storage = { ...options.storage,
    getLatestNodeData(node, itemId) {
      const key = JSON.stringify([node, itemId])
      if (!nodes.has(key)) nodes.set(key, options.storage.getLatestNodeData(node, itemId))
      return nodes.get(key)!
    },
    getImageMeta(id) {
      if (!images.has(id)) images.set(id, options.storage.getImageMeta(id))
      return images.get(id)!
    },
  }
  const authoredElementAudioIds = collectElementAudioTextIds(storage)
  const assets = new Map<string, boolean>()
  const available = (relative: string) => {
    if (!assets.has(relative)) assets.set(relative, bookAssetExists(bookDir, relative))
    return assets.get(relative)!
  }
  const sourceLanguage = normalizeLocale(config.editing_language ?? (storage.getLatestNodeData("metadata", "book")?.data as { language_code?: string })?.language_code ?? "en")
  const languages = [...new Set([sourceLanguage, ...(config.output_languages ?? []).map(normalizeLocale)])]
  const engine = createPromptEngine([path.join(bookDir, "prompts"), promptsDir], { basePromptModelId: config.base_prompt_model })
  const fingerprints = new Map<string, string>()
  const fingerprint = (source: PromptEngine, name: string, model: string) => {
    try { return source.fingerprint(name, { modelId: model }) }
    catch { return inputSignature({ missingPrompt: name, model }) }
  }
  const prompt = (name: string, model: string) => {
    const key = JSON.stringify([name, model])
    if (!fingerprints.has(key)) fingerprints.set(key, fingerprint(engine, name, model))
    return fingerprints.get(key)!
  }
  const { inventory, catalog, entries: sources, easyBlocks, easy } = buildOutputSources(storage, config)
  options.onConflicts?.(catalog.conflicts ?? [])
  const selected = (items: OutputStatus[]) => options.kinds ? items.filter((item) => options.kinds!.includes(item.identity.kind)) : items
  const conflictedIds = new Set(catalog.conflicts?.map((conflict) => conflict.id))
  const inheritSourceConflicts = (status: OutputStatus, ids: string[]) => {
    for (const id of new Set(ids)) if (!status.excluded && conflictedIds.has(id) && !status.warnings.some((warning) => warning.conflictId === id)) {
      status.current = false
      status.warnings.push({ reason: "source-conflict", conflictId: id })
    }
    return status
  }
  const dependencies = new Map<string, string[]>()
  const statuses: OutputStatus[] = []
  const byKey = new Map<string, OutputStatus>()
  const add = (status: OutputStatus) => {
    if (["translation", "preparation"].includes(status.identity.kind)) inheritSourceConflicts(status, [status.identity.id])
    if (status.identity.kind === "easy-read") inheritSourceConflicts(status, easyBlocks.filter((block) => block.entries.some((entry) => entry.easyReadId === status.identity.id)).flatMap((block) => block.entries.map((entry) => entry.sourceId)))
    statuses.push(status); byKey.set(outputIdentityKey(status.identity), status); return status
  }
  const find = (kind: OutputStatus["identity"]["kind"], id: string, language?: string) => byKey.get(outputIdentityKey({ kind, id, language }))
  const decorativeImages = new Set<string>()
  const captionConfig = buildCaptionConfig(config)
  const captionsByPage = new Map<string, ImageCaptioningOutput | undefined>()
  const summary = (storage.getLatestNodeData("book-summary", "book")?.data as { summary?: string })?.summary
  for (const image of inventory) {
    if (image.pageId && !captionsByPage.has(image.pageId)) captionsByPage.set(image.pageId, storage.getLatestNodeData("image-captioning", image.pageId)?.data as ImageCaptioningOutput | undefined)
    const previous = image.pageId ? captionsByPage.get(image.pageId)?.captions.find((entry) => entry.imageId === image.id) : undefined
    if (previous?.decorative) decorativeImages.add(image.id)
    const status = deriveOutputStatus({ identity: { kind: "caption", id: image.id },
      signature: captionInputSignature({ language: sourceLanguage, summary, config: captionConfig, prompt: prompt(captionConfig.promptName, captionConfig.modelId) }),
      content: previous ? { caption: previous.caption, decorative: previous.decorative === true } : undefined,
      metadata: previous, usable: !!previous && (previous.decorative === true || !!previous.caption.trim()),
    })
    add({ ...status, locations: image.locations, pageIds: image.pageIds, sectionIds: image.sectionIds, group: image.glossary ? "glossary" : undefined })
  }
  if (options.kinds?.every((kind) => kind === "caption")) return selected(statuses)
  const imageConfig = buildImageTranslationConfig(config)
  // Image translation only: a prompt `fingerprint` refuses for a render-time
  // (dynamic) include is signed by the content basis of its one render with the
  // step's only context ({}) over the current roots. Every other fingerprint
  // failure, and a basis failure, keep the existing missing-prompt signature.
  const imagePrompt = (name: string, model: string) => {
    const key = JSON.stringify(["image-translation", name, model])
    if (!fingerprints.has(key)) fingerprints.set(key, (() => {
      try { return engine.fingerprint(name, { modelId: model }) }
      catch (error) {
        if (error instanceof Error && error.message.startsWith("Dynamic prompt includes")) {
          try { return renderedPromptContentBasis([path.join(bookDir, "prompts"), promptsDir], name, {}, { modelId: model, basePromptModelId: config.base_prompt_model }) }
          catch { /* the existing fallback below */ }
        }
        return inputSignature({ missingPrompt: name, model })
      }
    })())
    return fingerprints.get(key)!
  }
  // An operation's admitted inputs, else the live ones (every other reader).
  const admittedImage = options.admittedImageTranslation
  const imageInputs = admittedImage
    ? { sourceLanguage: admittedImage.sourceLanguage, model: admittedImage.modelId, prompt: admittedImage.promptBasis ?? fingerprint(admittedImage.prompts, admittedImage.name, admittedImage.modelId) }
    : { sourceLanguage, model: imageConfig.modelId, prompt: imagePrompt(config.image_translation?.prompt ?? "image_translation", imageConfig.modelId) }
  const judgedAgainst = receiverBaselineSignature(storage)
  for (const image of inventory) for (const language of getTargetLanguages(languages, sourceLanguage)) {
    const itemId = `${image.id}_tr_${language}`
    const row = storage.getLatestNodeData("image-translation", itemId)
    const previous = row?.data as TranslatedImageAsset | undefined
    const legacy = storage.getImageMeta(itemId)
    const relativePath = previous?.relativePath ?? legacy?.relativePath
    const usable = !!relativePath && available(relativePath)
    const hash = previous?.hash ?? relativePath
    const identity = { kind: "image-translation" as const, id: image.id, language }
    const signature = inputSignature({ sourceLanguage: imageInputs.sourceLanguage, language, model: imageInputs.model, prompt: imageInputs.prompt })
    add({ ...deriveOutputStatus({ identity,
      signature: judgedAgainst({ identity, version: row?.version, contentHash: inputSignature(hash), signature }),
      content: hash, metadata: previous, usable,
      excluded: !imageConfig.enabled || !imageConfig.selectedImageIds.includes(image.id),
    }), signature, locations: image.locations, pageIds: image.pageIds, sectionIds: image.sectionIds, group: image.glossary ? "glossary" : undefined })
  }
  const easyConfig = buildEasyReadConfig(config, sourceLanguage)
  easyConfig.promptSignature = prompt(easyConfig.promptName, easyConfig.modelId)
  const easyConflicts = conflictingEasyReadHashes(easy)
  const easySources = indexEasyReadEntries({ blocks: easyBlocks, generatedAt: "" })
  const easyById = new Map(flattenEasyReadEntries(easy).map((entry) => [entry.id, entry]))
  if (easyConfig.enabled) for (const entry of flattenEasyReadEntries({ blocks: easyBlocks, generatedAt: "" })) {
    const previous = easyById.get(entry.id)
    const source = { id: entry.id, text: previous?.text ?? "", locations: entry.locations }
    const status = add(withOutputLocations(deriveOutputStatus({ identity: { kind: "easy-read", id: entry.id, language: sourceLanguage },
      signature: easyReadInputSignature(easyBlocks, entry.id.slice(0, -"_easy_read".length), easyConfig), content: previous?.text, metadata: previous, usable: !!previous?.text.trim(),
    }), { ...source, text: easySources.get(entry.id)!.originalText }))
    if (easyConflicts.has(entry.id)) {
      status.contentHash = easyConflicts.get(entry.id)!
      status.current = false
      status.protected = true
      status.updateNeeded = false
      status.warnings.push({ reason: "output-conflict", conflictId: entry.id })
    }
  }
  // An operation's admitted translation inputs, else the live ones (every other reader).
  const admittedTranslation = options.admittedCatalogTranslation
  const translationConfig = admittedTranslation ? { ...admittedTranslation.config } : buildCatalogTranslationConfig(config, sourceLanguage)
  translationConfig.promptSignature = admittedTranslation
    ? fingerprint(admittedTranslation.prompts, translationConfig.promptName, translationConfig.modelId)
    : prompt(translationConfig.promptName, translationConfig.modelId)
  const displays = new Map<string, TextCatalogEntry[]>([[sourceLanguage, sources]])
  const sourceStatus = (entry: TextCatalogEntry) => find("caption", entry.id) ?? find("easy-read", entry.id, sourceLanguage)
  for (const language of getTargetLanguages(languages, sourceLanguage)) {
    const prior = currentTranslationEntries(storage, language)
    const byId = firstCatalogEntries(prior)
    const conflicts = conflictingCatalogHashes(prior)
    const display = translatedDisplayEntries(storage, language, sources)
    for (const source of sources) {
      const previous = byId.get(source.id)
      const upstream = sourceStatus(source)
      const status = add(withOutputLocations(deriveOutputStatus({ identity: { kind: "translation", id: source.id, language },
        signature: translationInputSignature(source, language, translationConfig), content: previous?.text, metadata: previous, usable: !!previous?.text.trim(), upstream: upstream ? [upstream] : [],
      }), source))
      if (conflicts.has(source.id)) {
        status.contentHash = conflicts.get(source.id)!
        status.current = false
        status.protected = true
        status.updateNeeded = false
        status.warnings.push({ reason: "output-conflict", conflictId: source.id })
      }
    }
    displays.set(language, display)
  }
  if (options.kinds?.every((kind) => !["preparation", "audio", "timestamps"].includes(kind))) return selected(statuses)
  // An operation's admitted preparation inputs, else the live ones (every other reader).
  const admittedPreparation = options.admittedPreparation
  const preparation = admittedPreparation ? { ...admittedPreparation.config } : buildCoreTtsPreparationConfig(config)
  preparation.promptSignature = admittedPreparation
    ? fingerprint(admittedPreparation.prompts, preparation.promptName, preparation.modelId)
    : prompt(preparation.promptName, preparation.modelId)
  const profiles = admittedPreparation?.profiles ?? loadCoreTtsProfiles(configDir, booksRoot)
  const sourceCore = retainedCoreTts(storage, sourceLanguage, sources.map((entry) => entry.id))
  const effectiveSourceCore = resolveCoreTtsSpeechCatalog({ entries: sources, language: sourceLanguage, config: preparation, profile: resolveCoreTtsProfile(sourceLanguage, profiles), previous: sourceCore, authoredElementAudioIds })
  const sourceContext = buildCoreTtsSourceContext(sources, effectiveSourceCore)
  const voices = loadVoicesConfig(configDir, booksRoot)
  const instructions = loadSpeechInstructions(configDir, booksRoot)
  const sourceBaseLanguage = getBaseLanguage(sourceLanguage)
  for (const language of languages) {
    const usesSourceText = getBaseLanguage(language) === sourceBaseLanguage
    const profile = resolveCoreTtsProfile(language, profiles)
    const resolvedVoices = (["primary", "secondary"] as const).map((voiceSlot) => ({ voiceSlot,
      voice: resolveSpeechVoice(language, voiceSlot, config.speech, voices, config.speech?.model ?? config.default_speech_generation_model),
    }))
    const entries = usesSourceText ? sources : displays.get(language) ?? []
    const core = retainedCoreTts(storage, language, entries.map((entry) => entry.id))
    const coreById = new Map((core?.entries ?? []).map((entry) => [entry.id, entry]))
    const audio = ((storage.getLatestNodeData("tts", language) ?? storage.getLatestNodeData("tts", language.replace("-", "_")))?.data as TTSOutput | undefined)?.entries ?? []
    const timings = ((storage.getLatestNodeData("tts-timestamps", language) ?? storage.getLatestNodeData("tts-timestamps", language.replace("-", "_")))?.data as WordTimestampOutput | undefined)?.entries
    const effectiveCore = resolveCoreTtsSpeechCatalog({ entries, language, config: preparation, profile, previous: core, sourceContext: language === sourceLanguage ? undefined : sourceContext, authoredElementAudioIds })
    const effectiveById = new Map(effectiveCore.entries.map((entry) => [entry.id, entry]))
    const pageOf = (entry: TextCatalogEntry) => speechPageId(entry.id, entry.locations?.flatMap((location) => location.pageId ? [location.pageId] : []), authoredElementAudioIds)
    const speechEntries = entries.map((entry) => ({ ...entry, text: effectiveById.get(entry.id)?.speechText ?? entry.text }))
    for (let index = 0; index < entries.length; index++) {
      const source = entries[index]
      const previous = effectiveById.get(source.id) ?? coreById.get(source.id)
      const { signature, input } = coreTtsInputBasis({ entries, index, language, config: preparation, profile, sourceContext: language === sourceLanguage ? undefined : sourceContext, authoredElementAudioIds })
      const upstream = usesSourceText ? sourceStatus(source) : find("translation", source.id, language)
      const metadata: OutputMetadata | undefined = previous?.generation.mode === "manual" ? { ...previous, source: "manual" } : previous
      // Easy Read is read aloud unless muted in Read-Aloud Content (the
      // "easy-read" category) or per entry, as before this spec. The unused
      // `easy_read.tts` config field has no Studio control and must not gate it.
      const speechExcluded = isTtsExcluded(source.id, config.speech, authoredElementAudioIds) || (!!source.text.trim() && !isSpeakableText(stripEmojis(source.text).trim()))
      const prepStatus = add(withOutputLocations(deriveOutputStatus({ identity: { kind: "preparation", id: source.id, language }, signature,
        content: previous?.speechText, metadata, excluded: speechExcluded, usable: !!previous?.speechText?.trim(), fallback: previous?.fallbackReason, upstream: upstream ? [upstream] : [],
      }), source))
      const neighbors = input.enabled_transformations.length ? preparationNeighbors(entries, index, authoredElementAudioIds) : [source]
      const contextWarnings = neighbors.flatMap((entry) => {
        const status = usesSourceText ? sourceStatus(entry) : find("translation", entry.id, language)
        return status ? [outputIdentityKey(status.identity)] : []
      })
      inheritSourceConflicts(prepStatus, neighbors.map((entry) => entry.id))
      if (input.enabled_transformations.length && language !== sourceLanguage) contextWarnings.push(outputIdentityKey({ kind: "preparation", id: source.id, language: sourceLanguage }))
      dependencies.set(outputIdentityKey(prepStatus.identity), contextWarnings)
      if (options.kinds && !options.kinds.some((kind) => kind === "audio" || kind === "timestamps")) continue
      for (const { voiceSlot, voice } of resolvedVoices) {
        if (!voice) continue
        const prior = audio.find((entry) => entry.textId === source.id && (entry.voiceSlot ?? "primary") === voiceSlot)
        const text = stripEmojis(speechEntries[index].text).trim()
        let speechSignature = computeSpeechCacheKey({ format: resolveSpeechFormat(voice.provider, config.speech?.format), sampleRate: config.speech?.sample_rate, bitRate: config.speech?.bit_rate, text, provider: voice.provider, model: voice.model, voice: voice.voice,
          instructions: ["openai", "gemini"].includes(voice.provider) ? resolveInstructions(language, instructions) : "",
          geminiTemperature: config.speech?.temperature, geminiSeed: config.speech?.seed,
          elevenLabsPreviousText: voice.provider === "elevenlabs" && config.speech?.elevenlabs_use_context ? findAdjacentSpeechText(speechEntries, index, -1, config.speech, authoredElementAudioIds) : undefined,
          elevenLabsNextText: voice.provider === "elevenlabs" && config.speech?.elevenlabs_use_context ? findAdjacentSpeechText(speechEntries, index, 1, config.speech, authoredElementAudioIds) : undefined,
          elevenLabsApplyTextNormalization: config.speech?.elevenlabs_apply_text_normalization, ...elevenLabsVoiceSettingsFromConfig(config.speech),
        })
        const pageId = pageOf(source)
        if (prior?.pageBatchFallback !== "single-item" && isBatchableSpeechEntry(pageId, voice.provider, language, config.speech)) {
          const context = speechEntries.filter((entry) => pageOf(entry) === pageId && !isTtsExcluded(entry.id, config.speech, authoredElementAudioIds))
          speechSignature = computePageSpeechInputSignature({ entries: context, voice: voice.voice, model: voice.model, instructions: resolveInstructions(language, instructions), provider: voice.provider, geminiTemperature: config.speech?.temperature, geminiSeed: config.speech?.seed })
        }
        let usable = false
        if (prior && path.basename(prior.fileName) === prior.fileName) {
          const file = path.join(bookDir, "audio", language, prior.fileName)
          usable = available(path.relative(bookDir, file)) || available(path.join("audio", language.replace("-", "_"), prior.fileName))
        }
        const audioMetadata = prior ? { ...prior, source: prior.provider === "manual" ? "manual" as const : prior.source,
          input: prior.speechInputSignature ? { signature: prior.speechInputSignature, contentHash: inputSignature(prior.audioHash ?? prior.fileName), references: [] } : prior.input } : undefined
        const audioStatus = add(withOutputLocations(deriveOutputStatus({ identity: { kind: "audio", id: source.id, language, voiceSlot }, signature: speechSignature,
          content: prior?.audioHash ?? prior?.fileName, metadata: audioMetadata, usable, recoverableFailure: !!prior, excluded: speechExcluded, upstream: [prepStatus],
        }), source))
        let speechContext = [source.id]
        if (prior?.pageBatchFallback !== "single-item" && isBatchableSpeechEntry(pageId, voice.provider, language, config.speech)) {
          speechContext = speechEntries.filter((entry) => pageOf(entry) === pageId && !isTtsExcluded(entry.id, config.speech, authoredElementAudioIds)).map((entry) => entry.id)
        } else if (voice.provider === "elevenlabs" && config.speech?.elevenlabs_use_context) {
          for (const direction of [-1, 1] as const) {
            const text = findAdjacentSpeechText(speechEntries, index, direction, config.speech, authoredElementAudioIds)
            const contextId = text ? adjacentSpeechContextId(speechEntries, index, direction, text, authoredElementAudioIds) : undefined
            if (contextId) speechContext.push(contextId)
          }
        }
        dependencies.set(outputIdentityKey(audioStatus.identity), speechContext.map((id) => outputIdentityKey({ kind: "preparation", id, language })))
        if (config.speech?.word_highlighting) {
          const timing = timings?.[voiceSlotEntryId(source.id, voiceSlot)]
          const signature = timestampInputSignature(prior?.audioHash ?? prior?.fileName ?? null, language, speechEntries[index].text)
          // The first physical snapshot can rename the same audible bytes.
          // Accept only that verified equivalence; changed text, language,
          // timings or audio still fails the ordinary evidence checks.
          const legacySignature = timing?.legacyAudioFileName && timing.audioHash && timing.audioHash === prior?.audioHash
            ? timestampInputSignature(timing.legacyAudioFileName, language, speechEntries[index].text) : undefined
          const metadata = timing && legacySignature ? { ...timing,
            ...(timing.review?.signature === legacySignature ? { review: { ...timing.review, signature } } : {}),
            ...(timing.input?.signature === legacySignature ? { input: { ...timing.input, signature } } : {}),
          } : timing
          add(withOutputLocations(deriveOutputStatus({ identity: { kind: "timestamps", id: source.id, language, voiceSlot },
            signature,
            content: timing ? { words: timing.words, duration: timing.duration } : undefined, metadata,
            usable: usable && !!timing?.words.length && (!timing.audioHash || timing.audioHash === prior?.audioHash),
            excluded: speechExcluded, upstream: [audioStatus],
          }), source))
        }
      }
    }
  }
  // Fixed consumer relationships, not persisted stale flags. Resolve after all
  // neighbors exist so reading order cannot hide a later input's warning.
  for (const kind of ["preparation", "audio", "timestamps"] as const) for (const status of statuses) {
    if (status.identity.kind !== kind || status.excluded) continue
    const keys = kind === "timestamps" ? [outputIdentityKey({ ...status.identity, kind: "audio" })] : dependencies.get(outputIdentityKey(status.identity)) ?? []
    for (const key of keys) {
      const upstream = byKey.get(key)
      if (!upstream || upstream.excluded || upstream.current && !upstream.warnings.length) continue
      if (!upstream.current) status.current = false
      if (!status.warnings.some((warning) => warning.source && outputIdentityKey(warning.source) === key)) status.warnings.push({ reason: "upstream", source: upstream.identity })
    }
  }
  return selected(statuses)
}

export function timestampInputSignature(audioHash: string | null, language: string, text: string): string {
  return inputSignature({ audioHash, language: getBaseLanguage(language), prompt: text, model: "whisper-1" })
}
