/** Layouts the AI builds page by page ("Made with AI"); the others are laid out from a template. */
const AI_LAYOUTS = ["llm", "llm-overlay"]
export const usesAI = (strategy: string) => AI_LAYOUTS.includes(strategy)
