// @vitest-environment jsdom
import React from "react"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock("@lingui/react", () => ({ useLingui: () => ({ i18n: { _: () => "label" } }) }))
vi.mock("@lingui/core", () => ({ i18n: { _: (d: { id: string }) => d.id } }))
vi.mock("@lingui/core/macro", () => ({ msg: (s: TemplateStringsArray, ...v: unknown[]) => ({ id: s.reduce((text, part, i) => text + part + (v[i] ?? ""), "") }) }))
vi.mock("../pipeline-i18n", () => ({ getStepLabelI18n: () => "Storyboard" }))
const state = vi.hoisted(() => ({ error: "" }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ pendingDecisions: [{ decisionId: "d", pageId: "p1", step: "web-rendering", error: state.error }], resolveDecision: vi.fn() }) }))
import { PageErrorDecisionDialog } from "./PageErrorDecisionDialog"
afterEach(cleanup)
it.each([true, false])("decision dialog hides diagnostic JSON for valid=%s detail", valid => {
  state.error = 'page p1: STORYBOARD_INPUT_CHANGED: internal; storyboard-input-detail=' + JSON.stringify({ kind: "global-prompt-ambiguous", promptName: valid ? "render_page" : "/private/secret" })
  render(<PageErrorDecisionDialog />)
  if (valid) expect(screen.getByText(/GLOBAL prompt render_page/)).toBeTruthy()
  else expect(screen.getByText(/Storyboard inputs changed or/)).toBeTruthy()
  expect(document.body.textContent).not.toContain("storyboard-input-detail")
  expect(document.body.textContent).not.toContain("global-prompt-ambiguous")
  expect(document.body.textContent).not.toContain("private")
})
