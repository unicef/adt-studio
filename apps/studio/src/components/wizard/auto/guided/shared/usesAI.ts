const AI_LAYOUTS = ["llm", "llm-overlay"]
export const usesAI = (strategy: string) => AI_LAYOUTS.includes(strategy)
