/**
 * Marker keys of the film (`film.markerKeys`): the place along the track where the marker changes its look (ball,
 * figure or picture), cross-faded over a short stretch. Same anchor as the camera and parameter keys, the distance
 * along the film track; a key holds during a stop. Before the first key the marker is the one of the « Marqueur »
 * settings. A key replaces the shape, the figure and the picture, and may bring its own colours and size; label,
 * stick and animation stay those of the settings. Pure module (no three.js): `markerAt` is a function of the position alone, so a frame depends on the
 * film progress only (the export stays deterministic).
 */
import { inRange, isHexColor, oneOf } from '../core/guards'
import { smootherstep } from '../core/math'
import type { Track } from '../core/types'
import { trackPathOf } from '../flyover/path'
import { MARKER_BALL_STYLES, MARKER_FIGURE_CHOICES, MARKER_KINDS, MARKER_SHAPES, MARKER_SIZE_RANGE, markerMovesWithTime } from '../scene/markerSettings'
import type { MarkerBallStyle, MarkerFigureChoice, MarkerKind, MarkerSettings, MarkerShape } from '../scene/markerSettings'
import type { Film } from './model'

export interface FilmMarkerKey {
  id: string
  /** distance along the film track (metres, same scale as the camera keys): the middle of the cross-fade */
  atM: number
  kind: MarkerKind
  figure: MarkerFigureChoice
  /** picture of an 'image' look: id of the project media table (`film/media.ts`); none: the picture of the settings */
  imageId?: string
  /** ball and ring colour ('#rrggbb', '' = the track's); none: the colour of the settings */
  color?: string
  /** colour of the disc of a figure badge ('#rrggbb', '' = the track's); none: the colour of the settings */
  figureColor?: string
  /** multiplier of the on-screen size (`MARKER_SIZE_RANGE`); none: the size of the settings */
  size?: number
  /** style of a ball, shape of a figure badge, figure animated: none, those of the settings */
  ballStyle?: MarkerBallStyle
  shape?: MarkerShape
  animated?: boolean
  /** the look changes at once at the key, without the cross-fade (« Transition » › « Coupe franche »); none: the cross-fade */
  cut?: true
}

/** What a key holds as its look: a key is added with the one in effect, so adding it changes nothing on screen. */
export type MarkerKeyLook = Pick<FilmMarkerKey, 'kind' | 'figure' | 'imageId' | 'color' | 'figureColor' | 'size' | 'ballStyle' | 'shape' | 'animated'>

/** The settings of the « Marqueur » panel a key holds: changed on a key, they change the key (the picture and the others are the film's). */
export const KEY_SETTINGS = [
  'kind',
  'figure',
  'color',
  'figureColor',
  'size',
  'ballStyle',
  'shape',
  'animated',
] as const satisfies readonly (keyof MarkerKeyLook)[]

/**
 * The look of `key` as stored (its own colours and size stay unset when it has none), else the shape and figure of the
 * `base` settings with colours and size unset: they keep following the « Marqueur » panel.
 */
export function markerKeyLook(key: FilmMarkerKey | undefined, base: MarkerSettings): MarkerKeyLook {
  if (!key) return { kind: base.kind, figure: base.figure }
  const { kind, figure, imageId, color, figureColor, size, ballStyle, shape, animated } = key
  return { kind, figure, imageId, color, figureColor, size, ballStyle, shape, animated }
}

/**
 * Length of a cross-fade in film seconds at the average pace of the flight (`markerFadeM`): long enough to read as a
 * change of look rather than a pop, short enough to stay a detail of the shot.
 */
export const MARKER_FADE_S = 0.8

/** Metres of a cross-fade: `MARKER_FADE_S` of film at the average pace of the flight (the track over its duration). */
export function markerFadeM(lengthM: number, flightS: number): number {
  return flightS > 0 ? (lengthM * MARKER_FADE_S) / flightS : 0
}

/** The keys by position. */
export function sortedMarkerKeys(keys: readonly FilmMarkerKey[]): FilmMarkerKey[] {
  return [...keys].sort((a, b) => a.atM - b.atM)
}

const isOptionalColor = (color: unknown) => color === undefined || color === '' || isHexColor(color)

/** Shape, figure, picture, colours, size and cut of a loaded key (the id and the place are checked by the film). */
export function isValidMarkerLook(key: Record<string, unknown>): boolean {
  return (
    oneOf(MARKER_KINDS, key.kind) &&
    oneOf(MARKER_FIGURE_CHOICES, key.figure) &&
    (key.imageId === undefined || typeof key.imageId === 'string') &&
    isOptionalColor(key.color) &&
    isOptionalColor(key.figureColor) &&
    (key.size === undefined || inRange(key.size, MARKER_SIZE_RANGE)) &&
    (key.ballStyle === undefined || oneOf(MARKER_BALL_STYLES, key.ballStyle)) &&
    (key.shape === undefined || oneOf(MARKER_SHAPES, key.shape)) &&
    (key.animated === undefined || typeof key.animated === 'boolean') &&
    (key.cut === undefined || key.cut === true)
  )
}

/** What the marker shows between two looks: `from` fading into `to` (`mix` 0..1; the same object when settled). */
export interface MarkerBlend {
  from: MarkerSettings
  to: MarkerSettings
  mix: number
}

/**
 * The settings with the look of `key`; a picture look without a picture of its own keeps the one of the settings, and
 * so do the colours and the size the key does not set.
 */
export function withKey(base: MarkerSettings, key: FilmMarkerKey, imageOf: (id: string) => string): MarkerSettings {
  return {
    ...base,
    kind: key.kind,
    figure: key.figure,
    image: key.imageId ? imageOf(key.imageId) : base.image,
    color: key.color ?? base.color,
    figureColor: key.figureColor ?? base.figureColor,
    size: key.size ?? base.size,
    ballStyle: key.ballStyle ?? base.ballStyle,
    shape: key.shape ?? base.shape,
    animated: key.animated ?? base.animated,
  }
}

/** The playhead put on a key may fall short of it by a rounding: a cut shows from this much before the key (metres). */
const CUT_TOLERANCE_M = 1e-3

/**
 * The marker at `atM` metres: the look of the last key whose cross-fade (`fadeM` metres centred on the key, from the
 * start of the track at the earliest) has begun, fading in from the look before it (the previous key's, or `base`
 * before the first one) by smootherstep; a key with `cut` has no cross-fade and shows its look from the key on. `imageOf` gives the data URL of a media id ('' when unknown). Without a key
 * (or before the first), `base` itself.
 */
export function markerAt(
  film: Pick<Film, 'markerKeys'>,
  base: MarkerSettings,
  atM: number,
  fadeM: number,
  imageOf: (id: string) => string = () => '',
): MarkerBlend {
  const keys = sortedMarkerKeys(film.markerKeys)
  const start = (k: FilmMarkerKey) => (k.cut ? k.atM - CUT_TOLERANCE_M : Math.max(0, k.atM - fadeM / 2))
  let i = keys.length - 1
  while (i >= 0 && start(keys[i]) > atM) i--
  if (i < 0) return { from: base, to: base, mix: 1 }
  const to = withKey(base, keys[i], imageOf)
  const mix = fadeM > 0 && !keys[i].cut ? smootherstep((atM - start(keys[i])) / fadeM) : 1
  if (mix >= 1) return { from: to, to, mix: 1 }
  return { from: i > 0 ? withKey(base, keys[i - 1], imageOf) : base, to, mix }
}

/** A key can bring an animated or pulsing look: a held export frame must then be rendered again. */
export function markerKeysMoveWithTime(film: Pick<Film, 'markerKeys'>, base: MarkerSettings): boolean {
  return markerMovesWithTime(base) || film.markerKeys.some((k) => markerMovesWithTime(withKey(base, k, () => '')))
}

/**
 * Where the film track changes track, in metres along it: the cuts between the stages « À la suite » (`cutsM`), else
 * the start of each segment after the first (the days of a track chained with « Enchaîner en un seul parcours »).
 */
export function junctionsM(track: Track | undefined, cutsM?: readonly number[]): number[] {
  if (cutsM && cutsM.length > 0) return [...cutsM]
  if (!track || track.segments.length < 2) return []
  const { dist } = trackPathOf(track)
  const out: number[] = []
  let index = 0
  for (const segment of track.segments.slice(0, -1)) {
    index += segment.points.length
    if (index < dist.length) out.push(dist[index])
  }
  return out
}
