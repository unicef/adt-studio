import { describe, expect, it } from "vitest"
import { hasImportedQuizContextLabel, recoverImportedActivityAnswers, recoverImportedQuiz } from "../adt-round-trip/quiz.js"
import { renderQuizHtml } from "../packaging/web.js"

const TEXTS = {
  qz001_que: "Who was coming to visit The COPE Academy?",
  qz001_o0: "1) Firefighters",
  qz001_o0_exp: "❌ Not quite. The pages do not say firefighters were visiting.",
  qz001_o1: "2) Volcanologists",
  qz001_o1_exp: "✅ Correct! Two volcanologists were visiting.",
  qz001_o2: "3) Astronauts",
  qz001_o2_exp: "❌ Nice try, but the visitors were not astronauts.",
}

function page(key = '{"qz001_o0":false,"qz001_o1":true,"qz001_o2":false}'): string {
  return `<!doctype html><html><body>
    <section data-id="qz001" data-section-type="activity_quiz">
      <p data-id="qz001_que">Who was coming to visit The COPE Academy?</p>
    </section>
    <script>
      window.correctAnswers = JSON.parse('${key}')
    </script>
  </body></html>`
}

describe("recoverImportedQuiz", () => {
  it("rebuilds the quiz from the catalog and the page's answer key", () => {
    expect(recoverImportedQuiz(page(), "qz001", TEXTS)).toEqual({
      sectionId: "qz001",
      question: "Who was coming to visit The COPE Academy?",
      options: [
        { text: "1) Firefighters", explanation: "❌ Not quite. The pages do not say firefighters were visiting." },
        { text: "2) Volcanologists", explanation: "✅ Correct! Two volcanologists were visiting." },
        { text: "3) Astronauts", explanation: "❌ Nice try, but the visitors were not astronauts." },
      ],
      answerIndex: 1,
    })
  })

  it("keeps a stable option id that SPEC-0001 assigned to an edited option", () => {
    const stableId = "qz001_o_0b6f0c1e-1a2b-4c3d-8e9f-0123456789ab"
    const texts = { ...TEXTS, [stableId]: TEXTS.qz001_o1, [`${stableId}_exp`]: TEXTS.qz001_o1_exp }
    delete (texts as Record<string, string>).qz001_o1
    const recovered = recoverImportedQuiz(
      page(`{"qz001_o0":false,"${stableId}":true,"qz001_o2":false}`),
      "qz001",
      texts,
    )
    expect(recovered?.answerIndex).toBe(1)
    expect(recovered?.options.map((option) => option.optionId)).toEqual([undefined, stableId, undefined])
    expect(recovered?.options[1].text).toBe("2) Volcanologists")
  })

  it("reads the key from the section attribute when the script form is absent", () => {
    const html = `<section data-id="qz001" data-correct-answers="{&quot;qz001_o0&quot;:true,&quot;qz001_o1&quot;:false,&quot;qz001_o2&quot;:false}"></section>`
    expect(recoverImportedQuiz(html, "qz001", TEXTS)?.answerIndex).toBe(0)
  })

  it("never guesses the answer from the explanation markers", () => {
    // The ✅ still sits on option 2, but the page carries no key at all.
    expect(recoverImportedQuiz("<section data-id='qz001'></section>", "qz001", TEXTS)).toBeNull()
  })

  it("refuses a key that flags no answer or several", () => {
    expect(recoverImportedQuiz(page('{"qz001_o0":false,"qz001_o1":false,"qz001_o2":false}'), "qz001", TEXTS)).toBeNull()
    expect(recoverImportedQuiz(page('{"qz001_o0":true,"qz001_o1":true,"qz001_o2":false}'), "qz001", TEXTS)).toBeNull()
  })

  it("refuses a key that does not describe exactly these three options", () => {
    expect(recoverImportedQuiz(page('{"qz001_o0":false,"qz001_o1":true}'), "qz001", TEXTS)).toBeNull()
    expect(recoverImportedQuiz(
      page('{"qz001_o0":false,"qz001_o1":true,"qz001_o2":false,"qz001_o3":false}'),
      "qz001",
      TEXTS,
    )).toBeNull()
  })

  it("refuses when the catalog is missing the question or an option", () => {
    const { qz001_que: _q, ...noQuestion } = TEXTS
    expect(recoverImportedQuiz(page(), "qz001", noQuestion)).toBeNull()
    const { qz001_o2: _o, ...noOption } = TEXTS
    expect(recoverImportedQuiz(page(), "qz001", noOption)).toBeNull()
  })
})

describe("recoverImportedActivityAnswers", () => {
  const page = (payload: string) => `<html><head><script type="text/javascript">window.correctAnswers = JSON.parse('${payload}');</script></head>
    <body><section data-section-id="pg002_sec001" data-section-type="activity_fill_in_the_blank"><p data-id="pg002_t001">2 + 2 = [[blank:item-1]]</p></section></body></html>`

  it("reads text, number and boolean answers as data", () => {
    expect(recoverImportedActivityAnswers(page('{"item-1":"4","item-2":7,"item-3":true}'), "pg002_sec001"))
      .toEqual({ "item-1": "4", "item-2": 7, "item-3": true })
  })

  it("prefers the section's data-correct-answers attribute", () => {
    const html = `<section data-section-id="pg002_sec001" data-correct-answers='{"item-1":"four"}'></section>`
    expect(recoverImportedActivityAnswers(html, "pg002_sec001")).toEqual({ "item-1": "four" })
  })

  it("rejects payloads that are not a flat map of plain values", () => {
    expect(recoverImportedActivityAnswers(page('{"item-1":["4"]}'), "pg002_sec001")).toBeNull()
    expect(recoverImportedActivityAnswers(page("{}"), "pg002_sec001")).toBeNull()
    expect(recoverImportedActivityAnswers("<section></section>", "pg002_sec001")).toBeNull()
  })
})

// SPEC-0031 D2: a quiz keeps one context label above its question.
describe("SPEC-0031: quiz context label", () => {
  const withHeader = (header: string) => page().replace(
    '<p data-id="qz001_que">',
    `${header}\n      <p data-id="qz001_que">`,
  )
  const texts = { ...TEXTS, qz001_ctx: "Questions about pages 1 to 4" }

  it("AC-9: keeps a quiz context label", () => {
    const html = withHeader('<p class="quiz-context" data-id="qz001_ctx">Questions about pages 1 to 4</p>')
    expect(hasImportedQuizContextLabel(html, "qz001")).toBe(true)
    expect(recoverImportedQuiz(html, "qz001", texts)?.context).toBe("Questions about pages 1 to 4")
  })

  it("AC-11: never takes a live region or extra text as the label", () => {
    const cases = [
      '<p role="status" data-id="qz001_ctx">Questions about pages 1 to 4</p>',
      '<p aria-live="polite" data-id="qz001_ctx">Questions about pages 1 to 4</p>',
      '<p data-id="qz001_ctx">One</p><p data-id="qz001_ctx">Two</p>',
      '<label data-activity-item="qz001_o0"><span data-id="qz001_ctx">Inside an answer</span></label>',
      '<p data-id="qz001_note">Questions about pages 1 to 4</p>',
    ]
    for (const header of cases) {
      expect(hasImportedQuizContextLabel(withHeader(header), "qz001"), header).toBe(false)
      expect(recoverImportedQuiz(withHeader(header), "qz001", texts)?.context, header).toBeUndefined()
    }
    // A label outside the quiz section isn't the quiz's.
    expect(hasImportedQuizContextLabel(`${page()}<p data-id="qz001_ctx">Outside</p>`, "qz001")).toBe(false)
  })

  it("AC-12: renders the label above the question only when it is set", () => {
    const quiz = {
      quizId: "qz001", quizIndex: 0, afterPageId: "pg001", pageIds: ["pg001"],
      question: "Where was the sun?", context: "Questions about page 1",
      options: [
        { text: "a", explanation: "" },
        { text: "b", explanation: "" },
        { text: "c", explanation: "" },
      ],
      answerIndex: 0, reasoning: "",
    }
    const withLabel = renderQuizHtml(quiz, "qz001", { entries: [{ id: "qz001_ctx", text: "Preguntas sobre la página 1" }], generatedAt: "" })
    expect(withLabel).toMatch(/data-id="qz001_ctx"[^>]*>\s*Preguntas sobre la página 1/)
    expect(withLabel.indexOf('data-id="qz001_ctx"')).toBeLessThan(withLabel.indexOf('data-id="qz001_que"'))
    // On the book theme's coloured header the label takes the header text colour.
    const themed = renderQuizHtml(quiz, "qz001", undefined, { palette: { accent: "#000080", accentSoft: "#ddf", headerText: "#ffffff", body: "#fff", optionFill: "#fff", submit: "#000080", submitText: "#fff", optionText: "#000", selectedText: "#000" } } as never)
    expect(themed).toContain("#simple-main .quiz-context { color: var(--quiz-header-text); }")
    const { context: _cleared, ...cleared } = quiz
    expect(renderQuizHtml(cleared, "qz001", undefined)).not.toContain("qz001_ctx")
  })
})
