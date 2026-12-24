import { cn } from "@/lib/utils"
import { EXAMPLE } from "./examples"
import { INK, Placed, Tablet } from "./parts"

const TEXT = "absolute inset-y-0 right-[30px] left-2.5 flex items-center transition-opacity duration-200 motion-reduce:transition-none"

/** The reader's contents list: the book's long headings, or the short titles AI writes. */
export function TitlesPicture({ written }: { written: boolean }) {
  return (
    <>
      <Tablet x={26} y={10} w={238} h={166} inset="11px" camera={{ x: 4, y: 80 }}>
        {EXAMPLE.contents.map((entry, index) => (
          <div
            key={entry.page}
            className="absolute right-2 h-10 rounded-lg bg-[linear-gradient(#fff,#f1f2f7)]"
            style={{ top: 7 + index * 46, left: index === 1 ? 20 : 8, color: INK, boxShadow: written ? "0 0 0 2px var(--c),0 2px 3px #2a2f4f26" : "0 0 0 1px #d9dce6,0 2px 3px #2a2f4f26" }}
          >
            <p className={cn(TEXT, "text-xs leading-[15px]", written && "opacity-0")}>{entry.heading}</p>
            <p className={cn(TEXT, "text-[13px] leading-[15px] font-semibold", !written && "opacity-0")}>{entry.title}</p>
            <span className="absolute top-3 right-[9px] text-xs leading-4 font-semibold text-[#555b6b]">{entry.page}</span>
          </div>
        ))}
      </Tablet>
      <Placed x={243} y={2} style={{ filter: "drop-shadow(0 2px 2px #2a2f4f4d)" }}>
        <svg width="20" height="28" viewBox="0 0 20 28" className="block">
          <path d="M0 2Q0 0 2 0H18Q20 0 20 2V26Q20 28 18 26.500L10 20 2 26.500Q0 28 0 26Z" fill="url(#guide-hill)" />
        </svg>
      </Placed>
    </>
  )
}
