import { describe, it, expect, vi } from "vitest"
import { GeminiNoAudioError } from "@adt/llm"
import {
  SpeechGateStoppedError,
  SpeechProbeGate,
  SpeechProbeGates,
  runSpeechWorkItem,
  type SpeechWorkItemOptions,
} from "../speech-round.js"
import type { SpeechProviderRequestControls } from "../speech.js"

const noAudio = (failureClass: "content-specific" | "qualifying" | "unknown", message = `no audio (${failureClass})`) =>
  new GeminiNoAudioError(message, { failureClass, finishReasons: [] })

const transient = () => new Error("Gemini TTS request failed (503): unavailable")

const never = { retry: false } as const
const always = { retry: true, delayMs: 0 } as const

/** One provider request: asks the gate, then answers. */
async function request<T>(controls: SpeechProviderRequestControls, answer: () => T | Promise<T>): Promise<T> {
  await controls.beforeProviderRequest?.()
  const value = await answer()
  controls.onProviderAudio?.()
  return value
}

function deferred<T = void>() {
  let resolve!: (value: T) => void
  let reject!: (err: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function round<T>(overrides: Partial<SpeechWorkItemOptions<T>> & Pick<SpeechWorkItemOptions<T>, "attempt">) {
  return runSpeechWorkItem<T>({
    maxRetries: 4,
    classify: () => always,
    sleep: async () => {},
    ...overrides,
  })
}

describe("SpeechProbeGates", () => {
  it("AC-9: gates only the known-risk Gemini configuration, one gate per model and sampling settings", () => {
    const gates = new SpeechProbeGates()
    const flash = { provider: "gemini", model: "gemini-2.5-flash-preview-tts" }

    expect(gates.for({ ...flash, temperature: 0.4 })).toBeDefined()
    expect(gates.for({ ...flash, temperature: 0.4 })).toBe(gates.for({ ...flash, temperature: 0.4 }))
    // An unset temperature, a usable one, and another provider have no gate.
    expect(gates.for({ ...flash })).toBeUndefined()
    expect(gates.for({ ...flash, temperature: 0.5 })).toBeUndefined()
    expect(gates.for({ provider: "openai", model: "gpt-4o-mini-tts", temperature: 0 })).toBeUndefined()
    // A different model, temperature or seed is a different configuration.
    const base = gates.for({ ...flash, temperature: 0.4 })
    expect(gates.for({ provider: "gemini", model: "gemini-2.5-pro-preview-tts", temperature: 0.4 })).not.toBe(base)
    expect(gates.for({ ...flash, temperature: 0 })).not.toBe(base)
    expect(gates.for({ ...flash, temperature: 0.4, seed: 7 })).not.toBe(base)
    expect(gates.all()).toHaveLength(4)
  })
})

describe("runSpeechWorkItem budget", () => {
  it("AC-10: 429 and 5xx stay within one budget", async () => {
    let sent = 0
    const result = await round({
      maxRetries: 2,
      attempt: (controls) => request(controls, () => { sent++; throw transient() }),
    })
    expect(result.status).toBe("failed")
    expect(result.requests).toBe(3)
    expect(sent).toBe(3)
  })

  it("AC-10: an unfamiliar finish reason is retried within the budget", async () => {
    let sent = 0
    const result = await round({
      maxRetries: 2,
      // An unknown no-audio answer is retried whatever `classify` says.
      classify: () => never,
      attempt: (controls) => request(controls, () => { sent++; throw noAudio("unknown") }),
    })
    expect(result.status).toBe("failed")
    expect(sent).toBe(3)
  })

  it("AC-10: a request made inside the provider adapter is counted in the same budget", async () => {
    const budgets: Array<number | undefined> = []
    let sent = 0
    const result = await round({
      maxRetries: 2,
      attempt: async (controls) => {
        budgets.push(controls.maxProviderRequests)
        // The adapter sends its request and, where the budget allows, a repair.
        for (let i = 0; i < Math.min(2, controls.maxProviderRequests ?? 2); i++) {
          await controls.beforeProviderRequest?.()
          sent++
        }
        throw noAudio("unknown")
      },
    })
    expect(result.status).toBe("failed")
    expect(sent).toBe(3)
    expect(result.requests).toBe(3)
    expect(budgets).toEqual([3, 1])
  })

  it("AC-10: a qualifying answer on a retry ends the round", async () => {
    const answers = [transient(), noAudio("qualifying"), transient()]
    let sent = 0
    const result = await round({
      attempt: (controls) => request(controls, () => { throw answers[sent++] }),
    })
    expect(result).toMatchObject({ status: "failed", requests: 2 })
    expect(sent).toBe(2)
  })

  it("AC-10: a content-specific answer is never retried", async () => {
    let sent = 0
    const result = await round({
      attempt: (controls) => request(controls, () => { sent++; throw noAudio("content-specific") }),
    })
    expect(result).toMatchObject({ status: "failed", requests: 1 })
    expect(sent).toBe(1)
  })

  it("AC-10: a failure that is not retryable fails at once", async () => {
    let sent = 0
    const result = await round({
      classify: () => never,
      attempt: (controls) => request(controls, () => { sent++; throw new Error("Gemini TTS request failed (401): bad key") }),
    })
    expect(result).toMatchObject({ status: "failed", requests: 1 })
    expect(sent).toBe(1)
  })

  it("AC-10: a retry that returns audio settles the round", async () => {
    let sent = 0
    const result = await round({
      attempt: (controls) => request(controls, () => {
        if (sent++ === 0) throw transient()
        return "audio"
      }),
    })
    expect(result).toEqual({ status: "done", value: "audio", requests: 2 })
  })

  it("AC-10: a cancelled wait sends no request", async () => {
    const controller = new AbortController()
    let sent = 0
    const attempt = round({
      signal: controller.signal,
      sleep: async () => { controller.abort(new Error("cancelled by the user")) },
      classify: () => ({ retry: true, delayMs: 50 }),
      attempt: (controls) => request(controls, () => { sent++; throw transient() }),
    })
    await expect(attempt).rejects.toThrow("cancelled by the user")
    expect(sent).toBe(1)
  })

  it("AC-10: a failure that sends no request is still bounded", async () => {
    let attempts = 0
    const result = await round({
      maxRetries: 2,
      attempt: async () => { attempts++; throw new Error("Whisper transcription failed (503)") },
    })
    expect(result).toMatchObject({ status: "failed", requests: 0 })
    expect(attempts).toBe(3)
  })
})

describe("runSpeechWorkItem with a probe gate", () => {
  it("AC-2: probes before concurrent low-temperature Gemini work", async () => {
    const gate = new SpeechProbeGate()
    const probeAnswer = deferred<string>()
    const inFlight: string[] = []
    const item = (name: string, answer: () => Promise<string>) =>
      round({ gate, attempt: (controls) => request(controls, () => { inFlight.push(name); return answer() }) })

    const probe = item("a", () => probeAnswer.promise)
    const second = item("b", async () => "audio-b")
    const third = item("c", async () => "audio-c")
    await tick()
    // The probe's answer is slow; nothing else has been sent meanwhile.
    expect(inFlight).toEqual(["a"])

    probeAnswer.resolve("audio-a")
    expect(await probe).toMatchObject({ status: "done", value: "audio-a" })
    expect(await second).toMatchObject({ status: "done" })
    expect(await third).toMatchObject({ status: "done" })
    expect(gate.state).toBe("open")
    expect(inFlight).toEqual(["a", "b", "c"])
  })

  it("AC-2: reports failed and not-attempted entries apart", async () => {
    const gate = new SpeechProbeGate()
    const probeAnswer = deferred<string>()
    let sent = 0
    const item = (answer: () => Promise<string>) =>
      round({ gate, attempt: (controls) => request(controls, () => { sent++; return answer() }) })

    const probe = item(() => probeAnswer.promise)
    const waiting = [item(async () => "audio"), item(async () => "audio")]
    await tick()
    probeAnswer.reject(noAudio("qualifying", "finishReason=OTHER at temperature 0"))

    expect(await probe).toMatchObject({ status: "failed", requests: 1 })
    for (const result of await Promise.all(waiting)) {
      expect(result.status).toBe("not-attempted")
      expect(result.requests).toBe(0)
      expect((result as { error: SpeechGateStoppedError }).error.probeReason).toBe("finishReason=OTHER at temperature 0")
    }
    // Work that arrives after the stop is not sent either.
    expect((await item(async () => "audio")).status).toBe("not-attempted")
    expect(sent).toBe(1)
    expect(gate.state).toBe("stopped")
  })

  it("AC-9: a blocked probe passes the probe on", async () => {
    const gate = new SpeechProbeGate()
    const order: string[] = []
    const blocked = round({
      gate,
      attempt: (controls) => request(controls, () => { order.push("blocked"); throw noAudio("content-specific") }),
    })
    const next = round({
      gate,
      attempt: (controls) => request(controls, () => { order.push("next"); throw noAudio("qualifying") }),
    })
    const last = round({ gate, attempt: (controls) => request(controls, () => { order.push("last"); return "audio" }) })

    expect((await blocked).status).toBe("failed")
    expect((await next).status).toBe("failed")
    // The second item became the probe, qualified, and stopped the third.
    expect((await last).status).toBe("not-attempted")
    expect(order).toEqual(["blocked", "next"])
  })

  it("AC-9: a probe exhausted by unknown failures passes the probe on and keeps the gate closed", async () => {
    const gate = new SpeechProbeGate()
    let firstSent = 0
    const first = round({
      gate,
      maxRetries: 1,
      attempt: (controls) => request(controls, () => { firstSent++; throw noAudio("unknown") }),
    })
    const secondAnswer = deferred<string>()
    const second = round({ gate, attempt: (controls) => request(controls, () => secondAnswer.promise) })

    expect(await first).toMatchObject({ status: "failed", requests: 2 })
    expect(firstSent).toBe(2)
    await tick()
    expect(gate.state).toBe("closed")
    secondAnswer.resolve("audio")
    expect((await second).status).toBe("done")
    expect(gate.state).toBe("open")
  })

  it("AC-9: a probe that succeeds on its retry opens the gate, with nothing else in flight", async () => {
    const gate = new SpeechProbeGate()
    const retryAnswer = deferred<string>()
    const inFlight: string[] = []
    let probeSent = 0
    const probe = round({
      gate,
      attempt: (controls) => request(controls, () => {
        inFlight.push("probe")
        if (probeSent++ === 0) throw transient()
        return retryAnswer.promise
      }),
    })
    const other = round({ gate, attempt: (controls) => request(controls, () => { inFlight.push("other"); return "audio" }) })
    await tick()
    await tick()
    // The 503 was answered and the retry is in flight: still only the probe.
    expect(inFlight).toEqual(["probe", "probe"])

    retryAnswer.resolve("audio")
    expect(await probe).toMatchObject({ status: "done", requests: 2 })
    expect((await other).status).toBe("done")
    expect(inFlight).toEqual(["probe", "probe", "other"])
  })

  it("AC-9: a probe whose retry qualifies stops the run", async () => {
    const gate = new SpeechProbeGate()
    const answers = [transient(), noAudio("qualifying")]
    let probeSent = 0
    const probe = round({ gate, attempt: (controls) => request(controls, () => { throw answers[probeSent++] }) })
    const other = round({ gate, attempt: (controls) => request(controls, () => "audio") })

    expect(await probe).toMatchObject({ status: "failed", requests: 2 })
    expect((await other).status).toBe("not-attempted")
  })

  it("AC-9: a cached first item does not open the gate", async () => {
    const gate = new SpeechProbeGate()
    // Served from a cache: the work completes and no request reaches the gate.
    const cached = await round({ gate, attempt: async () => "cached-audio" })
    expect(cached).toEqual({ status: "done", value: "cached-audio", requests: 0 })
    expect(gate.state).toBe("closed")

    // The next item that calls the provider is the probe, and it still stops the run.
    const probe = await round({ gate, attempt: (controls) => request(controls, () => { throw noAudio("qualifying") }) })
    expect(probe.status).toBe("failed")
    expect(gate.state).toBe("stopped")
  })

  it("AC-9: cached work completes while the probe is in flight and after the gate stopped", async () => {
    const gate = new SpeechProbeGate()
    const probeAnswer = deferred<string>()
    const probe = round({ gate, attempt: (controls) => request(controls, () => probeAnswer.promise) })
    await tick()

    expect((await round({ gate, attempt: async () => "cached" })).status).toBe("done")
    probeAnswer.reject(noAudio("qualifying"))
    await probe
    expect((await round({ gate, attempt: async () => "cached" })).status).toBe("done")
  })

  it("AC-3: a later OTHER after a successful probe fails only its entry", async () => {
    const gate = new SpeechProbeGate()
    expect((await round({ gate, attempt: (controls) => request(controls, () => "audio") })).status).toBe("done")

    const later = await round({ gate, attempt: (controls) => request(controls, () => { throw noAudio("qualifying") }) })
    expect(later).toMatchObject({ status: "failed", requests: 1 })
    expect(gate.state).toBe("open")
    expect((await round({ gate, attempt: (controls) => request(controls, () => "audio") })).status).toBe("done")
  })

  it("AC-9: a cancel during the probe sends nothing more", async () => {
    const gate = new SpeechProbeGate()
    const controller = new AbortController()
    const probeAnswer = deferred<string>()
    const sent = vi.fn()
    const probe = round({
      gate,
      signal: controller.signal,
      attempt: (controls) => request(controls, () => { sent("probe"); return probeAnswer.promise }),
    })
    const waiting = round({
      gate,
      signal: controller.signal,
      attempt: (controls) => request(controls, () => { sent("waiting"); return "audio" }),
    })
    await tick()

    controller.abort(new Error("cancelled by the user"))
    probeAnswer.reject(new Error("aborted"))

    await expect(probe).rejects.toThrow()
    await expect(waiting).rejects.toThrow("cancelled by the user")
    expect(sent.mock.calls).toEqual([["probe"]])
    // Nothing is recorded as stopped by the gate.
    expect(gate.state).toBe("closed")
    expect(gate.stopReason).toBeNull()
  })
})
