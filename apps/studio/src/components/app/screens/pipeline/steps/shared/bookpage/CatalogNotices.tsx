import { TriangleAlert } from "lucide-react"
import { useLingui } from "@lingui/react/macro"
import type { StageName } from "@adt/types"
import { OUTPUT_KIND_TO_STAGE } from "@adt/types"
import { NoticeStrip } from "@/components/ui/notice-strip"
import { useOutputs } from "@/hooks/use-outputs"
import { usePageNames } from "@/components/app/screens/pipeline/export/surfaces/options/usePageNames"

/** Faults in the book's own texts that no run mends, as develop says them over its review list. */
export function CatalogNotices({ label, stage }: { label: string; stage: StageName | "sign-language" }) {
  const { t } = useLingui()
  const names = usePageNames(label)
  const { data } = useOutputs(label)
  const leftOut = [...new Set(data?.ownershipWarnings?.map((warning) => warning.pageId))]
  const ownershipPages = leftOut.length > 0 ? names.pages(leftOut) : ""
  const own = new Set(data?.outputs.filter((output) => !output.excluded && OUTPUT_KIND_TO_STAGE[output.identity.kind] === stage).map((output) => output.identity.id))
  const conflicts = data?.conflicts?.filter((conflict) => own.has(conflict.id)) ?? []
  if (!ownershipPages && conflicts.length === 0) return null
  return (
    <div data-catalog-notices="" className="mx-2 mb-2 flex max-h-40 shrink-0 flex-col gap-2 overflow-y-auto">
      {ownershipPages && (
        <NoticeStrip
          tone="attention"
          icon={TriangleAlert}
          title={t`Some sections are left out of the book`}
          body={t`Some rendered sections on ${ownershipPages} have no verified section owner and are omitted from preview and export. Their content and history are retained. Review their section identities in Storyboard.`}
        />
      )}
      {conflicts.map(({ id, pageIds }) => (
        <NoticeStrip
          key={id}
          role="alert"
          tone="attention"
          icon={TriangleAlert}
          title={t`Duplicate source ID: ${id}`}
          body={`${t`Different texts share this ID. The first text in reading order is used. Give different content distinct IDs in the source.`} ${names.pages(pageIds)}`}
        />
      ))}
    </div>
  )
}
