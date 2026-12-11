import { PageGroupHeaderSkeleton } from "../../shared/pagebypage/PageByPageSkeleton"
import { VideoCardSkeleton } from "./VideoCard"
import { VIDEO_GRID } from "./videoGrid"

/** The loading screen's groups: two page headers over rows of video card placeholders. */
export function SignLanguageGroupsSkeleton() {
  return Array.from({ length: 2 }, (_, index) => (
    <div key={index} data-skeleton="groups" aria-hidden className="pb-6">
      <PageGroupHeaderSkeleton />
      <div className={VIDEO_GRID}>
        {Array.from({ length: 4 }, (_, card) => (
          <VideoCardSkeleton key={card} />
        ))}
      </div>
    </div>
  ))
}
