import { createGoogleGenerativeAI } from "@ai-sdk/google"
import type { AgentBackend, AgentMessage, AgentToolCall } from "../../ports/index.js"
import { createAiSdkAgentBackend } from "../shared/ai-sdk/agent.js"

type Signature = string | undefined

interface GeminiPart {
  functionCall?: unknown
  thoughtSignature?: unknown
}

/**
 * Gemini rejects a replayed `functionCall` part that lacks the
 * `thoughtSignature` it was issued with (HTTP 400 on the second request of any
 * tool loop, issue #999). `@ai-sdk/google` 1.x neither surfaces the signature
 * nor sends it back, and 2.x requires the AI SDK v5 migration. Until then the
 * signature is carried here: read off the raw response, stored on the tool call
 * (so it survives the per-turn cache), and written back into the request body.
 *
 * The SDK maps tool calls to `functionCall` parts one-to-one and in order, in
 * both directions, which is what lets the two be matched by position.
 */
export function createGoogleAgentBackend(modelId: string, apiKey: string): AgentBackend {
  return {
    async generateTurn(request) {
      const replayed = signaturesToReplay(request.messages)
      let received: Signature[] = []

      const client = createGoogleGenerativeAI({
        apiKey,
        fetch: async (input, init) => {
          // Resolved per call rather than captured, so it honours whichever
          // `fetch` is installed when the request is made.
          const response = await globalThis.fetch(input, withSignatures(init, replayed))
          if (response.ok) received = await readSignatures(response.clone())
          return response
        },
      })

      const response = await createAiSdkAgentBackend(client(modelId)).generateTurn(request)
      return {
        ...response,
        toolCalls: response.toolCalls.map((call, index) => {
          const thoughtSignature = received[index]
          return thoughtSignature
            ? { ...call, providerMetadata: { google: { thoughtSignature } } }
            : call
        }),
      }
    },
  }
}

function signaturesToReplay(messages: AgentMessage[]): Signature[] {
  return messages.flatMap((message) =>
    message.role === "assistant" ? message.toolCalls.map(signatureOf) : [],
  )
}

function signatureOf(call: AgentToolCall): Signature {
  const signature = call.providerMetadata?.google?.thoughtSignature
  return typeof signature === "string" && signature ? signature : undefined
}

/** Parallel calls carry a signature on the first part only; the rest stay bare. */
function withSignatures(init: RequestInit | undefined, signatures: Signature[]): RequestInit | undefined {
  if (typeof init?.body !== "string" || !signatures.some(Boolean)) return init

  let body: { contents?: Array<{ role?: string; parts?: GeminiPart[] }> }
  try {
    body = JSON.parse(init.body)
  } catch {
    return init
  }

  const calls = (body.contents ?? [])
    .filter((content) => content.role === "model")
    .flatMap((content) => content.parts ?? [])
    .filter((part) => part.functionCall !== undefined)
  // A count mismatch means the positional match no longer holds; attaching a
  // signature to the wrong call is worse than sending none.
  if (calls.length !== signatures.length) return init

  calls.forEach((part, index) => {
    if (signatures[index]) part.thoughtSignature = signatures[index]
  })
  return { ...init, body: JSON.stringify(body) }
}

async function readSignatures(response: Response): Promise<Signature[]> {
  const payload: unknown = await response.json().catch(() => null)
  const parts = (payload as { candidates?: Array<{ content?: { parts?: GeminiPart[] } }> } | null)
    ?.candidates?.[0]?.content?.parts
  if (!Array.isArray(parts)) return []
  return parts
    .filter((part) => part?.functionCall !== undefined)
    .map((part) => (typeof part.thoughtSignature === "string" ? part.thoughtSignature : undefined))
}
