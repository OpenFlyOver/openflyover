/** Screen rectangles of the 3D labels drawn in the last frame (`Labels`), which the photo pins keep clear of (`pinLayout.ts`). */
import type { ScreenRect } from './labelModel'

let shown: readonly ScreenRect[] = []

export function setShownLabelRects(rects: readonly ScreenRect[]): void {
  shown = rects
}

export function getShownLabelRects(): readonly ScreenRect[] {
  return shown
}

let fading = false

/** A label drawn in the last frame was coming in or going out: a still view is not still yet (video export). */
export function setLabelsFading(value: boolean): void {
  fading = value
}

export const labelsFading = (): boolean => fading
