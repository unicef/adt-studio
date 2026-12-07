import type { CSSProperties } from "react"
import * as SliderPrimitive from "@radix-ui/react-slider"

type SliderProps = React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root> & {
  color?: string
  /** Names for the thumbs, for screen readers (a range's two ends); otherwise Radix says "Minimum" / "Maximum" in English. */
  thumbLabels?: [string, string?]
}

export function Slider({ color, thumbLabels, ...props }: SliderProps) {
  const isRange = Array.isArray(props.value) && props.value.length === 2
  const accentColor = color ?? "#2b7fff"

  const thumbStyle: CSSProperties = { borderColor: accentColor, transition: "border-color 0.4s ease" }

  return (
    <SliderPrimitive.Root
      {...props}
      className={`relative flex items-center select-none touch-none w-full h-5 ${props.className ?? ""} ${props.disabled ? "opacity-40 pointer-events-none" : ""}`}
    >
      <SliderPrimitive.Track className="bg-muted relative grow rounded-full h-1.5">
        <SliderPrimitive.Range
          className="absolute rounded-full h-full"
          style={{ background: accentColor, transition: "background 0.4s ease" }}
        />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        aria-label={thumbLabels?.[0]}
        className="block w-4 h-4 bg-background border-2 rounded-full shadow focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 cursor-pointer"
        style={thumbStyle}
      />
      {isRange && (
        <SliderPrimitive.Thumb
          aria-label={thumbLabels?.[1]}
          className="block w-4 h-4 bg-background border-2 rounded-full shadow focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 cursor-pointer"
          style={thumbStyle}
        />
      )}
    </SliderPrimitive.Root>
  )
}
