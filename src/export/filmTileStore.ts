/**
 * Tiles of the film being exported, kept by the app itself from their download to the last frame that uses them.
 *
 * The browser's HTTP cache, which nobody controls, drops the tiles read longest ago, those fetched ahead before those
 * already rendered, and a film that comes back over the same ground finds them gone (measured on a 90 s film of 27,000
 * tiles: 6,300 downloaded a second time). Here a tile stays
 * until the film time of its last use, given by the plan of the film (`filmTilePlan.ts`), then goes: the store holds what
 * the coming frames need and nothing else. It is read by the tile fetchers before the network (`StoredTileReader`).
 *
 * The bytes are the compressed tiles as downloaded (about 15 kB a photo), in memory. Past `maxBytes` the tile read longest
 * ago goes first; it is then fetched again like any tile the store does not hold.
 */
import type { DeviceKind } from '../core/deviceBudget'
import type { StoredTileReader } from '../terrain/fetch'

/** most bytes of compressed tiles the store holds (the tiles of the coming frames, and those the film comes back to) */
export const FILM_STORE_MAX_BYTES: Record<DeviceKind, number> = { phone: 100e6, tablet: 200e6, desktop: 500e6 }
/** a tile is kept this long (film seconds) after the last use the plan gives: the plan samples the camera every 0.4 s */
export const FILM_STORE_KEEP_S = 1
/** a tile the render is past is still fetched for the store when the film uses it this much later (film seconds) */
export const FILM_STORE_REUSE_S = 5

/** The stored tiles of the film first, then those of `other` (the offline packs). */
export function withFilmTiles(store: StoredTileReader, other: StoredTileReader | null): StoredTileReader {
  return {
    covers: (url) => store.covers(url) || other?.covers(url) === true,
    get: async (url) => (await store.get(url)) ?? (other?.covers(url) ? other.get(url) : null),
  }
}

export interface FilmTileStore extends StoredTileReader {
  /** keep a downloaded tile; ignored when the film does not use it (again) */
  put(url: string, blob: Blob): void
  /** the render reached this film time (s): the tiles whose last use is before it go */
  advance(timeS: number): void
  clear(): void
  readonly count: number
  readonly bytes: number
  /** most bytes held at once since the store was made */
  readonly peakBytes: number
}

/**
 * `lastUseOf`: film time (s) of the last frame that uses a URL, undefined when the film does not use it.
 */
export function createFilmTileStore(lastUseOf: (url: string) => number | undefined, maxBytes: number): FilmTileStore {
  /** in the order they were last read or written (a Map keeps insertion order): the first one is the least recent */
  const held = new Map<string, Blob>()
  let bytes = 0
  let peakBytes = 0
  let nowS = -Infinity
  const drop = (url: string, blob: Blob) => {
    held.delete(url)
    bytes -= blob.size
  }
  return {
    covers: (url) => lastUseOf(url) !== undefined,
    get(url) {
      const blob = held.get(url)
      if (!blob) return Promise.resolve(null)
      held.delete(url)
      held.set(url, blob)
      return Promise.resolve(blob)
    },
    put(url, blob) {
      const lastS = lastUseOf(url)
      if (lastS === undefined || lastS < nowS || blob.size > maxBytes) return
      const previous = held.get(url)
      if (previous) drop(url, previous)
      held.set(url, blob)
      bytes += blob.size
      for (const [other, old] of held) {
        if (bytes <= maxBytes) break
        if (other !== url) drop(other, old)
      }
      peakBytes = Math.max(peakBytes, bytes)
    },
    advance(timeS) {
      nowS = timeS
      for (const [url, blob] of held) if ((lastUseOf(url) ?? -Infinity) < timeS) drop(url, blob)
    },
    clear() {
      held.clear()
      bytes = 0
    },
    get count() {
      return held.size
    },
    get bytes() {
      return bytes
    },
    get peakBytes() {
      return peakBytes
    },
  }
}
