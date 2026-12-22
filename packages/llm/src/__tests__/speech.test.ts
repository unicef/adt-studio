import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  createAzureTTSSynthesizer,
  createElevenLabsTTSSynthesizer,
  createGeminiTTSSynthesizer,
  createTTSSynthesizer,
  buildGeminiSpeechPrompt,
  classifyGeminiNoAudio,
  GEMINI_PERMANENT_FINISH_REASONS,
  GeminiNoAudioError,
  transcribeWithWhisper,
} from "../speech.js"

describe("createAzureTTSSynthesizer", () => {
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
    vi.spyOn(console, "log").mockImplementation(() => {})
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("escapes XML metacharacters in the voice name and the text", async () => {
    fetchMock.mockResolvedValue(new Response(new Uint8Array([1, 2]), { status: 200 }))

    const synth = createAzureTTSSynthesizer({
      subscriptionKey: "az-test",
      region: "brazilsouth",
    })
    await synth.synthesize({
      model: "azure-tts",
      voice: "pt-BR-<Francisca>&'Neural'",
      input: "Tom & Jerry <3",
      responseFormat: "mp3",
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe("https://brazilsouth.tts.speech.microsoft.com/cognitiveservices/v1")
    expect(String(init?.body)).toBe(
      "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'>" +
        "<voice name='pt-BR-&lt;Francisca&gt;&amp;&apos;Neural&apos;'>" +
        "Tom &amp; Jerry &lt;3</voice></speak>"
    )
  })

  it("does not log the text content of the request", async () => {
    fetchMock.mockResolvedValue(new Response(new Uint8Array([1, 2]), { status: 200 }))
    const logSpy = vi.mocked(console.log)

    const synth = createAzureTTSSynthesizer({
      subscriptionKey: "az-test",
      region: "brazilsouth",
    })
    await synth.synthesize({
      model: "azure-tts",
      voice: "pt-BR-FranciscaNeural",
      input: "a very private sentence",
      responseFormat: "mp3",
    })

    const logged = logSpy.mock.calls.map((call) => call.join(" ")).join("\n")
    expect(logged).toContain("[azure-tts] POST")
    expect(logged).not.toContain("a very private sentence")
  })
})

describe("createTTSSynthesizer", () => {
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("posts to the default OpenAI endpoint", async () => {
    fetchMock.mockResolvedValue(new Response(new Uint8Array([1]), { status: 200 }))

    await createTTSSynthesizer("sk-test").synthesize({
      model: "gpt-4o-mini-tts",
      voice: "alloy",
      input: "Hello",
      responseFormat: "mp3",
    })

    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://api.openai.com/v1/audio/speech")
  })

  it("honors a custom base URL, trimming a trailing slash", async () => {
    fetchMock.mockResolvedValue(new Response(new Uint8Array([1]), { status: 200 }))

    await createTTSSynthesizer("sk-test", "https://proxy.example.com/v1/").synthesize({
      model: "gpt-4o-mini-tts",
      voice: "alloy",
      input: "Hello",
      responseFormat: "mp3",
    })

    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://proxy.example.com/v1/audio/speech")
  })

  const request = { model: "gpt-4o-mini-tts", voice: "alloy", input: "Hello", responseFormat: "mp3" }
  const hangUntilAborted = (_url: unknown, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("This operation was aborted", "AbortError")))
    })

  it("keeps 'fetch failed' first and appends the network cause", async () => {
    const cause = Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" })
    fetchMock.mockRejectedValue(Object.assign(new TypeError("fetch failed"), { cause }))

    await expect(createTTSSynthesizer("sk-test").synthesize(request)).rejects.toThrow(
      "fetch failed (UND_ERR_SOCKET: other side closed)",
    )
  })

  it("times out a request that gets no response, instead of holding its slot", async () => {
    fetchMock.mockImplementation(hangUntilAborted)

    await expect(
      createTTSSynthesizer("sk-test", undefined, { responseTimeoutMs: 20 }).synthesize(request),
    ).rejects.toThrow(/^TTS request timed out: no response within/)
  })

  it("reports a run cancel as the cancel, not as a retryable timeout", async () => {
    fetchMock.mockImplementation(hangUntilAborted)
    const run = new AbortController()

    const pending = createTTSSynthesizer("sk-test", undefined, { responseTimeoutMs: 5_000 })
      .synthesize({ ...request, signal: run.signal })
    run.abort()

    await expect(pending).rejects.not.toThrow(/timed out/)
  })

  it("never times out the audio stream once the response has started", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(stream) {
        setTimeout(() => {
          stream.enqueue(new Uint8Array([1, 2, 3]))
          stream.close()
        }, 60)
      },
    })
    fetchMock.mockResolvedValue(new Response(body, { status: 200 }))

    const audio = await createTTSSynthesizer("sk-test", undefined, { responseTimeoutMs: 20 }).synthesize(request)

    expect(Array.from(audio)).toEqual([1, 2, 3])
  })
})

describe("createGeminiTTSSynthesizer", () => {
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("calls Gemini generateContent and wraps PCM output as wav", async () => {
    const pcmBytes = new Uint8Array([1, 2, 3, 4])
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    inlineData: {
                      data: Buffer.from(pcmBytes).toString("base64"),
                    },
                  },
                ],
              },
            },
          ],
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }
      )
    )

    const synth = createGeminiTTSSynthesizer({ apiKey: "gm-test" })
    const result = await synth.synthesize({
      model: "gemini-2.5-pro-preview-tts",
      voice: "Kore",
      input: "Hello world",
      responseFormat: "wav",
    })

    expect(Buffer.from(result.subarray(0, 4)).toString("ascii")).toBe("RIFF")
    expect(result.byteLength).toBe(44 + pcmBytes.byteLength)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro-preview-tts:generateContent"
    )
    expect(init?.headers).toMatchObject({
      "Content-Type": "application/json",
      "x-goog-api-key": "gm-test",
    })
    const sentBody = JSON.parse(String(init?.body))
    expect(sentBody).toMatchObject({
      contents: [{ parts: [{ text: "Hello world" }] }],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: "Kore",
            },
          },
        },
      },
    })
    // Sampling is opt-in: with no temperature/seed provided, neither is sent
    // so Gemini uses its own defaults.
    expect(sentBody.generationConfig).not.toHaveProperty("temperature")
    expect(sentBody.generationConfig).not.toHaveProperty("seed")
  })

  it("lets caller override temperature and seed (per-book SpeechConfig)", async () => {
    const pcmBytes = new Uint8Array([1, 2, 3, 4])
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            { content: { parts: [{ inlineData: { data: Buffer.from(pcmBytes).toString("base64") } }] } },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    )

    const synth = createGeminiTTSSynthesizer({ apiKey: "gm-test" })
    await synth.synthesize({
      model: "gemini-2.5-pro-preview-tts",
      voice: "Kore",
      input: "Hello world",
      responseFormat: "wav",
      temperature: 0.15,
      seed: 7,
    })

    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))
    expect(body.generationConfig.temperature).toBe(0.15)
    expect(body.generationConfig.seed).toBe(7)
  })

  it("finds Gemini audio when a text part appears before the audio part", async () => {
    const pcmBytes = new Uint8Array([5, 6, 7, 8])
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  { text: "Audio generated successfully." },
                  {
                    inlineData: {
                      mimeType: "audio/L16;rate=24000",
                      data: Buffer.from(pcmBytes).toString("base64"),
                    },
                  },
                ],
              },
            },
          ],
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }
      )
    )

    const synth = createGeminiTTSSynthesizer({ apiKey: "gm-test" })
    const result = await synth.synthesize({
      model: "gemini-2.5-pro-preview-tts",
      voice: "Kore",
      input: "Hello again",
      responseFormat: "wav",
    })

    expect(Buffer.from(result.subarray(0, 4)).toString("ascii")).toBe("RIFF")
    expect(result.byteLength).toBe(44 + pcmBytes.byteLength)
  })

  it("retries very short Gemini text with terminal punctuation when the first response has no audio", async () => {
    const pcmBytes = new Uint8Array([9, 10, 11, 12])
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    { text: "No audio returned for this request." },
                  ],
                },
              },
            ],
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: "audio/L16;rate=24000",
                        data: Buffer.from(pcmBytes).toString("base64"),
                      },
                    },
                  ],
                },
              },
            ],
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }
        )
      )

    const synth = createGeminiTTSSynthesizer({ apiKey: "gm-test" })
    const result = await synth.synthesize({
      model: "gemini-2.5-pro-preview-tts",
      voice: "Kore",
      input: "یونیسف",
      responseFormat: "wav",
    })

    expect(Buffer.from(result.subarray(0, 4)).toString("ascii")).toBe("RIFF")
    expect(result.byteLength).toBe(44 + pcmBytes.byteLength)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toMatchObject({
      contents: [{ parts: [{ text: "یونیسف۔" }] }],
    })
  })

  it("AC-10: short text repair counts as one attempt", async () => {
    // An unknown no-audio answer (OTHER outside the known-risk configuration)
    // may be repaired, and the repair is a counted request of the same budget.
    fetchMock.mockImplementation(async () =>
      new Response(JSON.stringify({ candidates: [{ finishReason: "OTHER" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    )
    const beforeRequest = vi.fn()

    const error = await createGeminiTTSSynthesizer({ apiKey: "gm-test" })
      .synthesize({
        model: "gemini-2.5-flash-preview-tts",
        voice: "Puck",
        input: "Hola",
        responseFormat: "wav",
        temperature: 0.45,
        beforeRequest,
      })
      .then(() => null, (err: unknown) => err)

    expect(error).toBeInstanceOf(GeminiNoAudioError)
    expect((error as GeminiNoAudioError).failureClass).toBe("unknown")
    expect((error as Error).message).not.toMatch(/temperature/)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(beforeRequest).toHaveBeenCalledTimes(2)
    expect((error as GeminiNoAudioError).requestCount).toBe(2)
  })

  it("AC-10: the short text repair is not sent when the budget has one request left", async () => {
    fetchMock.mockImplementation(async () =>
      new Response(JSON.stringify({ candidates: [{ finishReason: "STOP" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    )

    const error = await createGeminiTTSSynthesizer({ apiKey: "gm-test" })
      .synthesize({
        model: "gemini-2.5-flash-preview-tts",
        voice: "Puck",
        input: "Hola",
        responseFormat: "wav",
        maxRequests: 1,
      })
      .then(() => null, (err: unknown) => err)

    expect((error as GeminiNoAudioError).failureClass).toBe("unknown")
    expect((error as GeminiNoAudioError).requestCount).toBe(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("AC-10: no punctuation repair after a qualifying failure", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ candidates: [{ finishReason: "OTHER" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    )

    const error = await createGeminiTTSSynthesizer({ apiKey: "gm-test" })
      .synthesize({
        model: "gemini-2.5-flash-preview-tts",
        voice: "Puck",
        input: "Hola",
        responseFormat: "wav",
        temperature: 0,
      })
      .then(() => null, (err: unknown) => err)

    expect((error as GeminiNoAudioError).failureClass).toBe("qualifying")
    expect((error as Error).message).toMatch(
      /temperature 0 is at or below 0\.4, .* Raise speech\.temperature to 0\.5 or above/
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("AC-10: no punctuation repair after a content-specific failure", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ promptFeedback: { blockReason: "SAFETY" } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    )

    const error = await createGeminiTTSSynthesizer({ apiKey: "gm-test" })
      .synthesize({
        model: "gemini-2.5-flash-preview-tts",
        voice: "Puck",
        input: "Hola",
        responseFormat: "wav",
        temperature: 0,
      })
      .then(() => null, (err: unknown) => err)

    expect((error as GeminiNoAudioError).failureClass).toBe("content-specific")
    // The refusal is about this text; the temperature advice would mislead.
    expect((error as Error).message).not.toMatch(/Raise speech\.temperature/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("AC-10: a qualifying answer to the repair request ends the round with its class", async () => {
    // First answer unknown (no reason), the repair's answer is OTHER in the
    // known-risk configuration: the error carries the class of the last answer.
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ candidates: [{}] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ candidates: [{ finishReason: "OTHER" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      )

    const error = await createGeminiTTSSynthesizer({ apiKey: "gm-test" })
      .synthesize({
        model: "gemini-2.5-flash-preview-tts",
        voice: "Puck",
        input: "Hola",
        responseFormat: "wav",
        temperature: 0.4,
      })
      .then(() => null, (err: unknown) => err)

    expect((error as GeminiNoAudioError).failureClass).toBe("qualifying")
    expect((error as GeminiNoAudioError).requestCount).toBe(2)
  })

  it("AC-3: saves audio returned at 0.4", async () => {
    const pcmBytes = new Uint8Array([1, 2, 3, 4])
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [{ finishReason: "STOP", content: { parts: [{ inlineData: { mimeType: "audio/L16;rate=24000", data: Buffer.from(pcmBytes).toString("base64") } }] } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    )

    const result = await createGeminiTTSSynthesizer({ apiKey: "gm-test" }).synthesize({
      model: "gemini-2.5-flash-preview-tts",
      voice: "Puck",
      input: "Hola mundo entero",
      responseFormat: "wav",
      temperature: 0.4,
    })

    expect(result.byteLength).toBe(44 + pcmBytes.byteLength)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("rejects non-wav Gemini output requests", async () => {
    const synth = createGeminiTTSSynthesizer({ apiKey: "gm-test" })

    await expect(
      synth.synthesize({
        model: "gemini-2.5-pro-preview-tts",
        voice: "Kore",
        input: "Hello world",
        responseFormat: "mp3",
      })
    ).rejects.toThrow(/only supports wav output/i)

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("surfaces a useful summary when Gemini returns text but no audio", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: "The selected voice is unavailable for this request.",
                  },
                ],
              },
            },
          ],
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }
      )
    )

    const synth = createGeminiTTSSynthesizer({ apiKey: "gm-test" })

    await expect(
      synth.synthesize({
        model: "gemini-2.5-pro-preview-tts",
        voice: "Kore",
        input: "Hello world",
        responseFormat: "wav",
      })
    ).rejects.toThrow(
      /response did not include audio data\. Response summary: text="The selected voice is unavailable for this request\."/
    )
  })

  // The exact payload Gemini returns when TTS is called below its usable
  // temperature floor — see the upstream report at
  // https://discuss.ai.google.dev/t/gemini-2-5-tts-model-not-working-at-low-temperatures/137850
  // (fails at <= 0.4, works from 0.5): a lone candidate carrying only
  // `finishReason: "OTHER"`, with no `content` and no audio.
  it("AC-1: reports finishReason when Gemini returns a candidate with no content", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ candidates: [{ finishReason: "OTHER", index: 0 }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    )

    const synth = createGeminiTTSSynthesizer({ apiKey: "gm-test" })

    await expect(
      synth.synthesize({
        model: "gemini-2.5-flash-preview-tts",
        voice: "Puck",
        input: "Hola mundo entero",
        responseFormat: "wav",
        temperature: 0,
      })
    ).rejects.toThrow(/did not include audio data\. Response summary: finishReason=OTHER/)
  })

  it("AC-1: reports promptFeedback.blockReason when Gemini returns no candidates", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          promptFeedback: {
            blockReason: "OTHER",
            blockReasonMessage: "Blocked for an unspecified reason.",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    )

    const synth = createGeminiTTSSynthesizer({ apiKey: "gm-test" })

    await expect(
      synth.synthesize({
        model: "gemini-2.5-flash-preview-tts",
        voice: "Puck",
        input: "Hola mundo entero",
        responseFormat: "wav",
      })
    ).rejects.toThrow(
      /blockReason=OTHER; blockReasonMessage="Blocked for an unspecified reason\."/
    )
  })

  it("AC-1: reports safety ratings when a candidate is blocked", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: "SAFETY",
              content: { parts: [] },
              safetyRatings: [
                { category: "HARM_CATEGORY_DANGEROUS_CONTENT", probability: "HIGH", blocked: true },
              ],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    )

    const synth = createGeminiTTSSynthesizer({ apiKey: "gm-test" })

    await expect(
      synth.synthesize({
        model: "gemini-2.5-flash-preview-tts",
        voice: "Puck",
        input: "Hola mundo entero",
        responseFormat: "wav",
      })
    ).rejects.toThrow(/finishReason=SAFETY.*HARM_CATEGORY_DANGEROUS_CONTENT:HIGH\(blocked\)/s)
  })

  it("AC-1: reports an empty candidate list rather than a bare message", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({}), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    )

    const synth = createGeminiTTSSynthesizer({ apiKey: "gm-test" })

    await expect(
      synth.synthesize({
        model: "gemini-2.5-flash-preview-tts",
        voice: "Puck",
        input: "Hola mundo entero",
        responseFormat: "wav",
      })
    ).rejects.toThrow(/did not include audio data\. Response summary: candidates=0/)
  })

  it("AC-2: names the known-risk temperature range when no audio comes back inside it", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ candidates: [{ finishReason: "OTHER", index: 0 }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    )

    const synth = createGeminiTTSSynthesizer({ apiKey: "gm-test" })

    await expect(
      synth.synthesize({
        model: "gemini-2.5-flash-preview-tts",
        voice: "Puck",
        input: "Hola mundo entero",
        responseFormat: "wav",
        temperature: 0,
      })
    ).rejects.toThrow(/temperature 0 is at or below 0\.4/i)
  })

  it("AC-1: classifies a no-audio response as a GeminiNoAudioError", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ candidates: [{ finishReason: "SAFETY", content: { parts: [] } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    )

    const synth = createGeminiTTSSynthesizer({ apiKey: "gm-test" })

    const error = await synth
      .synthesize({
        model: "gemini-2.5-flash-preview-tts",
        voice: "Puck",
        input: "Hola mundo entero",
        responseFormat: "wav",
      })
      .then(
        () => null,
        (err: unknown) => err
      )

    expect(error).toBeInstanceOf(GeminiNoAudioError)
    expect((error as GeminiNoAudioError).failureClass).toBe("content-specific")
    expect((error as GeminiNoAudioError).finishReasons).toEqual(["SAFETY"])
  })

  it("AC-1: reports Gemini no-audio context safely", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ candidates: [{ finishReason: "OTHER" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    )

    const error = (await createGeminiTTSSynthesizer({ apiKey: "gm-secret-key" })
      .synthesize({
        model: "gemini-2.5-flash-preview-tts",
        voice: "Puck",
        input: "Una frase completa que no debe aparecer entera en el error.",
        instructions: "Notas privadas de pronunciacion",
        responseFormat: "wav",
        temperature: 0,
      })
      .then(() => null, (err: unknown) => err)) as GeminiNoAudioError

    expect(error.message).toContain("finishReason=OTHER")
    expect(error.message).not.toContain("gm-secret-key")
    expect(error.message).not.toContain("Una frase completa")
    expect(error.message).not.toContain("Notas privadas")
  })

  it("embeds instructions as a Director's Chair prompt when provided", async () => {
    const pcmBytes = new Uint8Array([1, 2, 3, 4])
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    inlineData: {
                      data: Buffer.from(pcmBytes).toString("base64"),
                    },
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    )

    const synth = createGeminiTTSSynthesizer({ apiKey: "gm-test" })
    await synth.synthesize({
      model: "gemini-3.1-flash-tts-preview",
      voice: "Kore",
      input: "Përshëndetje!",
      responseFormat: "wav",
      instructions: "Speak with a Pristina, Kosovo accent.",
    })

    const sentText = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))
      .contents[0].parts[0].text as string
    // A prompt whose first line is a heading of performance notes, with nothing
    // asking for speech at all, is what Google's own prompting guide warns gets
    // classifier-rejected or read aloud as instructions. Some books prepend
    // hundreds of characters of pronunciation rules here (issue #846's book
    // prepends 824), so the notes dominate the prompt and the ask disappears.
    // State the ask first; instructions above the delimiter, transcript below.
    expect(sentText).toBe(
      "Read the text under #### TRANSCRIPT aloud. Do not read the notes above it, and do not change the words.\n\n" +
        "### PERFORMANCE\nSpeak with a Pristina, Kosovo accent.\n\n#### TRANSCRIPT\nPërshëndetje!"
    )
    // The model must never receive a systemInstruction (rejected by the TTS models).
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).not.toHaveProperty(
      "systemInstruction"
    )
  })

  it("sends the bare transcript when instructions are empty or absent", async () => {
    const pcmBytes = new Uint8Array([1, 2, 3, 4])
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            { content: { parts: [{ inlineData: { data: Buffer.from(pcmBytes).toString("base64") } } ] } },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    )

    const synth = createGeminiTTSSynthesizer({ apiKey: "gm-test" })
    await synth.synthesize({
      model: "gemini-3.1-flash-tts-preview",
      voice: "Kore",
      input: "Hello world",
      responseFormat: "wav",
      instructions: "   ",
    })

    expect(
      JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)).contents[0].parts[0].text
    ).toBe("Hello world")
  })

  it("re-wraps the short-text punctuation retry with instructions", async () => {
    const pcmBytes = new Uint8Array([9, 10, 11, 12])
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: "No audio returned." }] } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ inlineData: { data: Buffer.from(pcmBytes).toString("base64") } } ] } },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )

    const synth = createGeminiTTSSynthesizer({ apiKey: "gm-test" })
    await synth.synthesize({
      model: "gemini-3.1-flash-tts-preview",
      voice: "Kore",
      input: "Po",
      responseFormat: "wav",
      instructions: "Kosovo accent.",
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    // Retry appends terminal punctuation to the transcript, still inside the wrapper.
    expect(
      JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)).contents[0].parts[0].text
    ).toBe(
      "Read the text under #### TRANSCRIPT aloud. Do not read the notes above it, and do not change the words.\n\n" +
        "### PERFORMANCE\nKosovo accent.\n\n#### TRANSCRIPT\nPo."
    )
  })
})

describe("classifyGeminiNoAudio", () => {
  const other = { finishReason: "OTHER" }

  it("keeps the permanent finish reasons as one closed list", () => {
    expect([...GEMINI_PERMANENT_FINISH_REASONS].sort()).toEqual(
      ["BLOCKLIST", "LANGUAGE", "PROHIBITED_CONTENT", "RECITATION", "SAFETY", "SPII"]
    )
  })

  it("AC-2: OTHER in the known-risk configuration qualifies", () => {
    expect(classifyGeminiNoAudio({ candidates: [other] }, true).failureClass).toBe("qualifying")
  })

  it("AC-3: OTHER outside the known-risk configuration is unknown", () => {
    expect(classifyGeminiNoAudio({ candidates: [other] }, false).failureClass).toBe("unknown")
  })

  it("AC-3: a block reason outranks OTHER", () => {
    const result = classifyGeminiNoAudio(
      { promptFeedback: { blockReason: "SAFETY" }, candidates: [other] },
      true
    )
    expect(result.failureClass).toBe("content-specific")
    expect(result.blockReason).toBe("SAFETY")
  })

  it("AC-3: an unfamiliar block reason is still a block, and an unspecified one is not", () => {
    expect(
      classifyGeminiNoAudio({ promptFeedback: { blockReason: "SOMETHING_NEW" } }, true).failureClass
    ).toBe("content-specific")
    expect(
      classifyGeminiNoAudio(
        { promptFeedback: { blockReason: "BLOCK_REASON_UNSPECIFIED" }, candidates: [other] },
        true
      ).failureClass
    ).toBe("qualifying")
  })

  it("AC-3: every recognized permanent finish reason is content-specific", () => {
    for (const finishReason of GEMINI_PERMANENT_FINISH_REASONS) {
      expect(classifyGeminiNoAudio({ candidates: [{ finishReason }] }, true).failureClass).toBe(
        "content-specific"
      )
    }
  })

  it("AC-3: a response with no reason does not stop the run", () => {
    expect(classifyGeminiNoAudio({}, true).failureClass).toBe("unknown")
    expect(classifyGeminiNoAudio({ candidates: [] }, true).failureClass).toBe("unknown")
    expect(classifyGeminiNoAudio({ candidates: [{}] }, true).failureClass).toBe("unknown")
  })

  it("AC-3: an unfamiliar finish reason is unknown, not a refusal", () => {
    for (const finishReason of ["IMAGE_SAFETY", "FINISH_REASON_UNSPECIFIED", "MAX_TOKENS", "A_REASON_ADDED_LATER"]) {
      expect(classifyGeminiNoAudio({ candidates: [{ finishReason }] }, true).failureClass).toBe("unknown")
    }
  })

  it("AC-3: STOP without audio is unknown", () => {
    expect(classifyGeminiNoAudio({ candidates: [{ finishReason: "STOP" }] }, true).failureClass).toBe("unknown")
  })

  it("AC-3: text returned instead of audio is unknown", () => {
    expect(
      classifyGeminiNoAudio(
        { candidates: [{ finishReason: "STOP", content: { parts: [{ text: "I cannot do that." }] } }] },
        true
      ).failureClass
    ).toBe("unknown")
  })

  it("AC-3: mixed candidates follow the row order", () => {
    // A recognized permanent reason wins over OTHER, in either order.
    expect(
      classifyGeminiNoAudio({ candidates: [other, { finishReason: "RECITATION" }] }, true).failureClass
    ).toBe("content-specific")
    expect(
      classifyGeminiNoAudio({ candidates: [{ finishReason: "SPII" }, other] }, true).failureClass
    ).toBe("content-specific")
    // OTHER wins over STOP and over an unfamiliar reason, in either order.
    expect(
      classifyGeminiNoAudio({ candidates: [{ finishReason: "STOP" }, other] }, true).failureClass
    ).toBe("qualifying")
    expect(
      classifyGeminiNoAudio({ candidates: [other, { finishReason: "A_REASON_ADDED_LATER" }] }, true).failureClass
    ).toBe("qualifying")
    // Without the known-risk configuration the same answers are unknown.
    expect(
      classifyGeminiNoAudio({ candidates: [{ finishReason: "STOP" }, other] }, false).failureClass
    ).toBe("unknown")
  })

  it("reports every candidate's finish reason", () => {
    expect(
      classifyGeminiNoAudio({ candidates: [other, { finishReason: "STOP" }, {}] }, true).finishReasons
    ).toEqual(["OTHER", "STOP"])
  })
})

describe("buildGeminiSpeechPrompt", () => {
  it("AC-12: opens an instructed prompt with the preamble", () => {
    const prompt = buildGeminiSpeechPrompt("Hola mundo", "Voz calma")
    expect(prompt.startsWith("Read the text under #### TRANSCRIPT aloud.")).toBe(true)
    expect(prompt).toContain("### PERFORMANCE\nVoz calma")
    expect(prompt.endsWith("#### TRANSCRIPT\nHola mundo")).toBe(true)
  })

  it("AC-12: a prompt without instructions stays the bare transcript", () => {
    expect(buildGeminiSpeechPrompt("Hola mundo")).toBe("Hola mundo")
    expect(buildGeminiSpeechPrompt("Hola mundo", "   ")).toBe("Hola mundo")
  })
})

describe("createElevenLabsTTSSynthesizer", () => {
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("calls the ElevenLabs text-to-speech endpoint and returns raw bytes for mp3", async () => {
    const mp3Bytes = new Uint8Array([1, 2, 3, 4])
    fetchMock.mockResolvedValue(
      new Response(mp3Bytes, {
        status: 200,
        headers: { "Content-Type": "audio/mpeg" },
      })
    )

    const synth = createElevenLabsTTSSynthesizer({ apiKey: "el-test" })
    const result = await synth.synthesize({
      model: "eleven_multilingual_v2",
      voice: "21m00Tcm4TlvDq8ikWAM",
      input: "Hello world",
      responseFormat: "mp3",
    })

    expect(Array.from(result)).toEqual(Array.from(mp3Bytes))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(
      "https://api.elevenlabs.io/v1/text-to-speech/21m00Tcm4TlvDq8ikWAM?output_format=mp3_44100_128"
    )
    expect(init?.headers).toMatchObject({
      "xi-api-key": "el-test",
      "Content-Type": "application/json",
    })
    expect(JSON.parse(String(init?.body))).toMatchObject({
      text: "Hello world",
      model_id: "eleven_multilingual_v2",
    })
  })

  it("sends previous_text, next_text, and apply_text_normalization when provided", async () => {
    const mp3Bytes = new Uint8Array([1, 2, 3, 4])
    fetchMock.mockResolvedValue(
      new Response(mp3Bytes, {
        status: 200,
        headers: { "Content-Type": "audio/mpeg" },
      })
    )

    const synth = createElevenLabsTTSSynthesizer({ apiKey: "el-test" })
    await synth.synthesize({
      model: "eleven_multilingual_v2",
      voice: "21m00Tcm4TlvDq8ikWAM",
      input: "Hello world",
      responseFormat: "mp3",
      elevenLabsPreviousText: "Previous sentence.",
      elevenLabsNextText: "Next sentence.",
      elevenLabsApplyTextNormalization: "on",
    })

    const [, init] = fetchMock.mock.calls[0]
    expect(JSON.parse(String(init?.body))).toMatchObject({
      text: "Hello world",
      previous_text: "Previous sentence.",
      next_text: "Next sentence.",
      apply_text_normalization: "on",
    })
  })

  it("omits previous_text, next_text, and apply_text_normalization when not provided", async () => {
    const mp3Bytes = new Uint8Array([1, 2, 3, 4])
    fetchMock.mockResolvedValue(
      new Response(mp3Bytes, {
        status: 200,
        headers: { "Content-Type": "audio/mpeg" },
      })
    )

    const synth = createElevenLabsTTSSynthesizer({ apiKey: "el-test" })
    await synth.synthesize({
      model: "eleven_multilingual_v2",
      voice: "21m00Tcm4TlvDq8ikWAM",
      input: "Hello world",
      responseFormat: "mp3",
    })

    const [, init] = fetchMock.mock.calls[0]
    const body = JSON.parse(String(init?.body))
    expect(body.previous_text).toBeUndefined()
    expect(body.next_text).toBeUndefined()
    expect(body.apply_text_normalization).toBeUndefined()
  })

  it("requests raw PCM and wraps it as wav when responseFormat is wav", async () => {
    const pcmBytes = new Uint8Array([5, 6, 7, 8])
    fetchMock.mockResolvedValue(
      new Response(pcmBytes, { status: 200, headers: { "Content-Type": "application/octet-stream" } })
    )

    const synth = createElevenLabsTTSSynthesizer({ apiKey: "el-test" })
    const result = await synth.synthesize({
      model: "eleven_multilingual_v2",
      voice: "21m00Tcm4TlvDq8ikWAM",
      input: "Hello world",
      responseFormat: "wav",
    })

    expect(Buffer.from(result.subarray(0, 4)).toString("ascii")).toBe("RIFF")
    expect(result.byteLength).toBe(44 + pcmBytes.byteLength)
    const [url] = fetchMock.mock.calls[0]
    expect(url).toBe(
      "https://api.elevenlabs.io/v1/text-to-speech/21m00Tcm4TlvDq8ikWAM?output_format=pcm_24000"
    )
  })

  it("maps opus responseFormat to the ElevenLabs opus output format", async () => {
    fetchMock.mockResolvedValue(
      new Response(new Uint8Array([1]), { status: 200 })
    )

    const synth = createElevenLabsTTSSynthesizer({ apiKey: "el-test" })
    await synth.synthesize({
      model: "eleven_multilingual_v2",
      voice: "21m00Tcm4TlvDq8ikWAM",
      input: "Hello world",
      responseFormat: "opus",
    })

    const [url] = fetchMock.mock.calls[0]
    expect(url).toContain("output_format=opus_48000_128")
  })

  it("throws when no API key is available", async () => {
    const originalEnv = process.env.ELEVENLABS_API_KEY
    delete process.env.ELEVENLABS_API_KEY

    const synth = createElevenLabsTTSSynthesizer()

    await expect(
      synth.synthesize({
        model: "eleven_multilingual_v2",
        voice: "21m00Tcm4TlvDq8ikWAM",
        input: "Hello world",
        responseFormat: "mp3",
      })
    ).rejects.toThrow(/ELEVENLABS_API_KEY is required/)
    expect(fetchMock).not.toHaveBeenCalled()

    if (originalEnv !== undefined) process.env.ELEVENLABS_API_KEY = originalEnv
  })

  it("surfaces the ElevenLabs error message on a failed request", async () => {
    fetchMock.mockResolvedValue(
      new Response("invalid_api_key", { status: 401, statusText: "Unauthorized" })
    )

    const synth = createElevenLabsTTSSynthesizer({ apiKey: "el-bad" })

    await expect(
      synth.synthesize({
        model: "eleven_multilingual_v2",
        voice: "21m00Tcm4TlvDq8ikWAM",
        input: "Hello world",
        responseFormat: "mp3",
      })
    ).rejects.toThrow(/ElevenLabs TTS request failed \(401\)/)
  })

  // Omitting `voice_settings` hands control to the voice's stored dashboard
  // settings, which is what let community voices inject filler sounds ("ehm").
  // The block must be present on every request.
  it("always sends voice_settings with the narration defaults", async () => {
    fetchMock.mockResolvedValue(new Response(new Uint8Array([1]), { status: 200 }))

    const synth = createElevenLabsTTSSynthesizer({ apiKey: "el-test" })
    await synth.synthesize({
      model: "eleven_multilingual_v2",
      voice: "21m00Tcm4TlvDq8ikWAM",
      input: "Hello world",
      responseFormat: "mp3",
    })

    const [, init] = fetchMock.mock.calls[0]
    expect(JSON.parse(String(init?.body)).voice_settings).toEqual({
      stability: 0.7,
      similarity_boost: 0.5,
      style: 0,
      use_speaker_boost: true,
    })
  })

  it("lets explicit voice_settings overrides win over the defaults", async () => {
    fetchMock.mockResolvedValue(new Response(new Uint8Array([1]), { status: 200 }))

    const synth = createElevenLabsTTSSynthesizer({ apiKey: "el-test" })
    await synth.synthesize({
      model: "eleven_multilingual_v2",
      voice: "21m00Tcm4TlvDq8ikWAM",
      input: "Hello world",
      responseFormat: "mp3",
      elevenLabsStability: 0.2,
      elevenLabsSimilarityBoost: 0.9,
      elevenLabsStyle: 0.4,
      elevenLabsUseSpeakerBoost: false,
      elevenLabsSpeed: 0.9,
    })

    const [, init] = fetchMock.mock.calls[0]
    expect(JSON.parse(String(init?.body)).voice_settings).toEqual({
      stability: 0.2,
      similarity_boost: 0.9,
      style: 0.4,
      use_speaker_boost: false,
      speed: 0.9,
    })
  })

  // `speed` has no default so an unset value leaves ElevenLabs' own pacing
  // alone rather than pinning it to 1.0.
  it("omits speed from voice_settings when it is not set", async () => {
    fetchMock.mockResolvedValue(new Response(new Uint8Array([1]), { status: 200 }))

    const synth = createElevenLabsTTSSynthesizer({ apiKey: "el-test" })
    await synth.synthesize({
      model: "eleven_multilingual_v2",
      voice: "21m00Tcm4TlvDq8ikWAM",
      input: "Hello world",
      responseFormat: "mp3",
      elevenLabsStability: 0.8,
    })

    const [, init] = fetchMock.mock.calls[0]
    const settings = JSON.parse(String(init?.body)).voice_settings
    expect(settings.stability).toBe(0.8)
    expect(settings.speed).toBeUndefined()
  })

  // Falling back to mp3 for an unsupported format would write mp3 bytes into a
  // file whose extension came from the same `format` value (e.g. `.ogg`).
  it("throws instead of silently falling back to mp3 for an unsupported format", async () => {
    const synth = createElevenLabsTTSSynthesizer({ apiKey: "el-test" })

    await expect(
      synth.synthesize({
        model: "eleven_multilingual_v2",
        voice: "21m00Tcm4TlvDq8ikWAM",
        input: "Hello world",
        responseFormat: "ogg",
      })
    ).rejects.toThrow(/does not support the "ogg" audio format/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("still accepts mp3 after the unsupported-format guard", async () => {
    fetchMock.mockResolvedValue(new Response(new Uint8Array([1]), { status: 200 }))

    const synth = createElevenLabsTTSSynthesizer({ apiKey: "el-test" }, { sampleRate: 22050 })
    await synth.synthesize({
      model: "eleven_multilingual_v2",
      voice: "21m00Tcm4TlvDq8ikWAM",
      input: "Hello world",
      responseFormat: "mp3",
    })

    const [url] = fetchMock.mock.calls[0]
    expect(url).toContain("output_format=mp3_22050_32")
  })

  it("explains the Enterprise requirement when v2.5 rejects text normalization", async () => {
    fetchMock.mockResolvedValue(
      new Response("apply_text_normalization is not supported for this model", {
        status: 400,
        statusText: "Bad Request",
      })
    )

    const synth = createElevenLabsTTSSynthesizer({ apiKey: "el-test" })

    await expect(
      synth.synthesize({
        model: "eleven_flash_v2_5",
        voice: "21m00Tcm4TlvDq8ikWAM",
        input: "Hello world",
        responseFormat: "mp3",
        elevenLabsApplyTextNormalization: "on",
      })
    ).rejects.toThrow(/requires an ElevenLabs Enterprise plan/)
  })

  it("does not add the Enterprise hint for unrelated 400s", async () => {
    fetchMock.mockResolvedValue(
      new Response("voice_not_found", { status: 400, statusText: "Bad Request" })
    )

    const synth = createElevenLabsTTSSynthesizer({ apiKey: "el-test" })

    await expect(
      synth.synthesize({
        model: "eleven_multilingual_v2",
        voice: "missing-voice",
        input: "Hello world",
        responseFormat: "mp3",
      })
    ).rejects.toThrow(/^ElevenLabs TTS request failed \(400\): voice_not_found$/)
  })
})

describe("transcribeWithWhisper", () => {
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const transcriptionResponse = () =>
    new Response(
      JSON.stringify({
        text: "vera",
        duration: 0.9,
        words: [{ word: "vera", start: 0, end: 0.9 }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )

  it("retries without the language hint when the API rejects it with a 400", async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response("Invalid language 'sq'. Supported languages are: ...", {
          status: 400,
        }),
      )
      .mockResolvedValueOnce(transcriptionResponse())

    const result = await transcribeWithWhisper(
      Buffer.from([1, 2, 3, 4]),
      "pg016017_p007.mp3",
      "sk-test",
      "sq",
      "VERA",
    )

    expect(result.words).toEqual([{ word: "vera", start: 0, end: 0.9 }])
    expect(fetchMock).toHaveBeenCalledTimes(2)

    // First attempt carries the language hint; the retry drops it.
    const firstBody = fetchMock.mock.calls[0]?.[1]?.body as FormData
    const retryBody = fetchMock.mock.calls[1]?.[1]?.body as FormData
    expect(firstBody.get("language")).toBe("sq")
    expect(retryBody.has("language")).toBe(false)
    // The prompt is preserved across the retry.
    expect(retryBody.get("prompt")).toBe("VERA")
  })

  it("does not retry (and surfaces the error) on a non-language failure", async () => {
    fetchMock.mockResolvedValue(
      new Response("incorrect api key provided", { status: 401 }),
    )

    await expect(
      transcribeWithWhisper(Buffer.from([1]), "x.mp3", "sk-bad", "sq"),
    ).rejects.toThrow(/Whisper transcription failed \(401\)/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("succeeds on the first call without retrying when the language is accepted", async () => {
    fetchMock.mockResolvedValue(transcriptionResponse())

    const result = await transcribeWithWhisper(
      Buffer.from([1, 2]),
      "y.mp3",
      "sk-test",
      "en",
    )

    expect(result.duration).toBe(0.9)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
