import { useVariant, type VariantState } from "@/components/app/lab/variants"

export type ResultsView = VariantState["resultsview"]

/** Lab `resultsview`: "current" keeps each stage's own results; "page" (the default) is the page-by-page designs. */
export function useResultsView(): ResultsView {
  return useVariant("resultsview")
}
