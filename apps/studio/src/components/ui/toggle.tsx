import * as React from "react"
import * as TogglePrimitive from "@radix-ui/react-toggle"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const toggleVariants = cva(
  "inline-flex items-center justify-center gap-1 rounded-md text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 cursor-pointer data-[state=on]:bg-background data-[state=on]:text-violet-600 data-[state=on]:shadow-sm",
  {
    variants: {
      variant: {
        default: "bg-transparent",
        outline:
          "border border-input bg-transparent hover:bg-accent hover:text-accent-foreground",
        /** A filter chip in a muted track: the picked one is a raised card in the stage colour's count. The focus ring is
         * inset (a scrolling track would clip an outer one) and replaces the picked chip's hairline, so focus shows on
         * the picked chip too. */
        chip:
          "gap-1.5 rounded-md bg-transparent px-2.5 text-[12px] text-muted-foreground transition-[background-color,color,box-shadow] duration-150 ease-out hover:text-foreground data-[state=on]:bg-card data-[state=on]:text-foreground data-[state=on]:shadow-sm data-[state=on]:not-focus-visible:ring-1 data-[state=on]:not-focus-visible:ring-border/60 focus-visible:ring-inset focus-visible:ring-offset-0 disabled:opacity-45 motion-reduce:transition-none",
        /** The amber "n to check" pill: pressed = filled. */
        attention:
          "h-7 gap-1 rounded-full border border-amber-400/60 bg-amber-50 px-2.5 text-[12px] font-semibold text-[#92400e] transition-[background-color,color,border-color] duration-150 ease-out hover:bg-amber-100 data-[state=on]:border-amber-400 data-[state=on]:bg-amber-400 data-[state=on]:text-amber-950 data-[state=on]:shadow-none dark:bg-amber-400/10 dark:text-[#fbbf24] dark:hover:bg-amber-400/20 dark:data-[state=on]:bg-amber-400 dark:data-[state=on]:text-amber-950 motion-reduce:transition-none",
      },
      size: {
        xs: "h-7 min-w-7 px-1.5 text-[11px]",
        sm: "h-8 min-w-8 px-2 text-xs",
        md: "h-9 min-w-9 px-2.5 text-sm",
        lg: "h-10 min-w-10 px-3 text-sm",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "sm",
    },
  }
)

const Toggle = React.forwardRef<
  React.ElementRef<typeof TogglePrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof TogglePrimitive.Root> &
    VariantProps<typeof toggleVariants>
>(({ className, variant, size, ...props }, ref) => (
  <TogglePrimitive.Root
    ref={ref}
    className={cn(toggleVariants({ variant, size, className }))}
    {...props}
  />
))
Toggle.displayName = TogglePrimitive.Root.displayName

export { Toggle, toggleVariants }
