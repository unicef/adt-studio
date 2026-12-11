/**
 * Which loader shape each stage's view has (no React, so navigation and tests can read it). The skeletons that draw
 * these shapes live in `StepLoadingSkeleton`.
 */
export type StepLoadingShape = "grid" | "list" | "report" | "video" | "pairs" | "clips" | "textcards" | "rules" | "toc" | "notrun" | "oldgrid"

const STEP_SHAPES: Record<string, StepLoadingShape> = {
  // Old grid+ (user, 2 Dec): status line, toolbar and the S / M / L card grid.
  extract: "oldgrid",
  sectioning: "oldgrid",
  quizzes: "list",
  glossary: "list",
  toc: "toc",
  translate: "textcards",
  speech: "clips",
  "easy-read": "pairs",
  validation: "rules",
  "sign-language": "notrun",
}

export function stepLoadingShape(slug: string): StepLoadingShape {
  return STEP_SHAPES[slug] ?? "grid"
}
