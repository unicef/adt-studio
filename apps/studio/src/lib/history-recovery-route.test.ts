import { describe, expect, it } from "vitest"
import { historyRecoveryRoute } from "./history-recovery-route"

describe("historyRecoveryRoute", () => {
  it("opens the new Book settings' History recovery from the new pipeline", () => {
    expect(historyRecoveryRoute("raven", "/pipeline/raven/glossary")).toEqual({
      to: "/pipeline/$label/settings/$section",
      params: { label: "raven", section: "history" },
      search: { from: "glossary" },
    })
  })

  it("keeps the classic book settings tab elsewhere", () => {
    expect(historyRecoveryRoute("raven", "/books/raven/glossary")).toEqual({
      to: "/books/$label/$step/settings",
      params: { label: "raven", step: "book" },
      search: { tab: "history" },
    })
  })
})
