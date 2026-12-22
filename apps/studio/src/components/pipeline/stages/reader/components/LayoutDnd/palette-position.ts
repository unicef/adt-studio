export interface Offset {
  x: number
  y: number
}

interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

export interface MoveStart {
  offset: Offset
  rect: Box
  bounds: Box
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

export function shiftWithin({ offset, rect, bounds }: MoveStart, dx: number, dy: number): Offset {
  return {
    x: offset.x + clamp(dx, bounds.left - rect.left, bounds.right - rect.right),
    y: offset.y + clamp(dy, bounds.top - rect.top, bounds.bottom - rect.bottom),
  }
}
