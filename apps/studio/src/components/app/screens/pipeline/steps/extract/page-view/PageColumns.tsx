import { useLingui } from "@lingui/react/macro"
import { Image as ImageIcon, ImagePlus, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { ImagesVersion } from "../page-detail/ImagesVersion"
import { CheckBar } from "./parts/CheckBar"
import { BoxLegend, PageStage } from "./parts/PageStage"
import { TextPeek, TextSheet } from "./parts/TextPeek"
import type { PageViewProps } from "./types"
import { PAGE_CARD, PAGE_GRID, othersOpen, pageColumnStyle } from "./layout"
import { CheckCards } from "./parts/CheckCards"
import { KeptList, OthersFold } from "./parts/PictureLists"
import { PageFontList, hasFontInfo } from "../page-detail/PageFontList"

/** Three columns: rail · page · side column, the open decision on top of the side column and the check bar at its foot. */
export function PageColumns(props: PageViewProps) {
  const { t } = useLingui()
  const { label, pageId, page, data, check, nav, width, focusId, setFocusId, hoverId, setHoverId, openSheet, sheet, saveError } = props
  // The open card: the picked picture, else the first still to decide, else the last one (decided, same size).
  const openId =
    check.toCheck.find((entry) => entry.item.imageId === focusId)?.item.imageId ??
    check.toCheck.find((entry) => entry.decision === null)?.item.imageId ??
    check.toCheck.at(-1)?.item.imageId ??
    null
  const activeId = hoverId ?? focusId
  const roomy = width === "wide" || width === "huge"
  return (
    <div className={PAGE_GRID} style={pageColumnStyle(data.pageSize?.w)} data-extract-page>
      <div className={PAGE_CARD}>
        <div className="absolute inset-0 px-5 pt-5 pb-8 max-[1179px]:px-3.5 max-[1179px]:pt-3.5">
          <PageStage page={page} data={data} check={check} focusId={focusId} hoverId={hoverId} setHoverId={setHoverId} setFocusId={setFocusId} />
        </div>
        <BoxLegend className="absolute right-3.5 bottom-2.5 left-3.5" hint={check.others.length > 0} />
        <TextSheet open={sheet.open} kind={sheet.kind} page={page} data={data} onClose={sheet.close} />
      </div>
      <aside className={cn(PAGE_CARD, "flex flex-col")} aria-label={t`Pictures and text`}>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-4 py-3 [scrollbar-width:thin] max-[1179px]:px-3.5">
          <header className="flex h-7 shrink-0 items-center gap-2">
            <ImageIcon className="size-4 text-muted-foreground" aria-hidden />
            <h2 className="text-[13.5px] font-semibold">{t`Pictures · ${data.entries.length}`}</h2>
            <span className="ml-auto flex items-center gap-1.5">
              <Button
                variant="ghost"
                size="xs"
                onClick={() => data.images.setAddStep("choose")}
                disabled={data.storyboardRunning || data.imageFilterRunning || data.images.add.isPending}
                className="font-semibold text-muted-foreground hover:bg-muted hover:text-foreground"
                data-add-image
              >
                {data.images.add.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <ImagePlus aria-hidden />}
                {t`Add image`}
              </Button>
              <ImagesVersion label={label} pageId={pageId} data={data} compact />
            </span>
          </header>
          {check.toCheck.length > 0 && <CheckCards label={label} check={check} width={width} openId={openId} onOpen={setFocusId} />}
          <KeptList label={label} data={data} check={check} width={width} activeId={activeId} setHoverId={setHoverId} large={roomy && check.toCheck.length === 0} />
          <OthersFold
            label={label}
            data={data}
            check={check}
            activeId={activeId}
            setHoverId={setHoverId}
            defaultOpen={othersOpen(width, check.toCheck.length, check.others.length)}
            large={width === "huge" && check.toCheck.length === 0}
          />
          {/* 1280–1440 with a picture to check: the text folds to one line so the column needs no scrolling. Otherwise the
              text takes the rest of the column at reading size, so a page with nothing to check has no empty foot. */}
          {/* 1920+: the text box hugs its lines and the fonts' details follow, so a short page has no tall empty box
              (EP09); the kept pictures show larger and the left-out ones start open when nothing is to check. Same blocks on every page: no shift. */}
          <TextPeek
            page={page}
            lines={roomy ? 5 : 2}
            fold={width === "compact" || (width === "base" && check.toCheck.length > 0)}
            fill={roomy || (width === "base" && check.toCheck.length === 0)}
            hug={roomy}
            fonts={roomy && hasFontInfo(page) ? <PageFontList page={page} reflowableFont={data.reflowableFont} /> : undefined}
            onOpen={openSheet}
          />
        </div>
        <CheckBar check={check} nav={nav} page={page} compact={width === "compact"} short={width === "compact" || width === "base"} keys={width === "wide" || width === "huge"} saveError={saveError} />
      </aside>
    </div>
  )
}
