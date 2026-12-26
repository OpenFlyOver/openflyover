/**
 * Film overlay ("habillage") settings: style, widgets and their options. Part of `Settings` (key `overlay`),
 * so they are saved in the project document, undone, and read the same way by the preview and the export.
 *
 * Card timings are fractions of the flight (0 = start, 1 = end) so the cards keep their place at any duration;
 * the opening card starts with the film (opening shot included) and the closing card lasts until its end.
 * Pure module (no DOM, no React).
 */
import { isHexColor, isRecord } from '../core/guards'
import { HARMONIES } from '../core/harmonies'
import type { Harmony } from '../core/harmonies'
import { t } from '../i18n'
import { isLightStyle } from './themes'

export const OVERLAY_STYLES = ['editorial', 'broadcast', 'app', 'neon', 'cinema', 'journal', 'tableau'] as const
export type OverlayStyleId = (typeof OVERLAY_STYLES)[number]

export const OVERLAY_STYLE_LABELS: Record<OverlayStyleId, string> = {
  get editorial() {
    return t('overlay.style.editorial')
  },
  get broadcast() {
    return t('overlay.style.broadcast')
  },
  get app() {
    return t('overlay.style.app')
  },
  get neon() {
    return t('overlay.style.neon')
  },
  get cinema() {
    return t('overlay.style.cinema')
  },
  get journal() {
    return t('overlay.style.journal')
  },
  get tableau() {
    return t('overlay.style.tableau')
  },
}

/** Styles that existed for a short while and were dropped, each with the style an old project is opened in. */
const REMOVED_STYLES: Readonly<Record<string, OverlayStyleId>> = { sport: 'broadcast', mono: 'editorial', topo: 'editorial', magazine: 'editorial' }

/** Raw overlay or poster settings of an older project with a removed style id replaced by its successor (`SETTING_UPGRADES`). */
export function withKnownStyle(raw: unknown): unknown {
  if (!isRecord(raw) || typeof raw.style !== 'string') return raw
  const successor = Object.hasOwn(REMOVED_STYLES, raw.style) ? REMOVED_STYLES[raw.style] : undefined
  return successor ? { ...raw, style: successor } : raw
}

/** What keeps the text readable in a style without panel: a blurred rounded rectangle, the text's shadow, or its outline. */
export const TEXT_BACKINGS = ['blur', 'shadow', 'outline'] as const
export type TextBacking = (typeof TEXT_BACKINGS)[number]
export const DEFAULT_TEXT_BACKING: TextBacking = 'blur'

export const TEXT_BACKING_LABELS: Record<TextBacking, string> = {
  get blur() {
    return t('overlay.backing.blur')
  },
  get shadow() {
    return t('overlay.backing.shadow')
  },
  get outline() {
    return t('overlay.backing.outline')
  },
}

/** What « Cinéma » draws along the top and the bottom of the frame: black bars, or the picture darkened behind the figures. */
export const CINEMA_EDGES = ['bars', 'fade'] as const
export type CinemaEdges = (typeof CINEMA_EDGES)[number]

export const CINEMA_EDGES_LABELS: Record<CinemaEdges, string> = {
  get bars() {
    return t('overlay.cinemaEdges.bars')
  },
  get fade() {
    return t('overlay.cinemaEdges.fade')
  },
}

/** The edges « Cinéma » draws in a frame of this shape: the user's choice, else the fade when it is taller than wide, the bars otherwise. */
export function cinemaEdgesOf(overlay: Pick<OverlaySettings, 'cinemaEdges'>, width: number, height: number): CinemaEdges {
  return overlay.cinemaEdges ?? (height > width ? 'fade' : 'bars')
}

/**
 * How a text of the film comes and goes (`textMotion` in draw.ts). 'fondu' is the only one a film had before the choice
 * existed: what a saved project without it gets (`OVERLAY_ADDED`).
 */
export const TEXT_ANIMATIONS = ['aucune', 'fondu', 'fondu-glissement', 'revelation'] as const
export type TextAnimation = (typeof TEXT_ANIMATIONS)[number]

export const TEXT_ANIMATION_LABELS: Record<TextAnimation, string> = {
  get aucune() {
    return t('overlay.textAnimation.aucune')
  },
  get fondu() {
    return t('overlay.textAnimation.fondu')
  },
  get 'fondu-glissement'() {
    return t('overlay.textAnimation.fondu-glissement')
  },
  get revelation() {
    return t('overlay.textAnimation.revelation')
  },
}

/** Kinds of 3D label, each with its own colour (the stripe, the dot and the pin of the label; same ids as `LandmarkKind`). */
export const LABEL_KINDS = ['climb', 'pass', 'peak', 'waypoint', 'water', 'hut', 'place', 'other', 'poi', 'km', 'endpoint'] as const
export type LabelKind = (typeof LABEL_KINDS)[number]

export const LABEL_KIND_LABELS: Record<LabelKind, string> = {
  get climb() {
    return t('overlay.labelKind.climb')
  },
  get pass() {
    return t('overlay.labelKind.pass')
  },
  get peak() {
    return t('overlay.labelKind.peak')
  },
  get waypoint() {
    return t('overlay.labelKind.waypoint')
  },
  get water() {
    return t('overlay.labelKind.water')
  },
  get hut() {
    return t('overlay.labelKind.hut')
  },
  get place() {
    return t('overlay.labelKind.place')
  },
  get other() {
    return t('overlay.labelKind.other')
  },
  get poi() {
    return t('overlay.labelKind.poi')
  },
  get km() {
    return t('overlay.labelKind.km')
  },
  get endpoint() {
    return t('overlay.labelKind.endpoint')
  },
}

/** The nine anchors of the safe area. */
export const OVERLAY_ANCHORS = [
  'top-left',
  'top-center',
  'top-right',
  'middle-left',
  'center',
  'middle-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
] as const
export type OverlayAnchor = (typeof OVERLAY_ANCHORS)[number]

export const OVERLAY_ANCHOR_LABELS: Record<OverlayAnchor, string> = {
  get 'top-left'() {
    return t('overlay.anchor.top-left')
  },
  get 'top-center'() {
    return t('overlay.anchor.top-center')
  },
  get 'top-right'() {
    return t('overlay.anchor.top-right')
  },
  get 'middle-left'() {
    return t('overlay.anchor.middle-left')
  },
  get center() {
    return t('overlay.anchor.center')
  },
  get 'middle-right'() {
    return t('overlay.anchor.middle-right')
  },
  get 'bottom-left'() {
    return t('overlay.anchor.bottom-left')
  },
  get 'bottom-center'() {
    return t('overlay.anchor.bottom-center')
  },
  get 'bottom-right'() {
    return t('overlay.anchor.bottom-right')
  },
}

export const COUNTER_IDS = [
  'distance',
  'altitude',
  'ascent',
  'slope',
  'time',
  'clock',
  'speed',
  'pace',
  'heartRate',
  'power',
  'temperature',
  'outings',
] as const
/** Counters added after the first saved format: off in older projects and presets (`withOverlayDefaults`). */
const COUNTERS_ADDED: readonly CounterId[] = ['slope', 'clock', 'pace', 'power', 'temperature', 'outings']
/** The counters of a « Bilan »: the figures that add up over the outings (the others have no meaning there). */
export const BILAN_COUNTERS: readonly CounterId[] = ['outings', 'distance', 'ascent', 'time']
export type CounterId = (typeof COUNTER_IDS)[number]

/** Size multiplier of a widget (1 = default size). */
export const WIDGET_SIZE_MIN = 0.2
export const WIDGET_SIZE_MAX = 2
/** Opening card: shown from the start until `end` (fraction of the flyover). */
export const TITLE_END_MIN = 0.01
export const TITLE_END_MAX = 0.3
/** Fade-out of the closing and opening cards, as a fraction of the flight (the fade-in is `CARD_FADE_IN` of the drawing). */
export const CARD_FADE_OUT = 0.025
/** Closing card: shown from `start` to the end. */
export const END_START_MIN = 0.6
export const END_START_MAX = 0.99
/** Elevation profile size, as fractions of the frame width / height. */
export const PROFILE_WIDTH_MIN = 0.1
export const PROFILE_WIDTH_MAX = 0.6
export const PROFILE_HEIGHT_MIN = 0.05
export const PROFILE_HEIGHT_MAX = 0.3
/** Corners where the source credits can sit (along the edge, outside the safe area). */
export const CREDITS_POSITIONS = ['bottom-right', 'bottom-left', 'top-right', 'top-left'] as const
export type CreditsPosition = (typeof CREDITS_POSITIONS)[number]
/** What the film shows of the source credits: the short form (« Discrets »), the full sentence, or only the closing lines. */
export const CREDITS_MODES = ['short', 'full', 'end'] as const
export type CreditsMode = (typeof CREDITS_MODES)[number]
/** Longest side of the logo kept in the settings (pixels). */
export const LOGO_MAX_SIZE_PX = 512
/** Most logos on the film: each one is an image kept in the project. */
export const LOGOS_MAX = 4
/** Safe area: 5 % of the frame on each side. */
export const SAFE_MARGIN = 0.05
/** With the margins off (`video.margins`): 2 % of the frame on each side, so nothing touches the edge. */
export const EDGE_MARGIN = 0.02
/** Largest free position of a widget from its anchor, either way (share of the safe area): beyond it the widget is off the frame. */
export const OFFSET_MAX = 1

/** Fonts the user can pick for the titles or the figures: the bundled faces, then a few system families. */
export const OVERLAY_FONT_IDS = ['fraunces', 'plex', 'plex-condensed', 'barlow', 'georgia', 'system', 'mono'] as const
export type OverlayFontId = (typeof OVERLAY_FONT_IDS)[number]

export const OVERLAY_FONT_LABELS: Record<OverlayFontId, string> = {
  get fraunces() {
    return t('overlay.font.fraunces')
  },
  get plex() {
    return t('overlay.font.plex')
  },
  get 'plex-condensed'() {
    return t('overlay.font.plex-condensed')
  },
  get barlow() {
    return t('overlay.font.barlow')
  },
  get georgia() {
    return t('overlay.font.georgia')
  },
  get system() {
    return t('overlay.font.system')
  },
  get mono() {
    return t('overlay.font.mono')
  },
}

/**
 * The user's own touches on top of the chosen style; a missing field keeps the style's value.
 * Colours are '#rrggbb' (what `<input type="color">` gives).
 */
export interface OverlayOverrides {
  accent?: string
  text?: string
  /** panel behind the widgets (styles with a panel only) */
  panel?: string
  /** 0–1 */
  panelOpacity?: number
  titleFont?: OverlayFontId
  numberFont?: OverlayFontId
  /** what backs the text in a style without panel (absent = `DEFAULT_TEXT_BACKING`) */
  textBacking?: TextBacking
}

/**
 * Free position of a widget: share of the width (x) and of the height (y) of the safe area, from the corner of the safe
 * area at its anchor, towards the inside of the frame (to the right / down on a centred axis). A share, not pixels: the
 * widget keeps its place in every format of the film.
 */
export interface WidgetOffset {
  x: number
  y: number
}

interface Placed {
  enabled: boolean
  anchor: OverlayAnchor
  /** free position (out of its anchor's stack); absent = stacked at its anchor */
  free?: WidgetOffset
  /** this widget's own colours and fonts, on top of the overlay's (`OverlaySettings.overrides`); absent = the same */
  overrides?: OverlayOverrides
}

interface Sized extends Placed {
  /** multiplier, WIDGET_SIZE_MIN–WIDGET_SIZE_MAX */
  size: number
}

/** Where a card of the film is, in film seconds from the first frame: set by placing its block on the timeline. */
export interface CardWindow {
  startS: number
  endS: number
  /** the card reaches the end of the film: it keeps its length and stays there when the film gets shorter or longer */
  toEnd?: boolean
}
/** Longest film time a card window may reach (seconds). */
export const CARD_WINDOW_MAX_S = 7200

/**
 * The window as it is in a film `totalS` long, which may not be the one it was placed in (the flyover duration, a
 * shot or a stop changed since): a window that reached the end of the film keeps its length and stays at the end;
 * any other one that would go past the end slides back to it; it is never longer than the film.
 */
export function fitWindow(window: CardWindow, totalS: number): CardWindow {
  const length = Math.min(window.endS - window.startS, totalS)
  if (window.toEnd) return { startS: totalS - length, endS: totalS, toEnd: true }
  if (window.endS <= totalS) return window
  return { startS: totalS - length, endS: totalS }
}

/** « Début du film »: the title card ('carte'), the title behind the mountains ('horizon'), or a map that becomes the relief ('relief'). */
export const FILM_OPENINGS = ['carte', 'horizon', 'relief'] as const
export type FilmOpening = (typeof FILM_OPENINGS)[number]

export interface TitleCardSettings extends Sized, CardExtras {
  /** absent = 'carte'; the other two draw no card, whether it is on or not */
  opening?: FilmOpening
  /** '' = name of the track */
  title: string
  subtitle: string
  /** prefix the subtitle with the date of the track (when it has one) */
  showDate: boolean
  /** end of the card, fraction of the flight after the opening shot (until its block is placed: `window`) */
  end: number
  /** where the block is on the timeline; absent: from the first frame to `end` */
  window?: CardWindow
}

/** Figures a card can show, in the order it draws them (`outings`: only a « Bilan » has them). */
export const CARD_FIGURES = [
  'outings',
  'distance',
  'ascent',
  'descent',
  'maxAltitude',
  'minAltitude',
  'time',
  'maxSpeed',
  'avgSpeed',
  'avgPace',
  'date',
] as const
export type CardFigure = (typeof CARD_FIGURES)[number]
/** The figures of the closing card until others are chosen: those it always showed. */
export const END_CARD_FIGURES: readonly CardFigure[] = ['distance', 'ascent', 'maxAltitude', 'time', 'maxSpeed']
/** What the closing card of a « Bilan » shows until the film chooses: the totals of the year. */
export const BILAN_CARD_FIGURES: readonly CardFigure[] = ['outings', 'distance', 'ascent', 'time', 'maxAltitude']
/** Longest free line of a card (characters). */
export const CARD_LINE_MAX = 120

/** What a card shows besides its title, chosen in its inspector; absent = not shown (`figures`: the card's own). */
export interface CardExtras {
  /** the card without its title (its text is kept); absent: title shown */
  hideTitle?: boolean
  /** the figures, drawn in the order of CARD_FIGURES */
  figures?: CardFigure[]
  /** a line of the user's own under the title */
  line?: string
  /** a picture above the title (PNG data URL, like the logo) */
  image?: string
  /** the elevation profile of the whole track under the figures */
  showProfile?: boolean
  /** the plan view of the whole track under the figures */
  showMinimap?: boolean
}

/** « Fin du film »: the closing card over the last view ('carte'), or the line of the track becoming the elevation profile ('profil'). */
export const FILM_ENDINGS = ['carte', 'profil'] as const
export type FilmEnding = (typeof FILM_ENDINGS)[number]

export interface EndCardSettings extends Sized, CardExtras {
  /** 'profil' uses the title, the line and the figures of the card; the rest is kept for 'carte' */
  ending: FilmEnding
  /** '' = name of the track */
  title: string
  /** start of the card, fraction of the flight (shown until the end of the film, closing shot included; until its block is placed: `window`) */
  start: number
  /** where the block is on the timeline; absent: from `start` to the last frame */
  window?: CardWindow
  /** weather summary line of the outing (when known) */
  showWeather: boolean
  /** « Générique »: one name or line per line, rolling up under the card to the end of the film; absent or blank = none */
  credits?: string
}

/** Longest rolling credits kept (characters). */
export const END_CREDITS_MAX = 2000

export interface CountersSettings extends Sized {
  fields: Record<CounterId, boolean>
}

export interface ProfileSettings extends Placed {
  /** fraction of the frame width */
  width: number
  /** fraction of the frame height */
  height: number
  /** '#rrggbb' of the position dot; absent or '' = the colour of the 3D marker */
  markerColor?: string
}

export interface LogoSettings extends Sized {
  /** PNG data URL ('' = none), at most LOGO_MAX_SIZE_PX on its longest side: projects stay self-contained */
  image: string
  /** 0–1 */
  opacity: number
}

export interface TextSettings extends Sized {
  text: string
}

export interface MiniMapSettings extends Sized {
  /** small north arrow beside the map (north is always up) */
  northArrow: boolean
  /** '#rrggbb' of the position dot; absent or '' = the colour of the 3D marker */
  markerColor?: string
}

/**
 * Credits of the map, relief, weather and OpenStreetMap sources burned into the film (their licences require
 * attribution in the published film). Independent of `enabled`: drawn even without the rest of the overlay. The full
 * form always closes the film, whatever `mode`.
 */
export interface CreditsSettings {
  mode: CreditsMode
  position: CreditsPosition
}

export interface OverlaySettings {
  enabled: boolean
  style: OverlayStyleId
  title: TitleCardSettings
  end: EndCardSettings
  counters: CountersSettings
  profile: ProfileSettings
  /** the logos, the first one always there (LOGOS_MAX at most): each with its own image, place, size and opacity */
  logos: LogoSettings[]
  text: TextSettings
  /** weather under the marker: condition, temperature, wind (Open-Meteo, when the outing's weather is known) */
  weather: Sized
  /** plan view of the whole track, covered part and marker */
  minimap: MiniMapSettings
  /** ghost race: tracks ranked at the marker, with their gap to the first (2+ tracks, race on) */
  leaderboard: Sized
  credits: CreditsSettings
  /** how the titles, the cards and the texts of the timeline come and go; a text may have its own (`FilmText.animation`) */
  textAnimation: TextAnimation
  /** colours and fonts changed on top of the style; absent = the style as designed */
  overrides?: OverlayOverrides
  /** colour of the 3D labels by kind, on top of the style's; a missing kind keeps the style's */
  labelColors?: Partial<Record<LabelKind, string>>
  /** edges of the « Cinéma » style, in every format; absent = by the shape of the frame (`cinemaEdgesOf`) */
  cinemaEdges?: CinemaEdges
}

export const DEFAULT_LOGO: LogoSettings = { enabled: false, anchor: 'bottom-right', size: 1, image: '', opacity: 1 }

export const DEFAULT_OVERLAY: OverlaySettings = {
  enabled: false,
  style: 'editorial',
  title: { enabled: false, anchor: 'center', size: 1, title: '', subtitle: '', showDate: true, end: 0.1 },
  end: { enabled: false, ending: 'profil', anchor: 'center', size: 1, title: '', start: 0.9, showWeather: true },
  counters: {
    enabled: true,
    anchor: 'top-left',
    size: 1,
    fields: {
      distance: true,
      altitude: true,
      ascent: true,
      slope: false,
      time: true,
      clock: false,
      speed: false,
      pace: false,
      heartRate: false,
      power: false,
      temperature: false,
      outings: true,
    },
  },
  profile: { enabled: true, anchor: 'top-right', width: 0.3, height: 0.12 },
  logos: [DEFAULT_LOGO],
  text: { enabled: false, anchor: 'bottom-left', size: 1, text: '' },
  weather: { enabled: false, anchor: 'top-left', size: 1 },
  minimap: { enabled: false, anchor: 'bottom-right', size: 1, northArrow: true },
  leaderboard: { enabled: false, anchor: 'middle-right', size: 1 },
  credits: { mode: 'short', position: 'bottom-right' },
  textAnimation: 'fondu-glissement',
}

/** Widgets a style places: its anchors and sizes are applied when the style is chosen (`withStyleLayout`). */
export const LAID_OUT_WIDGETS = ['title', 'end', 'counters', 'profile', 'minimap', 'weather'] as const
export type LaidOutWidget = (typeof LAID_OUT_WIDGETS)[number]

/** Where a style puts its widgets, and where it draws them itself as part of its structure (bars, sheet, band). */
export interface StyleLayout {
  title: { anchor: OverlayAnchor; size: number }
  end: { anchor: OverlayAnchor; size: number }
  counters: { anchor: OverlayAnchor; size: number }
  profile: { anchor: OverlayAnchor; width: number; height: number }
  minimap: { anchor: OverlayAnchor; size: number }
  weather: { anchor: OverlayAnchor; size: number }
  /** anchors at which a widget sits in the structure of the style; at any other (or with a free position) it stays an ordinary widget */
  slots: Record<LaidOutWidget, readonly OverlayAnchor[]>
}

const LEFT_COLUMN: readonly OverlayAnchor[] = ['top-left', 'middle-left', 'bottom-left']

/** Styles with a structure of their own; the others draw the widgets where the user's anchors put them. */
export const STYLE_LAYOUTS: Partial<Record<OverlayStyleId, StyleLayout>> = {
  // letterbox bars: figures as a subtitle line in the bottom bar, profile on its top edge, weather and map in the top bar
  cinema: {
    title: { anchor: 'center', size: 1 },
    end: { anchor: 'center', size: 1 },
    counters: { anchor: 'bottom-center', size: 1 },
    profile: { anchor: 'bottom-center', width: 0.3, height: 0.05 },
    minimap: { anchor: 'top-right', size: 0.5 },
    weather: { anchor: 'top-left', size: 1 },
    slots: { title: [], end: [], counters: ['bottom-center'], profile: ['bottom-center'], minimap: ['top-right'], weather: ['top-left'] },
  },
  // a paper sheet down the left edge: title, list of figures, map and profile one under the other
  journal: {
    title: { anchor: 'top-left', size: 1 },
    end: { anchor: 'top-left', size: 1 },
    counters: { anchor: 'middle-left', size: 1 },
    profile: { anchor: 'bottom-left', width: 0.2, height: 0.12 },
    minimap: { anchor: 'middle-left', size: 1 },
    weather: { anchor: 'middle-left', size: 1 },
    slots: { title: LEFT_COLUMN, end: LEFT_COLUMN, counters: LEFT_COLUMN, profile: LEFT_COLUMN, minimap: LEFT_COLUMN, weather: LEFT_COLUMN },
  },
  // a dark band along the bottom: big figures over the profile; title stripe at the top left, round map at the top right
  tableau: {
    title: { anchor: 'top-left', size: 1 },
    end: { anchor: 'center', size: 1 },
    counters: { anchor: 'bottom-center', size: 1 },
    profile: { anchor: 'bottom-center', width: 0.6, height: 0.2 },
    minimap: { anchor: 'top-right', size: 1 },
    weather: { anchor: 'top-center', size: 1 },
    slots: { title: ['top-left'], end: [], counters: ['bottom-center'], profile: ['bottom-center'], minimap: ['top-right'], weather: [] },
  },
}

/** Placement of the styles without a structure: the defaults of a new project. */
const FREE_LAYOUT: StyleLayout = {
  title: { anchor: DEFAULT_OVERLAY.title.anchor, size: DEFAULT_OVERLAY.title.size },
  end: { anchor: DEFAULT_OVERLAY.end.anchor, size: DEFAULT_OVERLAY.end.size },
  counters: { anchor: DEFAULT_OVERLAY.counters.anchor, size: DEFAULT_OVERLAY.counters.size },
  profile: { anchor: DEFAULT_OVERLAY.profile.anchor, width: DEFAULT_OVERLAY.profile.width, height: DEFAULT_OVERLAY.profile.height },
  minimap: { anchor: DEFAULT_OVERLAY.minimap.anchor, size: DEFAULT_OVERLAY.minimap.size },
  weather: { anchor: DEFAULT_OVERLAY.weather.anchor, size: DEFAULT_OVERLAY.weather.size },
  slots: { title: [], end: [], counters: [], profile: [], minimap: [], weather: [] },
}

/**
 * `overlay` in `style`, with the style's placement of its widgets (anchors, sizes, no free position) when the style
 * changes; going from a style with a structure to one without puts them back where a new project has them.
 * Nothing is touched while the style stays the same, so the user's own positions are kept.
 */
export function withStyleLayout(overlay: OverlaySettings, style: OverlayStyleId): OverlaySettings {
  if (overlay.style === style) return overlay
  // a harmony has its colours for a light and for a dark panel: those of the new style
  const harmony = HARMONIES.find((h) => wearsHarmony(overlay, h))
  const styled = harmony ? withHarmony({ ...overlay, style }, harmony) : { ...overlay, style }
  const layout = STYLE_LAYOUTS[style] ?? (STYLE_LAYOUTS[overlay.style] ? FREE_LAYOUT : undefined)
  if (!layout) return styled
  const place = <K extends LaidOutWidget>(key: K): OverlaySettings[K] => {
    const { free: _free, ...rest } = overlay[key]
    return { ...rest, ...layout[key] } as OverlaySettings[K]
  }
  return {
    ...styled,
    title: place('title'),
    end: place('end'),
    counters: place('counters'),
    profile: place('profile'),
    minimap: place('minimap'),
    weather: place('weather'),
  }
}

const profileEndings = new WeakMap<OverlaySettings, OverlaySettings>()

/**
 * `overlay` as a film that ends on the profile draws it: the title, the line and the figures of the closing card, above
 * the profile or where the style has a place for them (the sheet of « Journal de bord »); what else the card holds (place,
 * size, pictures, credits, no title) belongs to the ending 'carte'. The same object for the same settings (the layout is kept by it).
 */
export function withProfileEnding(overlay: OverlaySettings): OverlaySettings {
  let drawn = profileEndings.get(overlay)
  if (!drawn) {
    const { enabled, ending, title, line, figures, overrides, start } = overlay.end
    const anchor = (overlay.enabled && STYLE_LAYOUTS[overlay.style]?.slots.end[0]) || 'bottom-center'
    // on the dimmed relief a shadow is enough to read a style without panels: a glass plate would hide the place, unless it is asked for
    const colors = { textBacking: overlay.overrides?.textBacking ?? 'shadow', ...overrides } as const
    drawn = { ...overlay, end: { enabled, ending, title, line, figures, overrides: colors, start, anchor, size: 1, showWeather: false } }
    profileEndings.set(overlay, drawn)
  }
  return drawn
}

/** The film is asked to end on the profile (the film clock tells whether it does: `FilmClock.profileEnding`). */
export const endsOnProfile = (overlay: OverlaySettings): boolean => overlay.end.enabled && overlay.end.ending === 'profil'

const untitled = new WeakMap<OverlaySettings, OverlaySettings>()

/** `overlay` without its title card, for a film that starts in another way. The same object for the same settings (the layout is kept by it). */
export function withoutTitleCard(overlay: OverlaySettings): OverlaySettings {
  const drawn = untitled.get(overlay) ?? { ...overlay, title: { ...overlay.title, enabled: false } }
  untitled.set(overlay, drawn)
  return drawn
}

/** Is widget `key` where the structure of the style draws it (a slot of the style, no free position)? Else it is an ordinary widget. */
export function inStyleSlot(overlay: OverlaySettings, key: LaidOutWidget): boolean {
  const layout = STYLE_LAYOUTS[overlay.style]
  return layout !== undefined && !overlay[key].free && layout.slots[key].includes(overlay[key].anchor)
}

/** What older projects and presets, saved without them, get: the widgets added since, and the texts as they were drawn then. */
const OVERLAY_ADDED: Partial<OverlaySettings> = {
  minimap: DEFAULT_OVERLAY.minimap,
  credits: DEFAULT_OVERLAY.credits,
  leaderboard: DEFAULT_OVERLAY.leaderboard,
  textAnimation: 'fondu',
}

/**
 * Raw overlay settings of an older project or preset with the widgets (and the logo opacity) added since filled in
 * with their defaults and its single logo made the first of the list, so they still load. Applied before the shape
 * check: anything else (other keys, a present but malformed widget) is left as is and still rejected. The free
 * positions of a preset of before are pixels of a 1080p film in 16:9 (a project's are converted by its own migration).
 */
export function withOverlayDefaults(saved: unknown): unknown {
  const raw = withFreePositions(saved, { width: 1920, height: 1080 })
  if (!isRecord(raw)) return raw
  const filled = Object.keys(OVERLAY_ADDED).every((key) => key in raw) ? raw : { ...OVERLAY_ADDED, ...raw }
  // the credits switch of before: on gave the short form, off the closing lines only
  const credits = raw.credits
  const withCredits =
    isRecord(credits) && typeof credits.enabled === 'boolean' && !('mode' in credits)
      ? { ...filled, credits: { mode: credits.enabled ? 'short' : 'end', position: credits.position } }
      : filled
  // the single logo of before (without opacity before that) is the first of the list
  const { logo, ...others } = withCredits
  const withLogos = isRecord(logo) && !('logos' in raw) ? { ...others, logos: [{ opacity: DEFAULT_LOGO.opacity, ...logo }] } : withCredits
  // the only ending there was
  const withLogo = isRecord(raw.end) && !('ending' in raw.end) ? { ...withLogos, end: { ending: 'carte', ...raw.end } } : withLogos
  // the counters added since: off
  const counters = raw.counters
  const fields = isRecord(counters) ? counters.fields : undefined
  if (!isRecord(counters) || !isRecord(fields) || COUNTERS_ADDED.every((id) => id in fields)) return withLogo
  return { ...withLogo, counters: { ...counters, fields: { ...Object.fromEntries(COUNTERS_ADDED.map((id) => [id, false])), ...fields } } }
}

/**
 * Overlay settings with `patch` applied to the overrides (null: back to the style). Unset fields are dropped, and
 * the key itself once nothing is left, so the style as designed equals the defaults again (« modifié » marker).
 */
export function withOverrides(overlay: OverlaySettings, patch: OverlayOverrides | null): OverlaySettings {
  const { overrides, ...rest } = overlay
  const kept = mergeOverrides(overrides, patch)
  return kept ? { ...rest, overrides: kept } : rest
}

/** `overrides` patched (null: none left), fields set to undefined dropped; undefined once nothing is left. */
export function mergeOverrides(overrides: OverlayOverrides | undefined, patch: OverlayOverrides | null): OverlayOverrides | undefined {
  const merged = patch === null ? {} : { ...overrides, ...patch }
  const kept: OverlayOverrides = Object.fromEntries(Object.entries(merged).filter(([, v]) => v !== undefined))
  return Object.keys(kept).length > 0 ? kept : undefined
}

/** The labels in the accent of a harmony; the others keep the style's, blue for water, neutral for places. */
const HARMONY_LABEL_KINDS = ['pass', 'peak', 'poi', 'endpoint'] as const satisfies readonly LabelKind[]

/** `overlay` in the colours of `harmony` (« Origine »: those of the style); its fonts, the opacity of its panel and the colours of a single widget stay. */
export function withHarmony(overlay: OverlaySettings, harmony: Harmony): OverlaySettings {
  const { labelColors: _labelColors, ...rest } = overlay
  if (!harmony.overlay) return withOverrides(rest, { accent: undefined, text: undefined, panel: undefined })
  const { accent, accentOnLight, text, background } = harmony.overlay
  const colors = isLightStyle(overlay.style) ? { accent: accentOnLight, text: background, panel: text } : { accent, text, panel: background }
  return { ...withOverrides(rest, colors), labelColors: Object.fromEntries(HARMONY_LABEL_KINDS.map((kind) => [kind, colors.accent])) }
}

/** Does `overlay` have the colours `withHarmony` gives it? */
export function wearsHarmony(overlay: OverlaySettings, harmony: Harmony): boolean {
  const colors = ({ overrides, labelColors }: OverlaySettings) =>
    [overrides?.accent, overrides?.text, overrides?.panel, ...LABEL_KINDS.map((kind) => labelColors?.[kind])].join().toUpperCase()
  return colors(overlay) === colors(withHarmony(overlay, harmony))
}

/** Widgets whose colours and fonts can differ from the rest of the overlay (the logo is an image). */
export const STYLED_WIDGETS = ['title', 'end', 'counters', 'profile', 'weather', 'minimap', 'leaderboard', 'text'] as const
export type StyledWidget = (typeof STYLED_WIDGETS)[number]

/** `overlay` with the overrides of widget `key` patched like `withOverrides` (null: back to the overlay's). */
export function withWidgetOverrides(overlay: OverlaySettings, key: StyledWidget, patch: OverlayOverrides | null): OverlaySettings {
  const { overrides, ...rest } = overlay[key]
  const kept = mergeOverrides(overrides, patch)
  return { ...overlay, [key]: kept ? { ...rest, overrides: kept } : rest }
}

/** Widgets laid out at an anchor, which can leave its stack for a free position (`free`). */
export const PLACED_WIDGETS = ['title', 'end', 'counters', 'profile', 'logo', 'text', 'weather', 'minimap', 'leaderboard'] as const
export type PlacedWidget = (typeof PLACED_WIDGETS)[number]

/** Settings of a placed widget (of logo number `index` for 'logo'). */
export function placedSettings(overlay: OverlaySettings, key: PlacedWidget, index = 0) {
  return key === 'logo' ? overlay.logos[index] : overlay[key]
}

/** `overlay` with the settings of widget `key` (logo number `index`) replaced by `placed`. */
function withPlaced(overlay: OverlaySettings, key: PlacedWidget, placed: Placed, index: number): OverlaySettings {
  return key === 'logo' ? { ...overlay, logos: overlay.logos.map((logo, i) => (i === index ? (placed as LogoSettings) : logo)) } : { ...overlay, [key]: placed }
}

/** `overlay` with widget `key` (logo number `index`) at the free position `free`, or back in its anchor's stack (null: the key dropped). */
export function withWidgetOffset(overlay: OverlaySettings, key: PlacedWidget, free: WidgetOffset | null, index = 0): OverlaySettings {
  const { free: _free, ...rest } = placedSettings(overlay, key, index)
  return withPlaced(overlay, key, free ? { ...rest, free } : rest, index)
}

/**
 * Raw overlay settings with the free positions of before (`offset`: pixels of the film exported at `film`, the size the
 * project's format gives) made shares of its safe area (`free`): a film in the format it was made in stays where it was.
 * A value that is not a number is left for the shape check.
 */
export function withFreePositions(raw: unknown, film: { width: number; height: number }): unknown {
  if (!isRecord(raw)) return raw
  const share = (px: unknown, side: number) => (typeof px === 'number' ? Math.max(-OFFSET_MAX, Math.min(OFFSET_MAX, px / (side * (1 - 2 * SAFE_MARGIN)))) : px)
  const convert = (placed: unknown) => {
    if (!isRecord(placed) || !('offset' in placed)) return placed
    const { offset, ...rest } = placed
    return { ...rest, free: isRecord(offset) ? { ...offset, x: share(offset.x, film.width), y: share(offset.y, film.height) } : offset }
  }
  const moved: Record<string, unknown> = {}
  for (const key of PLACED_WIDGETS) if (key in raw && isRecord(raw[key]) && 'offset' in raw[key]) moved[key] = convert(raw[key])
  if (Array.isArray(raw.logos) && raw.logos.some((logo) => isRecord(logo) && 'offset' in logo)) moved.logos = raw.logos.map(convert)
  return Object.keys(moved).length > 0 ? { ...raw, ...moved } : raw
}

/** `overlay` with widget `key` (logo number `index`) at `anchor`. */
export function withWidgetAnchor(overlay: OverlaySettings, key: PlacedWidget, anchor: OverlayAnchor, index = 0): OverlaySettings {
  return withPlaced(overlay, key, { ...placedSettings(overlay, key, index), anchor }, index)
}

/** Overrides drawn for widget `key`: the overlay's, then the widget's own; undefined when neither has any. */
export function widgetOverrides(overlay: OverlaySettings, key: StyledWidget): OverlayOverrides | undefined {
  const own = overlay[key].overrides
  return own ? { ...overlay.overrides, ...own } : overlay.overrides
}

const within = (v: number, min: number, max: number) => v >= min && v <= max
const isAnchor = (v: string) => (OVERLAY_ANCHORS as readonly string[]).includes(v)
const validSized = (w: Sized) => isAnchor(w.anchor) && within(w.size, WIDGET_SIZE_MIN, WIDGET_SIZE_MAX)

const OVERRIDE_CHECKS: { [K in keyof OverlayOverrides]-?: (v: unknown) => boolean } = {
  accent: isHexColor,
  text: isHexColor,
  panel: isHexColor,
  panelOpacity: (v) => typeof v === 'number' && within(v, 0, 1),
  titleFont: (v) => (OVERLAY_FONT_IDS as readonly unknown[]).includes(v),
  numberFont: (v) => (OVERLAY_FONT_IDS as readonly unknown[]).includes(v),
  textBacking: (v) => (TEXT_BACKINGS as readonly unknown[]).includes(v),
}

/**
 * Overrides read from a project: absent, or an object of known fields with valid values. Not covered by the
 * shape check of the project document (the key is optional), so everything is checked here.
 */
export function isValidOverrides(o: unknown): boolean {
  if (o === undefined) return true
  if (o === null || typeof o !== 'object' || Array.isArray(o)) return false
  return Object.entries(o).every(([key, value]) => Object.hasOwn(OVERRIDE_CHECKS, key) && OVERRIDE_CHECKS[key as keyof OverlayOverrides](value))
}

/** Position dot colour read from a project: absent, '' (the marker's) or '#rrggbb'. */
function isValidDotColor(v: unknown): boolean {
  return v === undefined || v === '' || isHexColor(v)
}

/** Label colours read from a project: absent, or an object of known kinds with '#rrggbb' values. */
export function isValidLabelColors(o: unknown): boolean {
  if (o === undefined) return true
  return isRecord(o) && Object.entries(o).every(([kind, color]) => (LABEL_KINDS as readonly string[]).includes(kind) && isHexColor(color))
}

/** `overlay` with the colour of label `kind` set to `color` ('#rrggbb'), or back to the style's (null); the key dropped once none is left. */
export function withLabelColor(overlay: OverlaySettings, kind: LabelKind, color: string | null): OverlaySettings {
  const { labelColors, ...rest } = overlay
  const kept = Object.fromEntries(Object.entries({ ...labelColors, [kind]: color }).filter(([, v]) => v !== null)) as Partial<Record<LabelKind, string>>
  return Object.keys(kept).length > 0 ? { ...rest, labelColors: kept } : rest
}

const isOffsetValue = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= OFFSET_MAX

/** Free position read from a project: absent, or exactly `{ x, y }` within ±OFFSET_MAX (not covered by the shape check). */
export function isValidOffset(o: unknown): boolean {
  if (o === undefined) return true
  return isRecord(o) && Object.keys(o).length === 2 && isOffsetValue(o.x) && isOffsetValue(o.y)
}

export const isTextAnimation = (v: unknown): v is TextAnimation => (TEXT_ANIMATIONS as readonly unknown[]).includes(v)

const isLogoImage = (image: string) => image === '' || /^data:image\/(png|jpeg|webp);base64,/.test(image)

const validExtras = (c: CardExtras) =>
  (c.hideTitle === undefined || typeof c.hideTitle === 'boolean') &&
  (c.figures === undefined ||
    (Array.isArray(c.figures) && c.figures.every((f, i) => (CARD_FIGURES as readonly string[]).includes(f) && c.figures?.indexOf(f) === i))) &&
  (c.line === undefined || (typeof c.line === 'string' && c.line.length <= CARD_LINE_MAX)) &&
  (c.image === undefined || (typeof c.image === 'string' && isLogoImage(c.image))) &&
  (c.showProfile === undefined || typeof c.showProfile === 'boolean') &&
  (c.showMinimap === undefined || typeof c.showMinimap === 'boolean')

const validWindow = (w: CardWindow | undefined) =>
  w === undefined ||
  (isRecord(w) &&
    typeof w.startS === 'number' &&
    typeof w.endS === 'number' &&
    within(w.startS, 0, CARD_WINDOW_MAX_S) &&
    within(w.endS, 0, CARD_WINDOW_MAX_S) &&
    w.endS > w.startS &&
    (w.toEnd === undefined || typeof w.toEnd === 'boolean'))

/**
 * Value checks of overlay settings whose JSON shape is already known to match `DEFAULT_OVERLAY`
 * (see `SETTING_CHECKS` in the project document): enumerations, ranges, logo format, colour and font overrides.
 */
export function isValidOverlay(o: OverlaySettings): boolean {
  return (
    (OVERLAY_STYLES as readonly string[]).includes(o.style) &&
    validSized(o.title) &&
    within(o.title.end, TITLE_END_MIN, TITLE_END_MAX) &&
    validWindow(o.title.window) &&
    (o.title.opening === undefined || (FILM_OPENINGS as readonly unknown[]).includes(o.title.opening)) &&
    validExtras(o.title) &&
    validSized(o.end) &&
    (FILM_ENDINGS as readonly string[]).includes(o.end.ending) &&
    within(o.end.start, END_START_MIN, END_START_MAX) &&
    validWindow(o.end.window) &&
    (o.end.credits === undefined || (typeof o.end.credits === 'string' && o.end.credits.length <= END_CREDITS_MAX)) &&
    validExtras(o.end) &&
    validSized(o.counters) &&
    isAnchor(o.profile.anchor) &&
    within(o.profile.width, PROFILE_WIDTH_MIN, PROFILE_WIDTH_MAX) &&
    within(o.profile.height, PROFILE_HEIGHT_MIN, PROFILE_HEIGHT_MAX) &&
    within(o.logos.length, 1, LOGOS_MAX) &&
    o.logos.every((logo) => validSized(logo) && isLogoImage(logo.image) && within(logo.opacity, 0, 1) && isValidOffset(logo.free)) &&
    validSized(o.text) &&
    validSized(o.weather) &&
    validSized(o.minimap) &&
    isValidDotColor(o.profile.markerColor) &&
    isValidDotColor(o.minimap.markerColor) &&
    validSized(o.leaderboard) &&
    (CREDITS_POSITIONS as readonly string[]).includes(o.credits.position) &&
    (CREDITS_MODES as readonly string[]).includes(o.credits.mode) &&
    isValidOverrides(o.overrides) &&
    isValidLabelColors(o.labelColors) &&
    isTextAnimation(o.textAnimation) &&
    (o.cinemaEdges === undefined || (CINEMA_EDGES as readonly unknown[]).includes(o.cinemaEdges)) &&
    STYLED_WIDGETS.every((key) => isValidOverrides(o[key].overrides)) &&
    PLACED_WIDGETS.every((key) => key === 'logo' || isValidOffset(o[key].free))
  )
}
