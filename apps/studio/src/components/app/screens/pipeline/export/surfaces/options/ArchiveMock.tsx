import { FileArchive } from "lucide-react"
import { Cover } from "./MockCover"

export function ArchiveMock({ src, fileName }: { src: string | null; fileName: string }) {
  return (
    <div className="flex flex-col items-center gap-3">
      <div className="relative h-[206px] w-[236px] drop-shadow-[0_14px_18px_rgba(0,0,0,0.12)]">
        <div className="absolute top-0 left-0 h-9 w-[104px] rounded-t-2xl bg-[color-mix(in_oklab,var(--export)_38%,var(--card))]" />
        <div className="absolute inset-x-0 top-5 bottom-0 rounded-[18px] rounded-tl-none bg-[color-mix(in_oklab,var(--export)_38%,var(--card))]" />
        <Cover src={src} className="absolute top-10 left-1/2 h-[136px] w-24 -translate-x-1/2 rounded-md border-4 border-white" />
        <div className="absolute inset-x-0 bottom-0 h-[94px] rounded-[18px] bg-violet-500" />
      </div>
      <div className="flex max-w-[300px] items-center gap-2 text-[13px]">
        <FileArchive aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate" title={fileName}>
          {fileName}
        </span>
      </div>
    </div>
  )
}
