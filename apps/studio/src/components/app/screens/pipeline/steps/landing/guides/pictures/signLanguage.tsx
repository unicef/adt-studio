import { Trans } from "@lingui/react/macro"
import { useEffect, useState } from "react"
import { prefersReducedMotion } from "@/lib/utils"
import { Landscape, Lines, Placed, Sheet } from "./parts"

/** The videos wait this long under their parts before they land on them. */
const LAND_AFTER_MS = 650

/** Each video lands on its part. */
export function VideosPicture() {
  const [landed, setLanded] = useState(prefersReducedMotion)
  useEffect(() => {
    if (landed) return
    const timer = setTimeout(() => setLanded(true), LAND_AFTER_MS)
    return () => clearTimeout(timer)
  }, [landed])
  const parts = [1, 2, 3].map((n, index) => ({ n, x: 17 + index * 89, delay: landed ? index * 70 : 0 }))
  return (
    <>
      {parts.map(({ n, x, delay }) => (
        <Sheet key={n} x={x} y={landed ? 24 : 19} scale={landed ? 1 : 0.86} delay={delay} w={78} h={104}>
          <Landscape x={8} y={8} w={62} h={34} sun={9} />
          <Lines at={[[8, 50, 62], [8, 59, 62], [8, 68, 40]]} />
        </Sheet>
      ))}
      {parts.map(({ n, x }) => (
        <Placed key={n} x={x} y={136} w={78} shown={landed} className="text-center text-[11.5px] leading-4 font-semibold whitespace-nowrap text-(--on)">
          <Trans>Part {n}</Trans>
        </Placed>
      ))}
      {parts.map(({ n, x, delay }) => (
        <Placed
          key={n}
          x={landed ? x + 28 : x + 8}
          y={landed ? 80 : 118}
          scale={landed ? 0.98 : 1.12}
          delay={delay}
          w={46}
          h={38}
          from="corner"
          className="rounded-lg border-2 border-(--c) bg-[#f3f7fb] shadow-[0_1px_2px_#2a2f4f40,0_5px_7px_-3px_#2a2f4f66]"
        >
          <img src="/step-art/sign-hands.webp" alt="" className="block size-full rounded-md object-cover" />
          <svg viewBox="0 0 24 24" className="absolute -right-[5px] -bottom-[5px] block size-4">
            <circle cx="12" cy="12" r="12" fill="var(--c)" />
            <path d="M9.500 7.500 17 12 9.500 16.500Z" fill="#fff" />
          </svg>
        </Placed>
      ))}
    </>
  )
}
