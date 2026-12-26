/**
 * « Journée entière » of the poster: one view lit from dawn (left) to evening (right). The view is rendered at a few
 * hours of the day and the renders are mixed column by column. See docs/architecture/export.md "Poster".
 */
import type { SolarDay } from '../flyover/sun'

/** Renders of one picture. Fewer leave two sets of shadows apart from each other, more show no difference. */
const RENDERS = 5
/** Hours left out after sunrise and before sunset (at most this share of the day): the relief is black there. */
const EDGE_H = 0.6
const EDGE_SHARE = 0.05
/** Half of the daylight drawn when the sun never sets. */
const POLAR_HALF_DAY_H = 9

/** First and last solar hours of daylight, null when the sun never rises. */
export function daylightSpan(day: SolarDay): [number, number] | null {
  if (day.polar === 'night') return null
  return [day.sunrise ?? day.noon - POLAR_HALF_DAY_H, day.sunset ?? day.noon + POLAR_HALF_DAY_H]
}

/** Solar hours of the renders, from left to right; none for a day without daylight (polar night). */
export function fullDayHours(day: SolarDay, n = RENDERS): number[] {
  const span = daylightSpan(day)
  if (!span) return []
  const [sunrise, sunset] = span
  const edge = Math.min(EDGE_H, EDGE_SHARE * (sunset - sunrise))
  return Array.from({ length: n }, (_, i) => sunrise + edge + ((sunset - sunrise - 2 * edge) * i) / (n - 1))
}

/** Bell of a cubic B-spline: a column takes a little of three or four renders, with no crease where one takes over. */
const bell = (t: number): number => {
  const a = Math.abs(t)
  return a < 1 ? 2 / 3 - a * a + a ** 3 / 2 : a < 2 ? (2 - a) ** 3 / 6 : 0
}

/** Shares (sum 1) of `n` renders at `x` (0..1 of the width); the first and the last are alone at the edges. */
export function dayShares(n: number, x: number): number[] {
  const u = x * (n - 1)
  const shares = Array.from({ length: n }, (_, i) => bell(u - i))
  // the bells beyond the edges go to the render at the edge, mirrored so that its neighbour is absent there
  const [before, after] = [bell(u + 1), bell(u - n)]
  shares[0] += 2 * before
  shares[1] -= before
  shares[n - 1] += 2 * after
  shares[n - 2] -= after
  return shares
}

/** Rows read from a render or written at once: bounds the memory of the copies. */
const BAND_ROWS = 256

/**
 * Adds up the renders in 16 bits, then dithers: blending 8-bit canvases over each other leaves vertical streaks in a
 * clear sky. 6 bytes per pixel, whatever the number of renders.
 */
export class DayMix {
  private readonly width: number
  private readonly height: number
  private readonly renders: number
  private readonly sums: Uint16Array
  private readonly band: OffscreenCanvasRenderingContext2D

  constructor(width: number, height: number, renders: number) {
    this.width = width
    this.height = height
    this.renders = renders
    this.sums = new Uint16Array(width * height * 3)
    this.band = new OffscreenCanvas(width, BAND_ROWS).getContext('2d', { alpha: false, willReadFrequently: true })!
  }

  /** Adds render `k`; call it in the task that drew it, which still holds its pixels. */
  add(view: CanvasImageSource, k: number): void {
    const { width, height, renders, sums, band } = this
    const share = columnShares(width, renders, k)
    for (let top = 0; top < height; top += BAND_ROWS) {
      const rows = Math.min(BAND_ROWS, height - top)
      band.drawImage(view, 0, -top)
      const { data } = band.getImageData(0, 0, width, rows)
      let to = top * width * 3
      for (let from = 0, y = 0; y < rows; y++) {
        for (let x = 0; x < width; x++, from += 4, to += 3) {
          const w = share[x]
          if (w === 0) continue
          sums[to] += data[from] * w
          sums[to + 1] += data[from + 1] * w
          sums[to + 2] += data[from + 2] * w
        }
      }
    }
  }

  write(out: OffscreenCanvasRenderingContext2D): void {
    const { width, height, sums } = this
    let seed = 1
    for (let top = 0; top < height; top += BAND_ROWS) {
      const image = new ImageData(width, Math.min(BAND_ROWS, height - top))
      const { data } = image
      for (let from = top * width * 3, to = 0; to < data.length; to += 4, from += 3) {
        // the same noise at every export
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        const dither = seed >>> 24
        data[to] = (sums[from] + dither) >> 8
        data[to + 1] = (sums[from + 1] + dither) >> 8
        data[to + 2] = (sums[from + 2] + dither) >> 8
        data[to + 3] = 255
      }
      out.putImageData(image, 0, top)
    }
  }
}

/** Share of render `k` in each column, out of 256: rounded running totals, so that every column adds up to 256. */
export function columnShares(width: number, renders: number, k: number): Uint16Array {
  return Uint16Array.from({ length: width }, (_, x) => {
    const shares = dayShares(renders, (x + 0.5) / width)
    const before = shares.slice(0, k).reduce((sum, share) => sum + share, 0)
    return Math.round(256 * (before + shares[k])) - Math.round(256 * before)
  })
}
