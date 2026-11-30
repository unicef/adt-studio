import { createContext, useContext, useMemo } from "react"
import type { SetupRecommendation } from "@adt/types"
import { api } from "@/api/client"
import { useApiKey } from "@/hooks/use-api-key"

/**
 * The one seam between the Add Book screens and the setup recommender (engine E3, POST
 * /api/setup-recommendation), with the user's key.
 */
export interface EngineClient {
  recommend(file: File, signal: AbortSignal): Promise<SetupRecommendation>
}

/** Dev-only: a design lab feeds the screens a canned recommendation instead of calling the engine. */
export const EngineClientOverride = createContext<EngineClient | null>(null)

export function useEngineClient(): EngineClient {
  const { apiKey } = useApiKey()
  const override = useContext(EngineClientOverride)
  const real = useMemo<EngineClient>(() => ({ recommend: (file, signal) => api.recommendSetup(file, apiKey, signal) }), [apiKey])
  return override ?? real
}
