import { describe, expect, it } from "vitest"

import {
  contentFrameAttributes,
  contentFrameFingerprint,
  readContentFrame,
  wrapInContentFrame,
} from "../adt-round-trip/content-frame.js"
import { renderQuizHtml } from "../packaging/web.js"

const page = (attributes: string, tag = "div") => `<!doctype html><html><body><main class="w-full">
  <${tag} id="content" ${attributes}>
    <section data-section-id="pg001_sec001" data-section-type="content"><p data-id="pg001_n001">Text</p></section>
  </${tag}>
</main></body></html>`

describe("imported #content framing (SPEC-0032 D1)", () => {
  it("AC-3: keeps width, padding, background and safe styles, without Studio's transient classes", () => {
    expect(readContentFrame(page(
      'class="container mx-auto max-w-5xl bg-white px-24 max-lg:px-12 opacity-0 visible" style="min-height: 40rem" data-background-color="#fef3c7"',
    ))).toEqual({
      classes: ["container", "mx-auto", "max-w-5xl", "bg-white", "px-24", "max-lg:px-12"],
      style: "min-height: 40rem",
      backgroundColor: "#fef3c7",
    })
  })

  it("AC-3: drops handlers, unsafe styles, direction, unknown attributes and classes that load URLs or add text", () => {
    const frame = readContentFrame(page([
      'class="mx-auto bg-[url(https://tracker.example/x.png)] before:content-[\'Hi\'] hidden max-w-[600px]"',
      'style="background: url(https://tracker.example/y.png)"',
      'onclick="alert(1)" dir="rtl" lang="ar" data-extra="1" data-background-color="javascript:alert(1)"',
    ].join(" ")))
    expect(frame).toEqual({ classes: ["mx-auto", "max-w-[600px]"] })
  })

  it("AC-3: drops expression() and javascript: styles", () => {
    expect(readContentFrame(page('class="mx-auto" style="width: expression(alert(1))"'))).toEqual({ classes: ["mx-auto"] })
    expect(readContentFrame(page('class="mx-auto" style="background-image: javascript:alert(1)"'))).toEqual({ classes: ["mx-auto"] })
  })

  it("AC-3: reads a <main id=\"content\"> and writes it back as a <div> wrapper", () => {
    const frame = readContentFrame(page('class="mx-auto max-w-3xl"', "main"))
    expect(frame).toEqual({ classes: ["mx-auto", "max-w-3xl"] })
    expect(wrapInContentFrame("<section></section>", frame))
      .toBe('<div id="content" class="mx-auto max-w-3xl"><section></section></div>')
  })

  it("AC-3: a wrapper with nothing worth keeping is no framing at all", () => {
    expect(readContentFrame(page('class="opacity-0"'))).toBeNull()
    expect(readContentFrame("<section></section>")).toBeNull()
    expect(wrapInContentFrame("<section></section>", null)).toBe("<section></section>")
  })

  it("AC-3: escapes what it writes back", () => {
    expect(contentFrameAttributes({ classes: ["a"], style: 'font-family: "A&B"' }, ["opacity-0"]))
      .toBe(' class="a opacity-0" style="font-family: &quot;A&amp;B&quot;"')
  })

  it("AC-4: the fingerprint ignores class order and tells framings apart", () => {
    expect(contentFrameFingerprint({ classes: ["a", "b"] })).toBe(contentFrameFingerprint({ classes: ["b", "a"] }))
    expect(contentFrameFingerprint({ classes: ["a"] })).not.toBe(contentFrameFingerprint({ classes: ["a"], style: "x: 1" }))
    expect(contentFrameFingerprint(null)).not.toBe(contentFrameFingerprint({ classes: [] }))
  })

  it("AC-6: a quiz page uses its kept framing in place of Studio's template", () => {
    const quiz = {
      quizId: "qz001",
      quizIndex: 0,
      afterPageId: "pg001",
      pageIds: ["pg001"],
      question: "Q?",
      options: [
        { text: "A", explanation: "" },
        { text: "B", explanation: "" },
        { text: "C", explanation: "" },
      ],
      answerIndex: 1,
      reasoning: "",
    }
    const studio = renderQuizHtml(quiz, "qz001", undefined)
    expect(studio).toContain('<div id="content" class="container content mx-auto w-full min-h-screen px-8 py-8 flex items-center justify-center opacity-0">')
    const kept = renderQuizHtml({ ...quiz, contentFrame: { classes: ["mx-auto", "max-w-md", "pt-6"] } }, "qz001", undefined)
    expect(kept).toContain('<div id="content" class="mx-auto max-w-md pt-6 opacity-0">')
  })
})
