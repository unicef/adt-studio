import type { FilteredImage } from "../../prune-review/useFilteredImages"
import type { PictureRef } from "./PictureViews"

export function pictureOfItem(item: FilteredImage): PictureRef {
  return { imageId: item.imageId, pageId: item.pageId, width: item.width, height: item.height, bounds: item.bounds, pageSize: item.pageSize, flat: item.reason.kind === "blank" }
}
