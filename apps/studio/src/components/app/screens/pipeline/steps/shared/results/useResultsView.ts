import { useVariant, type VariantState } from "@/components/app/lab/variants"

export type ResultsView = VariantState["resultsview"]

/** Lab `resultsview`: "current" keeps each stage's own results; "a" Review desk ★, "b" Open cards. */
export function useResultsView(): ResultsView {
  return useVariant("resultsview")
}
