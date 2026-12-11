import { describe, expect, it } from "vitest"
import type { QuizRow } from "../quizRows"
import type { ListedQuiz } from "../useQuizList"
import { visibleQuizzes } from "./visibleQuizzes"

const quiz = (quizId: string, question: string): QuizRow => ({
  quizId,
  quizIndex: 0,
  afterPageId: "pg003",
  pageIds: ["pg001"],
  question,
  options: [{ text: "Lisbon", explanation: "Right" }],
  answerIndex: 0,
  reasoning: "",
})

const rows: ListedQuiz[] = [
  { quiz: quiz("qz001", "Where does Policarpo live?"), position: 1, removed: false, leaving: false },
  { quiz: quiz("qz002", "Who is Ricardo?"), position: 2, removed: true, leaving: false },
  { quiz: quiz("qz003", "What does he play?"), position: 3, removed: false, leaving: false },
]
const keys = (list: ListedQuiz[]) => list.map((row) => row.quiz.quizId)
const editedOnly = (row: ListedQuiz) => row.quiz.quizId === "qz003"

describe("visibleQuizzes", () => {
  it("shows every quiz, removed ones too (they keep Undo), with no filter", () => {
    expect(keys(visibleQuizzes(rows, { edited: false, search: "", isEdited: editedOnly }))).toEqual(["qz001", "qz002", "qz003"])
  })

  it("keeps only edited quizzes under the Edited chip and hides removed ones", () => {
    expect(keys(visibleQuizzes(rows, { edited: true, search: "", isEdited: editedOnly }))).toEqual(["qz003"])
  })

  it("searches questions and answers, case aside, and hides removed ones", () => {
    expect(keys(visibleQuizzes(rows, { edited: false, search: "policarpo", isEdited: editedOnly }))).toEqual(["qz001"])
    expect(keys(visibleQuizzes(rows, { edited: false, search: "LISBON", isEdited: editedOnly }))).toEqual(["qz001", "qz003"])
  })

  it("treats a blank search as no search", () => {
    expect(keys(visibleQuizzes(rows, { edited: false, search: "   ", isEdited: editedOnly }))).toEqual(["qz001", "qz002", "qz003"])
  })
})
