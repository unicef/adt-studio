import { z } from "zod"

/**
 * The framing an exported page's `#content` element carries: its width,
 * padding and background (SPEC-0032 D1). Only these sanitized attributes are
 * ever kept; the element itself is always written by Studio.
 */
export const ContentFrame = z.object({
  classes: z.array(z.string().min(1)),
  style: z.string().min(1).optional(),
  backgroundColor: z.string().min(1).optional(),
})
export type ContentFrame = z.infer<typeof ContentFrame>
