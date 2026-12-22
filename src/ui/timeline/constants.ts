/**
 * The looks (class names) and the sizes of the film timeline, shared by its pieces (Timeline.tsx and this folder).
 * Apart: 170 lines of constants that no piece owns alone.
 */
import { AUDIO_FILE_EXTENSIONS } from '../../film/audio'
import { ZOOM_RANGE } from '../../film/timeline'
import { PLAYBACK_SPEEDS } from '../../state/store'
import { t as translate } from '../../i18n'
import type { IconName } from '../icons'

/*
 * Looks of the strip. It is dark chrome in both themes: its root carries `chrome-focus` (the light-accent focus ring), the
 * hairlines are `white/10` and the hovers `white/10`. Sizes follow the 4 px scale, a touch screen
 * gets the 44 px targets through `touch:`; the state of a block or a key is its `aria-pressed` (selected) or `data-lifted`.
 */
export const ROOT = 'chrome-focus @container/film-tl relative flex flex-col bg-chrome text-hint text-white'
/** Folded to a strip on a short or narrow screen, a sheet over the view when open (the centred timeline fills its row instead). */
export const PHONE_SHEET =
  'phone-any:absolute phone-any:inset-x-0 phone-any:bottom-0 phone-any:z-7 phone-any:max-h-[85%] phone-landscape:max-h-[72%] phone-any:overflow-y-auto phone-any:overscroll-contain phone-any:border-t phone-any:border-white/10 phone-any:shadow-pop'
/** Once the height was dragged (`data-timeline-sized` on the view, see TimelineResizer), the lanes scroll inside it. */
export const SIZED_BODY = 'timeline-sized-body:min-h-0 timeline-sized-body:flex-auto'
/** At its own height, at most what the drag allows (`STAGE_MIN_RATIO` of the view kept for the 3D view), the lanes scrolling inside. */
export const WIDE_MAX = 'timeline-wide:max-h-[65%]'
export const WIDE_BODY = 'timeline-wide-body:min-h-0'
export const TIME = 'min-w-[15ch] text-body tabular-nums whitespace-nowrap'
export const READOUT = 'tabular-nums whitespace-nowrap text-glacier'
/** The play button: white on a veil of its own (the other buttons of the bar are `btn-chrome`, glacier). */
/** The named buttons of a phone's bar: a white veil, and white for « Ajouter », the one to find first. */
export const PILL =
  'rounded-full whitespace-nowrap [--button-bg-hover:rgb(255_255_255/0.2)] [--button-bg:rgb(255_255_255/0.1)] border-transparent! shadow-none! [--button-fg:var(--color-white)]'
export const PILL_LIGHT =
  'rounded-full whitespace-nowrap [--button-bg-hover:var(--color-glacier)] [--button-bg:var(--color-white)] border-transparent! shadow-none! [--button-fg:var(--color-ink)]'
export const BAR_PLAY =
  '[--button-bg-hover:rgb(255_255_255/0.22)] [--button-bg-pressed:rgb(255_255_255/0.3)] [--button-bg:rgb(255_255_255/0.12)] [--button-fg:var(--color-white)]'
/** The checkbox of the dark options panel: the roles it reads, turned to their on-chrome values. */
export const CHECKBOX_ON_DARK =
  '[--accent:var(--accent-on-dark)] [--focus-ring:var(--focus-ring-on-dark)] [--line-strong:var(--color-glacier)] [--surface-control:transparent] [--text-1:var(--color-white)]'

export const HEAD = 'flex px-2 text-caption font-semibold text-glacier'
export const LANE = 'relative border-b border-white/10 odd:bg-white/3'
/** A lane of the centred timeline (phone): 50 px (in px, the rem of a phone is scaled down), its blocks, a little in from its edges, at least the 44 px of a touch target. */
export const CENTRED_LANE_H = 'h-[50px]'
/** The icon that stands for a lane on the centred timeline, in place of its name. */
export const laneIcon = (id: string): IconName =>
  (
    {
      stages: 'route',
      shots: 'clapperboard',
      nights: 'moon',
      'param:speed': 'gauge',
      marker: 'map-pin',
      texts: 'type',
      media: 'image',
      music: 'music',
    } as Record<string, IconName>
  )[id] ?? 'sliders-horizontal'
/** The lane of the camera and the speed keys, taller by the group under its name in the header. */
export const KEYED_HEIGHT = 'h-11.5 touch:h-13.5'
/** A folded lane: a thin strip, its name and the button that unfolds it. */
export const FOLDED_HEIGHT = 'h-4'
/** a lane with blocks on several rows (`--lane-rows`): a row as tall as a plain lane's (h-7, h-10 by touch) each */
export const STACKED_HEIGHT = 'h-[calc(var(--lane-rows)*var(--row-h))] [--row-h:1.75rem] touch:[--row-h:2.5rem]'
/** A lane with nothing on it: a thin strip too, its name and its « + » (taller on a touch screen, for the target). */
export const EMPTY_HEIGHT = 'h-4 touch:h-8'
/** The fold and lock buttons of a lane's head. */
export const LANE_TOOL =
  'inline-flex size-5 items-center justify-center rounded-sm text-glacier hover:bg-white/15 aria-pressed:bg-white/20 aria-pressed:text-white focus-visible:outline-2 focus-visible:outline-white touch:size-8'
/** The « + » of a lane's head: a small button on the chrome (`btn-chrome`), the size of the fold and lock buttons. */
export const LANE_ADD = 'btn-chrome size-5! min-h-0! min-w-0! flex-none p-0! touch:size-8!'
/** A tick of the ruler: its time, quiet, and a short mark at the bottom (no line across the ruler). */
export const TICK =
  "pointer-events-none absolute top-0 h-full text-[11px] tabular-nums whitespace-nowrap text-glacier/80 after:absolute after:bottom-0 after:h-1.5 after:w-px after:bg-white/30 after:content-['']"

/**
 * A block of a lane is a clip, as in a video editor: it fills the lane (2 px above and below), frosted glass (`--clip-bg`, set by
 * its kind, at 40 %, one flat tint with no gradient, a fine white hairline), its name from the left, cut where it does not fit; the kind sets the fill, a 3 px edge on the
 * left in the colour of its type, and the cursor. Selected: a ring in the accent, and the handles of its two ends (`GRIP`).
 */
export const BLOCK =
  'absolute inset-y-0.5 box-border flex min-w-1.5 items-center overflow-hidden rounded-[6px] bg-[color-mix(in_srgb,var(--clip-bg)_40%,transparent)] px-1.5 text-caption font-semibold shadow-[inset_0_0_0_1px_rgb(255_255_255/0.16),0_1px_2px_rgb(0_0_0/0.35)] backdrop-blur-[6px] backdrop-saturate-[1.4] aria-pressed:z-1 aria-pressed:ring-2 aria-pressed:ring-accent-light data-[lifted]:z-2 data-[lifted]:shadow-pop'
export const RAISED = '[--clip-bg:var(--color-chrome-raised)]'
/** The frame of a stop made by itself, or of a slower portion: dashed, the edge on the left stays plain. */
export const DASHED = 'border-y border-r border-dashed [border-left-style:solid]'
export const BLOCK_KINDS = {
  /** each kind is tinted in its own colour, so a lane reads at a glance. Shots: the light accent; « aucune » is a stub that can still be selected */
  shot: 'cursor-pointer text-white [--clip-bg:var(--color-accent-light)]',
  shotNone: 'min-w-2.5! cursor-pointer border border-dashed border-glacier text-white [--clip-bg:transparent]',
  /** stops: the light accent; generated ones are dashed until they are edited */
  stop: `cursor-grab border-l-[3px] border-l-accent-light text-white ${RAISED}`,
  stopAuto: `cursor-grab border-l-[3px] border-accent-light text-white ${RAISED} ${DASHED}`,
  /** nights: the moss of a night junction; no grip (the track places them, « Jours et nuits » sets how long) */
  night: 'cursor-pointer gap-1 border border-glacier text-white [--clip-bg:var(--color-moss)]',
  /** speed portions: amber edge, dashed for a slower portion */
  speed: 'cursor-grab border-l-[3px] border-l-amber-light text-white [--clip-bg:var(--color-amber-light)]',
  slow: `cursor-grab border-l-[3px] border-amber-light text-white [--clip-bg:var(--color-amber-light)] ${DASHED}`,
  /** texts: moss */
  text: 'cursor-grab border-l-[3px] border-l-moss-light text-white [--clip-bg:var(--color-moss-light)]',
  /** photos: glacier edge, thumbnail at its start */
  media: 'cursor-grab gap-1 border-l-[3px] border-l-glacier text-white [--clip-bg:var(--color-glacier)]',
  /** music: moss edge, the waveform in glacier behind the icon and the file name */
  music: 'cursor-grab gap-1 border-l-[3px] border-l-moss-light text-white [--clip-bg:var(--color-moss-light)]',
  /** opening title and closing card: the moss of a text (its inner edge stretches it, its body drags its shot's edge) */
  card: 'cursor-pointer gap-1 border-l-[3px] border-l-moss-light text-white [--clip-bg:var(--color-moss-light)]',
  /** « Étapes »: a band per stage; one lifted to be reordered follows the pointer over the others */
  stage: `cursor-grab text-white ${RAISED} data-[lifted]:cursor-grabbing data-[lifted]:[--clip-bg:var(--color-ink-soft)]`,
}
/** The junction between two stages: a cut is a thin white mark, a fade the colour it fades to, a night the moss. */
export const JUNCTION_KINDS_LOOK: Record<string, string> = {
  coupe: 'cursor-grab border border-white text-transparent [--clip-bg:var(--color-white)]',
  'fondu-noir': 'cursor-grab border border-glacier text-white [--clip-bg:var(--color-chrome)]',
  'fondu-blanc': 'cursor-grab border border-glacier text-ink [--clip-bg:var(--color-white)]',
  nuit: 'cursor-grab border border-glacier text-white [--clip-bg:var(--color-moss)]',
}
export const GRIP =
  "absolute inset-y-0 z-1 w-2.5 cursor-ew-resize hover:bg-white/10 touch:w-4 after:absolute after:top-1/2 after:left-1/2 after:h-3 after:w-0.5 after:-translate-1/2 after:rounded-full after:bg-white after:opacity-0 after:content-[''] in-aria-pressed:after:opacity-100"
export const BLOCK_LABEL = 'pointer-events-none relative min-w-0 overflow-hidden whitespace-nowrap'
/**
 * The name of a block too narrow for it hangs on a flag over the lane (`FLAG`): a small tag over the start of the block, tied
 * to it by a stem (`STEM`); the lane makes room above itself for its rows of flags (`FLAG_ROW_PX` each). The
 * block itself keeps the length of what it times and shows no cut text.
 */
export const FLAG =
  'pointer-events-none absolute z-1 rounded-[4px] bg-chrome-raised px-1.5 text-[11px] leading-4 font-semibold whitespace-nowrap text-white shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-accent-light)_55%,transparent)]'
/** The stem of a flag, its own element under every flag (`FLAG` is z-1): a higher flag's stem never crosses a lower flag's name. */
export const STEM = 'pointer-events-none absolute w-0.5 bg-accent-light'
/** Keys: a diamond on its lane, a square when it is held up to the next key ('fixe'), a dot for the marker keys in the colour of the marker from there on; a larger target on touch. */
export const KEY =
  "absolute top-1/2 z-1 -mt-1.5 -ml-1.5 size-2.5 cursor-grab border before:absolute before:-inset-2 before:content-[''] touch:-mt-[9px] touch:-ml-[9px] touch:size-4"
export const KEY_SQUARE = `${KEY} border-chrome bg-glacier aria-pressed:bg-white`
export const KEY_DIAMOND = `${KEY_SQUARE} rotate-45`
export const KEY_DOT = `${KEY} rounded-full border-white bg-[var(--key-color,var(--color-amber-light))] aria-pressed:outline-2 aria-pressed:outline-offset-2 aria-pressed:outline-white`
/** The playhead: a white line across the lanes, a round cap in the accent (`before:`) on its top edge. */
export const PLAYHEAD =
  "pointer-events-none absolute inset-y-0 z-2 -ml-px w-0.5 bg-white before:absolute before:top-0 before:-left-1 before:size-2.5 before:rounded-full before:bg-accent-light before:content-['']"
/** The centred timeline's playhead stays in the middle of the lanes, which scroll under it: the line and its cap are drawn on the body. */
export const CENTRE_PLAYHEAD =
  "after:pointer-events-none after:absolute after:inset-y-0 after:left-[calc(50%-1px)] after:z-3 after:w-0.5 after:bg-white before:pointer-events-none before:absolute before:top-0 before:left-[calc(50%-5px)] before:z-4 before:size-2.5 before:rounded-full before:bg-accent-light before:content-['']"

export const SPEEDS = PLAYBACK_SPEEDS
/** « Média » picker: pictures and videos recognised on both targets (the desktop types a file by `mimeTypeOf`). */
export const MEDIA_FILTERS = [
  {
    get name() {
      return translate('timeline.filter.media')
    },
    extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'mp4', 'm4v', 'mov', 'webm'],
  },
]
export const MUSIC_FILTERS = [
  {
    get name() {
      return translate('timeline.filter.music')
    },
    extensions: AUDIO_FILE_EXTENSIONS,
  },
]
/** Profile resolution (samples over the track) and drawing height in viewBox units. */
export const PROFILE_SAMPLES = 400
export const PROFILE_HEIGHT = 100
/** Smallest elevation range drawn full height: a flat track stays flat instead of magnifying GPS noise. */
export const PROFILE_MIN_SPAN_M = 100
/** Blank space at both ends of the lanes, so that the edges of the first and last blocks can be grabbed. */
export const PAD_PX = 10
export const SNAP_PX = 8
/** a place of the track this close to the mouse (px) is named in the hover readout */
export const HOVER_PLACE_PX = 12
/** width of a character of a place name on the ruler (caption), to tell whether the name fits before the next place */
export const PLACE_CHAR_PX = 6.5
/** width of a character of a block name (caption, semibold) */
export const BLOCK_CHAR_PX = 7
/** a block is never narrower than this (`min-w-1.5`) */
export const BLOCK_MIN_PX = 6
/** what a name needs inside a block besides its letters: the padding (`px-1.5`), the icon (12 px and its gap), the widest thumbnail (`max-w-8` and its gap) */
export const BLOCK_PAD_PX = 12
export const BLOCK_ICON_PX = 16
export const BLOCK_THUMB_PX = 36
/** what a flag adds to the letters of its name: its padding (`px-1.5`); a character there is a little narrower (11 px text) */
export const FLAG_PAD_PX = 12
export const FLAG_CHAR_PX = 6.5
/** height a row of flags takes over its lane (a 16 px flag and its gap), and the gap between the lane and its first row */
export const FLAG_ROW_PX = 18
export const FLAG_STEM_PX = 3
/** Distance at which a caught target is let go (hysteresis: it does not flicker at the edge of its pull). */
export const RELEASE_PX = 14
/** Narrowest a junction block is drawn, so that a plain cut can still be grabbed. */
export const JUNCTION_MIN_PX = 10
/** Pointer travel before a press on a block becomes a drag (a shorter one only selects). */
export const DRAG_THRESHOLD_PX = 3
/** Centred timeline (phone): finger travel beyond which a press is a slide (the browser scrolls), not a tap. */
export const TAP_SLOP_PX = 8
/** Centred timeline: starting zoom, so that a 4 s stop is wide enough to tap. */
export const CENTRED_ZOOM = 4
export const NUDGE_S = 1
export const FINE_NUDGE_S = 0.1
export const WHEEL_ZOOM = 1.2
export const BUTTON_ZOOM = 1.5
/** Zoom slider: position 0..ZOOM_SLIDER_STEPS on a logarithmic scale of ZOOM_RANGE. */
export const ZOOM_SLIDER_STEPS = 100
export const zoomToSlider = (zoom: number) => Math.round((ZOOM_SLIDER_STEPS * Math.log(zoom / ZOOM_RANGE.min)) / Math.log(ZOOM_RANGE.max / ZOOM_RANGE.min))
export const sliderToZoom = (v: number) => ZOOM_RANGE.min * (ZOOM_RANGE.max / ZOOM_RANGE.min) ** (v / ZOOM_SLIDER_STEPS)

export const ARROWS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']
