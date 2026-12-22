/**
 * What the pieces of the film timeline share besides their looks: the gesture in progress, the playhead they read on
 * their own, the film time under the mouse, and two pure helpers. Apart from the components (a file of components
 * exports nothing else).
 */
import type { CardId } from '../../film/cards'
import { buildFilmClock, junctionInputsFor } from '../../film/clock'
import type { FilmClock, FilmClockFor, FilmClockInput } from '../../film/clock'
import { KEY_EASE_LABELS } from '../../film/model'
import type { Film, KeyEase } from '../../film/model'
import type { DragContext, Grip, TimelineItem } from '../../film/timeline'
import type { ElevationProfile } from '../../flyover/path'
import type { OverlaySettings } from '../../overlay/settings'
import { useAppStore } from '../../state/store'
import type { Playback } from '../../state/store'
import { PROFILE_HEIGHT, PROFILE_MIN_SPAN_M } from './constants'

export type Gesture =
  | { kind: 'scrub' }
  /** an end of the work area band on the ruler (`film/workArea.ts`) */
  | { kind: 'range'; end: 'in' | 'out' }
  /** centred timeline: a press that selects `item` (or seeks, on nothing) if released without sliding */
  | { kind: 'tap'; item: TimelineItem | null; x0: number }
  /** `flightS`: the flight duration of a roll edit (start of the closing dragged) */
  | {
      kind: 'edit'
      item: TimelineItem
      grip: Grip
      x0: number
      scroll0: number
      start: Film
      ctx: DragContext
      result: Film | null
      flightS?: number
      group?: readonly string[]
    }
  /** a rectangle drawn with Ctrl from the background of the lanes (`x0`, `y0` where it started, `x`, `y` where the pointer is: in the content's coordinates), the keys it touches in `ids` */
  | { kind: 'marquee'; x0: number; y0: number; x: number; y: number; ids: readonly string[] }
  /** the edge of an opening title or closing card: it edits the overlay settings, not the film */
  | { kind: 'card'; item: CardId; grip: Grip; x0: number; scroll0: number; start: OverlaySettings; ctx: DragContext; result: OverlaySettings | null }
  /** a stage block of the « Étapes » lane: lifted and dropped between the others (`to`: its new place), the film is remapped on release */
  | { kind: 'reorder'; item: TimelineItem; x0: number; scroll0: number; to: number; moved: boolean }

/** Edge auto-scroll of a gesture: last pointer position, the handler that replays it, animation frame. */
export interface EdgeScroll {
  clientX: number
  altKey: boolean
  apply(clientX: number, altKey: boolean): void
  frame: number
  /** time of the last frame (0 before the first) */
  timeMs: number
  /** fraction of a pixel not scrolled yet (the browser rounds `scrollLeft`) */
  carry: number
}

/** What the name of a key on the timeline says of its way to the next one: nothing for the default one. */
export const easeSuffix = (ease: KeyEase | undefined) => (ease && ease !== 'douce' ? ` · ${KEY_EASE_LABELS[ease]}` : '')

/** Clock of `film`, a retouch of the film of `source` whose clock input is `input` (same track, pacing and landmarks). */
export const clockOfFilm = (source: FilmClockFor, input: FilmClockInput, film: Film) =>
  buildFilmClock({
    ...input,
    ...junctionInputsFor({ ...source, film }),
    opening: film.opening,
    closing: film.closing,
    stops: film.autoStops ? input.stops : film.stops,
    speeds: film.speeds,
    cameraKeys: film.cameraKeys,
    paramKeys: film.paramKeys,
    markerKeys: film.markerKeys,
  })

/**
 * The parts of the timeline that follow the playhead select the playback themselves: the timeline does not render at
 * each frame of a film that plays, they do. `frozen`: the playback it keeps while the export moves the playhead.
 */
export function useShownPlayback(frozen: Playback | null): Playback {
  return useAppStore((s) => frozen ?? s.playback)
}

/** The film time of the playhead. */
export const playheadOf = (playback: Playback, clock: FilmClock) => Math.min(playback.timeS ?? clock.timeAtProgress(playback.progress), clock.totalTime())

/** A notable place of the track (pass, summit, record) at its film time, on the ruler. */
export interface RulerPlace {
  timeS: number
  atM: number
  label: string
}

/** The film time under the mouse, kept apart from the timeline's state: only `HoverGuide` renders with it. */
export function createHover() {
  let timeS: number | null = null
  const listeners = new Set<() => void>()
  return {
    set(next: number | null) {
      if (next === timeS) return
      timeS = next
      for (const listener of listeners) listener()
    },
    get: () => timeS,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}

/** The store of the film time under the mouse (`createHover`). */
export type Hover = ReturnType<typeof createHover>

/** Closed SVG area under the profile at abscissas `xs`, one sub-path per run of known elevations. */
export function profileAreaPath(profile: ElevationProfile, xs: readonly number[]): string {
  const { ele, minEle, maxEle } = profile
  const span = Math.max(maxEle - minEle, PROFILE_MIN_SPAN_M)
  let d = ''
  let runStart = -1
  for (let i = 0; i <= ele.length; i++) {
    const known = i < ele.length && !Number.isNaN(ele[i])
    if (known) {
      const x = xs[i].toFixed(2)
      const y = (PROFILE_HEIGHT * (1 - 0.9 * ((ele[i] - minEle) / span))).toFixed(1)
      d += runStart < 0 ? `M${x} ${PROFILE_HEIGHT}L${x} ${y}` : `L${x} ${y}`
      if (runStart < 0) runStart = i
    } else if (runStart >= 0) {
      d += `L${xs[i - 1].toFixed(2)} ${PROFILE_HEIGHT}Z`
      runStart = -1
    }
  }
  return d
}
