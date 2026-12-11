import { PageGroupHeaderSkeleton } from "../../shared/pagebypage/PageByPageSkeleton"
import { TextCardSkeleton } from "./EasyReadTextCard"

/** The loading screen's groups: two page headers over text card placeholders. */
export function EasyReadGroupsSkeleton() {
  return Array.from({ length: 2 }, (_, index) => (
    <div key={index} data-skeleton="groups" aria-hidden className="pb-6">
      <PageGroupHeaderSkeleton />
      <div className="flex flex-col gap-2.5">
        {Array.from({ length: 3 }, (_, card) => (
          <TextCardSkeleton key={card} />
        ))}
      </div>
    </div>
  ))
}
