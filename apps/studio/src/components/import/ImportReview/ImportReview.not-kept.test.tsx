// @vitest-environment jsdom
import React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Plural: ({ value, one, other }: { value: number; one: string; other: string }) => (
    <>{(value === 1 ? one : other).replace("#", String(value))}</>
  ),
}))

import { NotKeptNotice } from "./NotKeptNotice"

afterEach(cleanup)

describe("NotKeptNotice", () => {
  it("AC-13: lists strings the import does not keep, grouped by reason", () => {
    render(<NotKeptNotice strings={[
      { id: "qz001_que_easy_read", languages: ["en", "es"], reason: "easy-read-not-supported" },
      { id: "multiple-choice-correct-answer", languages: ["en", "es"], reason: "not-in-book" },
      { id: "qz001_fb", languages: ["en", "es"], reason: "quiz-extra-text" },
    ]} />)
    expect(screen.getByText("Not kept: 3 texts")).toBeTruthy()
    expect(screen.getByText("Extra text on quiz pages")).toBeTruthy()
    expect(screen.getByText("Easy Read for text that Studio has no Easy Read for")).toBeTruthy()
    expect(screen.getByText("Text that no page, quiz or glossary uses")).toBeTruthy()
    expect(screen.getByText("qz001_fb")).toBeTruthy()
    expect(screen.getAllByText("en, es")).toHaveLength(3)
  })

  it("AC-13: shows nothing when everything is kept", () => {
    const { container } = render(<NotKeptNotice strings={[]} />)
    expect(container.textContent).toBe("")
  })
})
