import { PageGroupHeaderSkeleton } from "../../shared/pagebypage/PageByPageSkeleton"
import { TEXT_LIST } from "./LanguagesPageGroup"
import { TranslationCardSkeleton } from "./TranslationCard"

/** The loading screen's groups: two page headers over translation row placeholders. */
export function LanguagesGroupsSkeleton() {
  return Array.from({ length: 2 }, (_, index) => (
    <div key={index} data-skeleton="groups" aria-hidden className="pb-6">
      <PageGroupHeaderSkeleton />
      <div className={TEXT_LIST}>
        {Array.from({ length: 4 }, (_, card) => (
          <TranslationCardSkeleton key={card} />
        ))}
      </div>
    </div>
  ))
}
