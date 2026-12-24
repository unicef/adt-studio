import { expect, it } from "vitest"
import type { OutputStatus } from "@adt/types"
import { madeFromQuizzes } from "./useMadeFromQuizzes"

const made = (kind: OutputStatus["identity"]["kind"], id: string, usable = true) => ({ identity: { kind, id, language: "fr" }, usable, excluded: false }) as OutputStatus

it("finds the translations and audio of the quizzes that are written again, and only theirs", () => {
  const outputs = [made("translation", "qz001_que"), made("audio", "qz002_o1"), made("audio", "qz001_que", false), made("translation", "pg001_t001")]
  expect(madeFromQuizzes(outputs, ["qz001"])).toEqual({ translations: true, audio: false })
  expect(madeFromQuizzes(outputs, ["qz002"])).toEqual({ translations: false, audio: true })
  expect(madeFromQuizzes(outputs, ["qz0010", "pg002"])).toEqual({ translations: false, audio: false })
})
