/**
 * Film overlay drawing: the widgets, pure and synchronous functions of (frame values, settings, frame size) onto a 2D
 * canvas context. `drawOverlay` (`compose.ts`) lays them out for a frame; the preview and the video export call that
 * same function, so the film shows what the preview shows.
 *
 * Every dimension derives from the frame size: 1 u = 1 % of its shorter side, safe margins = 5 % of each side.
 * No DOM access: fonts and the logo image are loaded beforehand (`assets.ts`). What is timed in film seconds reads
 * the film time of the frame (`OverlayTime`); the live values follow the progress (`OverlayFrame`).
 * Photos and video clips of the timeline are drawn even while the rest of the overlay is off.
 */
import { smoothstep } from '../core/math'
import type { ClockJunction, FilmClock } from '../film/clock'
import { keyEase } from '../flyover/cameraKeys'
import { besideOpening } from '../flyover/openingStyle'
import type { ElevationProfile } from '../flyover/path'
import { profileSpan, profileTextS } from '../flyover/profileEnding'
import type { ProfileEnding } from '../flyover/profileEnding'
import { MISSING_COLOR } from '../flyover/trackColor'
import type { TrackLegend } from '../flyover/trackColor'
import { fillTemplate } from '../film/junctions'
import type { DayCardField, FilmMedia, FilmText, TransitionDip } from '../film/model'
import type { Sequence } from '../flyover/sequence'
import type { DayFigures } from '../film/days'
import { getLanguage, t } from '../i18n'
import type { MessageKey } from '../i18n'
import { formatTrackDate } from '../i18n/format'
import { formatClock, formatDistance, formatDuration, formatNumber, formatPace } from '../ui/format'
import type { WeatherSummary } from '../weather/series'
import type { BilanCumul, LeaderboardRow, OverlayFrame, OverlayTrack, OverlayTrackStats } from './data'
import type {
  CardExtras,
  CardFigure,
  CardWindow,
  CounterId,
  CreditsPosition,
  EndCardSettings,
  TitleCardSettings,
  OverlayAnchor,
  OverlayFontId,
  OverlayOverrides,
  OverlaySettings,
  TextAnimation,
  WidgetOffset,
} from './settings'
import {
  CARD_FADE_OUT,
  CARD_FIGURES,
  COUNTER_IDS,
  BILAN_CARD_FIGURES,
  DEFAULT_TEXT_BACKING,
  END_CARD_FIGURES,
  SAFE_MARGIN,
  fitWindow,
  withProfileEnding,
} from './settings'
import { GLASS_SHEEN, GLASS_SPREAD, OVERLAY_FONT_FAMILIES, parseColor, resolveOverlayTheme, softTextOf } from './themes'
import type { OverlayTheme } from './themes'
import type { Rect } from './structures'

/** On screen (preview) or offscreen (video export). */
export type OverlayContext2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

/** Size of the frame in the context's user units (CSS pixels in the preview, video pixels in the export). */
export interface OverlaySize {
  width: number
  height: number
}

/** A decoded image and its size. */
export interface OverlayImage {
  image: CanvasImageSource
  width: number
  height: number
}

/** Decoded images used by the overlay (loaded asynchronously before drawing). */
export interface OverlayAssets {
  /** decoded images of the logos, by place in `OverlaySettings.logos` (null: none or unreadable) */
  logos?: readonly (OverlayImage | null)[]
  /** decoded picture of a photo of the timeline (`FilmMedia.src`), undefined while it is not loaded */
  photo?: (src: string) => OverlayImage | undefined
  /** frame of a video clip of the timeline at `clipS` seconds in its file (`clipTimeS`), undefined while it is not ready */
  video?: (item: FilmMedia, clipS: number) => OverlayImage | undefined
  /** decoded picture of a card (`CardExtras.image`), undefined while it is not loaded */
  cardImage?: (dataUrl: string) => OverlayImage | undefined
}

/** Where a frame is in the film: film time and the lengths of the film clock (seconds at ×1). */
export interface OverlayTime {
  /** film time of the frame, from the very first frame (opening shot included) */
  timeS: number
  /** opening shot, flight (stops included) and whole film */
  openingS: number
  flightS: number
  totalS: number
  /** the film starts in another way than with its title card: how much of the widgets shows meanwhile (`besideOpening`) */
  besideOpening?: number
  /** film times of the cuts between stages « À la suite » (none otherwise) */
  cutsS?: readonly number[]
  /** the junctions at those cuts, in the same order: the dip of a held transition, the end of a stage card */
  junctions?: readonly OverlayJunction[]
  /** film times the cards of the days of a multi-day track appear (`ClockDay.cardS`; none otherwise) */
  dayCardsS?: readonly number[]
  /** the film ends on the profile (`FilmClock.profileEnding`) */
  profileEnding?: ProfileEnding
}

/** What the overlay reads of a junction placed on the clock (`ClockJunction`). */
export type OverlayJunction = Pick<ClockJunction, 'kind' | 'startS' | 'holdStartS' | 'holdEndS' | 'endS'>

/** What the overlay reads from the film clock (`FilmClock`). */
export interface OverlayClock {
  openingS: number
  openingStyle?: FilmClock['openingStyle']
  flightS: number
  totalTime(): number
  timeAtProgress(progress: number): number
  cuts?: readonly { timeS: number }[]
  junctions?: readonly OverlayJunction[]
  days?: readonly { cardS: number }[]
  profileEnding?: ProfileEnding | null
}

/** Film time of a frame shown at `progress` and film time `timeS` (null: set from the progress, as the playback does). */
export function overlayTime(clock: OverlayClock, progress: number, timeS: number | null): OverlayTime {
  const time: OverlayTime = { timeS: timeS ?? clock.timeAtProgress(progress), openingS: clock.openingS, flightS: clock.flightS, totalS: clock.totalTime() }
  const { openingStyle = 'carte', openingS } = clock
  if (openingStyle !== 'carte') time.besideOpening = besideOpening({ openingStyle, openingS }, time.timeS)
  if (clock.cuts && clock.cuts.length > 0) time.cutsS = clock.cuts.map((c) => c.timeS)
  if (clock.junctions && clock.junctions.length > 0) time.junctions = clock.junctions
  if (clock.days && clock.days.length > 0) time.dayCardsS = clock.days.map((d) => d.cardS)
  if (clock.profileEnding) time.profileEnding = clock.profileEnding
  return time
}

/** A film reduced to its flight, one second long: film time = progress (no clock at hand, tests). */
export function progressTime(progress: number): OverlayTime {
  return { timeS: progress, openingS: 0, flightS: 1, totalS: 1 }
}

/** What the overlay draws beyond the values of the track. */
export interface OverlayExtras {
  /** where the frame is in the film; default `progressTime(frame.progress)` */
  time?: OverlayTime
  /** texts of the timeline (`settings.film.texts`), drawn inside their window */
  texts?: readonly FilmText[]
  /** photos and clips of the timeline (`settings.film.media`), drawn inside their window once their picture or frame is loaded */
  media?: readonly FilmMedia[]
  /** full credits of the sources in the film (`overlayCredits`): in the corner with `credits.mode` « full », and at the end of the film always */
  credits?: readonly string[]
  /** short form of the credits (`overlayShortCredits`), in the corner with `credits.mode` « short » */
  shortCredits?: readonly string[]
  /** short credits of the sources whose terms ask for a permanent credit (`overlayPermanentCredits`), kept in the corner with `credits.mode` « end » */
  permanentCredits?: readonly string[]
  /** ghost-race leaderboard at the frame's progress (`leaderboardRows`), drawn while `settings.leaderboard` is on */
  leaderboard?: readonly LeaderboardRow[]
  /** dip to black or white of a shot transition at the frame's time (`transitionDipAt`), drawn even while the overlay is off */
  dip?: TransitionDip | null
  /** card of the stage starting « À la suite » (`stageCardAt`), drawn inside its window, over the dip, even while the overlay is off */
  stage?: StageCard | null
  /** card of the day starting in a multi-day track (`dayCardAt`), drawn inside its window */
  day?: DayCard | null
  /** keep the margins of the format (`video.margins`): 5 % on each side, and in the vertical formats the areas the feeds
   * cover; false: the widgets go near the edges (`EDGE_MARGIN`). Default true */
  margins?: boolean
  /**
   * The canvas holds the overlay alone, over the 3D view (the preview): each glass panel is given here for the page to blur
   * the view behind it. Absent, the canvas holds the frame (an export) and the overlay blurs it itself (`blurBehind`).
   */
  frost?: FrostSink
  /** colour of the 3D marker ('#rrggbb'): the position dot of the profile and the mini-map, until they have their own */
  markerColor?: string
  /** legend of the track colouring (`trackLegend`) and its place, drawn even while the overlay is off */
  trackLegend?: OverlayTrackLegend | null
  /** second legend, the data ribbon's, when it shows another quantity than the line's colouring */
  ribbonLegend?: OverlayTrackLegend | null
  /** how much of the weather panel shows (the « Météo » keys, 0–1); absent: all of it */
  weatherOpacity?: number
  /** the whole film's profile, for the film that ends on it (`time.profileEnding`) */
  endProfile?: EndProfile
}

/** Profile of the whole film: its cuts between stages (metres) are marked under the line. */
export interface EndProfile {
  profile: ElevationProfile
  lengthM: number
  cutsM: readonly number[]
}

/** Legend of the track colouring as the overlay draws it: the values, and the anchor chosen for it. */
export interface OverlayTrackLegend extends TrackLegend {
  anchor: OverlayAnchor
  /** « Position libre », a share of the safe area from the anchor (`trackLegendFree`) */
  free?: WidgetOffset
}

/** The figures of a day or stage card that `fields` chooses (distance, D+, time, start), those it has. */
function figureCells(
  p: Painter,
  m: ReturnType<typeof cellMetrics>,
  figures: { distanceM: number; ascentM?: number; durationS?: number; startTime?: number; utcOffsetMin?: number },
  fields: Record<DayCardField, boolean>,
): Cell[] {
  const stats: [string, CounterText | null][] = [
    [t('overlay.draw.stat.distance'), fields.distance ? splitUnit(formatDistance(figures.distanceM)) : null],
    [t('overlay.draw.stat.ascent'), fields.ascent && figures.ascentM !== undefined ? { value: formatNumber(figures.ascentM), unit: 'm' } : null],
    [t('overlay.draw.stat.duration'), fields.duration && figures.durationS !== undefined ? { value: formatDuration(figures.durationS), unit: '' } : null],
    [
      t('overlay.draw.stat.start'),
      fields.start && figures.startTime !== undefined ? { value: formatClock(figures.startTime, figures.utcOffsetMin), unit: '' } : null,
    ],
  ]
  return stats.flatMap(([label, text]) => (text ? [makeCell(p, m, label, text, text)] : []))
}

/**
 * Card of a stage « À la suite »: name, number, date and figures of its track, shown from `startS` for `durationS`,
 * as the automatic card, or as `text` and `subtitle` (`fillTemplate`) when the film gives them.
 */
export interface StageCard {
  name: string
  /** 0 for the first stage */
  index: number
  count: number
  /** recorded start (ms since epoch) */
  startTime?: number
  /** `Track.utcOffsetMin` of the stage: the clock its start is read on */
  utcOffsetMin?: number
  distanceM: number
  ascentM?: number
  startS: number
  durationS: number
  anchor: OverlayAnchor
  size: number
  text?: string
  subtitle?: string
  color?: string
  font?: OverlayFontId
  /** the figures of the automatic card, as for the day cards */
  fields: Record<DayCardField, boolean>
  /** recorded time of the stage (seconds), its weather when fetched */
  outingS?: number
  weather?: WeatherSummary
}

/** Card of a day of a multi-day track (`dayCardAt`): its figures and how the film wants them shown, from `startS` for `durationS`. */
export interface DayCard {
  figures: DayFigures
  startS: number
  durationS: number
  anchor: OverlayAnchor
  size: number
  fields: Readonly<Record<DayCardField, boolean>>
  /** title with `{n}`, `{count}` and `{date}` (`fillTemplate`); absent: « Jour n » */
  title?: string
  /** colours, fonts and text backing over the overlay's (`FilmDayCards.overrides`) */
  overrides?: OverlayOverrides
  /** free position from the anchor, share of the safe area (`FilmDayCards.free`) */
  free?: WidgetOffset
}

/**
 * The date stamp of a « Bilan »: the date of the outing being drawn, its name under it, in the corner, from its cut to the
 * next one (the end of the flight for the last); null before the flight, without a « Bilan », or past it.
 */
export function bilanStampAt(sequence: Sequence, time: OverlayTime): FilmText | null {
  if (!sequence.bilan) return null
  const starts = [time.openingS, ...(time.cutsS ?? [])]
  let k = starts.length - 1
  while (k >= 0 && time.timeS < starts[k]) k--
  const stage = sequence.stages[k]
  if (!stage) return null
  const endS = time.junctions?.[k]?.holdStartS ?? starts[k + 1] ?? time.openingS + time.flightS
  if (!(endS > starts[k])) return null
  const { name, stats } = stage.track
  return {
    id: `stamp-${k}`,
    startS: starts[k],
    durationS: endS - starts[k],
    text: stats.startTime === undefined ? name : formatLongDate(stats.startTime, stage.track.utcOffsetMin),
    subtitle: stats.startTime === undefined ? undefined : name,
    anchor: 'bottom-left',
    size: 0.8,
  }
}

export { SAFE_MARGIN }
/** Fade lengths of the cards, as fractions of the flight. */
export const CARD_FADE_IN = 0.01
export { CARD_FADE_OUT }
/** Fade in and out of a timeline text or photo (seconds, at most a quarter of its duration each). */
export const TEXT_FADE_S = 0.4
/** Ken Burns move of a full-screen photo: zoom at one end (1 at the other), largest pan (fraction of the picture side). */
export const KEN_BURNS_ZOOM = 1.1
const KEN_BURNS_PAN = 0.04
/** Smallest elevation range drawn full height (a flat track stays flat), as in the timeline profile. */
export const PROFILE_MIN_SPAN_M = 100
/** Longer side of the mini-map at size 1 (u), and its most elongated box (longer side / shorter side). */
const MINIMAP_SIDE_U = 20
const MINIMAP_MAX_RATIO = 1.6

/** Short labels drawn in the film. */
export const COUNTER_LABELS: Record<CounterId, string> = {
  get distance() {
    return t('overlay.draw.counter.distance')
  },
  get altitude() {
    return t('overlay.draw.counter.altitude')
  },
  get ascent() {
    return t('overlay.draw.counter.ascent')
  },
  get time() {
    return t('overlay.draw.counter.time')
  },
  get speed() {
    return t('overlay.draw.counter.speed')
  },
  get heartRate() {
    return t('overlay.draw.counter.heartRate')
  },
  get slope() {
    return t('overlay.draw.counter.slope')
  },
  get clock() {
    return t('overlay.draw.counter.clock')
  },
  get pace() {
    return t('overlay.draw.counter.pace')
  },
  get power() {
    return t('overlay.draw.counter.power')
  },
  get temperature() {
    return t('overlay.draw.counter.temperature')
  },
  get outings() {
    return t('overlay.draw.counter.outings')
  },
}

// ---------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------

/** smoothstep over [0, length]; a step at 0 for a zero length */
const ramp = (x: number, length: number) => (length > 0 ? smoothstep(0, length, x) : x > 0 ? 1 : 0)

/**
 * Opening card: fades in from the first frame of the film, out before `end` of the flight (fraction of the
 * flight after the opening shot); so it is shown over the whole opening shot, then a little into the flight.
 */
export function titleCardOpacity(time: OverlayTime, end: number): number {
  const endS = time.openingS + end * time.flightS
  const t = time.timeS
  if (t >= endS) return 0
  const fadeIn = Math.min(CARD_FADE_IN * time.flightS, endS / 4)
  const fadeOut = Math.min(CARD_FADE_OUT * time.flightS, endS / 3)
  return ramp(t, fadeIn) * ramp(endS - t, fadeOut)
}

/** Closing card: fades in after `start` of the flight, stays until the end of the film (closing shot included). */
export function endCardOpacity(time: OverlayTime, start: number): number {
  const startS = time.openingS + start * time.flightS
  return time.timeS <= startS ? 0 : ramp(time.timeS - startS, CARD_FADE_OUT * time.flightS)
}

/**
 * Opacity of the opening card of `card` (its settings): where its block was placed on the timeline (`window`) it fades
 * in and out inside it; else as `titleCardOpacity`, from the first frame to `end` of the flight.
 */
export function titleCardOpacityOf(time: OverlayTime, card: Pick<TitleCardSettings, 'end' | 'window'>): number {
  if (!card.window) return titleCardOpacity(time, card.end)
  const { startS, endS } = fitWindow(card.window, time.totalS)
  const t = time.timeS
  if (t < startS || t >= endS) return 0
  const fadeIn = Math.min(CARD_FADE_IN * time.flightS, (endS - startS) / 4)
  const fadeOut = Math.min(CARD_FADE_OUT * time.flightS, (endS - startS) / 3)
  return ramp(t - startS, fadeIn) * ramp(endS - t, fadeOut)
}

/**
 * Opacity of the closing card: placed on the timeline (`window`) it fades in and out inside it (it stays to the last
 * frame when its window ends with the film); else as `endCardOpacity`, from `start` of the flight to the end. The title and
 * the figures of the profile ending come in when the line is nearly in place.
 */
export function endCardOpacityOf(time: OverlayTime, card: Pick<EndCardSettings, 'start' | 'window'>): number {
  if (time.profileEnding) return ramp(time.timeS - profileTextS(time.profileEnding), TEXT_IN_S)
  if (!card.window) return endCardOpacity(time, card.start)
  const { startS, endS } = fitWindow(card.window, time.totalS)
  const t = time.timeS
  if (t <= startS || (t >= endS && endS < time.totalS)) return 0
  const fade = CARD_FADE_OUT * time.flightS
  return ramp(t - startS, fade) * (endS >= time.totalS ? 1 : ramp(endS - t, fade))
}

/** Lines of the rolling credits: trimmed, blank ones dropped. */
export function creditLines(credits: string | undefined): string[] {
  return (credits ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}

/**
 * How far the rolling credits are, 0–1: the card first holds still while it fades in, then card and credits roll
 * up until the end of the film (the last line leaves the frame on the last frame).
 */
export function creditsRollProgress(time: OverlayTime, start: number, window?: CardWindow): number {
  const placed = window && fitWindow(window, time.totalS)
  const startS = placed ? placed.startS : time.openingS + start * time.flightS
  const rollS = (placed ? Math.min(placed.endS, time.totalS) : time.totalS) - startS
  const holdS = CARD_FADE_OUT * time.flightS
  if (rollS <= holdS) return 0
  return Math.min(1, Math.max(0, (time.timeS - startS - holdS) / (rollS - holdS)))
}

/** Seconds at the end of the film that carry the full credits when no roll does (at most a quarter of the film). */
export const END_SOURCES_S = 5

/** Film time the full credits start to come in. */
const endSourcesS = (time: OverlayTime): number => time.totalS - Math.min(END_SOURCES_S, time.totalS / 4)

/** Opacity of the full credits along the bottom edge: they fade in over the last seconds of the film, whatever the closing card's window. */
export function endSourcesOpacity(time: OverlayTime): number {
  const startS = endSourcesS(time)
  return ramp(time.timeS - startS, Math.min(1, (time.totalS - startS) / 2))
}

/** Seconds the live widgets take to leave a film that ends on the profile. */
const LIVE_OUT_S = 0.6

/**
 * Opacity of the live widgets of a film that ends on the profile: gone when the line leaves the relief, and when the full
 * credits come in, whichever is first (a closing shot shorter than the credits).
 */
export function liveBesideEnding(time: OverlayTime): number {
  if (!time.profileEnding) return 1
  return 1 - ramp(time.timeS - (Math.min(time.profileEnding.startS, endSourcesS(time)) - LIVE_OUT_S), LIVE_OUT_S)
}

/** Where a text is in its entrance or its exit: `HIDDEN` or `SHOWN` at the ends. */
export interface TextMotion {
  opacity: number
  /** how far below its place it is, 0 (in place) to 1 (`TEXT_SLIDE_U`) */
  offsetY: number
  /** share of its width uncovered, from the left */
  reveal: number
}
export const HIDDEN: TextMotion = { opacity: 0, offsetY: 0, reveal: 1 }
export const SHOWN: TextMotion = { opacity: 1, offsetY: 0, reveal: 1 }

/** Entrance and exit of a text (seconds, at most a third of its time on screen each), and how far it slides (u). */
export const TEXT_IN_S = 0.5
export const TEXT_OUT_S = 0.3
const TEXT_SLIDE_U = 2.4

/**
 * A text at `progress` (0–1) of its entrance, or of what is left of its exit: the exit is the entrance played backwards.
 * The easings are those of the keyframes (`keyEase`). « Fondu » is not here: it keeps the lengths each kind of text always
 * had, so an older film stays the same (`titleCardOpacityOf`, `endCardOpacityOf`, `filmTextOpacity`).
 */
export function textMotion(animation: Exclude<TextAnimation, 'fondu'>, progress: number): TextMotion {
  switch (animation) {
    case 'aucune':
      return SHOWN
    case 'fondu-glissement': {
      const k = keyEase('arrivee-douce', progress)
      return { ...SHOWN, opacity: k, offsetY: 1 - k }
    }
    case 'revelation':
      return progress <= 0 ? HIDDEN : { ...SHOWN, reveal: keyEase('douce', progress) }
  }
}

/** How much of the picture a text takes: the live widgets give way to a card by as much. */
export const coverOf = (motion: TextMotion): number => motion.opacity * motion.reveal

/** A text shown between two film times; `stays`: to the last frame, without an exit. */
interface TextSpan {
  startS: number
  endS: number
  stays?: boolean
}

function motionIn({ startS, endS, stays }: TextSpan, timeS: number, animation: Exclude<TextAnimation, 'fondu'>): TextMotion {
  if (timeS < startS || (timeS >= endS && !stays)) return HIDDEN
  const third = (endS - startS) / 3
  const entrance = (timeS - startS) / Math.min(TEXT_IN_S, third)
  const exit = stays ? 1 : (endS - timeS) / Math.min(TEXT_OUT_S, third)
  return textMotion(animation, Math.min(entrance, exit))
}

const titleSpan = (time: OverlayTime, card: Pick<TitleCardSettings, 'end' | 'window'>): TextSpan =>
  card.window ? fitWindow(card.window, time.totalS) : { startS: 0, endS: time.openingS + card.end * time.flightS }

function endSpan(time: OverlayTime, card: Pick<EndCardSettings, 'start' | 'window'>): TextSpan {
  const span = time.profileEnding
    ? { startS: profileTextS(time.profileEnding), endS: time.totalS }
    : card.window
      ? fitWindow(card.window, time.totalS)
      : { startS: time.openingS + card.start * time.flightS, endS: time.totalS }
  return { ...span, stays: span.endS >= time.totalS }
}

/** The opening card at film time `time`, in or out of its window. */
export function titleCardMotion(time: OverlayTime, card: Pick<TitleCardSettings, 'end' | 'window'>, animation: TextAnimation): TextMotion {
  if (animation === 'fondu') return { ...SHOWN, opacity: titleCardOpacityOf(time, card) }
  return motionIn(titleSpan(time, card), time.timeS, animation)
}

/** The closing card at film time `time`, in or out of its window. */
export function endCardMotion(time: OverlayTime, card: Pick<EndCardSettings, 'start' | 'window'>, animation: TextAnimation): TextMotion {
  if (animation === 'fondu') return { ...SHOWN, opacity: endCardOpacityOf(time, card) }
  return motionIn(endSpan(time, card), time.timeS, animation)
}

/** A text of the timeline, or the card of a stage or of a day, at film time `timeS`: its own animation, else the `common` one. */
export function filmTextMotion(text: Pick<FilmText, 'startS' | 'durationS' | 'animation'>, timeS: number, common: TextAnimation): TextMotion {
  const animation = text.animation ?? common
  if (animation === 'fondu') return { ...SHOWN, opacity: filmTextOpacity(text, timeS) }
  return motionIn({ startS: text.startS, endS: text.startS + text.durationS }, timeS, animation)
}

/** What tells two frames of a text apart: its opacity, and how far it is from its place while it moves. */
export const motionState = ({ opacity, offsetY, reveal }: TextMotion): number[] => (offsetY > 0 || reveal < 1 ? [opacity, offsetY, reveal] : [opacity])

/**
 * How much the live widgets give way to the opening card: as much as it covers, and all of it while a card that opens the
 * film (it starts within the opening shot) comes in, so no widget shows before the title and leaves when it comes.
 */
export function titleCoverOf(time: OverlayTime, card: Pick<TitleCardSettings, 'end' | 'window'>, animation: TextAnimation): number {
  const { startS, endS } = titleSpan(time, card)
  const inS = animation === 'fondu' ? Math.min(CARD_FADE_IN * time.flightS, (endS - startS) / 4) : Math.min(TEXT_IN_S, (endS - startS) / 3)
  return startS <= time.openingS && time.timeS < Math.min(startS + inS, endS) ? 1 : coverOf(titleCardMotion(time, card, animation))
}

/**
 * Opacity of the opening or closing card at film time `time` (the larger one), each on its own switch (overlay on or
 * off). Pure function of the time and the settings: the live widgets give way to the cards.
 */
export function cardOpacityAt(time: OverlayTime, settings: OverlaySettings): number {
  const title = settings.title.enabled ? titleCardOpacityOf(time, settings.title) : 0
  const end = settings.end.enabled ? endCardOpacityOf(time, settings.end) : 0
  return Math.max(title, end)
}

/** Opacity of a timeline text at film time `timeS`: 0 outside [startS, startS + durationS), short fades at both ends. */
export function filmTextOpacity(text: Pick<FilmText, 'startS' | 'durationS'>, timeS: number): number {
  const local = timeS - text.startS
  if (local < 0 || local >= text.durationS) return 0
  const fade = Math.min(TEXT_FADE_S, text.durationS / 4)
  return ramp(local, fade) * ramp(text.durationS - local, fade)
}

/**
 * Opacities of what the overlay times in film seconds at `time` (opening and closing cards, timeline texts and
 * photos, the dip of a shot transition, plus the time itself while a full-screen photo moves or a video clip plays):
 * two frames of one progress with the same values draw the same overlay, so the export may repeat a held frame.
 */
export function overlayTimedState(
  chosen: OverlaySettings,
  texts: readonly FilmText[],
  time: OverlayTime,
  media: readonly FilmMedia[] = [],
  dipAlpha = 0,
): number[] {
  const { profileEnding } = time
  const settings = profileEnding ? withProfileEnding(chosen) : chosen
  const photos = media.flatMap((item) => {
    const opacity = filmTextOpacity(item, time.timeS)
    const moving = item.kind === 'video' || (item.layout === 'plein-ecran' && item.kenBurns)
    return opacity > 0 && moving ? [opacity, time.timeS] : [opacity]
  })
  const dip = dipAlpha > 0 ? [dipAlpha] : []
  // the cards and the timeline texts show with the overlay off too
  const title = settings.title.enabled ? titleCardMotion(time, settings.title, settings.textAnimation) : HIDDEN
  const end = settings.end.enabled ? endCardMotion(time, settings.end, settings.textAnimation) : HIDDEN
  // the rolling credits move while the card is on
  const roll = end.opacity > 0 && creditLines(settings.end.credits).length > 0 ? [creditsRollProgress(time, settings.end.start, settings.end.window)] : []
  // the full credits fade in over the last seconds of the film, unless the roll of the closing card carries them
  const sources = settings.end.enabled && creditLines(settings.end.credits).length > 0 ? 0 : endSourcesOpacity(time)
  return [
    ...motionState(title),
    ...motionState(end),
    ...(sources > 0 ? [sources] : []),
    ...(profileEnding ? [liveBesideEnding(time)] : []),
    ...roll,
    // the live widgets leave and the profile comes in while the line moves
    ...(profileEnding && time.timeS > profileEnding.startS ? [Math.min(time.timeS, profileEnding.startS + profileEnding.moveS)] : []),
    ...texts.flatMap((text) => motionState(filmTextMotion(text, time.timeS, settings.textAnimation))),
    ...photos,
    ...dip,
  ]
}

/**
 * A full-screen photo or clip at full opacity at film time `timeS` whose picture or frame is decoded (`ready`): its crop
 * always fills the frame (`kenBurnsCrop`), a photo is a JPEG and the export decodes a clip's frames without alpha (over
 * black, `createExportVideos`), so nothing under it shows and the export need not render the 3D view.
 */
export function mediaCoversFrame(media: readonly FilmMedia[], timeS: number, ready: (item: FilmMedia) => boolean): boolean {
  return media.some((item) => item.layout === 'plein-ecran' && filmTextOpacity(item, timeS) >= 1 && ready(item))
}

/** Part of a picture drawn over the frame (source rectangle of `drawImage`). */
export interface Crop {
  sx: number
  sy: number
  sw: number
  sh: number
}

/**
 * Part of a picture (`iw` × `ih`) shown over a whole frame (`fw` × `fh`) at `t` ∈ [0, 1] of its window: cropped to
 * cover the frame and, with the Ken Burns `move`, zoomed in or out between 1 and `KEN_BURNS_ZOOM` and panned
 * diagonally at constant speed, the direction picked from `seed` (each photo moves its own way, the same in every
 * frame); centred and still without it. Always inside the picture.
 */
export function kenBurnsCrop(iw: number, ih: number, fw: number, fh: number, t: number, seed: number, move: boolean): Crop {
  const cover = Math.max(fw / iw, fh / ih)
  const variant = ((Math.trunc(seed) % 8) + 8) % 8
  const e = move ? Math.min(1, Math.max(0, t)) : 0.5
  const zoom = move ? (variant % 2 === 0 ? 1 + (KEN_BURNS_ZOOM - 1) * e : KEN_BURNS_ZOOM - (KEN_BURNS_ZOOM - 1) * e) : 1
  const sw = Math.min(iw, fw / (cover * zoom))
  const sh = Math.min(ih, fh / (cover * zoom))
  // -1 .. 1 across the window, at most the slack on each side
  const f = 2 * e - 1
  const panX = (variant & 2 ? 1 : -1) * f * Math.min((iw - sw) / 2, KEN_BURNS_PAN * iw)
  const panY = (variant & 4 ? 1 : -1) * f * Math.min((ih - sh) / 2, KEN_BURNS_PAN * ih)
  return { sx: (iw - sw) / 2 + panX, sy: (ih - sh) / 2 + panY, sw, sh }
}

/** Small stable number from an id (the Ken Burns direction of a photo). */
function seedOf(id: string): number {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0
  return Math.abs(h)
}

/** Seconds -> "1:05:09" (hours always shown, so the counter keeps its width). */
export function formatElapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

/**
 * Recorded instant -> "12 juillet 2025" ("1er" for the first day) or "12 July 2025": on the clock of the recording when
 * its offset to UTC is given (`Track.utcOffsetMin`), else in the browser time zone.
 */
export function formatLongDate(ms: number, utcOffsetMin?: number): string {
  const own = utcOffsetMin !== undefined
  const date = new Date(own ? ms + utcOffsetMin * 60_000 : ms)
  const day = own ? date.getUTCDate() : date.getDate()
  return t('overlay.draw.date', {
    day: day === 1 ? t('overlay.draw.firstDay') : day,
    month: formatTrackDate(ms, { month: 'long' }, utcOffsetMin),
    year: own ? date.getUTCFullYear() : date.getFullYear(),
  })
}

export interface CounterText {
  value: string
  unit: string
}

/** "12,4 km" -> { value: "12,4", unit: "km" } (the unit follows the last ordinary space). */
export function splitUnit(text: string): CounterText {
  const i = text.lastIndexOf(' ')
  return i < 0 ? { value: text, unit: '' } : { value: text.slice(0, i), unit: text.slice(i + 1) }
}

/** "≈ " before a time estimated from a planned departure, nothing before a recorded one. */
function estimatedMark(track: OverlayTrack): string {
  return track.stats.timesEstimated ? '≈ ' : ''
}

/** Text of a counter at this frame; null when the track does not record what it needs. */
export function counterText(id: CounterId, frame: OverlayFrame): CounterText | null {
  // a « Bilan »: the figures that add up over the outings drawn so far, nothing else
  if (frame.cumul) return cumulText(id, frame.cumul, frame.track)
  switch (id) {
    case 'distance':
      return splitUnit(formatDistance(frame.distanceM))
    case 'altitude':
      return frame.ele === undefined ? null : { value: formatNumber(frame.ele), unit: 'm' }
    case 'ascent':
      return frame.ascentM === undefined ? null : { value: formatNumber(frame.ascentM), unit: 'm' }
    case 'time':
      return frame.elapsedS === undefined ? null : { value: estimatedMark(frame.track) + formatElapsed(frame.elapsedS), unit: '' }
    case 'speed':
      return frame.speedKmh === undefined ? null : { value: formatNumber(frame.speedKmh, 1), unit: 'km/h' }
    case 'heartRate':
      return frame.heartRate === undefined ? null : { value: formatNumber(frame.heartRate), unit: 'bpm' }
    case 'slope':
      return frame.slopePct === undefined ? null : { value: formatNumber(frame.slopePct), unit: '%' }
    case 'clock':
      return frame.clockMs === undefined ? null : { value: estimatedMark(frame.track) + formatClock(frame.clockMs, frame.track.stats.utcOffsetMin), unit: '' }
    case 'pace': {
      // stopped: the pace of a walker who does not move would be endless
      const pace = formatPace(frame.speedKmh)
      return frame.speedKmh === undefined ? null : { value: pace ?? '–', unit: 'min/km' }
    }
    case 'power':
      return frame.powerW === undefined ? null : { value: formatNumber(frame.powerW), unit: 'W' }
    case 'temperature':
      return frame.temperatureC === undefined ? null : { value: formatNumber(frame.temperatureC), unit: '°C' }
    case 'outings':
      return null
  }
}

/** The counters of a « Bilan »: the outings drawn so far and their distance, D+ and time, those the outings record. */
function cumulText(id: CounterId, cumul: BilanCumul, track: OverlayTrack): CounterText | null {
  switch (id) {
    case 'outings':
      return { value: String(cumul.outings), unit: '' }
    case 'distance':
      return splitUnit(formatDistance(cumul.distanceM))
    case 'ascent':
      return cumul.ascentM === undefined ? null : { value: formatNumber(cumul.ascentM), unit: 'm' }
    case 'time':
      return cumul.durationS === undefined ? null : { value: estimatedMark(track) + formatElapsed(cumul.durationS), unit: '' }
    default:
      return null
  }
}

/** Widest text a counter takes during the flyover, so its cell keeps one width (digits measured as "0"). */
export function counterTemplate(id: CounterId, track: OverlayTrack): CounterText {
  const s = track.stats
  switch (id) {
    case 'distance':
      return splitUnit(formatDistance(Math.max(s.distanceM, 999)))
    case 'altitude': {
      // near or below sea level the lowest point is the widest text (« −412 » against « 35 »)
      const highest = formatNumber(s.maxEleM ?? 0)
      const lowest = formatNumber(s.minEleM ?? 0)
      return { value: lowest.length > highest.length ? lowest : highest, unit: 'm' }
    }
    case 'ascent':
      return { value: formatNumber(s.ascentM ?? 0), unit: 'm' }
    case 'time':
      return { value: estimatedMark(track) + formatElapsed(s.durationS ?? 0), unit: '' }
    case 'speed':
      return { value: formatNumber(Math.max(10, s.maxSpeedKmh ?? 0), 1), unit: 'km/h' }
    case 'heartRate':
      return { value: '000', unit: 'bpm' }
    case 'slope':
      return { value: '−00', unit: '%' }
    case 'clock':
      return { value: estimatedMark(track) + formatClock(Date.UTC(2000, 0, 1, 23, 59)), unit: '' }
    case 'pace':
      return { value: '00:00', unit: 'min/km' }
    case 'power':
      return { value: '0000', unit: 'W' }
    case 'temperature':
      return { value: '−00', unit: '°C' }
    case 'outings':
      return { value: String(Math.max(1, s.outings ?? 0)), unit: '' }
  }
}

export interface LayoutItem {
  anchor: OverlayAnchor
  width: number
  height: number
  /** free position in frame units, from the anchor's corner of the safe area towards the inside (right / down when centred) */
  offset?: WidgetOffset
}

/**
 * Top-left corner of each item inside the safe area. Items sharing an anchor are stacked vertically in
 * order, `gap` apart: from the top edge, the bottom edge or around the middle; aligned left, centred or right.
 * An item with an `offset` leaves the stack (the others close up as if it were not there): it sits alone at its
 * anchor, moved by the offset, and may overlap the others. `area` replaces the safe area (what a style's structure
 * leaves of the frame).
 */
export function layoutWidgets(items: readonly LayoutItem[], size: OverlaySize, gap: number, area?: Rect): { x: number; y: number }[] {
  const left = area ? area.x : size.width * SAFE_MARGIN
  const right = area ? area.x + area.w : size.width * (1 - SAFE_MARGIN)
  const top = area ? area.y : size.height * SAFE_MARGIN
  const bottom = area ? area.y + area.h : size.height * (1 - SAFE_MARGIN)
  const out = items.map(() => ({ x: 0, y: 0 }))
  const groups = new Map<OverlayAnchor, number[]>()
  items.forEach((item, i) => {
    if (!item.offset) groups.set(item.anchor, [...(groups.get(item.anchor) ?? []), i])
  })
  const place = (anchor: OverlayAnchor, indices: readonly number[], dx: number, dy: number) => {
    const [row, column] = anchor === 'center' ? ['middle', 'center'] : anchor.split('-')
    const total = indices.reduce((sum, i) => sum + items[i].height, 0) + gap * (indices.length - 1)
    let y = row === 'top' ? top + dy : row === 'bottom' ? bottom - total - dy : (top + bottom) / 2 - total / 2 + dy
    for (const i of indices) {
      const w = items[i].width
      out[i].x = column === 'left' ? left + dx : column === 'right' ? right - w - dx : size.width / 2 - w / 2 + dx
      out[i].y = y
      y += items[i].height + gap
    }
  }
  for (const [anchor, indices] of groups) place(anchor, indices, 0, 0)
  items.forEach(({ anchor, offset }, i) => {
    if (offset) place(anchor, [i], offset.x, offset.y)
  })
  return out
}

/** A widget as the layout pass leaves it: its top-left corner, and how much smaller than its own size it is drawn (1: as it is). */
export interface Fit {
  x: number
  y: number
  scale: number
}

/** Smallest scale of the layout pass, short of a widget wider than its area. */
export const FIT_SCALE_MIN = 0.6
const FIT_SCALE_STEP = 0.9
const FIT_EPSILON = 0.01

const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.w - FIT_EPSILON && a.x + a.w > b.x + FIT_EPSILON && a.y < b.y + b.h - FIT_EPSILON && a.y + a.h > b.y + FIT_EPSILON
const inside = (a: Rect, area: Rect) =>
  a.x >= area.x - FIT_EPSILON && a.y >= area.y - FIT_EPSILON && a.x + a.w <= area.x + area.w + FIT_EPSILON && a.y + a.h <= area.y + area.h + FIT_EPSILON

/**
 * `box` moved off the boxes of `taken` it overlaps and inside `area`, or null when there is no room. It moves past the
 * first box it overlaps, along the edge of its anchor (down from the top, up from the bottom, away from the other box at
 * the middle: the way widgets stack there) or sideways towards the inside of the frame, whichever is the shorter move
 * that leaves room; each move may meet another box, up to `depth` moves.
 */
function clearOf(box: Rect, anchor: OverlayAnchor, taken: readonly Rect[], area: Rect, gap: number, depth = 4): Rect | null {
  const hit = taken.find((r) => overlaps(box, r))
  if (!hit) return box
  if (depth === 0) return null
  const row = rowOf(anchor)
  const up = row === 'bottom' || (row === 'middle' && box.y + box.h / 2 < hit.y + hit.h / 2)
  const moves: Rect[] = [{ ...box, y: up ? hit.y - box.h - gap : hit.y + hit.h + gap }]
  if (anchor.endsWith('left')) moves.push({ ...box, x: hit.x + hit.w + gap })
  else if (anchor.endsWith('right')) moves.push({ ...box, x: hit.x - box.w - gap })
  const length = (m: Rect) => Math.abs(m.x - box.x) + Math.abs(m.y - box.y)
  for (const moved of moves.sort((a, b) => length(a) - length(b))) {
    const placed = inside(moved, area) ? clearOf(moved, anchor, taken, area, gap, depth - 1) : null
    if (placed) return placed
  }
  return null
}

/**
 * Where each item sits so that nothing overlaps and nothing is cut: its place by `layoutWidgets`, then, in order, the
 * items pulled inside `area`, moved off the boxes before them and the `avoid` ones (`clearOf`), and, when there is no
 * room left, scaled down towards their anchor's corner, down to `FIT_SCALE_MIN` (an item wider than `area` gets as small
 * as it needs). With no overlap and nothing outside, every item stays where `layoutWidgets` puts it, at scale 1.
 */
export function fitWidgets(items: readonly LayoutItem[], size: OverlaySize, gap: number, area: Rect, avoid: readonly Rect[] = []): Fit[] {
  const start = layoutWidgets(items, size, gap, area)
  const taken = [...avoid]
  return items.map((item, i) => {
    const fitting = Math.min(1, area.w / item.width, area.h / item.height)
    const floor = Math.min(fitting, FIT_SCALE_MIN)
    const column = item.anchor.endsWith('left') ? 0 : item.anchor.endsWith('right') ? 1 : 0.5
    const row = rowOf(item.anchor) === 'top' ? 0 : rowOf(item.anchor) === 'bottom' ? 1 : 0.5
    let scale = fitting
    for (;;) {
      const w = item.width * scale
      const h = item.height * scale
      // the corner of the anchor stays where it is while the box shrinks, and the box is pulled inside the area
      const box = {
        x: Math.min(Math.max(start[i].x + (item.width - w) * column, area.x), area.x + area.w - w),
        y: Math.min(Math.max(start[i].y + (item.height - h) * row, area.y), area.y + area.h - h),
        w,
        h,
      }
      const placed = clearOf(box, item.anchor, taken, area, gap)
      if (placed || scale <= floor) {
        const at = placed ?? box
        taken.push(at)
        return { x: at.x, y: at.y, scale }
      }
      scale = Math.max(floor, scale * FIT_SCALE_STEP)
    }
  })
}

/** Horizontal alignment of a widget's content from its anchor. */
function alignOf(anchor: OverlayAnchor): CanvasTextAlign {
  return anchor.endsWith('left') ? 'left' : anchor.endsWith('right') ? 'right' : 'center'
}

const rowOf = (anchor: OverlayAnchor) => (anchor === 'center' ? 'middle' : anchor.split('-')[0])

/**
 * Widest each timeline text may be: the whole safe width while it is alone in its row (top, middle, bottom),
 * a third of it (less the gaps) beside a text at another anchor of the row, so they never overlap; texts sharing
 * an anchor are stacked.
 */
export function filmTextMaxWidths(anchors: readonly OverlayAnchor[], safeWidth: number, gap: number): number[] {
  return anchors.map((anchor) => {
    const shared = anchors.some((other) => other !== anchor && rowOf(other) === rowOf(anchor))
    return shared ? (safeWidth - 2 * gap) / 3 : safeWidth
  })
}

// ---------------------------------------------------------------------------
// Drawing primitives
// ---------------------------------------------------------------------------

export interface Painter {
  ctx: OverlayContext2D
  theme: OverlayTheme
  /** overlay unit (1 % of the shorter side) */
  u: number
  /** device pixels per user unit: shadow blur and offsets ignore the transform */
  px: number
  size: OverlaySize
  /** share of the width and of the height kept free on each side (`SAFE_MARGIN`, or `EDGE_MARGIN` with the margins off) */
  margin: number
  /** `OverlayExtras.frost` */
  frost?: FrostSink
  /** right edge of what a text being uncovered shows (pixels of the canvas): no clip cuts the blurred elements of the page (`frost`) */
  uncovered?: { right: number }
}

/** A glass panel in pixels of the canvas: where the film is blurred behind it, by `blur` pixels, as much as the panel shows (`opacity`). */
export interface FrostRect {
  x: number
  y: number
  width: number
  height: number
  radius: number
  blur: number
  opacity: number
}
export type FrostSink = (rect: FrostRect) => void

/** How far the film is blurred behind a glass panel, in overlay units. */
export const FROST_BLUR_U = 1.2

/** Two scratch canvases the film behind a panel is halved into, turn by turn. */
const frostScratch: (OffscreenCanvas | HTMLCanvasElement | undefined)[] = []
function scratchContext(i: number, width: number, height: number): OverlayContext2D | null {
  let canvas = frostScratch[i]
  if (!canvas) {
    canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(width, height) : document.createElement('canvas')
    frostScratch[i] = canvas
  }
  if (canvas.width < width) canvas.width = width
  if (canvas.height < height) canvas.height = height
  return canvas.getContext('2d') as OverlayContext2D | null
}

/**
 * Blur what the canvas holds inside the current path (the film under a glass panel of an export): the rectangle `r` and a
 * border are halved until a pixel covers `blur` of them, each halving averaging four pixels (`ctx.filter` is missing in
 * Safari), then drawn back enlarged, at the opacity of the widget.
 */
function blurBehind(ctx: OverlayContext2D, r: FrostRect): void {
  const canvas = ctx.canvas as OffscreenCanvas | HTMLCanvasElement | undefined
  if (!canvas || !(canvas.width > 0)) return
  const steps = Math.max(1, Math.round(Math.log2(Math.max(2, r.blur))))
  const f = 2 ** steps
  // whole cells of the last halving, a cell of border on each side
  const x0 = Math.floor(r.x) - f
  const y0 = Math.floor(r.y) - f
  const w0 = Math.ceil((r.width + 2 * f + 1) / f) * f
  const h0 = Math.ceil((r.height + 2 * f + 1) / f) * f
  let source: CanvasImageSource = canvas
  let [sx, sy, w, h] = [x0, y0, w0, h0]
  for (let i = 0; i < steps; i++) {
    const target = scratchContext(i % 2, w0 / 2, h0 / 2)
    if (!target) return
    target.clearRect(0, 0, w / 2, h / 2)
    target.drawImage(source, sx, sy, w, h, 0, 0, w / 2, h / 2)
    source = target.canvas
    ;[sx, sy, w, h] = [0, 0, w / 2, h / 2]
  }
  ctx.save()
  ctx.clip()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.shadowColor = 'transparent'
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, w, h, x0, y0, w0, h0)
  ctx.restore()
}

/**
 * The film blurred behind the glass panel of the current path (x, y, w, h in user units, corner `radius`): by the page in the
 * preview, whose canvas holds the overlay alone (`Painter.frost`), on the canvas itself in an export, which holds the frame.
 */
export function frost(p: Painter, x: number, y: number, w: number, h: number, radius: number): void {
  const { ctx } = p
  const m = typeof ctx.getTransform === 'function' ? ctx.getTransform() : null
  if (!m || !Number.isFinite(m.e)) return
  const rect: FrostRect = {
    x: m.a * x + m.e,
    y: m.d * y + m.f,
    width: m.a * w,
    height: m.d * h,
    radius: m.a * radius,
    blur: FROST_BLUR_U * p.u * m.a,
    opacity: ctx.globalAlpha,
  }
  const uncoveredW = Math.max(0, (p.uncovered?.right ?? Infinity) - rect.x)
  if (p.frost) p.frost({ ...rect, width: Math.min(rect.width, uncoveredW) })
  else blurBehind(ctx, rect)
}

export interface TextStyle {
  family: string
  weight: number
  sizePx: number
  color: string
  uppercase?: boolean
  /** em */
  tracking?: number
  italic?: boolean
}

function applyFont(p: Painter, style: TextStyle): void {
  p.ctx.font = `${style.italic ? 'italic ' : ''}${style.weight} ${style.sizePx}px ${style.family}`
  // letterSpacing: Chrome 99+, Firefox 115+, Safari 18+; plain spacing elsewhere
  if ('letterSpacing' in p.ctx) p.ctx.letterSpacing = `${(style.tracking ?? 0) * style.sizePx}px`
}

const caseOf = (text: string, style: TextStyle) => (style.uppercase ? text.toLocaleUpperCase(getLanguage()) : text)

export function measure(p: Painter, text: string, style: TextStyle): number {
  applyFont(p, style)
  return p.ctx.measureText(caseOf(text, style)).width
}

/** Text with its alphabetic baseline at y. */
export function fillText(p: Painter, text: string, x: number, y: number, style: TextStyle, align: CanvasTextAlign = 'left'): void {
  const { ctx, theme } = p
  applyFont(p, style)
  ctx.fillStyle = style.color
  ctx.textAlign = align
  ctx.textBaseline = 'alphabetic'
  const backing = theme.panel ? undefined : theme.textBacking
  if (theme.textShadow && backing === 'outline') {
    // outline only: a dark rim round the glyphs, no shadow
    ctx.lineJoin = 'round'
    ctx.miterLimit = 2
    ctx.lineWidth = Math.max(0.2 * p.u, style.sizePx * 0.12)
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)'
    ctx.strokeText(caseOf(text, style), x, y)
  } else if (theme.textShadow) {
    // shadow only: darker and wider than the soft shadow that accompanies the glass backing
    const alone = backing === 'shadow'
    ctx.shadowColor = alone ? 'rgba(0, 0, 0, 0.85)' : theme.textShadow.color
    ctx.shadowBlur = theme.textShadow.blur * (alone ? 1.5 : 1) * p.u * p.px
    ctx.shadowOffsetY = 0.1 * p.u * p.px
  }
  ctx.fillText(caseOf(text, style), x, y)
  ctx.shadowColor = 'transparent'
  ctx.shadowBlur = 0
  ctx.shadowOffsetY = 0
}

function roundedRect(ctx: OverlayContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

/**
 * Glass fill of the current path, spanning y..y+h: the colour of `fill` a little clearer at the top and denser at the bottom
 * (the mean stays the one chosen, so the text keeps its contrast), under a faint white sheen along the top third.
 */
function glassFill(ctx: OverlayContext2D, fill: string, y: number, h: number): void {
  const c = parseColor(fill)
  if (!c) {
    ctx.fillStyle = fill
    ctx.fill()
    return
  }
  const at = (a: number) => `rgba(${c.r}, ${c.g}, ${c.b}, ${Math.min(1, Math.max(0, a))})`
  const body = ctx.createLinearGradient(0, y, 0, y + h)
  body.addColorStop(0, at(c.a - GLASS_SPREAD))
  body.addColorStop(1, at(c.a + GLASS_SPREAD))
  ctx.fillStyle = body
  ctx.fill()
  ctx.shadowColor = 'transparent'
  const sheen = ctx.createLinearGradient(0, y, 0, y + h)
  sheen.addColorStop(0, `rgba(255, 255, 255, ${GLASS_SHEEN})`)
  sheen.addColorStop(0.4, 'rgba(255, 255, 255, 0)')
  ctx.fillStyle = sheen
  ctx.fill()
}

/** Light hairline round a glass panel: bright on its top edge, fading down the sides (the glass catching the light). */
function glassEdge(ctx: OverlayContext2D, y: number, h: number, u: number, px: number): void {
  const g = ctx.createLinearGradient(0, y, 0, y + h)
  g.addColorStop(0, 'rgba(255, 255, 255, 0.9)')
  g.addColorStop(0.3, 'rgba(255, 255, 255, 0.28)')
  g.addColorStop(1, 'rgba(255, 255, 255, 0.1)')
  ctx.strokeStyle = g
  ctx.lineWidth = Math.max(0.18 * u, 1 / px)
  ctx.stroke()
}

/** The glass behind a widget of a style without panel: how far it reaches beyond the text (u), its corners, its smoked fill. */
export const BACKING_OUTSET_X = 2.6
const BACKING_OUTSET_Y = 2
const BACKING_RADIUS = 1.8
export const BACKING_FILL = 'rgba(16, 25, 31, 0.42)'

/** Room kept round an uncovered text for its panel and its shadow, which go past its box (u). */
const REVEAL_ROOM_U = 6

/** `draw`, a text in `box`, as `motion` has it: its opacity, its shift, and only the part uncovered so far. */
export function withMotion(p: Painter, { opacity, offsetY, reveal }: TextMotion, box: Rect, draw: () => void): void {
  const { ctx, u, uncovered } = p
  ctx.save()
  ctx.globalAlpha *= opacity
  if (offsetY > 0) ctx.translate(0, offsetY * TEXT_SLIDE_U * u)
  if (reveal < 1) {
    const room = REVEAL_ROOM_U * u
    const right = box.x - BACKING_OUTSET_X * u + (box.w + 2 * BACKING_OUTSET_X * u) * reveal
    ctx.beginPath()
    ctx.rect(box.x - room, box.y - room, right - box.x + room, box.h + 2 * room)
    ctx.clip()
    if (uncovered) {
      const m = ctx.getTransform()
      uncovered.right = m.a * right + m.e
    }
  }
  draw()
  if (uncovered) uncovered.right = Infinity
  ctx.restore()
}

/**
 * Background of a widget: the style's panel (with an accent bar on the `align` side when the style has one),
 * or, for the styles without panel, a light frame of frosted glass that keeps light text readable on snow
 * (none when the user chose the shadow or the outline of the text instead, see `fillText`).
 */
function drawPanel(p: Painter, x: number, y: number, w: number, h: number, align: CanvasTextAlign = 'left'): void {
  const { ctx, theme, u } = p
  const panel = theme.panel
  if (!panel) {
    if ((theme.textBacking ?? DEFAULT_TEXT_BACKING) !== 'blur') return
    // frosted glass round the widget, as the panels of the other styles: the film blurred behind it, a light smoked fill,
    // the edge catching the light and a soft drop shadow (it replaces a darkened blurred rectangle, which showed as a stain)
    const [gx, gy, gw, gh, r] = [
      x - BACKING_OUTSET_X * u,
      y - BACKING_OUTSET_Y * u,
      w + 2 * BACKING_OUTSET_X * u,
      h + 2 * BACKING_OUTSET_Y * u,
      BACKING_RADIUS * u,
    ]
    ctx.save()
    roundedRect(ctx, gx, gy, gw, gh, r)
    ctx.shadowColor = 'rgba(0, 0, 0, 0.35)'
    ctx.shadowBlur = 2.6 * u * p.px
    ctx.shadowOffsetY = 0.6 * u * p.px
    frost(p, gx, gy, gw, gh, r)
    glassFill(ctx, BACKING_FILL, gy, gh)
    ctx.shadowColor = 'transparent'
    glassEdge(ctx, gy, gh, u, p.px)
    ctx.restore()
    return
  }
  ctx.save()
  roundedRect(ctx, x, y, w, h, panel.radius * u)
  if (panel.shadow) {
    ctx.shadowColor = panel.shadow.color
    ctx.shadowBlur = panel.shadow.blur * u * p.px
    ctx.shadowOffsetY = panel.shadow.offsetY * u * p.px
  }
  if (panel.glass) frost(p, x, y, w, h, panel.radius * u)
  if (panel.glass) glassFill(ctx, panel.fill, y, h)
  else {
    ctx.fillStyle = panel.fill
    ctx.fill()
  }
  ctx.shadowColor = 'transparent'
  if (panel.stroke) {
    ctx.strokeStyle = panel.stroke
    ctx.lineWidth = Math.max(0.1 * u, 1 / p.px)
    ctx.stroke()
  } else if (panel.glass) glassEdge(ctx, y, h, u, p.px)
  if (theme.accentBar > 0) {
    ctx.clip()
    ctx.fillStyle = theme.accent
    const bar = theme.accentBar * u
    ctx.fillRect(align === 'right' ? x + w - bar : x, y, bar, h)
  }
  ctx.restore()
}

/** Words of `text` packed into lines no wider than `maxWidth` (a single long word overflows). */
export function wrapLines(p: Painter, text: string, maxWidth: number, style: TextStyle): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const candidate = line ? `${line} ${word}` : word
    if (!line || measure(p, candidate, style) <= maxWidth) line = candidate
    else {
      lines.push(line)
      line = word
    }
  }
  if (line) lines.push(line)
  return lines
}

/** `text` cut with an ellipsis to fit `maxWidth`. */
export function truncate(p: Painter, text: string, maxWidth: number, style: TextStyle): string {
  if (measure(p, text, style) <= maxWidth) return text
  let cut = text
  while (cut.length > 1 && measure(p, `${cut}…`, style) > maxWidth) cut = cut.slice(0, -1)
  return `${cut.trimEnd()}…`
}

// ---------------------------------------------------------------------------
// Widgets
// ---------------------------------------------------------------------------

export interface Widget extends LayoutItem {
  /** which widget of the settings it is (`placed`): set for those the layout pass adapts to the frame */
  id?: string
  /** what the preview can pick up and drag (`media:<id>`, `text:<id>`): apart from `id`, which would make the layout pass adapt it */
  hit?: string
  opacity: number
  /** a text coming or going: its shift and what is uncovered of it, on top of `opacity` */
  motion?: TextMotion
  draw(x: number, y: number): void
}

/** x of a line of text in a box, for an alignment. */
const alignX = (align: CanvasTextAlign, x: number, w: number) => (align === 'left' ? x : align === 'right' ? x + w : x + w / 2)

interface Cell {
  label: string
  value: string
  unit: string
  /** width reserved for value + unit */
  valueWidth: number
}

/** Shared layout of label-over-value cells (live counters, closing card statistics). */
function cellMetrics(p: Painter, scale: number) {
  const { theme, u } = p
  const label: TextStyle = {
    family: theme.bodyFamily,
    weight: theme.labelWeight,
    sizePx: 1.5 * u * scale,
    color: theme.textSoft,
    uppercase: theme.labelUppercase,
    tracking: theme.labelTracking,
  }
  const value: TextStyle = { family: theme.numberFamily, weight: theme.numberWeight, sizePx: 4.4 * u * scale, color: theme.text }
  const unit: TextStyle = { family: theme.bodyFamily, weight: theme.labelWeight, sizePx: 1.9 * u * scale, color: theme.textSoft }
  const unitGap = 0.5 * u * scale
  // label caps, gap, value digits: alphabetic baselines from the top of the cell
  const labelBaseline = label.sizePx * 0.74
  const valueBaseline = labelBaseline + 1.2 * u * scale + value.sizePx * 0.74
  return { label, value, unit, unitGap, labelBaseline, valueBaseline, height: valueBaseline + 0.2 * u * scale }
}

function makeCell(p: Painter, m: ReturnType<typeof cellMetrics>, label: string, text: CounterText, template: CounterText): Cell {
  const digits = (s: string) => s.replace(/\d/g, '0')
  const valueWidth =
    Math.max(measure(p, digits(template.value), m.value), measure(p, digits(text.value), m.value)) + (text.unit ? m.unitGap + measure(p, text.unit, m.unit) : 0)
  return { label, value: text.value, unit: text.unit, valueWidth }
}

const cellWidth = (p: Painter, m: ReturnType<typeof cellMetrics>, cell: Cell) => Math.max(measure(p, cell.label, m.label), cell.valueWidth)

function drawCell(p: Painter, m: ReturnType<typeof cellMetrics>, cell: Cell, x: number, y: number, w: number, align: CanvasTextAlign): void {
  fillText(p, cell.label, alignX(align, x, w), y + m.labelBaseline, m.label, align)
  const valueW = measure(p, cell.value, m.value)
  const unitW = cell.unit ? m.unitGap + measure(p, cell.unit, m.unit) : 0
  const used = valueW + unitW
  // value + unit as one run, placed like the label
  const left = align === 'left' ? x : align === 'right' ? x + w - used : x + (w - used) / 2
  fillText(p, cell.value, left, y + m.valueBaseline, m.value, 'left')
  if (cell.unit) fillText(p, cell.unit, left + valueW + m.unitGap, y + m.valueBaseline, m.unit, 'left')
}

/**
 * The figure of « Donnée au-dessus du marqueur » on a `size` canvas: one counter figure hanging in the air, no panel, with a
 * wide soft shadow and a tight one so it reads on snow as on forest. It takes the fonts and the colours of the overlay's style
 * (the user's overrides included); a style whose text is dark (light panel) gets a white figure. `u` is a tenth of the height.
 */
export function drawValueTag(ctx: OverlayContext2D, size: OverlaySize, settings: Pick<OverlaySettings, 'style' | 'overrides'>, text: CounterText): void {
  const u = size.height / 10
  const resolved = resolveOverlayTheme(settings.style, settings.overrides)
  // no panel, no backing of the style: the shadows are drawn here
  const theme = { ...resolved, panel: null, textShadow: undefined, textBacking: undefined }
  const p: Painter = { ctx, theme, u, px: 1, size, margin: SAFE_MARGIN }
  ctx.clearRect(0, 0, size.width, size.height)
  const light = (color: string) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(color.trim())
    if (!m) return true
    const n = parseInt(m[1], 16)
    return 0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255) > 140
  }
  const main = settings.overrides?.text || (light(resolved.text) ? resolved.text : '#ffffff')
  const soft = settings.overrides?.text ? settings.overrides.text : light(resolved.textSoft) ? resolved.textSoft : '#e6e6e6'
  let scale = 1
  const value = (): TextStyle => ({ family: theme.numberFamily, weight: theme.numberWeight, sizePx: 6.4 * u * scale, color: main })
  const unit = (): TextStyle => ({ family: theme.bodyFamily, weight: theme.labelWeight, sizePx: 2.8 * u * scale, color: soft })
  const gap = () => 0.6 * u * scale
  const used = () => measure(p, text.value, value()) + (text.unit ? gap() + measure(p, text.unit, unit()) : 0)
  const room = size.width - 4 * u
  if (used() > room) scale = room / used()
  const valueW = measure(p, text.value, value())
  const left = (size.width - used()) / 2
  const baseline = 7.2 * u
  const draw = () => {
    fillText(p, text.value, left, baseline, value(), 'left')
    if (text.unit) fillText(p, text.unit, left + valueW + gap(), baseline, unit(), 'left')
  }
  for (const [color, blur, dy] of [
    ['rgba(0, 0, 0, 0.7)', 1.6, 0.6],
    ['rgba(0, 0, 0, 0.9)', 0.35, 0.15],
  ] as const) {
    ctx.shadowColor = color
    ctx.shadowBlur = blur * u
    ctx.shadowOffsetY = dy * u
    draw()
  }
  ctx.shadowColor = 'transparent'
}

export function countersWidget(p: Painter, frame: OverlayFrame, settings: OverlaySettings, opacity: number): Widget | null {
  const { counters } = settings
  const m = cellMetrics(p, counters.size)
  const cells: Cell[] = []
  for (const id of COUNTER_IDS) {
    if (!counters.fields[id]) continue
    const text = counterText(id, frame)
    if (text) cells.push(makeCell(p, m, COUNTER_LABELS[id], text, counterTemplate(id, frame.track)))
  }
  return cellsWidget(p, m, cells, counters.anchor, counters.size, opacity)
}

/** Weather under the marker: condition and temperature, wind speed and direction. */
export function weatherWidget(p: Painter, frame: OverlayFrame, settings: OverlaySettings, opacity: number): Widget | null {
  const w = frame.weather
  if (!w) return null
  const { weather } = settings
  const m = cellMetrics(p, weather.size)
  const cells = [
    // the longest condition label sets the width: the panel does not jump when the sky changes
    makeCell(p, m, w.condition.label, { value: formatNumber(w.temperatureC), unit: '°C' }, { value: '-00', unit: '°C' }),
    makeCell(p, m, t('overlay.draw.wind', { dir: w.windFrom }).trim(), { value: formatNumber(w.windSpeedKmh), unit: 'km/h' }, { value: '000', unit: 'km/h' }),
  ]
  return cellsWidget(p, m, cells, weather.anchor, weather.size, opacity)
}

/** Row (or column, at the middle anchors) of label-over-value cells, in one panel or one panel each. */
function cellsWidget(p: Painter, m: ReturnType<typeof cellMetrics>, cells: Cell[], anchor: OverlayAnchor, s: number, opacity: number): Widget | null {
  const { theme, u, ctx } = p
  if (cells.length === 0) return null
  const vertical = anchor === 'middle-left' || anchor === 'middle-right'
  const align: CanvasTextAlign = vertical ? alignOf(anchor) : 'left'
  const grouped = theme.groupedCounters
  const padX = (theme.panel ? 2 : 0.5) * u * s
  const padY = (theme.panel ? 1.6 : 0.5) * u * s
  const gap = (grouped ? 3.2 : 1) * u * s
  const widths = cells.map((c) => cellWidth(p, m, c) + (grouped ? 0 : 2 * padX))
  const cellH = m.height + (grouped ? 0 : 2 * padY)
  const columnW = Math.max(...widths)
  const innerW = vertical ? columnW : widths.reduce((a, b) => a + b, 0) + gap * (cells.length - 1)
  const innerH = vertical ? cellH * cells.length + gap * (cells.length - 1) : cellH
  const extraX = grouped ? 2 * padX + (theme.accentBar ? theme.accentBar * u : 0) : 0
  const extraY = grouped ? 2 * padY : 0

  return {
    anchor,
    width: innerW + extraX,
    height: innerH + extraY,
    opacity,
    draw(x, y) {
      const barOffset = grouped && theme.accentBar && align !== 'right' ? theme.accentBar * u : 0
      if (grouped) drawPanel(p, x, y, innerW + extraX, innerH + extraY, align)
      let cx = x + (grouped ? padX + barOffset : 0)
      let cy = y + (grouped ? padY : 0)
      cells.forEach((cell, i) => {
        const w = vertical ? columnW : widths[i]
        if (!grouped) drawPanel(p, cx, cy, w, cellH)
        const inset = grouped ? 0 : padX
        drawCell(p, m, cell, cx + inset, cy + (grouped ? 0 : padY), w - 2 * inset, align)
        if (grouped && i < cells.length - 1) {
          // hairline separator in the middle of the gap
          ctx.save()
          ctx.fillStyle = theme.textSoft
          ctx.globalAlpha *= 0.35
          const t = Math.max(0.1 * u, 1 / p.px)
          if (vertical) ctx.fillRect(cx, cy + cellH + gap / 2 - t / 2, columnW, t)
          else ctx.fillRect(cx + w + gap / 2 - t / 2, cy, t, cellH)
          ctx.restore()
        }
        if (vertical) cy += cellH + gap
        else cx += w + gap
      })
    },
  }
}

/** A picture of the fixed part of a widget (`cachedLayer`), kept while its `key` holds. */
interface Layer {
  key: string
  canvas: OffscreenCanvas
  /** device pixel of the picture's top left corner */
  x0: number
  y0: number
}
/** layers of a widget's data (the profile, the outline): a new track gets new ones */
const layers = new WeakMap<object, Map<string, Layer>>()

/**
 * Draw `paint` (absolute coordinates, inside the box `x, y, w, h` plus `margin`) through a picture kept for `owner`
 * while `key` holds, instead of building and filling its path at every frame. The picture is made in device pixels
 * (the context's scale, 1 for the export's compositor, the pixel ratio for the preview scaled to the screen) and
 * starts on the whole pixel at or before the box, so its pixels land where a direct draw puts them. Only where
 * OffscreenCanvas exists and the context only scales; elsewhere (the tests) drawn as is.
 */
function cachedLayer(
  ctx: OverlayContext2D,
  owner: object,
  name: string,
  key: string,
  box: { x: number; y: number; w: number; h: number; margin: number },
  paint: (c: OverlayContext2D) => void,
): void {
  const t = typeof ctx.getTransform === 'function' ? ctx.getTransform() : null
  if (typeof OffscreenCanvas === 'undefined' || !t || t.b !== 0 || t.c !== 0 || t.e !== 0 || t.f !== 0 || !(t.a > 0) || !(t.d > 0)) {
    paint(ctx)
    return
  }
  let named = layers.get(owner)
  if (!named) layers.set(owner, (named = new Map()))
  const layerKey = `${key}|${t.a}|${t.d}`
  let layer = named.get(name)
  if (!layer || layer.key !== layerKey) {
    const x0 = Math.floor((box.x - box.margin) * t.a)
    const y0 = Math.floor((box.y - box.margin) * t.d)
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.ceil((box.x + box.w + box.margin) * t.a) - x0),
      Math.max(1, Math.ceil((box.y + box.h + box.margin) * t.d) - y0),
    )
    const c = canvas.getContext('2d')
    if (!c) {
      paint(ctx)
      return
    }
    c.setTransform(t.a, 0, 0, t.d, -x0, -y0)
    paint(c)
    layer = { key: layerKey, canvas, x0, y0 }
    named.set(name, layer)
  }
  // the picture is in device pixels: drawn without the scale
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.drawImage(layer.canvas, layer.x0, layer.y0)
  ctx.restore()
}

export function profileWidget(p: Painter, frame: OverlayFrame, settings: OverlaySettings, opacity: number, markerColor?: string): Widget | null {
  const profile = frame.track.profile
  if (!profile) return null
  const { theme, u, ctx, size } = p
  const { anchor, width, height } = settings.profile
  const w = width * size.width
  const h = height * size.height
  const pad = theme.panel ? 1.2 * u : 0
  return {
    anchor,
    width: w,
    height: h,
    opacity,
    draw(x, y) {
      drawPanel(p, x, y, w, h, alignOf(anchor))
      const barOffset = theme.panel && theme.accentBar && alignOf(anchor) !== 'right' ? theme.accentBar * u : 0
      const ix = x + pad + barOffset
      const iy = y + pad + 0.8 * u
      const iw = w - 2 * pad - (theme.accentBar && theme.panel ? theme.accentBar * u : 0)
      const ih = h - 2 * pad - 0.8 * u
      const { ele, minEle, maxEle } = profile
      const span = Math.max(maxEle - minEle, PROFILE_MIN_SPAN_M)
      const n = ele.length
      const xAt = (i: number) => ix + (i / (n - 1)) * iw
      const yAt = (e: number) => iy + ih * (1 - (e - minEle) / span)

      const area = (c: OverlayContext2D) => {
        c.beginPath()
        let open = false
        for (let i = 0; i <= n; i++) {
          const known = i < n && !Number.isNaN(ele[i])
          if (known && !open) {
            c.moveTo(xAt(i), iy + ih)
            open = true
          }
          if (known) c.lineTo(xAt(i), yAt(ele[i]))
          else if (open) {
            c.lineTo(xAt(i - 1), iy + ih)
            c.closePath()
            open = false
          }
        }
      }
      // the area, the played area and the ridge line do not change from frame to frame: kept as pictures (the played
      // one shown up to the marker)
      const key = [ix, iy, iw, ih, u, theme.profile.area, theme.profile.played, theme.profile.line].join()
      const box = { x: ix, y: iy, w: iw, h: ih, margin: 2 * u }
      const fillArea = (color: string) => (c: OverlayContext2D) => {
        area(c)
        c.fillStyle = color
        c.fill()
      }
      ctx.save()
      cachedLayer(ctx, profile, 'area', key, box, fillArea(theme.profile.area))
      const markerX = ix + frame.progress * iw
      ctx.save()
      ctx.beginPath()
      ctx.rect(ix, iy - u, markerX - ix, ih + 2 * u)
      ctx.clip()
      cachedLayer(ctx, profile, 'played', key, box, fillArea(theme.profile.played))
      ctx.restore()
      // ridge line
      cachedLayer(ctx, profile, 'ridge', key, box, (c) => {
        c.beginPath()
        let pen = false
        for (let i = 0; i < n; i++) {
          if (Number.isNaN(ele[i])) {
            pen = false
            continue
          }
          if (pen) c.lineTo(xAt(i), yAt(ele[i]))
          else c.moveTo(xAt(i), yAt(ele[i]))
          pen = true
        }
        c.strokeStyle = theme.profile.line
        c.lineWidth = 0.22 * u
        c.lineJoin = 'round'
        c.stroke()
      })
      // marker
      if (frame.ele !== undefined) {
        ctx.beginPath()
        ctx.arc(markerX, yAt(frame.ele), 0.9 * u, 0, Math.PI * 2)
        ctx.fillStyle = settings.profile.markerColor || markerColor || theme.profile.marker
        ctx.fill()
        ctx.lineWidth = 0.35 * u
        ctx.strokeStyle = theme.profile.markerRing
        ctx.stroke()
      }
      ctx.restore()
    },
  }
}

/** Plan view of the whole track: route ahead, covered part, start and end dots, marker, optional north arrow. */
export function minimapWidget(p: Painter, frame: OverlayFrame, settings: OverlaySettings, opacity: number, markerColor?: string): Widget | null {
  const { outline } = frame.track
  const point = frame.mapPoint
  if (!outline || !point) return null
  const { theme, u, ctx } = p
  const { anchor, size: s, northArrow } = settings.minimap
  // the box follows the shape of the track, within MINIMAP_MAX_RATIO
  const ratio = outline.height > 0 ? outline.width / outline.height : outline.width > 0 ? Infinity : 1
  const r = Math.min(MINIMAP_MAX_RATIO, Math.max(1 / MINIMAP_MAX_RATIO, ratio))
  const side = MINIMAP_SIDE_U * u * s
  const mapW = r >= 1 ? side : side * r
  const mapH = r >= 1 ? side / r : side
  const pad = (theme.panel ? 1.4 : 0.4) * u * s
  const bar = theme.panel ? theme.accentBar * u : 0
  const arrowW = northArrow ? 2.6 * u * s : 0
  const w = mapW + arrowW + 2 * pad + bar
  const h = mapH + 2 * pad
  // room for the marker inside the map box; aspect kept (same scale on both axes)
  const inset = 1.3 * u * s
  const scale = Math.min(outline.width > 0 ? (mapW - 2 * inset) / outline.width : Infinity, outline.height > 0 ? (mapH - 2 * inset) / outline.height : Infinity)
  const k = Number.isFinite(scale) ? scale : 0

  return {
    anchor,
    width: w,
    height: h,
    opacity,
    draw(x, y) {
      const align = alignOf(anchor)
      drawPanel(p, x, y, w, h, align)
      const mx = x + pad + (align === 'right' ? 0 : bar)
      const my = y + pad
      const ox = mx + (mapW - outline.width * k) / 2
      const oy = my + (mapH - outline.height * k) / 2
      const px = (v: number) => ox + v * k
      const py = (v: number) => oy + v * k
      const n = outline.x.length

      ctx.save()
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      // the whole route does not change from frame to frame: kept as a picture
      cachedLayer(ctx, outline, 'route', [ox, oy, k, u, s, theme.minimap.route].join(), { x: mx, y: my, w: mapW, h: mapH, margin: 2 * u * s }, (c) => {
        c.lineJoin = 'round'
        c.lineCap = 'round'
        c.beginPath()
        c.moveTo(px(outline.x[0]), py(outline.y[0]))
        for (let i = 1; i < n; i++) c.lineTo(px(outline.x[i]), py(outline.y[i]))
        c.strokeStyle = theme.minimap.route
        c.lineWidth = 0.35 * u * s
        c.stroke()
      })
      // covered part: the kept points behind the marker, then the marker itself
      ctx.beginPath()
      ctx.moveTo(px(outline.x[0]), py(outline.y[0]))
      for (let i = 1; i < n && outline.dist[i] <= frame.distanceM; i++) ctx.lineTo(px(outline.x[i]), py(outline.y[i]))
      ctx.lineTo(px(point.x), py(point.y))
      ctx.strokeStyle = theme.minimap.covered
      ctx.lineWidth = 0.55 * u * s
      ctx.stroke()
      const dot = (cx: number, cy: number, radius: number, fill: string) => {
        ctx.beginPath()
        ctx.arc(cx, cy, radius, 0, Math.PI * 2)
        ctx.fillStyle = fill
        ctx.fill()
        ctx.lineWidth = 0.3 * u * s
        ctx.strokeStyle = theme.profile.markerRing
        ctx.stroke()
      }
      dot(px(outline.x[n - 1]), py(outline.y[n - 1]), 0.6 * u * s, theme.minimap.end)
      dot(px(outline.x[0]), py(outline.y[0]), 0.6 * u * s, theme.minimap.start)
      dot(px(point.x), py(point.y), 0.9 * u * s, settings.minimap.markerColor || markerColor || theme.profile.marker)
      ctx.restore()

      if (northArrow) {
        // arrow pointing up over an "N", at the top of the column beside the map
        const cx = mx + mapW + arrowW / 2
        const top = my + 0.2 * u * s
        const arrowH = 1.6 * u * s
        ctx.save()
        ctx.beginPath()
        ctx.moveTo(cx, top)
        ctx.lineTo(cx + 0.6 * u * s, top + arrowH)
        ctx.lineTo(cx, top + arrowH * 0.72)
        ctx.lineTo(cx - 0.6 * u * s, top + arrowH)
        ctx.closePath()
        ctx.fillStyle = theme.text
        ctx.fill()
        ctx.restore()
        const letter: TextStyle = { family: theme.bodyFamily, weight: theme.numberWeight, sizePx: 1.5 * u * s, color: theme.text }
        fillText(p, 'N', cx, top + arrowH + 0.5 * u * s + letter.sizePx * 0.74, letter, 'center')
      }
    },
  }
}

/** `items` (one anchor) as one widget, stacked `gap` apart and aligned like their anchor. */
export function stackedWidget(items: readonly Widget[], gap: number): Widget {
  const width = Math.max(...items.map((w) => w.width))
  const height = items.reduce((sum, w) => sum + w.height, 0) + gap * (items.length - 1)
  const align = alignOf(items[0].anchor)
  return {
    ...items[0],
    width,
    height,
    draw(x, y) {
      let cy = y
      for (const w of items) {
        w.draw(align === 'left' ? x : align === 'right' ? x + width - w.width : x + (width - w.width) / 2, cy)
        cy += w.height + gap
      }
    },
  }
}

/** Narrowest track legend (u): the colour ramp stays readable. */
const TRACK_LEGEND_WIDTH_U = 22

/**
 * Legend of the track colouring: the quantity, its colour ramp over the shared range with the bounds and units
 * (the 2 % of extreme values on each side take the colour of the bounds), and the grey of the points without a value.
 */
export function trackLegendWidget(p: Painter, legend: OverlayTrackLegend, opacity: number): Widget {
  const { theme, u, ctx } = p
  const { anchor, range } = legend
  const title: TextStyle = { family: theme.bodyFamily, weight: theme.numberWeight, sizePx: 1.8 * u, color: theme.text }
  const small: TextStyle = { family: theme.bodyFamily, weight: theme.labelWeight, sizePx: 1.5 * u, color: theme.text }
  const pad = (theme.panel ? 1.4 : 0.4) * u
  const bar = theme.panel ? theme.accentBar * u : 0
  const format = (value: number) => `${formatNumber(value, legend.fractionDigits)} ${legend.unit}`
  const low = range ? format(range.min) : ''
  const high = range ? format(range.max) : ''
  const missing = legend.missing ? t(range ? 'track.legend.noValue' : 'track.legend.noData') : ''
  const swatchW = 2.4 * u
  const gap = 0.8 * u
  const innerW = Math.max(
    TRACK_LEGEND_WIDTH_U * u,
    measure(p, legend.label, title),
    range ? measure(p, low, small) + measure(p, high, small) + 2 * u : 0,
    missing ? swatchW + gap + measure(p, missing, small) : 0,
  )
  const titleH = title.sizePx
  const rampH = 1.2 * u
  const lineH = small.sizePx
  const innerH = titleH + (range ? gap + rampH + gap + lineH : 0) + (missing ? gap + lineH : 0)
  const w = innerW + 2 * pad + bar
  const h = innerH + 2 * pad

  return {
    anchor,
    width: w,
    height: h,
    opacity,
    draw(x, y) {
      const align = alignOf(anchor)
      drawPanel(p, x, y, w, h, align)
      const ix = x + pad + (align === 'right' ? 0 : bar)
      let cy = y + pad
      fillText(p, legend.label, ix, cy + titleH * 0.8, title)
      cy += titleH
      if (range) {
        cy += gap
        const ramp = ctx.createLinearGradient(ix, 0, ix + innerW, 0)
        legend.colormap.forEach((color, i) => ramp.addColorStop(i / Math.max(1, legend.colormap.length - 1), color))
        ctx.save()
        roundedRect(ctx, ix, cy, innerW, rampH, 0.3 * u)
        ctx.fillStyle = ramp
        ctx.fill()
        ctx.restore()
        cy += rampH + gap
        fillText(p, low, ix, cy + lineH * 0.8, small)
        fillText(p, high, ix + innerW, cy + lineH * 0.8, small, 'right')
        cy += lineH
      }
      if (missing) {
        cy += gap
        ctx.save()
        roundedRect(ctx, ix, cy + 0.2 * lineH, swatchW, 0.6 * lineH, 0.2 * u)
        ctx.fillStyle = MISSING_COLOR
        ctx.fill()
        ctx.lineWidth = Math.max(0.15 * u, 1 / p.px)
        ctx.strokeStyle = theme.text
        ctx.stroke()
        ctx.restore()
        fillText(p, missing, ix + swatchW + gap, cy + lineH * 0.8, small)
      }
    },
  }
}

const leaderboardTitle = () => t('overlay.draw.leaderboard')
/** Gap column wide enough for the usual gaps, so the panel keeps its width as they change. */
const LEADERBOARD_GAP_TEMPLATE = '+00 min 00'

/** Ghost race: « Classement » over one line per racer — rank, colour dot, name, gap to the first. */
export function leaderboardWidget(p: Painter, rows: readonly LeaderboardRow[], settings: OverlaySettings, opacity: number): Widget | null {
  if (rows.length < 2) return null
  const { ctx, theme, u } = p
  const { anchor, size: s } = settings.leaderboard
  const heading: TextStyle = {
    family: theme.bodyFamily,
    weight: theme.labelWeight,
    sizePx: 1.5 * u * s,
    color: theme.textSoft,
    uppercase: theme.labelUppercase,
    tracking: theme.labelTracking,
  }
  const rank: TextStyle = { family: theme.numberFamily, weight: theme.numberWeight, sizePx: 2 * u * s, color: theme.text }
  const name: TextStyle = { family: theme.bodyFamily, weight: 500, sizePx: 2 * u * s, color: theme.text }
  const gap: TextStyle = { family: theme.bodyFamily, weight: theme.labelWeight, sizePx: 1.7 * u * s, color: theme.textSoft }
  const names = rows.map((row) => truncate(p, row.name, 24 * u * s, name))
  const rankW = Math.max(...rows.map((row) => measure(p, String(row.rank), rank)))
  const nameW = Math.max(...names.map((n) => measure(p, n, name)))
  const gapW = Math.max(measure(p, LEADERBOARD_GAP_TEMPLATE, gap), ...rows.map((row) => measure(p, row.gap, gap)))
  const dot = 1.2 * u * s
  const colGap = 1.2 * u * s
  const lineH = 3.2 * u * s
  const headingH = heading.sizePx * 0.74 + 1.4 * u * s
  const innerW = Math.max(measure(p, leaderboardTitle(), heading), rankW + colGap + dot + colGap + nameW + 2 * colGap + gapW)
  const innerH = headingH + rows.length * lineH
  const pad = (theme.panel ? 1.6 : 0.5) * u * s
  const bar = theme.panel ? theme.accentBar * u : 0
  const align = alignOf(anchor)

  return {
    anchor,
    width: innerW + 2 * pad + bar,
    height: innerH + 2 * pad,
    opacity,
    draw(x, y) {
      drawPanel(p, x, y, innerW + 2 * pad + bar, innerH + 2 * pad, align)
      const ix = x + pad + (align === 'right' ? 0 : bar)
      fillText(p, leaderboardTitle(), ix, y + pad + heading.sizePx * 0.74, heading)
      rows.forEach((row, i) => {
        const middle = y + pad + headingH + (i + 0.5) * lineH
        // cap height centred on the row
        const baseline = middle + name.sizePx * 0.36
        fillText(p, String(row.rank), ix + rankW, baseline, rank, 'right')
        const dotX = ix + rankW + colGap + dot / 2
        ctx.beginPath()
        ctx.arc(dotX, middle, dot / 2, 0, Math.PI * 2)
        ctx.fillStyle = row.color
        ctx.fill()
        ctx.lineWidth = 0.2 * u * s
        ctx.strokeStyle = theme.profile.markerRing
        ctx.stroke()
        fillText(p, names[i], dotX + dot / 2 + colGap, baseline, name)
        fillText(p, row.gap, ix + innerW, baseline, gap, 'right')
      })
    },
  }
}

interface CardContent {
  title: string
  subtitle: string
  /** size of the title relative to the opening card */
  titleScale: number
  cells: Cell[]
  /** picture above the title (`CardExtras.image`) */
  image?: OverlayImage
  /** drawn side by side under the figures, without their own panel (profile, mini-map of the whole track) */
  below?: Widget[]
}

function cardWidget(p: Painter, content: CardContent, anchor: OverlayAnchor, scale: number, opacity: number, cellM?: ReturnType<typeof cellMetrics>): Widget {
  const { theme, u, size, ctx } = p
  const align = alignOf(anchor)
  const pad = theme.panel ? 3 * u * scale : 0
  const barW = theme.panel ? theme.accentBar * u : 0
  const maxW = Math.min(size.width * (1 - 2 * p.margin), size.width * 0.72) - 2 * pad - barW

  // title: wrapped on up to three lines, shrunk when longer
  const title: TextStyle = {
    family: theme.titleFamily,
    // a light face only holds at display size: the smaller closing title gets more weight
    weight: content.titleScale < 1 ? Math.max(theme.titleWeight, 500) : theme.titleWeight,
    sizePx: (theme.titleUppercase ? 5.6 : 6.6) * u * scale * content.titleScale,
    color: theme.text,
    uppercase: theme.titleUppercase,
    tracking: theme.titleTracking ?? (theme.titleUppercase ? 0.02 : -0.01),
  }
  let lines = content.title ? wrapLines(p, content.title, maxW, title) : []
  for (let i = 0; i < 4 && (lines.length > 3 || lines.some((l) => measure(p, l, title) > maxW)); i++) {
    title.sizePx *= 0.85
    lines = wrapLines(p, content.title, maxW, title)
  }
  const lineH = title.sizePx * 1.1
  const subtitle: TextStyle = {
    family: theme.bodyFamily,
    weight: theme.labelWeight,
    sizePx: 1.9 * u * scale,
    color: theme.textSoft,
    uppercase: theme.labelUppercase,
    tracking: theme.labelUppercase ? 0.18 : 0,
  }
  // one line each, `\n` between them (the date line and the free line of a card)
  const subs = content.subtitle
    .split('\n')
    .filter(Boolean)
    .map((line) => truncate(p, line, maxW, subtitle))
  const subLineH = subtitle.sizePx * 1.5
  const subH = subs.length ? (subs.length - 1) * subLineH + subtitle.sizePx * 0.78 : 0
  const ruleW = theme.panel ? 0 : 7 * u * scale
  const ruleGap = 2 * u * scale

  // statistics grid (closing card)
  const cellGap = 3.2 * u * scale
  const cellWs = cellM ? content.cells.map((c) => cellWidth(p, cellM, c)) : []
  const colW = cellWs.length ? Math.max(...cellWs) : 0
  const cols = Math.max(1, Math.min(content.cells.length, Math.floor((maxW + cellGap) / (colW + cellGap))))
  const rows = Math.ceil(content.cells.length / cols)
  const gridW = cols * colW + (cols - 1) * cellGap
  const gridH = cellM ? rows * cellM.height + (rows - 1) * 2 * u * scale : 0

  // picture above the title, as large as the logo at most
  const image = content.image && content.image.width > 0 && content.image.height > 0 ? content.image : undefined
  let imageH = image ? 9 * u * scale : 0
  let imageW = image ? (imageH * image.width) / image.height : 0
  if (imageW > Math.min(28 * u * scale, maxW)) {
    imageH *= Math.min(28 * u * scale, maxW) / imageW
    imageW = Math.min(28 * u * scale, maxW)
  }
  const below = content.below ?? []
  const belowW = below.reduce((sum, w) => sum + w.width, 0) + Math.max(0, below.length - 1) * cellGap
  const belowH = Math.max(0, ...below.map((w) => w.height))

  const titleW = Math.max(0, ...lines.map((l) => measure(p, l, title)))
  const subW = Math.max(0, ...subs.map((line) => measure(p, line, subtitle)))
  const innerW = Math.max(titleW, subW, gridW, ruleW, imageW, belowW)
  const titleH = lines.length ? (lines.length - 1) * lineH + title.sizePx * 0.78 : 0
  const parts = [imageH, titleH, subH, gridH, belowH].filter((h) => h > 0)
  // nothing to show (title hidden, no figures): no empty panel
  if (parts.length === 0) return { anchor, width: 0, height: 0, opacity, draw: () => {} }
  const innerH = parts.reduce((a, b) => a + b, 0) + (parts.length - 1) * (ruleW ? 2 * ruleGap : ruleGap * 1.4)

  return {
    anchor,
    width: innerW + 2 * pad + barW,
    height: innerH + 2 * pad,
    opacity,
    draw(x, y) {
      drawPanel(p, x, y, innerW + 2 * pad + barW, innerH + 2 * pad, align)
      const ix = x + pad + (align === 'right' ? 0 : barW)
      let cy = y + pad
      const between = ruleW ? 2 * ruleGap : ruleGap * 1.4
      const placeX = (w: number) => (align === 'left' ? ix : align === 'right' ? ix + innerW - w : ix + (innerW - w) / 2)
      if (image) {
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(image.image, placeX(imageW), cy, imageW, imageH)
        cy += imageH + between
      }
      lines.forEach((line, i) => fillText(p, line, alignX(align, ix, innerW), cy + title.sizePx * 0.78 + i * lineH, title, align))
      if (titleH) cy += titleH + between
      if (ruleW && titleH && (subH || cellM)) {
        // thin accent rule between the title and what follows
        ctx.fillStyle = theme.accent
        const t = 0.25 * u * scale
        ctx.fillRect(alignX(align, ix, innerW) - (align === 'center' ? ruleW / 2 : align === 'right' ? ruleW : 0), cy - between / 2 - t / 2, ruleW, t)
      }
      subs.forEach((line, i) => fillText(p, line, alignX(align, ix, innerW), cy + subtitle.sizePx * 0.78 + i * subLineH, subtitle, align))
      if (subH) cy += subH + between
      if (cellM) {
        const offset = align === 'left' ? 0 : align === 'right' ? innerW - gridW : (innerW - gridW) / 2
        content.cells.forEach((cell, i) => {
          const col = i % cols
          const row = Math.floor(i / cols)
          // a short last row is centred like the card
          const rowCount = row === rows - 1 ? content.cells.length - row * cols : cols
          const rowShift = align === 'center' ? ((cols - rowCount) * (colW + cellGap)) / 2 : 0
          drawCell(p, cellM, cell, ix + offset + rowShift + col * (colW + cellGap), cy + row * (cellM.height + 2 * u * scale), colW, align)
        })
        if (gridH > 0) cy += gridH + between
      }
      let bx = placeX(belowW)
      for (const w of below) {
        w.draw(bx, cy + (belowH - w.height) / 2)
        bx += w.width + cellGap
      }
    },
  }
}

/** Title of a card: the track's name until one is typed, '' when it is hidden. */
export const cardTitle = (frame: OverlayFrame, card: TitleCardSettings | EndCardSettings): string =>
  card.hideTitle ? '' : card.title.trim() || frame.track.name

/** Text of the opening card: its title (`cardTitle`) and the date and subtitle line. */
export function openingText(frame: OverlayFrame, settings: OverlaySettings): { title: string; subtitle: string } {
  const card = settings.title
  const start = frame.track.stats.startTime
  const date = card.showDate && start !== undefined ? formatLongDate(start, frame.track.stats.utcOffsetMin) : ''
  return { title: cardTitle(frame, card), subtitle: [date, card.subtitle.trim()].filter(Boolean).join(' · ') }
}

export function titleWidget(p: Painter, frame: OverlayFrame, settings: OverlaySettings, opacity: number, assets: OverlayAssets): Widget {
  const c = settings.title
  const text = openingText(frame, settings)
  const subtitle = [text.subtitle, c.line?.trim() ?? ''].filter(Boolean).join('\n')
  // the date shows once: on the line under the title when « Afficher la date » puts it there, else as a figure
  const dated = c.showDate && frame.track.stats.startTime !== undefined
  const figures = (c.figures ?? []).filter((figure) => !(dated && figure === 'date'))
  // without figures the card is laid out as it always was (no grid)
  const m = figures.length > 0 ? cellMetrics(p, c.size) : undefined
  const cells = m ? cardStats(frame.track.stats, figures).map(({ label, text }) => makeCell(p, m, label, text, text)) : []
  const image = c.image ? assets.cardImage?.(c.image) : undefined
  const below = cardGraphics(p, frame, settings, c, m ? figuresWidth(p, m, cells, c.size) : 0)
  return cardWidget(p, { title: text.title, subtitle, titleScale: 1, cells, image, below }, c.anchor, c.size, opacity, m)
}

/** Size of the text of a stage card the film words itself, relative to a timeline text: the title size of the automatic card. */
const STAGE_TEXT_SCALE = 1.65

/** What `{name} {n} {count} {date} {distance} {ascent}` stand for in the text of a stage card. */
function stageVariables(card: StageCard): Record<string, string> {
  return {
    name: card.name,
    n: String(card.index + 1),
    count: String(card.count),
    date: card.startTime !== undefined ? formatLongDate(card.startTime, card.utcOffsetMin) : '',
    distance: formatDistance(card.distanceM),
    ascent: card.ascentM === undefined ? '' : `${formatNumber(card.ascentM)} m`,
  }
}

/**
 * Card of a stage « À la suite »: its name, « Étape 2 sur 3 · date », its distance and D+ (closing-card title size),
 * or the film's own text and subtitle with the stage's figures filled in.
 */
export function stageWidget(p: Painter, card: StageCard, opacity: number, maxWidth: number): Widget | null {
  if (card.text !== undefined) {
    const vars = stageVariables(card)
    const item: FilmText = {
      id: '',
      startS: card.startS,
      durationS: card.durationS,
      text: fillTemplate(card.text, vars),
      subtitle: card.subtitle === undefined ? undefined : fillTemplate(card.subtitle, vars),
      anchor: card.anchor,
      size: card.size * STAGE_TEXT_SCALE,
      color: card.color,
      font: card.font,
    }
    return filmTextWidget(p, item, opacity, maxWidth)
  }
  const m = cellMetrics(p, card.size)
  const { fields } = card
  const { startTime, utcOffsetMin } = card
  const cells = figureCells(p, m, { distanceM: card.distanceM, ascentM: card.ascentM, durationS: card.outingS, startTime, utcOffsetMin }, fields)
  const date = fields.date && startTime !== undefined ? formatLongDate(startTime, utcOffsetMin) : ''
  const subtitle = [t('overlay.draw.stageOf', { n: card.index + 1, count: card.count }), date, fields.weather ? weatherSummaryLine(card.weather) : '']
    .filter(Boolean)
    .join(' · ')
  return cardWidget(p, { title: card.name, subtitle, titleScale: 0.6, cells }, card.anchor, card.size, opacity, m)
}

/**
 * Card of a day of a multi-day track: « Jour n » (or the film's title), under it the date and the weather of the day,
 * and the figures of the day the film chose (distance, climb, time, start) as cells.
 */
export function dayWidget(p: Painter, card: DayCard, opacity: number): Widget {
  const { figures, fields } = card
  const date = figures.startTime !== undefined ? formatLongDate(figures.startTime, figures.utcOffsetMin) : ''
  const title = fillTemplate(card.title ?? t('film.defaultDay'), { n: String(figures.n), count: String(figures.count), date })
  const m = cellMetrics(p, card.size)
  const cells = figureCells(p, m, figures, fields)
  const subtitle = [fields.date ? date : '', fields.weather ? weatherSummaryLine(figures.weather) : ''].filter(Boolean).join(' · ')
  return cardWidget(p, { title, subtitle, titleScale: 0.6, cells }, card.anchor, card.size, opacity, m)
}

/** Label of each figure a card can show. */
const CARD_FIGURE_KEYS: Record<CardFigure, MessageKey> = {
  distance: 'overlay.draw.stat.distance',
  ascent: 'overlay.draw.stat.ascent',
  descent: 'overlay.draw.stat.descent',
  maxAltitude: 'overlay.draw.stat.maxAltitude',
  minAltitude: 'overlay.draw.stat.minAltitude',
  time: 'overlay.draw.stat.duration',
  maxSpeed: 'overlay.draw.stat.maxSpeed',
  avgSpeed: 'overlay.draw.stat.avgSpeed',
  avgPace: 'overlay.draw.stat.avgPace',
  date: 'overlay.draw.stat.date',
  outings: 'overlay.draw.stat.outings',
}

/** Label of a figure on the cards (and of its chip in the inspector). */
export const cardFigureLabel = (id: CardFigure): string => t(CARD_FIGURE_KEYS[id])

/** The `figures` of a card the track records, in the order of CARD_FIGURES: label and text. */
export function cardStats(s: OverlayTrack['stats'], figures: readonly CardFigure[]): { label: string; text: CounterText }[] {
  const metres = (m: number | undefined): CounterText | null => (m === undefined ? null : { value: formatNumber(m), unit: 'm' })
  const timed = s.durationS !== undefined && s.durationS > 0 ? s.durationS : undefined
  const texts: Record<CardFigure, CounterText | null> = {
    distance: splitUnit(formatDistance(s.distanceM)),
    ascent: metres(s.ascentM),
    descent: metres(s.descentM),
    maxAltitude: metres(s.maxEleM),
    minAltitude: metres(s.minEleM),
    time: timed === undefined ? null : { value: formatDuration(timed), unit: '' },
    maxSpeed: s.maxSpeedKmh === undefined ? null : { value: formatNumber(s.maxSpeedKmh, 1), unit: 'km/h' },
    avgSpeed: timed === undefined || s.distanceM <= 0 ? null : { value: formatNumber((s.distanceM / timed) * 3.6, 1), unit: 'km/h' },
    avgPace: timed === undefined || s.distanceM <= 0 ? null : paceText((s.distanceM / timed) * 3.6),
    date:
      s.startTime === undefined
        ? null
        : { value: formatTrackDate(s.startTime, { day: '2-digit', month: '2-digit', year: 'numeric' }, s.utcOffsetMin), unit: '' },
    outings: s.outings === undefined ? null : { value: String(s.outings), unit: '' },
  }
  return CARD_FIGURES.flatMap((id) => {
    const text = texts[id]
    return figures.includes(id) && text ? [{ label: cardFigureLabel(id), text }] : []
  })
}

/** A pace as a figure, null when too slow to mean anything. */
function paceText(kmh: number): CounterText | null {
  const pace = formatPace(kmh)
  return pace === null ? null : { value: pace, unit: 'min/km' }
}

/** Figures of a card: those chosen in its inspector; until then none on the opening card, the usual five on the closing one. */
export const cardFigures = (card: 'title' | 'end', c: CardExtras, bilan = false): readonly CardFigure[] =>
  c.figures ?? (card === 'end' ? (bilan ? BILAN_CARD_FIGURES : END_CARD_FIGURES) : [])

/** The line under the title of the closing card: the user's own and the weather of the outing, when chosen. */
export function endLine(e: EndCardSettings, weather: WeatherSummary | undefined): string {
  return [e.line?.trim() ?? '', e.showWeather ? weatherSummaryLine(weather) : ''].filter(Boolean).join(' · ')
}

/** A card with a picture, the profile or the mini-map: drawn as a card, out of a style's structure. */
export const cardHasGraphics = (c: CardExtras): boolean => Boolean(c.image) || Boolean(c.showProfile) || Boolean(c.showMinimap)

/** Width the profile and mini-map of a card take: that of its figures in one row, within the card. */
function figuresWidth(p: Painter, m: ReturnType<typeof cellMetrics>, cells: readonly Cell[], size: number): number {
  const w = cells.reduce((sum, c) => sum + cellWidth(p, m, c), 0) + Math.max(0, cells.length - 1) * 3.2 * p.u * size
  return Math.min(w, p.size.width * 0.72, p.size.width * (1 - 2 * p.margin))
}

/** Profile and mini-map of the whole track inside a card: no panel of their own, the whole route covered, no marker. */
function cardGraphics(p: Painter, frame: OverlayFrame, settings: OverlaySettings, card: CardExtras & { size: number }, width: number): Widget[] {
  const bare: Painter = { ...p, theme: { ...p.theme, panel: null, textBacking: 'shadow' } }
  const { outline } = frame.track
  const last = outline && outline.x.length > 0 ? { x: outline.x[outline.x.length - 1], y: outline.y[outline.y.length - 1] } : undefined
  const whole: OverlayFrame = { ...frame, progress: 1, ele: undefined, distanceM: Number.POSITIVE_INFINITY, mapPoint: last }
  const out: Widget[] = []
  const map = card.showMinimap
    ? minimapWidget(bare, whole, { ...settings, minimap: { ...settings.minimap, size: card.size * 0.8, northArrow: false } }, 1)
    : null
  if (map) out.push(map)
  if (card.showProfile) {
    const w = Math.max(width - (map ? map.width + 3.2 * p.u * card.size : 0), 24 * p.u * card.size)
    const h = map ? map.height : 9 * p.u * card.size
    const profile = profileWidget(bare, whole, { ...settings, profile: { ...settings.profile, width: w / p.size.width, height: h / p.size.height } }, 1)
    if (profile) out.unshift(profile)
  }
  return out
}

export function endWidget(p: Painter, frame: OverlayFrame, settings: OverlaySettings, opacity: number, assets: OverlayAssets): Widget {
  const e = settings.end
  const s = frame.track.stats
  const m = cellMetrics(p, e.size)
  const cells = cardStats(s, cardFigures('end', e, s.outings !== undefined)).map(({ label, text }) => makeCell(p, m, label, text, text))
  const image = e.image ? assets.cardImage?.(e.image) : undefined
  const below = cardGraphics(p, frame, settings, e, figuresWidth(p, m, cells, e.size))
  const subtitle = [e.line?.trim() ?? '', e.showWeather ? weatherSummaryLine(s.weather) : ''].filter(Boolean).join('\n')
  return cardWidget(p, { title: cardTitle(frame, e), subtitle, titleScale: 0.6, cells, image, below }, e.anchor, e.size, opacity, m)
}

/**
 * What the overlay adds to the line of the track once it is the profile, in `box`: the area under it, a tick at each cut
 * between two stages, the altitudes and the distance under it. White over the dimmed relief, whatever the style. `shown`:
 * its opacity (`profileSettled`).
 */
export function drawEndProfile(p: Painter, { profile, lengthM, cutsM }: EndProfile, stats: OverlayTrackStats, box: Rect, shown: number): void {
  if (shown <= 0) return
  const { ctx, u, theme } = p
  const { ele, minEle, maxEle } = profile
  const { from, to } = profileSpan(minEle, maxEle, lengthM)
  const yOf = (e: number) => box.y + box.h * (1 - (e - from) / (to - from))
  const floor = box.y + box.h + 1.2 * u
  const last = ele.length - 1
  ctx.save()
  ctx.globalAlpha *= shown
  ctx.beginPath()
  ctx.moveTo(box.x, floor)
  // a stretch without elevation keeps the last one known, like the line
  let y = yOf(ele.find((e) => !Number.isNaN(e)) ?? from)
  for (let i = 0; i <= last; i++) {
    if (!Number.isNaN(ele[i])) y = yOf(ele[i])
    ctx.lineTo(box.x + (i / last) * box.w, y)
  }
  ctx.lineTo(box.x + box.w, floor)
  const fill = ctx.createLinearGradient(0, box.y, 0, floor)
  fill.addColorStop(0, 'rgba(255, 255, 255, 0.34)')
  fill.addColorStop(1, 'rgba(255, 255, 255, 0.08)')
  ctx.fillStyle = fill
  ctx.fill()
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)'
  for (const cutM of cutsM) ctx.fillRect(box.x + (cutM / lengthM) * box.w - 0.1 * u, floor - 0.9 * u, 0.2 * u, 1.8 * u)
  const style: TextStyle = { family: theme.bodyFamily, weight: 600, sizePx: 2 * u, color: '#FFFFFF' }
  const shadowed = { ...p, theme: { ...theme, textShadow: { color: 'rgba(0, 0, 0, 0.7)', blur: 0.5 } } }
  const baseline = floor + 2.8 * u
  fillText(shadowed, `${formatNumber(stats.minEleM ?? minEle)} – ${formatNumber(stats.maxEleM ?? maxEle)} m`, box.x, baseline, style)
  fillText(shadowed, formatDistance(stats.distanceM), box.x + box.w, baseline, style, 'right')
  ctx.restore()
}

/**
 * The closing card and the credits under it, centred, rolling up from the card's place in the middle of the frame
 * (`progress` 0) until the last line has left the top (`progress` 1).
 */
export function drawCreditsRoll(p: Painter, card: Widget, lines: readonly string[], size: number, progress: number, sources: readonly string[] = []): number {
  const { ctx, theme, u } = p
  const style: TextStyle = { family: theme.bodyFamily, weight: 500, sizePx: 2.2 * u * size, color: theme.text }
  // readable over the relief without a panel
  const shadowed = { ...p, theme: { ...theme, textShadow: theme.textShadow ?? { color: 'rgba(0, 0, 0, 0.6)', blur: 0.5 } } }
  const lineH = style.sizePx * 1.5
  const gap = 3 * u * size
  // the sources close the roll: a small « Sources » title, then their sentences wrapped to the frame
  const small: TextStyle = { ...style, sizePx: style.sizePx * 0.6 }
  const smallH = small.sizePx * 1.5
  const closing =
    sources.length === 0 ? [] : [t('overlay.draw.credits.title'), ...sources.flatMap((line) => wrapLines(shadowed, line, p.size.width * 0.8, small))]
  const height = card.height + gap + lines.length * lineH + (closing.length > 0 ? gap + closing.length * smallH : 0)
  const from = (p.size.height - card.height) / 2
  // the roll ends with the sources on screen (else the last frames would carry no credit), or with its last line gone
  const to = closing.length > 0 ? Math.min(from, p.size.height - 1.6 * u - height) : -height
  const top = from + (to - from) * progress
  ctx.save()
  ctx.globalAlpha = card.opacity
  card.draw((p.size.width - card.width) / 2, top)
  lines.forEach((line, i) => fillText(shadowed, line, p.size.width / 2, top + card.height + gap + i * lineH + style.sizePx * 0.8, style, 'center'))
  const closingTop = top + card.height + gap + lines.length * lineH + gap
  closing.forEach((line, i) => {
    const title = i === 0
    fillText(
      shadowed,
      line,
      p.size.width / 2,
      closingTop + i * smallH + small.sizePx * 0.8,
      title ? { ...small, uppercase: true, tracking: 0.12 } : small,
      'center',
    )
  })
  ctx.restore()
  // how much of the sources the frame shows now
  return closing.length === 0 ? 0 : card.opacity * Math.min(1, Math.max(0, (p.size.height - closingTop) / (closing.length * smallH)))
}

/**
 * The full credits at the end of the film when no roll carries them: a small « Sources » title and the sentences,
 * centred along the bottom edge (inside `area` when the style leaves less), lifted above the widgets (`obstacles`) it would cover.
 */
export function drawEndSources(p: Painter, sources: readonly string[], opacity: number, area?: Rect, obstacles: readonly Rect[] = []): void {
  const { ctx, theme, u, size } = p
  const style: TextStyle = { family: theme.bodyFamily, weight: 500, sizePx: 1.3 * u, color: theme.text }
  const shadowed = { ...p, theme: { ...theme, textShadow: theme.textShadow ?? { color: 'rgba(0, 0, 0, 0.6)', blur: 0.5 } } }
  const left = area ? area.x : size.width * p.margin
  const width = (area ? area.w : size.width * (1 - 2 * p.margin)) * 0.9
  const lines = sources.flatMap((line) => wrapLines(shadowed, line, width, style))
  const lineH = style.sizePx * 1.5
  const title = t('overlay.draw.credits.title')
  const centre = left + (area ? area.w : size.width * (1 - 2 * p.margin)) / 2
  const blockH = (lines.length + 1) * lineH
  const half = Math.max(...lines.map((line) => measure(shadowed, line, style))) / 2
  // above the bottom bar or band of the style, which carries its own texts
  let bottom = Math.min(size.height - 1.6 * u, area ? area.y + area.h : Infinity)
  // the nearest widget first: lifted above each one it overlaps
  for (const o of [...obstacles].sort((a, b) => b.y + b.h - (a.y + a.h))) {
    if (o.x < centre + half && o.x + o.w > centre - half && o.y < bottom && o.y + o.h > bottom - blockH) bottom = o.y - 0.8 * u
  }
  const top = bottom - blockH
  ctx.save()
  ctx.globalAlpha = opacity
  fillText(shadowed, title, centre, top + style.sizePx * 0.8, { ...style, uppercase: true, tracking: 0.12 }, 'center')
  lines.forEach((line, i) => fillText(shadowed, line, centre, top + (i + 1) * lineH + style.sizePx * 0.8, style, 'center'))
  ctx.restore()
}

/**
 * The short form of the credits: small capitals in the corner of the credits, no box, translucent, in the style's
 * font. White over the film (its shadow keeps it legible on snow), wrapped to the safe width.
 */
export function drawShortCredits(p: Painter, items: readonly string[], position: CreditsPosition, area?: Rect): void {
  const { ctx, theme, u, size } = p
  const style: TextStyle = { family: theme.bodyFamily, weight: 600, sizePx: 1.05 * u, color: '#FFFFFF', uppercase: true, tracking: 0.08 }
  const shadowed = { ...p, theme: { ...theme, textShadow: { color: 'rgba(0, 0, 0, 0.8)', blur: 0.5 } } }
  const left = area ? area.x : size.width * p.margin
  const edgeRight = area ? area.x + area.w : size.width * (1 - p.margin)
  const lines = wrapLines(shadowed, items.join(' · '), edgeRight - left, style)
  const lineH = style.sizePx * 1.4
  const right = position.endsWith('right')
  const edge = 0.8 * u
  const top = position.startsWith('bottom') ? size.height - edge - lines.length * lineH : edge
  ctx.save()
  ctx.globalAlpha *= 0.7
  lines.forEach((line, i) => fillText(shadowed, line, right ? edgeRight : left, top + i * lineH + style.sizePx * 1.05, style, right ? 'right' : 'left'))
  ctx.restore()
}

/** A frame at least this much taller than wide (9:16, 2:3) writes its source credits up the side edge. */
export const VERTICAL_CREDITS_RATIO = 1.5
/** ... and writes them this much larger: the long side has room for it, and a phone shows them small. */
export const VERTICAL_CREDITS_SCALE = 1.5

/**
 * `draw` the corner credits: as they are, or in a tall frame up the side edge of `position` (from its bottom or its top
 * corner), read from the bottom like a photo credit, so the long side gives them one line instead of several squeezed
 * across the width, and room to be `VERTICAL_CREDITS_SCALE` larger. The frame is turned a quarter left: what `draw`
 * lays out at its bottom lies along the right edge.
 */
export function drawCornerCredits(
  p: Painter,
  position: CreditsPosition,
  area: Rect | undefined,
  draw: (q: Painter, position: CreditsPosition, area?: Rect) => void,
): void {
  const { width: W, height: H } = p.size
  if (H < VERTICAL_CREDITS_RATIO * W) {
    draw(p, position, area)
    return
  }
  const right = position.endsWith('right')
  const bottom = position.startsWith('bottom')
  // in the turned frame the right edge is the bottom, the left edge the top; the bottom corner is the left end
  const turned = `${right ? 'bottom' : 'top'}-${bottom ? 'left' : 'right'}` as CreditsPosition
  const turnedArea = area && { x: H - (area.y + area.h), y: area.x, w: area.h, h: area.w }
  p.ctx.save()
  p.ctx.translate(0, H)
  p.ctx.rotate(-Math.PI / 2)
  draw({ ...p, u: p.u * VERTICAL_CREDITS_SCALE, size: { width: H, height: W } }, turned, turnedArea)
  p.ctx.restore()
}

/** "Ciel dégagé · 8 à 17 °C · vent jusqu'à 25 km/h"; '' without weather. */
export function weatherSummaryLine(summary: WeatherSummary | undefined): string {
  if (!summary) return ''
  const min = Math.round(summary.minTemperatureC)
  const max = Math.round(summary.maxTemperatureC)
  const temperature = min === max ? `${formatNumber(min)} °C` : t('overlay.draw.temperatureRange', { min: formatNumber(min), max: formatNumber(max) })
  return t('overlay.draw.weatherLine', { condition: summary.dominant.label, temperature, wind: formatNumber(summary.maxWindKmh) })
}

/**
 * Credits of the sources, small in a corner along the edge (outside the safe area), on a subtle backing of the
 * style that keeps them legible on snow as on forest; wrapped over the safe width (or `area`) when long.
 */
export function drawCredits(p: Painter, credits: readonly string[], position: CreditsPosition, area?: Rect): void {
  const { ctx, theme, u, size } = p
  const style: TextStyle = { family: theme.bodyFamily, weight: 500, sizePx: 1.2 * u, color: theme.credits.text }
  const plain = { ...p, theme: { ...theme, textShadow: undefined } }
  const padX = 0.6 * u
  const padY = 0.3 * u
  const lineH = style.sizePx * 1.3
  const left = area ? area.x : size.width * p.margin
  const edgeRight = area ? area.x + area.w : size.width * (1 - p.margin)
  const lines = wrapLines(plain, credits.join(' · '), edgeRight - left - 2 * padX, style)
  const w = Math.max(...lines.map((line) => measure(plain, line, style))) + 2 * padX
  const h = lines.length * lineH + 2 * padY
  const right = position.endsWith('right')
  const x = right ? edgeRight - w : left
  const edge = 0.8 * u
  const y = position.startsWith('bottom') ? size.height - edge - h : edge
  ctx.save()
  roundedRect(ctx, x, y, w, h, 0.4 * u)
  ctx.fillStyle = theme.credits.fill
  ctx.fill()
  lines.forEach((line, i) => {
    // cap height centred in the line box
    const baseline = y + padY + i * lineH + (lineH + 0.72 * style.sizePx) / 2
    fillText(plain, line, right ? x + w - padX : x + padX, baseline, style, right ? 'right' : 'left')
  })
  ctx.restore()
}

export function textWidget(p: Painter, settings: OverlaySettings): Widget | null {
  const { text } = settings
  const content = text.text.trim()
  if (!content) return null
  const { theme, u } = p
  const style: TextStyle = { family: theme.bodyFamily, weight: 500, sizePx: 2.4 * u * text.size, color: theme.text }
  const pad = theme.panel ? 1.4 * u * text.size : 0
  const maxW = p.size.width * (1 - 2 * p.margin) - 2 * pad
  const line = truncate(p, content, maxW, style)
  const w = measure(p, line, style)
  const align = alignOf(text.anchor)
  return {
    anchor: text.anchor,
    width: w + 2 * pad,
    height: style.sizePx * 0.95 + 2 * pad,
    opacity: 1,
    draw(x, y) {
      drawPanel(p, x, y, w + 2 * pad, style.sizePx * 0.95 + 2 * pad, align)
      fillText(p, line, x + pad, y + pad + style.sizePx * 0.75, style, 'left')
    },
  }
}

/** A text of the timeline, styled like the free text (up to two lines), its subtitle below in the label style. */
export function filmTextWidget(p: Painter, item: FilmText, opacity: number, maxWidth: number): Widget | null {
  const content = item.text.trim()
  const subtitleText = item.subtitle?.trim() ?? ''
  if (!content && !subtitleText) return null
  const { theme, u } = p
  const s = item.size
  // its own colour and font, else the overlay's
  const family = item.font ? OVERLAY_FONT_FAMILIES[item.font] : theme.bodyFamily
  const main: TextStyle = { family, weight: 500, sizePx: 2.4 * u * s, color: item.color ?? theme.text }
  const subtitle: TextStyle = {
    family,
    weight: theme.labelWeight,
    sizePx: 1.6 * u * s,
    color: item.color ? softTextOf(item.color) : theme.textSoft,
    uppercase: theme.labelUppercase,
    tracking: theme.labelUppercase ? 0.12 : 0,
  }
  const pad = theme.panel ? 1.4 * u * s : 0
  const maxW = maxWidth - 2 * pad
  let lines = content ? wrapLines(p, content, maxW, main) : []
  if (lines.length > 2) lines = [lines[0], lines.slice(1).join(' ')]
  // the second line, or a single overlong word, cut with an ellipsis
  lines = lines.map((line) => truncate(p, line, maxW, main))
  const sub = subtitleText ? truncate(p, subtitleText, maxW, subtitle) : ''
  const lineH = main.sizePx * 1.2
  const gap = 0.8 * u * s
  const mainH = lines.length ? (lines.length - 1) * lineH + main.sizePx * 0.95 : 0
  const innerH = mainH + (sub ? (mainH ? gap : 0) + subtitle.sizePx * 0.95 : 0)
  const innerW = Math.max(0, ...lines.map((line) => measure(p, line, main)), sub ? measure(p, sub, subtitle) : 0)
  const align = alignOf(item.anchor)
  return {
    anchor: item.anchor,
    width: innerW + 2 * pad,
    height: innerH + 2 * pad,
    opacity,
    draw(x, y) {
      drawPanel(p, x, y, innerW + 2 * pad, innerH + 2 * pad, align)
      const tx = alignX(align, x + pad, innerW)
      lines.forEach((line, i) => fillText(p, line, tx, y + pad + main.sizePx * 0.75 + i * lineH, main, align))
      if (sub) fillText(p, sub, tx, y + pad + mainH + (mainH ? gap : 0) + subtitle.sizePx * 0.75, subtitle, align)
    },
  }
}

/** A full-screen photo (with its Ken Burns move) or video clip of the timeline, under everything else. */
export function drawFullPhoto(p: Painter, item: FilmMedia, image: OverlayImage, opacity: number, timeS: number): void {
  const { ctx, size } = p
  if (image.width <= 0 || image.height <= 0) return
  const t = (timeS - item.startS) / item.durationS
  const c = kenBurnsCrop(image.width, image.height, size.width, size.height, t, seedOf(item.id), item.kind === 'image' && item.kenBurns)
  ctx.save()
  ctx.globalAlpha = opacity
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image.image, c.sx, c.sy, c.sw, c.sh, 0, 0, size.width, size.height)
  ctx.restore()
}

/** A photo card of the timeline: the picture in the frame of the style, its caption below on one line. */
export function photoCardWidget(p: Painter, item: FilmMedia, image: OverlayImage, opacity: number): Widget | null {
  if (image.width <= 0 || image.height <= 0) return null
  const { ctx, theme, u, size } = p
  const frame = theme.photo
  const s = item.size
  const pad = frame.pad * u * s
  const caption: TextStyle = { family: theme.bodyFamily, weight: 500, sizePx: 1.6 * u * s, color: frame.caption }
  const plain = { ...p, theme: { ...theme, textShadow: undefined } }
  const text = item.caption?.trim() ?? ''
  const gap = 0.7 * u * s
  const captionH = text ? gap + caption.sizePx * 0.95 : 0
  let h = 26 * u * s
  let w = (h * image.width) / image.height
  const maxW = Math.min(40 * u * s, size.width * (1 - 2 * p.margin) - 2 * pad)
  const maxH = size.height * (1 - 2 * p.margin) - 2 * pad - captionH
  const fit = Math.min(1, maxW / w, maxH / h)
  w *= fit
  h *= fit
  const line = text ? truncate(plain, text, w, caption) : ''
  const width = w + 2 * pad
  const height = h + 2 * pad + captionH
  const align = alignOf(item.anchor)
  return {
    anchor: item.anchor,
    width,
    height,
    opacity,
    draw(x, y) {
      ctx.save()
      roundedRect(ctx, x, y, width, height, frame.radius * u)
      if (frame.shadow) {
        ctx.shadowColor = frame.shadow.color
        ctx.shadowBlur = frame.shadow.blur * u * p.px
        ctx.shadowOffsetY = frame.shadow.offsetY * u * p.px
      }
      if (frame.glass) frost(p, x, y, width, height, frame.radius * u)
      if (frame.glass) glassFill(ctx, frame.mat, y, height)
      else {
        ctx.fillStyle = frame.mat
        ctx.fill()
      }
      ctx.shadowColor = 'transparent'
      if (frame.stroke) {
        ctx.strokeStyle = frame.stroke
        ctx.lineWidth = Math.max(0.1 * u, 1 / p.px)
        ctx.stroke()
      } else if (frame.glass) glassEdge(ctx, y, height, u, p.px)
      if (theme.accentBar > 0) {
        ctx.clip()
        ctx.fillStyle = theme.accent
        const bar = theme.accentBar * u
        ctx.fillRect(align === 'right' ? x + width - bar : x, y, bar, height)
      }
      ctx.restore()
      ctx.save()
      roundedRect(ctx, x + pad, y + pad, w, h, frame.imageRadius * u)
      ctx.clip()
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(image.image, x + pad, y + pad, w, h)
      ctx.restore()
      if (line) fillText(plain, line, alignX(align, x + pad, w), y + pad + h + gap + caption.sizePx * 0.75, caption, align)
    },
  }
}
