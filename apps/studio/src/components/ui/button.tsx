import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium ring-offset-background transition-[color,background-color,border-color,box-shadow,opacity,transform,translate,scale] duration-150 ease-out active:not-disabled:scale-[0.97] motion-reduce:transition-none motion-reduce:active:not-disabled:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90",
        destructive:
          "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        outline:
          "border border-input bg-background hover:bg-accent hover:text-accent-foreground",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        ghost: "hover:bg-accent hover:text-accent-foreground",
        link: "text-primary underline-offset-4 hover:underline",
        /** The stage colour (`--chrome-hex`): a stage's main action (Keep it, Next to check). */
        stage:
          "bg-[var(--chrome-hex,var(--primary))] font-semibold text-white shadow-xs hover:bg-[color-mix(in_srgb,var(--chrome-hex,var(--primary))_86%,black)]",
        /** A quiet bordered action on a card (Leave it out, Skip). */
        quiet:
          "border bg-card font-semibold text-foreground hover:bg-muted data-[state=open]:bg-muted",
        /** The raised header buttons of a stage (‹ › All pages, Book info). */
        raised:
          "border bg-card font-semibold text-foreground shadow-sm hover:-translate-y-px hover:border-[color-mix(in_srgb,var(--chrome-hex,var(--ring))_40%,transparent)] hover:shadow-md active:not-disabled:translate-y-0 disabled:opacity-45 disabled:shadow-none motion-reduce:hover:translate-y-0",
      },
      size: {
        default: "h-10 px-4 py-2",
        sm: "h-9 rounded-md px-3",
        lg: "h-11 rounded-md px-8",
        icon: "h-10 w-10",
        /** 28 px: row actions, chips. */
        xs: "h-7 gap-1.5 rounded-lg px-2 text-[12px] [&_svg]:size-3.5",
        /** 32 px: card and bar actions. */
        compact: "h-8 gap-1.5 rounded-lg px-3 text-[12.5px] [&_svg]:size-3.5",
        "icon-xs": "size-7 rounded-lg [&_svg]:size-3.5",
        "icon-compact": "size-8 rounded-lg",
        /** 36 px header buttons (with a `HeaderButtonTile`). */
        header: "h-9 gap-2 rounded-[10px] pr-3 pl-1.5 text-[12.5px]",
        "icon-header": "size-9 rounded-[10px] text-muted-foreground hover:text-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button"
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }
