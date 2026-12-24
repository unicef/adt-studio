// @vitest-environment jsdom
import { renderHook } from "@testing-library/react"
import { expect, it, vi } from "vitest"

vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }), plural: () => "" }))
vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: (parts: TemplateStringsArray) => parts.join("") }) }))
const { useAiFailure } = await import("./useAiFailure")
const describeFailure = (failure: unknown, fallback = "AI edit failed") => renderHook(() => useAiFailure()).result.current(failure, fallback)

it("never shows the server's own text", () => {
  expect(describeFailure(new Error("TypeError: cannot read 'html' of undefined"))).toBe("AI edit failed")
  expect(describeFailure({ status: "failed", error: "ENOENT /srv/books/raven" }, "Generation failed")).toBe("Generation failed")
  expect(describeFailure(undefined)).toBe("AI edit failed")
})

it("says when the provider is busy or refuses the key", () => {
  expect(describeFailure({ error: "429 Too Many Requests: rate limit" })).toBe("AI edit failed. The AI service is busy.")
  expect(describeFailure(new Error("401 invalid api key"), "Rebuilding the pages failed.")).toBe("Rebuilding the pages failed. The AI key was rejected.")
})

it("keeps a message that is already in the person's words", () => {
  expect(describeFailure({ error: "Este livro está em uso.", errorIsKnown: true })).toBe("Este livro está em uso.")
})
