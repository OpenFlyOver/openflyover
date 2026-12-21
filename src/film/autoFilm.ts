/**
 * « Film automatique »: three gabarits (templates) that set, in one go, what makes a film look finished: its length, the
 * camera, the pacing, the overlay style, the opening title and the closing card with their figures, the day or stage
 * cards and the format of the export. A gabarit only fills the settings that already exist (`autoFilmSettings`); what
 * the user wrote (titles, lines, credits, pictures) and the stops placed by hand are never touched. No music.
 * Pure module (no DOM, React or store): docs/architecture/film.md "Automatic film".
 */
import { clamp } from '../core/math'
import { withPlatformPreset } from '../export/schedule'
import type { PlatformPresetId } from '../export/schedule'
import { CAMERA_PRESETS } from '../flyover/cameraSettings'
import { CARD_FADE_OUT, END_START_MAX, END_START_MIN, TITLE_END_MAX, TITLE_END_MIN, withStyleLayout } from '../overlay/settings'
import type { CardWindow } from '../overlay/settings'
import type { CardFigure, OverlayStyleId } from '../overlay/settings'
import type { Settings } from '../state/store'
import { t } from '../i18n'
import { withDefaultCard } from './junctions'
import { DEFAULT_DAY_CARDS } from './model'
import type { Film } from './model'

export const AUTO_FILM_IDS = ['reel', 'resume', 'souvenir'] as const

/** The line of a « Film automatique »: it draws itself as the marker goes, with a light glow of its own colour. */
export const AUTO_FILM_TRACK = { drawOn: true, glow: true, glowIntensity: 0.4, glowWidth: 16 } as const
export type AutoFilmId = (typeof AUTO_FILM_IDS)[number]
/** The gabarit applied by itself to the first track of a project. */
export const FIRST_AUTO_FILM: AutoFilmId = 'resume'

export interface AutoFilmTemplate {
  /** the whole film, seconds: the opening shot, the flight and the closing shot (nights and stage transitions come on top) */
  totalS: number
  openingS: number
  closingS: number
  /** the one-click format of « Vidéo » › « Format » */
  platform: PlatformPresetId
  /** id of a `CAMERA_PRESETS` entry */
  camera: string
  style: OverlayStyleId
  counters: boolean
  /** the closing card's figures */
  figures: readonly CardFigure[]
  /** a card for each day of a multi-day track, and at the start of each stage « À la suite » */
  cards: boolean
}

export const AUTO_FILM_TEMPLATES: Record<AutoFilmId, AutoFilmTemplate> = {
  reel: {
    totalS: 30,
    openingS: 3,
    closingS: 3,
    platform: 'vertical',
    camera: 'high-drone',
    style: 'cinema',
    counters: false,
    figures: ['distance', 'ascent', 'maxAltitude'],
    cards: false,
  },
  resume: {
    totalS: 60,
    openingS: 5,
    closingS: 5,
    platform: 'youtube',
    camera: 'high-drone',
    style: 'cinema',
    counters: true,
    figures: ['distance', 'ascent', 'maxAltitude', 'time'],
    cards: true,
  },
  souvenir: {
    totalS: 90,
    openingS: 6,
    closingS: 6,
    platform: 'youtube',
    camera: 'high-drone',
    style: 'cinema',
    counters: true,
    figures: ['distance', 'ascent', 'maxAltitude', 'time'],
    cards: true,
  },
}

/** The gabarit whose length the film has (opening, flight and closing), if any: the one lit in the express panel. */
export function autoFilmOf(settings: Pick<Settings, 'flyoverDurationS' | 'film'>): AutoFilmId | undefined {
  const totalS = settings.film.opening.durationS + settings.flyoverDurationS + settings.film.closing.durationS
  return AUTO_FILM_IDS.find((id) => AUTO_FILM_TEMPLATES[id].totalS === totalS)
}

export const AUTO_FILM_LABELS: Record<AutoFilmId, string> = {
  get reel() {
    return t('film.auto.reel.name')
  },
  get resume() {
    return t('film.auto.resume.name')
  },
  get souvenir() {
    return t('film.auto.souvenir.name')
  },
}

export type AutoFilmFact = 'titleEnd' | 'cards' | 'counters' | 'countersCards'

/**
 * The short facts of a gabarit's card, in order (three at most; the camera comes first, from the dialog): `key` is the end of the string key `film.auto.fact.<key>`,
 * `values` its figures.
 */
export function autoFilmFacts(tpl: AutoFilmTemplate): { key: AutoFilmFact; values?: { figures: number } }[] {
  const extras: AutoFilmFact | null = tpl.counters && tpl.cards ? 'countersCards' : tpl.cards ? 'cards' : tpl.counters ? 'counters' : null
  return [{ key: 'titleEnd', values: { figures: tpl.figures.length } }, ...(extras ? [{ key: extras }] : [])]
}

/** How long the cards stay fully readable after the opening and closing shots (seconds), the fade of the opening card coming on top of it. */
const CARD_TAIL_S = 3
/** The opening title of an automatic film is shown for this share of the opening shot, from the first frame, unless the user placed it. */
export const AUTO_TITLE_SHARE = 0.6
const autoTitleEndS = (tpl: AutoFilmTemplate) => round3(tpl.openingS * AUTO_TITLE_SHARE)
/** The window is one a gabarit gave the title (the next gabarit replaces it), not one the user placed. */
const isAutoTitleWindow = (w: CardWindow) => w.startS === 0 && !w.toEnd && AUTO_FILM_IDS.some((id) => w.endS === autoTitleEndS(AUTO_FILM_TEMPLATES[id]))
const round3 = (v: number) => Math.round(v * 1000) / 1000

/** What the gabarit needs to know of the track: its days (a multi-day track) and whether the stages play « À la suite ». */
export interface AutoFilmContext {
  days: number
  stages: boolean
}

/**
 * `settings` with gabarit `id` applied: length (the flyover is the total minus the two shots), camera,
 * overlay (on, style, counters, opening title with the date, closing card with its figures), day or stage cards and the
 * format of the video. Left as they are: the titles, subtitle, lines, pictures and credits of the cards, the free text,
 * the logo, the stops (made by hand or generated), the places the user gave the cards on the timeline, the style of the opening and
 * closing shots (only their length follows), the own duration of stages « À la suite », the film's other items.
 */
/** The tilt of an automatic film, under the one of its camera preset: the relief is seen from the side, not from above. */
export const AUTO_FILM_PITCH_DEG = 18

export function autoFilmSettings(settings: Settings, id: AutoFilmId, context: AutoFilmContext): Settings {
  const tpl = AUTO_FILM_TEMPLATES[id]
  const durationS = tpl.totalS - tpl.openingS - tpl.closingS
  const preset = CAMERA_PRESETS.find((p) => p.id === tpl.camera)?.camera ?? settings.camera
  const camera = { ...preset, pitchDeg: AUTO_FILM_PITCH_DEG }
  const pacing = { ...settings.pacing, keepDuration: true }

  let film: Film = {
    ...settings.film,
    // the style of a shot the user chose stays (« Situation », « Balayage », transitions…): only its length follows; no shot becomes « Descente »
    opening: { ...settings.film.opening, style: settings.film.opening.style === 'aucune' ? 'descente' : settings.film.opening.style, durationS: tpl.openingS },
    closing: { ...settings.film.closing, style: settings.film.closing.style === 'aucune' ? 'descente' : settings.film.closing.style, durationS: tpl.closingS },
  }
  if (context.stages) film = withDefaultCard(film, tpl.cards)
  else if (context.days >= 2) film = { ...film, dayCards: { ...(film.dayCards ?? DEFAULT_DAY_CARDS), enabled: tpl.cards } }

  const styled = withStyleLayout(settings.overlay, tpl.style)
  const overlay = {
    ...styled,
    enabled: true,
    title: {
      ...styled.title,
      enabled: true,
      showDate: true,
      window: styled.title.window && !isAutoTitleWindow(styled.title.window) ? styled.title.window : { startS: 0, endS: autoTitleEndS(tpl) },
      end: round3(clamp(CARD_TAIL_S / durationS + CARD_FADE_OUT, TITLE_END_MIN, TITLE_END_MAX)),
    },
    end: { ...styled.end, enabled: true, figures: [...tpl.figures], start: round3(clamp(1 - CARD_TAIL_S / durationS, END_START_MIN, END_START_MAX)) },
    counters: { ...styled.counters, enabled: tpl.counters },
  }

  return {
    ...settings,
    flyoverDurationS: durationS,
    camera: { ...camera },
    pacing,
    film,
    overlay,
    video: withPlatformPreset(settings.video, tpl.platform),
    trackStyle: { ...settings.trackStyle, ...AUTO_FILM_TRACK },
  }
}
