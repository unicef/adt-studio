import type { SetupRecommendation } from "@adt/types"
import type { Answers } from "../../shared/useAnswers"
import { FactPick } from "../FactPick"
import { activitiesQuestions } from "../screens"
import { SectioningPick } from "../SectioningPick"

/** Screen 4 · Activities: exercises (Yes or No: interactive activities), labelled pictures (maps and labelled drawings), and for a school book how each page is split. Several together: each as its question and a row of compact cards. */
export function ActivitiesScreen({ rec, chat, file }: { rec: SetupRecommendation; chat: Answers; file: File | null | undefined }) {
  const { facts, sectioning, stacked } = activitiesQuestions(rec, chat.derived!.current)
  // With two questions the screen's name is its title and the assistant speaks once under it (CheckFlow); with one, under its question.
  return (
    <div className="flex flex-col gap-5 [&>*+*]:border-t [&>*+*]:border-border [&>*+*]:pt-5">
      {facts.map((fact) => (
        <FactPick key={fact.id} rec={rec} fact={fact} chat={chat} file={file} sets stacked={stacked} />
      ))}
      {sectioning && <SectioningPick rec={rec} chat={chat} file={file} />}
    </div>
  )
}
