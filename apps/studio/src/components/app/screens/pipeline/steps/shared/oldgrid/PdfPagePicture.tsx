import { getSourcePdfThumbnailUrl } from "@/api/client"
import { KeptImage } from "@/components/app/ui/KeptImage"
import { cn } from "@/lib/utils"

/** The PDF page a card stands for, or the two of a spread side by side, before Extract has read it. */
export function PdfPagePicture({ label, pdfPages }: { label: string; pdfPages: readonly number[] }) {
  const pair = pdfPages.length > 1
  return (
    <div className="absolute inset-0 flex">
      {pdfPages.map((page, index) => (
        <KeptImage
          key={page}
          src={getSourcePdfThumbnailUrl(label, page, pair ? 320 : 480)}
          alt=""
          loading="lazy"
          className={cn("h-full object-contain", pair ? "w-1/2" : "w-full", pair && (index === 0 ? "object-right" : "object-left"))}
        />
      ))}
    </div>
  )
}
