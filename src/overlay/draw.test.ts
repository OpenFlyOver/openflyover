// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import sampleGpx from '../import/__fixtures__/tour-du-mont-blanc-j1.gpx?raw'
import { parseGpx } from '../import/gpx'
import { trackLegend } from '../flyover/trackColor'
import { formatNumber } from '../ui/format'
import { OPEN_METEO_SHORT, overlayFrameAt, prepareOverlayTrack, recordedAtProgress } from './data'
import { closingProfileBox, drawOverlay } from './compose'
import {
  HIDDEN,
  SAFE_MARGIN,
  SHOWN,
  TEXT_IN_S,
  TEXT_OUT_S,
  cardOpacityAt,
  cardStats,
  counterTemplate,
  counterText,
  drawValueTag,
  endCardMotion,
  endCardOpacity,
  endCardOpacityOf,
  creditLines,
  creditsRollProgress,
  formatLongDate,
  filmTextMaxWidths,
  filmTextMotion,
  filmTextOpacity,
  formatElapsed,
  kenBurnsCrop,
  FIT_SCALE_MIN,
  KEN_BURNS_ZOOM,
  fitWidgets,
  layoutWidgets,
  overlayTime,
  overlayTimedState,
  mediaCoversFrame,
  progressTime,
  textMotion,
  titleCardMotion,
  titleCardOpacity,
  titleCardOpacityOf,
  BACKING_OUTSET_X,
  FROST_BLUR_U,
  type FrostRect,
  titleCoverOf,
} from './draw'
import { OVERLAY_THEMES } from './themes'
import type { OverlayStyleId } from './settings'
import type { DayCard, OverlayContext2D, OverlayExtras, OverlayTime, StageCard } from './draw'
import { MEDIA_DEFAULTS, STAGE_CARD_FIELDS } from '../film/model'
import type { FilmMedia, FilmText } from '../film/model'
import {
  COUNTER_IDS,
  DEFAULT_LOGO,
  EDGE_MARGIN,
  DEFAULT_OVERLAY,
  OFFSET_MAX,
  OVERLAY_ANCHORS,
  OVERLAY_STYLES,
  STYLE_LAYOUTS,
  TEXT_ANIMATIONS,
  TEXT_BACKINGS,
  inStyleSlot,
  withStyleLayout,
  withWidgetOffset,
} from './settings'
import { subtitleRuns } from './structures'
import type { Rect } from './structures'
import { migrateProject, sanitizeSettings } from '../project/document'
import { trackPathOf } from '../flyover/path'
import { filmProfileOf, profileEndingOf } from '../flyover/profileEnding'
import { phoneInterfaceFor } from '../ui/safeZoneLayout'

/** The overlay of a new film with its opening title and closing card switched on (they are off by default). */
const TITLED = { ...DEFAULT_OVERLAY, title: { ...DEFAULT_OVERLAY.title, enabled: true }, end: { ...DEFAULT_OVERLAY.end, enabled: true } }
import type { OverlaySettings, TextAnimation } from './settings'
import { OVERLAY_FONT_FAMILIES } from './themes'
import { openMeteoAttribution } from '../weather/openMeteo'
import { WEATHER_VARIABLES } from '../weather/series'
import type { WeatherSeries, WeatherVariable } from '../weather/series'

interface TextCall {
  text: string
  x: number
  y: number
  alpha: number
  /** font set when the text was drawn */
  font: string
  /** fill colour when the text was drawn */
  color: string
}

interface PointCall {
  op: string
  x: number
  y: number
  /** arc radius */
  r?: number
}

/** 2D context stand-in: records the texts and path points drawn; a glyph is half the font size wide. */
function fakeContext() {
  const texts: TextCall[] = []
  const calls: string[] = []
  const points: PointCall[] = []
  /** drawImage calls: arguments after the image, opacity */
  const images: { args: number[]; alpha: number }[] = []
  /** order of the texts, images and filled rectangles (`rect <fill> <opacity>`) drawn */
  const order: string[] = []
  /** non-zero shadow offsets set: a shape drawn off the canvas, of which only the shadow lands in place */
  const offsets: number[] = []
  /** fill colour at each visible `fill()` */
  const fills: string[] = []
  /** filled rectangles, in the order drawn */
  const rects: { x: number; y: number; w: number; h: number; fill: string; alpha: number }[] = []
  const state = { font: '10px sans-serif', globalAlpha: 1, shadowOffsetX: 0 }
  const stack: (typeof state)[] = []
  const fontPx = () => Number(/(\d+(?:\.\d+)?)px/.exec(state.font)?.[1] ?? 10)
  const target: Record<string, unknown> = {
    save: () => stack.push({ ...state }),
    restore: () => Object.assign(state, stack.pop()),
    measureText: (text: string) => ({ width: text.length * fontPx() * 0.5 }),
    fillText: (text: string, x: number, y: number) => {
      order.push('text')
      texts.push({ text, x, y, alpha: state.globalAlpha, font: state.font, color: String(target.fillStyle) })
    },
    drawImage: (_image: unknown, ...args: number[]) => {
      order.push('image')
      images.push({ args, alpha: state.globalAlpha })
      calls.push(`drawImage(${args.length + 1})`)
    },
    createRadialGradient: () => ({ addColorStop: () => {} }),
    createLinearGradient: () => ({ addColorStop: () => {}, toString: () => 'gradient' }),
    getTransform: () => ({ a: 2, b: 0 }),
  }
  const ctx = new Proxy(target, {
    get: (t, key: string) => {
      if (key in state) return state[key as keyof typeof state]
      if (key in t) return t[key]
      return (...args: unknown[]) => {
        // a shape drawn with a shadow offset is only the source of its (blurred) shadow, off the canvas
        const visible = state.shadowOffsetX === 0
        if (visible && (key === 'moveTo' || key === 'lineTo')) points.push({ op: key, x: args[0] as number, y: args[1] as number })
        if (visible && key === 'arc') points.push({ op: key, x: args[0] as number, y: args[1] as number, r: args[2] as number })
        if (visible && key === 'fill') fills.push(String(t.fillStyle))
        if (key === 'fillRect') {
          order.push(`rect ${String(t.fillStyle)} ${state.globalAlpha}`)
          rects.push({
            x: args[0] as number,
            y: args[1] as number,
            w: args[2] as number,
            h: args[3] as number,
            fill: String(t.fillStyle),
            alpha: state.globalAlpha,
          })
        }
        return calls.push(`${key}(${args.length})`)
      }
    },
    set: (t, key: string, value) => {
      if (key === 'shadowOffsetX' && value !== 0) offsets.push(value as number)
      if (key in state) (state as Record<string, unknown>)[key] = value
      else t[key] = value
      return true
    },
    has: () => true,
  })
  return { ctx: ctx as unknown as OverlayContext2D, texts, calls, points, images, order, offsets, fills, rects }
}

/** The styles that only recolour the widgets placed at the user's anchors (the others draw a structure of their own). */
const FREE_STYLES = OVERLAY_STYLES.filter((style) => !(style in STYLE_LAYOUTS))

const sampleTrack = parseGpx(sampleGpx, 'tour-du-mont-blanc-j1.gpx')[0]
const track = prepareOverlayTrack(sampleTrack)
const SIZE = { width: 1920, height: 1080 }
const enabled = (patch: Partial<OverlaySettings> = {}): OverlaySettings => ({ ...TITLED, enabled: true, ...patch })

const FILM_TEXT: FilmText = { id: 'text-1', startS: 0, durationS: 4, text: 'Col de Balme', anchor: 'bottom-center', size: 1 }

function draw(progress: number, settings: OverlaySettings) {
  const { ctx, texts, calls } = fakeContext()
  drawOverlay(ctx, overlayFrameAt(track, progress), settings, SIZE)
  return { texts, calls, joined: texts.map((t) => t.text).join(' | ') }
}

describe('rolling credits', () => {
  it('keeps the non-blank lines, trimmed', () => {
    expect(creditLines(' Paul \n\n  Musique : Lou ')).toEqual(['Paul', 'Musique : Lou'])
    expect(creditLines(undefined)).toEqual([])
  })

  it('holds while the card fades in, then rolls to the end of the film', () => {
    // card from 0.9 of the flight, faded in at 0.925
    expect(creditsRollProgress(progressTime(0.9), 0.9)).toBe(0)
    expect(creditsRollProgress(progressTime(0.925), 0.9)).toBeCloseTo(0, 9)
    expect(creditsRollProgress(progressTime(0.9625), 0.9)).toBeCloseTo(0.5, 6)
    expect(creditsRollProgress(progressTime(1), 0.9)).toBe(1)
  })

  it('draws the card and every line, moving up with the time, and is part of the timed state', () => {
    const settings = enabled({ end: { ...TITLED.end, credits: 'Paul\nLou' } })
    const at = (progress: number) => {
      const { ctx, texts } = fakeContext()
      drawOverlay(ctx, overlayFrameAt(track, progress), settings, SIZE)
      return texts
    }
    const early = at(0.94)
    const late = at(0.97)
    const y = (texts: TextCall[], text: string) => texts.find((t) => t.text === text)?.y ?? NaN
    expect(y(early, 'Paul')).toBeLessThan(y(early, 'Lou'))
    expect(y(late, 'Lou')).toBeLessThan(y(early, 'Lou'))
    expect(overlayTimedState(settings, [], progressTime(0.94))).not.toEqual(overlayTimedState(settings, [], progressTime(0.97)))
  })
})

describe('card timing', () => {
  it('fades the opening card in, holds it, then fades it out before its end', () => {
    expect(titleCardOpacity(progressTime(0), 0.1)).toBe(0)
    expect(titleCardOpacity(progressTime(0.005), 0.1)).toBeCloseTo(0.5, 6)
    expect(titleCardOpacity(progressTime(0.02), 0.1)).toBe(1)
    expect(titleCardOpacity(progressTime(0.09), 0.1)).toBeGreaterThan(0)
    expect(titleCardOpacity(progressTime(0.09), 0.1)).toBeLessThan(1)
    expect(titleCardOpacity(progressTime(0.1), 0.1)).toBe(0)
  })

  it('shows the closing card from its start to the end', () => {
    expect(endCardOpacity(progressTime(0.9), 0.9)).toBe(0)
    expect(endCardOpacity(progressTime(0.91), 0.9)).toBeGreaterThan(0)
    expect(endCardOpacity(progressTime(0.95), 0.9)).toBe(1)
    expect(endCardOpacity(progressTime(1), 0.9)).toBe(1)
  })

  it('gives the opacity of whichever card is shown, overlay on or off, 0 without cards', () => {
    const settings = enabled()
    expect(cardOpacityAt(progressTime(0.005), settings)).toBe(titleCardOpacity(progressTime(0.005), settings.title.end))
    expect(cardOpacityAt(progressTime(0.5), settings)).toBe(0)
    expect(cardOpacityAt(progressTime(0.92), settings)).toBe(endCardOpacity(progressTime(0.92), settings.end.start))
    expect(cardOpacityAt(progressTime(0.99), settings)).toBe(1)
    // each card on its own switch, overlay on or off
    expect(cardOpacityAt(progressTime(0.99), TITLED)).toBe(1)
    expect(cardOpacityAt(progressTime(0.99), DEFAULT_OVERLAY)).toBe(0)
    expect(cardOpacityAt(progressTime(0.02), enabled({ title: { ...TITLED.title, enabled: false } }))).toBe(0)
  })
})

describe('film time', () => {
  /** 6 s opening, 60 s flight, 5 s closing */
  const clock = { openingS: 6, flightS: 60, totalTime: () => 71, timeAtProgress: (p: number) => (p >= 1 ? 71 : 6 + p * 60) }
  const at = (timeS: number) => overlayTime(clock, 0, timeS)

  it('reads the film time of the playback, or of the progress when it has none', () => {
    expect(overlayTime(clock, 0.5, 20)).toEqual({ timeS: 20, openingS: 6, flightS: 60, totalS: 71 })
    expect(overlayTime(clock, 0.5, null).timeS).toBe(36)
    expect(overlayTime(clock, 1, null).timeS).toBe(71)
  })

  it('shows the opening card over the opening shot and into the flight, the closing card until the last frame', () => {
    const settings = enabled()
    expect(titleCardOpacity(at(0), 0.1)).toBe(0)
    expect(titleCardOpacity(at(3), 0.1)).toBe(1)
    expect(titleCardOpacity(at(11), 0.1)).toBeGreaterThan(0)
    expect(titleCardOpacity(at(12), 0.1)).toBe(0) // 6 s + 10 % of 60 s
    expect(endCardOpacity(at(60), 0.9)).toBe(0) // 6 s + 90 % of 60 s
    expect(endCardOpacity(at(68), 0.9)).toBe(1)
    expect(endCardOpacity(at(71), 0.9)).toBe(1)
    expect(cardOpacityAt(at(36), settings)).toBe(0)
  })

  it('fades a timeline text in and out inside its window', () => {
    const text = { startS: 10, durationS: 4 }
    expect(filmTextOpacity(text, 9.99)).toBe(0)
    expect(filmTextOpacity(text, 10)).toBe(0)
    expect(filmTextOpacity(text, 10.2)).toBeCloseTo(0.5, 6)
    expect(filmTextOpacity(text, 12)).toBe(1)
    expect(filmTextOpacity(text, 13.9)).toBeGreaterThan(0)
    expect(filmTextOpacity(text, 14)).toBe(0)
    // short texts: fades of a quarter of their duration
    expect(filmTextOpacity({ startS: 0, durationS: 0.8 }, 0.4)).toBe(1)
  })

  it('lists the timed opacities, the cards and texts with the overlay off too', () => {
    const texts = [{ ...FILM_TEXT, startS: 10, durationS: 4 }]
    expect(overlayTimedState(enabled(), texts, at(12))).toEqual([0, 0, 1])
    expect(overlayTimedState(enabled(), texts, at(3))).toEqual([1, 0, 0])
    expect(overlayTimedState(DEFAULT_OVERLAY, texts, at(12))).toEqual([0, 0, 1])
    // the dip of a shot transition, while there is one
    expect(overlayTimedState(DEFAULT_OVERLAY, texts, at(6), [], 0.8)).toEqual([0, 0, 0, 0.8])
    expect(overlayTimedState(enabled(), texts, at(12), [], 0.8)).toEqual([0, 0, 1, 0.8])
  })

  it('narrows the texts sharing a row with another anchor', () => {
    expect(filmTextMaxWidths(['top-left', 'bottom-left', 'center'], 900, 15)).toEqual([900, 900, 900])
    expect(filmTextMaxWidths(['top-left', 'top-left', 'top-right', 'center'], 900, 15)).toEqual([290, 290, 290, 900])
  })
})

describe('fixed parts of the profile and the mini-map', () => {
  it('in the export (no transform) they are drawn once into pictures, then copied at each frame', () => {
    const made: ReturnType<typeof fakeContext>[] = []
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        getContext() {
          const layer = fakeContext()
          made.push(layer)
          return layer.ctx
        }
      },
    )
    try {
      const settings = enabled({ minimap: { ...TITLED.minimap, enabled: true }, profile: { ...TITLED.profile, enabled: true } })
      const frames = [0.3, 0.6].map((progress) => {
        const fake = fakeContext()
        ;(fake.ctx as unknown as Record<string, unknown>).getTransform = () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 })
        drawOverlay(fake.ctx, overlayFrameAt(track, progress), settings, SIZE)
        return fake
      })
      // area, played area and ridge of the profile, route of the mini-map: built at the first frame only
      expect(made).toHaveLength(4)
      expect(made.every((layer) => layer.points.length > 100)).toBe(true)
      for (const frame of frames) expect(frame.images.length).toBeGreaterThanOrEqual(4)
      // the frame itself only traces the part of the route already covered
      expect(frames[0].points.filter((pt) => pt.op === 'lineTo').length).toBeLessThan(made[3].points.length)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('glass panels', () => {
  it('give the page each panel to blur the view behind (the preview), in pixels of the canvas; a text without backing gives none', () => {
    const rects = (style: OverlaySettings['style'], overrides?: OverlaySettings['overrides']) => {
      const fake = fakeContext()
      ;(fake.ctx as unknown as Record<string, unknown>).getTransform = () => ({ a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 })
      const out: FrostRect[] = []
      drawOverlay(
        fake.ctx,
        overlayFrameAt(track, 0.5),
        { ...TITLED, enabled: true, style, ...(overrides ? { overrides } : {}) },
        SIZE,
        {},
        { frost: (rect) => out.push(rect) },
      )
      return out
    }
    const glass = rects('broadcast')
    expect(glass.length).toBeGreaterThan(0)
    for (const r of glass) {
      expect(r.width).toBeGreaterThan(0)
      expect(r.x + r.width).toBeLessThanOrEqual(2 * SIZE.width)
      expect(r.blur).toBeCloseTo(FROST_BLUR_U * 2 * (Math.min(SIZE.width, SIZE.height) / 100), 6)
    }
    // a style without panel: the glass frame behind its texts, none once the text keeps only its shadow
    expect(rects('editorial').length).toBeGreaterThan(0)
    expect(rects('editorial', { textBacking: 'shadow' })).toEqual([])
  })
})

describe('fixed parts on a screen with a pixel ratio', () => {
  it('the preview scaled to the screen draws them once per scale into pictures in device pixels', () => {
    const made: ReturnType<typeof fakeContext>[] = []
    const sizes: number[][] = []
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        constructor(w: number, h: number) {
          sizes.push([w, h])
        }
        getContext() {
          const layer = fakeContext()
          made.push(layer)
          return layer.ctx
        }
      },
    )
    try {
      const settings = enabled({ minimap: { ...TITLED.minimap, enabled: true }, profile: { ...TITLED.profile, enabled: true } })
      const draw = (scale: number) => {
        const fake = fakeContext()
        ;(fake.ctx as unknown as Record<string, unknown>).getTransform = () => ({ a: scale, b: 0, c: 0, d: scale, e: 0, f: 0 })
        drawOverlay(fake.ctx, overlayFrameAt(track, 0.4), settings, SIZE)
        return fake
      }
      draw(2)
      draw(2)
      expect(made).toHaveLength(4) // the second frame reuses them
      const at2 = sizes.slice()
      draw(1.5)
      expect(made).toHaveLength(8) // another scale: made again
      expect(sizes[4][0]).toBeLessThan(at2[0][0])
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('mediaCoversFrame', () => {
  const photo = (patch: Partial<FilmMedia> = {}): FilmMedia => ({
    ...MEDIA_DEFAULTS,
    id: 'p',
    startS: 10,
    durationS: 4,
    kind: 'image',
    src: 'a',
    layout: 'plein-ecran',
    ...patch,
  })
  const ready = () => true

  it('a full-screen photo or clip at full opacity, decoded: the view under it does not show', () => {
    expect(mediaCoversFrame([photo()], 12, ready)).toBe(true)
    // the export decodes a clip's frames over black, without alpha
    expect(mediaCoversFrame([photo({ kind: 'video' })], 12, ready)).toBe(true)
    // fading in or out, outside its window, not decoded: the view shows through
    expect(mediaCoversFrame([photo()], 10.1, ready)).toBe(false)
    expect(mediaCoversFrame([photo()], 13.9, ready)).toBe(false)
    expect(mediaCoversFrame([photo()], 15, ready)).toBe(false)
    expect(mediaCoversFrame([photo()], 12, () => false)).toBe(false)
  })

  it('a photo card never hides the view', () => {
    expect(mediaCoversFrame([photo({ layout: 'carte' })], 12, ready)).toBe(false)
  })
})

describe('formatting', () => {
  it('formats elapsed time and French dates', () => {
    expect(formatElapsed(0)).toBe('0:00:00')
    expect(formatElapsed(3909.7)).toBe('1:05:09')
    expect(formatLongDate(new Date(2025, 6, 12, 9).getTime())).toBe('12 juillet 2025')
    expect(formatLongDate(new Date(2025, 4, 1, 9).getTime())).toBe('1er mai 2025')
  })

  it('dates and clocks an outing on its own clock when the track says its offset to UTC', () => {
    // 31 July 2025, 22:30 UTC: already 1 August, 9:30, in New Caledonia (UTC+11), still 31 July, 12:30, in Hawaii (UTC−10)
    const ms = Date.UTC(2025, 6, 31, 22, 30)
    expect(formatLongDate(ms, 660)).toBe('1er août 2025')
    expect(formatLongDate(ms, -600)).toBe('31 juillet 2025')
    const frame = overlayFrameAt(track, 0.5)
    const at = (utcOffsetMin: number) => ({ ...frame, clockMs: ms, track: { ...track, stats: { ...track.stats, startTime: ms, utcOffsetMin } } })
    expect(counterText('clock', at(660))?.value).toBe('9 h 30')
    expect(counterText('clock', at(-600))?.value).toBe('12 h 30')
    expect(cardStats(at(660).track.stats, ['date'])[0].text.value).toBe('01/08/2025')
    expect(cardStats(at(-600).track.stats, ['date'])[0].text.value).toBe('31/07/2025')
  })

  it('keeps the width of the altitude counter for the widest altitude of the track, below sea level too', () => {
    const between = (minEleM: number, maxEleM: number) => counterTemplate('altitude', { ...track, stats: { ...track.stats, minEleM, maxEleM } }).value
    // the Dead Sea road: the lowest point takes more room than the highest
    expect(between(-412, 35)).toBe(formatNumber(-412))
    expect(between(-28, 4)).toBe(formatNumber(-28))
    // as wide or narrower: the highest point, as always
    expect(between(1035, 2478)).toBe(formatNumber(2478))
    expect(between(-12, 340)).toBe(formatNumber(340))
    expect(counterTemplate('altitude', { ...track, stats: { ...track.stats, minEleM: undefined, maxEleM: 870 } }).value).toBe(formatNumber(870))
  })

  it('carries the offset of the track to its figures', () => {
    expect(prepareOverlayTrack({ ...sampleTrack, utcOffsetMin: 660 }).stats.utcOffsetMin).toBe(660)
    expect('utcOffsetMin' in track.stats).toBe(false)
  })

  it('splits counters into value and unit, null when not recorded', () => {
    const frame = overlayFrameAt(track, 0.5)
    expect(counterText('distance', frame)).toEqual({ value: expect.stringMatching(/^\d+,\d$/), unit: 'km' })
    expect(counterText('altitude', frame)?.unit).toBe('m')
    expect(counterText('heartRate', frame)?.unit).toBe('bpm')
    expect(counterText('altitude', { ...frame, ele: undefined })).toBeNull()
  })

  it('marks an estimated time', () => {
    const frame = overlayFrameAt(track, 0.5)
    expect(counterText('time', frame)?.value).toMatch(/^\d+:\d\d:\d\d$/)
    const planned = { ...track, stats: { ...track.stats, timesEstimated: true } }
    expect(counterText('time', { ...frame, track: planned })?.value).toMatch(/^≈ \d+:\d\d:\d\d$/)
  })
})

describe('layoutWidgets', () => {
  const size = { width: 1000, height: 500 }
  it('places each anchor inside the safe area', () => {
    const items = [
      { anchor: 'top-left' as const, width: 100, height: 50 },
      { anchor: 'bottom-right' as const, width: 100, height: 50 },
      { anchor: 'center' as const, width: 200, height: 100 },
      { anchor: 'top-center' as const, width: 200, height: 20 },
    ]
    expect(layoutWidgets(items, size, 10)).toEqual([
      { x: 50, y: 25 },
      { x: 850, y: 425 },
      { x: 400, y: 200 },
      { x: 400, y: 25 },
    ])
  })

  it('stacks the widgets sharing an anchor', () => {
    const items = [
      { anchor: 'bottom-left' as const, width: 100, height: 50 },
      { anchor: 'bottom-left' as const, width: 80, height: 30 },
      { anchor: 'middle-right' as const, width: 100, height: 40 },
      { anchor: 'middle-right' as const, width: 60, height: 40 },
    ]
    expect(layoutWidgets(items, size, 10)).toEqual([
      { x: 50, y: 385 },
      { x: 50, y: 445 },
      { x: 850, y: 205 },
      { x: 890, y: 255 },
    ])
  })

  it('places a widget with an offset out of its stack, from its corner towards the inside', () => {
    const items = [
      { anchor: 'bottom-left' as const, width: 100, height: 50, offset: { x: 30, y: 20 } },
      { anchor: 'bottom-left' as const, width: 80, height: 30 },
      { anchor: 'bottom-right' as const, width: 100, height: 50, offset: { x: 30, y: 20 } },
      { anchor: 'center' as const, width: 200, height: 100, offset: { x: -40, y: 10 } },
      { anchor: 'top-left' as const, width: 100, height: 50, offset: { x: 0, y: 0 } },
      { anchor: 'top-left' as const, width: 100, height: 50 },
    ]
    expect(layoutWidgets(items, size, 10)).toEqual([
      // from the bottom-left corner of the safe area, 30 right and 20 up
      { x: 80, y: 475 - 50 - 20 },
      // the other widget of the anchor closes up as if alone
      { x: 50, y: 445 },
      // from the bottom-right corner, 30 left and 20 up
      { x: 950 - 100 - 30, y: 475 - 50 - 20 },
      // centred axes: to the right and down
      { x: 360, y: 210 },
      // overlaps the widget stacked at its anchor
      { x: 50, y: 25 },
      { x: 50, y: 25 },
    ])
  })
})

describe('drawOverlay', () => {
  it('draws nothing while disabled', () => {
    expect(draw(0.5, TITLED).calls).toEqual([])
  })

  it.each(OVERLAY_STYLES)('style %s: title card, then counters and profile, then closing card', (style) => {
    const settings = enabled({ style })
    const opening = draw(0.02, settings)
    expect(opening.joined.toLowerCase()).toContain('12 juillet 2025')
    expect(opening.joined).not.toMatch(/Distance/i)

    const middle = draw(0.5, settings)
    for (const label of ['Distance', 'Altitude', 'D+', 'Temps']) expect(middle.joined.toLowerCase()).toContain(label.toLowerCase())
    expect(middle.joined).not.toContain('Vitesse')
    expect(middle.calls).toContain('arc(5)') // profile marker

    const closing = draw(0.99, settings)
    for (const label of ['Dénivelé +', 'Altitude max', 'Durée', 'Vitesse max']) expect(closing.joined.toLowerCase()).toContain(label.toLowerCase())

    // every text starts inside the safe area (a structure draws its own furniture beyond it)
    for (const { x, y } of FREE_STYLES.includes(style) ? [...opening.texts, ...middle.texts, ...closing.texts] : []) {
      expect(x).toBeGreaterThanOrEqual(SIZE.width * SAFE_MARGIN - 1)
      expect(x).toBeLessThanOrEqual(SIZE.width * (1 - SAFE_MARGIN) + 1)
      expect(y).toBeGreaterThanOrEqual(SIZE.height * SAFE_MARGIN - 1)
      expect(y).toBeLessThanOrEqual(SIZE.height * (1 - SAFE_MARGIN) + 1)
    }
  })

  it('uses the custom titles, the chosen counters and the free text', () => {
    const settings = enabled({
      title: { ...TITLED.title, title: 'Ma sortie', subtitle: 'Chamonix', showDate: false },
      counters: { ...TITLED.counters, fields: { ...TITLED.counters.fields, distance: false, heartRate: true } },
      text: { ...TITLED.text, enabled: true, text: 'avec Marie' },
    })
    const opening = draw(0.02, settings).joined
    expect(opening).toContain('Ma sortie')
    expect(opening).toContain('CHAMONIX')
    expect(opening).not.toContain('2025')
    const middle = draw(0.5, settings).joined
    expect(middle).not.toMatch(/Distance/i)
    expect(middle).toMatch(/FC/)
    expect(middle).toContain('bpm')
    expect(middle).toContain('avec Marie')
  })

  it('crossfades the live widgets with the opening card', () => {
    const { texts } = draw(0.09, enabled())
    const counter = texts.find((t) => t.text.toLowerCase() === 'distance')
    expect(counter?.alpha).toBeGreaterThan(0)
    expect(counter?.alpha).toBeLessThan(1)
  })

  it('shows the weather under the marker and on the closing card, with its source', () => {
    const hours = 14
    const constant = (v: number) => new Array<number>(hours).fill(v)
    const values = {} as Record<WeatherVariable, number[]>
    for (const v of WEATHER_VARIABLES) values[v] = constant(0)
    Object.assign(values, { temperature: constant(14), weatherCode: constant(1), windSpeed: constant(12), windDirection: constant(315) })
    const series: WeatherSeries = {
      time: Array.from({ length: hours }, (_, h) => Date.UTC(2025, 6, 12, 5) + h * 3_600_000),
      stations: [{ lon: 6.77, lat: 45.86, values }],
    }
    const withWeather = prepareOverlayTrack(sampleTrack, series)
    const settings = enabled({ weather: { ...TITLED.weather, enabled: true } })
    const render = (progress: number, s = settings) => {
      const { ctx, texts } = fakeContext()
      drawOverlay(ctx, overlayFrameAt(withWeather, progress), s, SIZE)
      return texts.map((t) => t.text).join(' | ')
    }
    const middle = render(0.5)
    expect(middle.toLowerCase()).toContain('plutôt dégagé')
    expect(middle).toContain('°C')
    expect(middle.toLowerCase()).toContain('vent no')
    expect(middle).toContain(OPEN_METEO_SHORT.toUpperCase())
    const closing = render(0.99, enabled())
    expect(closing.toLowerCase()).toContain("plutôt dégagé · 14 °c · vent jusqu'à 12 km/h")
    expect(closing).toContain(OPEN_METEO_SHORT.toUpperCase())
    // no weather shown, no credit
    expect(render(0.5, enabled())).not.toContain(OPEN_METEO_SHORT.toUpperCase())
    expect(draw(0.5, settings).joined).not.toContain(OPEN_METEO_SHORT.toUpperCase())
    // the « Météo » keys: half of it fades the panel, none of it takes the panel and its credit away
    const keyed = (weatherOpacity: number) => {
      const { ctx, texts } = fakeContext()
      drawOverlay(ctx, overlayFrameAt(withWeather, 0.5), settings, SIZE, {}, { weatherOpacity })
      return texts
    }
    expect(keyed(0.5).find((t) => t.text.toLowerCase().includes('plutôt dégagé'))?.alpha).toBeCloseTo(0.5, 6)
    expect(
      keyed(0)
        .map((t) => t.text.toLowerCase())
        .join(' | '),
    ).not.toContain('plutôt dégagé')
    expect(
      keyed(0)
        .map((t) => t.text)
        .join(' | '),
    ).not.toContain(OPEN_METEO_SHORT.toUpperCase())
  })

  it('draws the logo when its image is loaded', () => {
    const settings = enabled({ logos: [{ ...DEFAULT_LOGO, enabled: true, image: 'data:image/png;base64,AAAA' }] })
    const { ctx, calls } = fakeContext()
    drawOverlay(ctx, overlayFrameAt(track, 0.5), settings, SIZE, { logos: [{ image: {} as CanvasImageSource, width: 400, height: 100 }] })
    expect(calls).toContain('drawImage(5)')
  })

  it('draws every logo with its own image, stacked on a shared anchor, and none that is off or unreadable', () => {
    const image = { image: {} as CanvasImageSource, width: 400, height: 100 }
    const logo = { ...DEFAULT_LOGO, enabled: true, image: 'data:image/png;base64,AAAA', anchor: 'top-left' as const }
    const drawn = (logos: OverlaySettings['logos'], images: (typeof image | null)[]) => {
      const fake = fakeContext()
      drawOverlay(fake.ctx, overlayFrameAt(track, 0.5), enabled({ logos }), SIZE, { logos: images })
      return fake.images
    }
    const two = drawn([logo, { ...logo, opacity: 0.5 }], [image, image])
    expect(two.map((i) => i.alpha)).toEqual([1, 0.5])
    // same anchor: one under the other, not on top of each other
    expect(two[1].args[1]).toBeGreaterThan(two[0].args[1])
    // another anchor: another corner
    expect(drawn([logo, { ...logo, anchor: 'bottom-right' }], [image, image])).toHaveLength(2)
    expect(drawn([logo, { ...logo, enabled: false }], [image, image])).toHaveLength(1)
    expect(drawn([logo, logo], [image, null])).toHaveLength(1)
    expect(drawn([logo, logo], [image])).toHaveLength(1)
  })

  it('draws the logo at its opacity, at its free position as a share of the safe area', () => {
    const image = { image: {} as CanvasImageSource, width: 400, height: 100 }
    const logo = { ...DEFAULT_LOGO, enabled: true, image: 'data:image/png;base64,AAAA', anchor: 'top-left' as const }
    const drawn = (patch: Partial<OverlaySettings['logos'][number]>, size = SIZE) => {
      const { ctx, images } = fakeContext()
      // alone on the film: nothing for the layout pass to keep it clear of
      const alone = {
        ...enabled({ logos: [{ ...logo, ...patch }] }),
        counters: { ...TITLED.counters, enabled: false },
        profile: { ...TITLED.profile, enabled: false },
        minimap: { ...TITLED.minimap, enabled: false },
      }
      drawOverlay(ctx, overlayFrameAt(track, 0.5), alone, size, { logos: [image] })
      return images[0]
    }
    expect(drawn({}).alpha).toBe(1)
    expect(drawn({ opacity: 0.4 }).alpha).toBeCloseTo(0.4)
    expect(drawn({ opacity: 0 })).toBeUndefined()
    // at 10 % and 5 % of the safe area from its corner, out of the counters' stack
    const at = (size: { width: number; height: number }) => [
      size.width * SAFE_MARGIN + 0.1 * size.width * (1 - 2 * SAFE_MARGIN),
      size.height * SAFE_MARGIN + 0.05 * size.height * (1 - 2 * SAFE_MARGIN),
    ]
    const free = { free: { x: 0.1, y: 0.05 } }
    expect(drawn(free).args.slice(0, 2)).toEqual(at(SIZE))
    // the same place in another format of the film, not the same pixels
    const tall = { width: 1080, height: 1620 }
    expect(drawn(free, tall).args.slice(0, 2)).toEqual(at(tall))
  })
})

describe('fitWidgets', () => {
  const size = { width: 1000, height: 500 }
  const area = { x: 50, y: 25, w: 900, h: 450 }
  const fit = (items: Parameters<typeof fitWidgets>[0], avoid: Parameters<typeof fitWidgets>[4] = []) => fitWidgets(items, size, 10, area, avoid)

  it('leaves widgets that overlap nothing and stay inside where layoutWidgets puts them, at scale 1', () => {
    const items = [
      { anchor: 'top-left' as const, width: 100, height: 50 },
      { anchor: 'top-left' as const, width: 80, height: 30 },
      { anchor: 'top-right' as const, width: 100, height: 50 },
      { anchor: 'bottom-right' as const, width: 100, height: 50 },
      { anchor: 'center' as const, width: 200, height: 100, offset: { x: -40, y: 10 } },
    ]
    expect(fit(items)).toEqual(layoutWidgets(items, size, 10, area).map((at) => ({ ...at, scale: 1 })))
  })

  it('pushes a widget along the edge of its anchor: down from the top, up from the bottom', () => {
    const wide = (anchor: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right') => ({ anchor, width: 600, height: 50 })
    expect(fit([wide('top-left'), wide('top-right')])).toEqual([
      { x: 50, y: 25, scale: 1 },
      { x: 350, y: 85, scale: 1 },
    ])
    expect(fit([wide('bottom-left'), wide('bottom-right')])).toEqual([
      { x: 50, y: 425, scale: 1 },
      { x: 350, y: 365, scale: 1 },
    ])
  })

  it('pulls a free position back inside the area', () => {
    const far = { anchor: 'top-left' as const, width: 100, height: 50, offset: { x: 5000, y: -300 } }
    expect(fit([far])).toEqual([{ x: 850, y: 25, scale: 1 }])
  })

  it('keeps clear of the boxes to avoid, by the shorter of a move along the edge and a move sideways', () => {
    const corner = { anchor: 'bottom-right' as const, width: 100, height: 50 }
    // a narrow column over the corner: beside it, not far above
    expect(fit([corner], [{ x: 900, y: 300, w: 50, h: 175 }])).toEqual([{ x: 790, y: 425, scale: 1 }])
    // a wide, low block: above it
    expect(fit([corner], [{ x: 400, y: 400, w: 550, h: 75 }])).toEqual([{ x: 850, y: 340, scale: 1 }])
    // a column the whole height of the area: no room above, so to its left
    expect(fit([corner], [{ x: 900, y: 25, w: 50, h: 450 }])).toEqual([{ x: 790, y: 425, scale: 1 }])
  })

  it('scales a widget down towards its corner when there is no room left, and one wider than the area as far as it needs', () => {
    const [top, bottom] = fit([
      { anchor: 'top-center' as const, width: 200, height: 200 },
      { anchor: 'bottom-center' as const, width: 200, height: 300 },
    ])
    expect(top).toEqual({ x: 400, y: 25, scale: 1 })
    expect(bottom.scale).toBeCloseTo(0.81, 9)
    expect(bottom.y + 300 * bottom.scale).toBeCloseTo(475, 9)
    expect(bottom.y).toBeGreaterThanOrEqual(225)
    const [tall] = fit([{ anchor: 'top-left' as const, width: 100, height: 1000 }])
    expect(tall.scale).toBeCloseTo(0.45, 9)
  })

  it('stops at the smallest scale and leaves the overlap when nothing else is left', () => {
    const [, second] = fit([
      { anchor: 'top-center' as const, width: 100, height: 300 },
      { anchor: 'bottom-center' as const, width: 100, height: 300 },
    ])
    expect(second.scale).toBe(FIT_SCALE_MIN)
  })
})

describe('layout of the overlay for each format', () => {
  const image = { image: {} as CanvasImageSource, width: 400, height: 100 }
  // counters top-left, profile top-right, mini-map bottom-right and a logo, as a 16:9 project has them
  const project: OverlaySettings = {
    ...enabled(),
    title: { ...TITLED.title, enabled: false },
    end: { ...TITLED.end, enabled: false },
    minimap: { ...TITLED.minimap, enabled: true },
    logos: [{ ...DEFAULT_LOGO, enabled: true, image: 'data:image/png;base64,AAAA' }],
  }
  const anchors = { counters: 'top-left', profile: 'top-right', minimap: 'bottom-right', logo0: 'bottom-right' } as const
  const FORMATS = {
    '16:9': { width: 1920, height: 1080 },
    '9:16': { width: 1080, height: 1920 },
    '1:1': { width: 1080, height: 1080 },
    '4:5': { width: 1080, height: 1350 },
  }
  const layout = (settings: OverlaySettings, size: { width: number; height: number }, progress = 0.5) =>
    drawOverlay(fakeContext().ctx, overlayFrameAt(track, progress), settings, size, { logos: [image] })
  const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w - 0.01 && a.x + a.w > b.x + 0.01 && a.y < b.y + b.h - 0.01 && a.y + a.h > b.y + 0.01

  it.each(Object.entries(FORMATS))('%s: nothing overlaps, nothing is cut', (_, size) => {
    const boxes = layout(project, size)
    expect(boxes.map((b) => b.id)).toEqual(['counters', 'profile', 'minimap', 'logo0'])
    for (const [i, a] of boxes.entries()) {
      expect(a.x).toBeGreaterThanOrEqual(size.width * SAFE_MARGIN - 0.01)
      expect(a.y).toBeGreaterThanOrEqual(size.height * SAFE_MARGIN - 0.01)
      expect(a.x + a.w).toBeLessThanOrEqual(size.width * (1 - SAFE_MARGIN) + 0.01)
      expect(a.y + a.h).toBeLessThanOrEqual(size.height * (1 - SAFE_MARGIN) + 0.01)
      for (const b of boxes.slice(i + 1)) expect(overlap(a, b), `${a.id} / ${b.id}`).toBe(false)
    }
  })

  it('16:9: every widget is where the stacks of its anchors put it, as before the layout pass', () => {
    const size = FORMATS['16:9']
    const boxes = layout(project, size)
    const legacy = layoutWidgets(
      boxes.map((b) => ({ anchor: anchors[b.id as keyof typeof anchors], width: b.w, height: b.h })),
      size,
      2 * (size.height / 100),
    )
    boxes.forEach((b, i) => {
      expect(b.x).toBeCloseTo(legacy[i].x, 6)
      expect(b.y).toBeCloseTo(legacy[i].y, 6)
    })
  })

  it.each(['9:16', '4:5'] as const)('%s: nothing sits under the buttons, the caption or the top bar of the platforms', (format) => {
    const size = FORMATS[format]
    const zones = phoneInterfaceFor(size.width, size.height).map(({ box }) => ({
      x: box.left * size.width,
      y: box.top * size.height,
      w: box.width * size.width,
      h: box.height * size.height,
    }))
    expect(zones.length).toBeGreaterThan(0)
    for (const b of layout(project, size)) for (const zone of zones) expect(overlap(b, zone), `${format} ${b.id}`).toBe(false)
  })

  it.each(Object.entries(FORMATS))('%s: with the margins off the widgets go near the edges, still apart', (_, size) => {
    const boxes = drawOverlay(fakeContext().ctx, overlayFrameAt(track, 0.5), project, size, { logos: [image] }, { margins: false })
    const counters = boxes.find((b) => b.id === 'counters')!
    expect(counters.x).toBeCloseTo(size.width * EDGE_MARGIN, 6)
    expect(counters.y).toBeCloseTo(size.height * EDGE_MARGIN, 6)
    for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) expect(overlap(a, b), `${a.id} / ${b.id}`).toBe(false)
  })

  it('keeps a free position at the same relative place in every format, and inside the frame', () => {
    const moved = withWidgetOffset(project, 'profile', { x: 0.2, y: 0.5 })
    const share = (id: string, size: { width: number; height: number }) => {
      const b = layout(moved, size).find((box) => box.id === id)!
      return { x: (size.width * (1 - SAFE_MARGIN) - (b.x + b.w)) / (size.width * 0.9), y: (b.y - size.height * SAFE_MARGIN) / (size.height * 0.9) }
    }
    expect(share('profile', FORMATS['16:9'])).toEqual({ x: expect.closeTo(0.2, 6), y: expect.closeTo(0.5, 6) })
    expect(share('profile', FORMATS['1:1'])).toEqual({ x: expect.closeTo(0.2, 6), y: expect.closeTo(0.5, 6) })
    // the farthest free position stays inside a narrow film
    const off = withWidgetOffset(project, 'profile', { x: OFFSET_MAX, y: OFFSET_MAX })
    const [profile] = layout(off, FORMATS['9:16']).filter((b) => b.id === 'profile')
    expect(profile.x + profile.w).toBeLessThanOrEqual(1080 * (1 - SAFE_MARGIN) + 0.01)
    expect(profile.y + profile.h).toBeLessThanOrEqual(1920 * (1 - SAFE_MARGIN) + 0.01)
  })

  it('does not move a widget when another fades in or out: the pass works on every widget of the film', () => {
    const titled: OverlaySettings = { ...project, title: { ...project.title, enabled: true }, end: { ...project.end, enabled: true } }
    for (const size of Object.values(FORMATS)) {
      const live = layout(titled, size, 0.5)
      // under the opening and the closing card the counters, profile and mini-map are hidden: the logo stays
      for (const progress of [0.02, 0.97]) {
        const cards = layout(titled, size, progress)
        expect(cards.map((b) => b.id)).toContain('logo0')
        expect(cards.find((b) => b.id === 'logo0')).toEqual(live.find((b) => b.id === 'logo0'))
      }
    }
  })

  it('leaves the slots of a style with a structure of its own to the style, and adapts the other widgets around it', () => {
    for (const style of ['cinema', 'journal', 'tableau'] as const) {
      const styled = withStyleLayout(project, style)
      for (const size of [FORMATS['16:9'], FORMATS['9:16']]) {
        const ids = layout(styled, size).map((b) => b.id)
        for (const key of ['counters', 'profile', 'minimap'] as const) expect(ids.includes(key), `${style} ${key}`).toBe(!inStyleSlot(styled, key))
        expect(ids).toContain('logo0')
      }
    }
  })

  it('keeps the opening card clear of the text and the logos that stay over it', () => {
    const titled: OverlaySettings = {
      ...project,
      title: { ...project.title, enabled: true, anchor: 'bottom-right' },
      text: { ...project.text, enabled: true, anchor: 'bottom-right', text: 'Merci' },
    }
    for (const size of Object.values(FORMATS)) {
      const boxes = layout(titled, size, 0.02)
      const card = boxes.find((b) => b.id === 'title')!
      for (const stays of boxes.filter((b) => b.id === 'text' || b.id === 'logo0')) expect(overlap(card, stays), stays.id).toBe(false)
    }
  })

  it('works out the layout once per frame size, not at every frame', () => {
    let reads = 0
    const counted = {
      ...project,
      counters: new Proxy(project.counters, { get: (target, key, receiver) => (key === 'fields' && reads++, Reflect.get(target, key, receiver)) }),
    }
    const frames = [0.3, 0.4, 0.5, 0.6]
    const cost = (progress: number, size = FORMATS['9:16']) => {
      const before = reads
      layout(counted, size, progress)
      return reads - before
    }
    const first = cost(frames[0])
    // the counters on screen are built at every frame; the first one builds them a second time for the pass
    expect(first).toBe(2 * cost(frames[1]))
    expect(cost(frames[2])).toBe(first / 2)
    // another size is another pass, the first one is kept
    expect(cost(0.5, FORMATS['16:9'])).toBe(first)
    expect(cost(frames[3])).toBe(first / 2)
  })
})

// the vertical formats are left out: their widgets also move off the platforms' interface
describe('free positions of a project saved in pixels', () => {
  const image = { image: {} as CanvasImageSource, width: 400, height: 100 }
  const alone = (logo: object): Record<string, unknown> => ({
    ...DEFAULT_OVERLAY,
    enabled: true,
    counters: { ...DEFAULT_OVERLAY.counters, enabled: false },
    profile: { ...DEFAULT_OVERLAY.profile, enabled: false },
    logos: [{ ...DEFAULT_LOGO, enabled: true, image: 'data:image/png;base64,AAAA', ...logo }],
  })

  it.each([
    ['16:9', '1080p', 1920, 1080],
    ['21:9', '1080p', 2520, 1080],
    ['16:9', '4k', 3840, 2160],
    ['1:1', '720p', 720, 720],
  ])('%s %s: in the format it was made in, a widget stays on the same pixels', (aspect, resolution, width, height) => {
    for (const anchor of ['top-left', 'bottom-right'] as const) {
      const old = { version: 7, settings: { video: { aspect, resolution }, overlay: alone({ anchor, offset: { x: 137, y: 42 } }) } }
      const { settings } = sanitizeSettings((migrateProject(old) as { settings: unknown }).settings)
      expect(settings.overlay.logos[0].free).toBeDefined()
      const { ctx, images } = fakeContext()
      drawOverlay(ctx, overlayFrameAt(track, 0.5), settings.overlay, { width, height }, { logos: [image] })
      const [x, y, w, h] = images[0].args
      // what the film drew before: the offset in pixels from the corner of the safe area at the anchor, inwards
      expect(x).toBeCloseTo(anchor === 'top-left' ? width * SAFE_MARGIN + 137 : width * (1 - SAFE_MARGIN) - w - 137, 6)
      expect(y).toBeCloseTo(anchor === 'top-left' ? height * SAFE_MARGIN + 42 : height * (1 - SAFE_MARGIN) - h - 42, 6)
    }
  })
})

describe('position dot colour (mini-map and profile)', () => {
  const off = <T extends { enabled: boolean }>(w: T): T => ({ ...w, enabled: false })
  const only = (widget: 'minimap' | 'profile', own: string | undefined): OverlaySettings =>
    enabled({
      title: off(TITLED.title),
      end: off(TITLED.end),
      counters: off(TITLED.counters),
      profile: { ...TITLED.profile, enabled: widget === 'profile', markerColor: widget === 'profile' ? own : undefined },
      minimap: { ...TITLED.minimap, enabled: widget === 'minimap', markerColor: widget === 'minimap' ? own : undefined },
    })
  const fillsOf = (settings: OverlaySettings, markerColor?: string) => {
    const { ctx, fills } = fakeContext()
    drawOverlay(ctx, overlayFrameAt(track, 0.5), settings, SIZE, {}, { markerColor })
    return fills
  }

  it.each(['minimap', 'profile'] as const)('%s: the dot takes the own colour, else the 3D marker colour, else the style one', (widget) => {
    const own = fillsOf(only(widget, '#aa0000'), '#112233')
    expect(own).toContain('#aa0000')
    expect(own).not.toContain('#112233')
    const marker = fillsOf(only(widget, undefined), '#112233')
    expect(marker).toContain('#112233')
    expect(marker).not.toContain('#aa0000')
    // '' is as absent: the marker's colour
    expect(fillsOf(only(widget, ''), '#112233')).toContain('#112233')
    const style = fillsOf(only(widget, undefined))
    expect(style).not.toContain('#112233')
  })
})

describe('closing card contents', () => {
  const end = (patch: Partial<OverlaySettings['end']>, style: OverlaySettings['style'] = 'editorial') => enabled({ style, end: { ...TITLED.end, ...patch } })

  it('the chosen figures in the order of the list, those the track does not record left out', () => {
    const labels = (figures: Parameters<typeof cardStats>[1], stats = track.stats) => cardStats(stats, figures).map((f) => f.label)
    expect(labels(['date', 'distance', 'descent', 'avgSpeed'])).toEqual(['Distance', 'Dénivelé −', 'Vitesse moy.', 'Date'])
    expect(labels(['maxAltitude', 'time', 'date'], { distanceM: 1000 })).toEqual([])
    const avg = cardStats({ distanceM: 9000, durationS: 3600 }, ['avgSpeed'])[0].text
    expect(avg).toEqual({ value: '9,0', unit: 'km/h' })
  })

  it('the average pace of the outing', () => {
    expect(cardStats({ distanceM: 10_000, durationS: 3000 }, ['avgPace'])[0]).toEqual({ label: 'Allure moy.', text: { value: '5:00', unit: 'min/km' } })
  })

  it('draws the figures chosen and the free line', () => {
    const closing = draw(0.99, end({ figures: ['distance', 'minAltitude'], line: 'Sommet du Grand Som' })).joined.toLowerCase()
    expect(closing).toContain('altitude min')
    expect(closing).not.toContain('dénivelé +')
    expect(closing).toContain('sommet du grand som')
  })

  it('draws the picture above the title, the profile and the mini-map of the whole track under the figures', () => {
    const { ctx, texts, images, points } = fakeContext()
    const picture = { image: {} as CanvasImageSource, width: 200, height: 100 }
    const settings = end({ image: 'data:image/png;base64,AA', showProfile: true, showMinimap: true })
    drawOverlay(ctx, overlayFrameAt(track, 0.99), settings, SIZE, { cardImage: () => picture })
    const title = texts.find((t) => t.text.startsWith('Tour du Mont-Blanc'))!
    expect(images).toHaveLength(1)
    expect(images[0].args[1]).toBeLessThan(title.y)
    // profile ridge and mini-map route: many points below the figures
    const lastFigure = Math.max(...texts.map((t) => t.y))
    expect(points.filter((pt) => pt.y > lastFigure).length).toBeGreaterThan(100)
    // without the picture decoded yet, the card is drawn without it
    const later = fakeContext()
    drawOverlay(later.ctx, overlayFrameAt(track, 0.99), settings, SIZE, { cardImage: () => undefined })
    expect(later.images).toHaveLength(0)
  })

  it('a style that lays the closing card out itself keeps its figures and line, and gives way to a card with graphics', () => {
    const journal = withStyleLayout(enabled(), 'journal')
    const sheet = draw(0.99, { ...journal, end: { ...journal.end, figures: ['descent'], line: 'Sommet du Grand Som' } }).joined.toLowerCase()
    expect(sheet).toContain('dénivelé −')
    expect(sheet).not.toContain('dénivelé +')
    expect(sheet).toContain('sommet du grand som')
    const { ctx, images } = fakeContext()
    const picture = { image: {} as CanvasImageSource, width: 200, height: 100 }
    drawOverlay(ctx, overlayFrameAt(track, 0.99), { ...journal, end: { ...journal.end, image: 'data:image/png;base64,AA' } }, SIZE, {
      cardImage: () => picture,
    })
    expect(images).toHaveLength(1)
  })
})

describe('film that ends on the profile', () => {
  const ending = profileEndingOf(60, 7)!
  const path = trackPathOf(sampleTrack)
  const endProfile = { profile: filmProfileOf(path)!, lengthM: path.lengthM, cutsM: [path.lengthM / 2] }
  const at = (timeS: number, style: OverlaySettings['style'], size = SIZE) => {
    const { ctx, texts } = fakeContext()
    const settings = enabled({ style, end: { ...TITLED.end, figures: ['distance', 'ascent'], line: 'Merci', credits: 'Musique : Anna' } })
    const time = { timeS, openingS: 5, flightS: 48, totalS: 60, profileEnding: ending }
    drawOverlay(ctx, overlayFrameAt(track, 1), settings, size, {}, { time, endProfile, credits: ['© Sources du relief', '© Imagerie', '© Météo', '© Repères'] })
    return texts.filter((t) => t.alpha > 0.5)
  }

  it.each(OVERLAY_STYLES)('%s: title, line and figures above the profile, sources below, nothing outside the frame, in every format', (style) => {
    for (const size of [SIZE, { width: 1080, height: 1920 }, { width: 1080, height: 1350 }, { width: 1080, height: 1080 }]) {
      const texts = at(60, style, size)
      const all = texts
        .map((t) => t.text)
        .join(' ')
        .toLowerCase()
      for (const shown of ['tour du mont-blanc', 'merci', 'sources du relief']) expect(all.replace(/\s+/g, ' ')).toContain(shown)
      expect(all).not.toContain('anna')
      expect(texts.find((t) => t.text.includes('Sources du relief'))!.color).toBe('#FFFFFF')
      for (const t of texts) {
        expect(t.y).toBeGreaterThan(0)
        expect(t.y).toBeLessThan(size.height)
      }
      expect(texts.find((t) => t.text.includes('Sources du relief'))!.y).toBeGreaterThan(closingProfileBox(enabled({ style }), size).y)
      // the highest point of a profile touches the top of its box: the figures stay their own height above it
      const { y: top } = closingProfileBox(enabled({ style }), size)
      const figure = (6 * Math.min(size.width, size.height)) / 100
      const above = texts.filter((t) => t.y < top)
      expect(
        above
          .map((t) => t.text)
          .join(' ')
          .toLowerCase(),
      ).toContain('merci')
      for (const t of above) expect(top - t.y).toBeGreaterThan(figure)
    }
  })

  it('writes nothing over the line while it moves off, and the sources only once the live widgets have left', () => {
    const words = (timeS: number) =>
      at(timeS, 'editorial')
        .map((t) => t.text)
        .join(' ')
    expect(words(ending.startS)).not.toContain('Sources')
    expect(words(ending.startS + 0.3 * ending.moveS)).not.toContain('Merci')
  })
})

describe('film that starts with « Horizon » or « Relief »', () => {
  const at = (timeS: number, openingStyle: 'carte' | 'horizon') => {
    const { ctx, texts } = fakeContext()
    const time = overlayTime({ openingStyle, openingS: 7, flightS: 48, totalTime: () => 60, timeAtProgress: () => 7 }, 0, timeS)
    drawOverlay(ctx, overlayFrameAt(track, 0), enabled(), SIZE, {}, { time })
    return texts.filter((t) => t.alpha > 0.5).map((t) => t.text)
  }

  it('leaves the frame to it: no card, the widgets back with the flight', () => {
    const name = /tour du mont-blanc/i
    expect(at(3, 'carte').join(' ')).toMatch(name)
    expect(at(3, 'horizon').join(' ')).not.toMatch(name)
    expect(at(3, 'horizon').length).toBeLessThan(at(7.5, 'horizon').length)
    expect(at(7.5, 'horizon').join(' ')).not.toMatch(name)
  })
})

describe('opening card contents', () => {
  const title = (patch: Partial<OverlaySettings['title']>, base = enabled()) => ({ ...base, title: { ...base.title, ...patch } })

  it('no figures by default; the chosen ones, the free line under the date line and the picture when set', () => {
    expect(draw(0.02, enabled()).joined.toLowerCase()).not.toContain('dénivelé +')
    const { ctx, texts, images } = fakeContext()
    const picture = { image: {} as CanvasImageSource, width: 200, height: 100 }
    const settings = title({ figures: ['ascent', 'date'], line: 'Avec Marie', image: 'data:image/png;base64,AA', showProfile: true })
    drawOverlay(ctx, overlayFrameAt(track, 0.02), settings, SIZE, { cardImage: () => picture })
    const joined = texts
      .map((t) => t.text)
      .join(' | ')
      .toLowerCase()
    expect(joined).toContain('dénivelé +')
    // the date is written once: on the line under the title, so not again as a figure
    expect(joined).not.toContain('12/07/2025')
    const date = texts.find((t) => t.text.toLowerCase().startsWith('12 juillet'))!
    const line = texts.find((t) => t.text.toLowerCase() === 'avec marie')!
    expect(line.y).toBeGreaterThan(date.y)
    expect(images).toHaveLength(1)
  })

  it('without the date line, the date is a figure', () => {
    expect(draw(0.02, title({ figures: ['date'], showDate: false })).joined).toContain('12/07/2025')
  })

  it('a style that lays the opening out itself gives way to a card with figures', () => {
    const tableau = withStyleLayout(enabled(), 'tableau')
    expect(draw(0.02, tableau).joined.toLowerCase()).not.toContain('dénivelé +')
    expect(draw(0.02, title({ figures: ['ascent'] }, tableau)).joined.toLowerCase()).toContain('dénivelé +')
  })
})

describe('cards without a title', () => {
  const hidden = (style: OverlayStyleId, title = {}, end = {}) => {
    const base = withStyleLayout(enabled(), style)
    return { ...base, title: { ...base.title, hideTitle: true, ...title }, end: { ...base.end, hideTitle: true, ...end } }
  }

  it.each(OVERLAY_STYLES)('%s: neither the track name nor a typed title, the figures and the date stay', (style) => {
    const settings = hidden(style, { title: 'Mon titre' }, { title: 'Mon titre' })
    const opening = draw(0.02, settings).joined.toLowerCase()
    const closing = draw(0.99, settings).joined.toLowerCase()
    for (const joined of [opening, closing]) expect(joined).not.toMatch(/tour du mont-blanc|mon titre/)
    expect(opening).toContain('12 juillet')
    expect(closing).toContain('dénivelé +')
  })

  it('the figures alone are centred in the frame, without the rule of the title', () => {
    const { ctx, texts, rects } = fakeContext()
    const settings = { ...hidden('editorial', {}, { showWeather: false }), enabled: false }
    drawOverlay(ctx, overlayFrameAt(track, 0.99), settings, SIZE)
    const label = texts.find((t) => t.text.toLowerCase() === 'distance')!
    expect(rects.filter((r) => r.fill === OVERLAY_THEMES.editorial.accent)).toEqual([])
    expect(Math.abs(label.y - SIZE.height / 2)).toBeLessThan(SIZE.height * 0.06)
  })

  it('a card with nothing to show draws nothing, not even its panel', () => {
    const { ctx, texts, fills, rects } = fakeContext()
    const settings = { ...hidden('app', {}, { figures: [], showWeather: false }), enabled: false }
    drawOverlay(ctx, overlayFrameAt(track, 0.99), settings, SIZE)
    expect([texts, fills, rects]).toEqual([[], [], []])
  })
})

describe('counters of slope, time of day, pace, power and temperature', () => {
  it('slope, clock, pace, power and temperature, each left out when the track does not record it', () => {
    const settings = enabled({
      counters: { ...TITLED.counters, fields: { ...TITLED.counters.fields, slope: true, clock: true, pace: true, power: true, temperature: true } },
    })
    const joined = draw(0.5, settings).joined.toLowerCase()
    for (const label of ['pente', 'heure', 'allure', 'min/km']) expect(joined).toContain(label)
    // the sample records neither power nor temperature
    expect(joined).not.toContain('puiss.')
    expect(joined).not.toContain('°c')
    expect(counterText('pace', { ...overlayFrameAt(track, 0.5), speedKmh: 0.2 })).toEqual({ value: '–', unit: 'min/km' })
  })
})

describe('mini-map', () => {
  const off = <T extends { enabled: boolean }>(w: T): T => ({ ...w, enabled: false })
  /** only the mini-map, with the cards still timing the live widgets */
  const minimapOnly = (patch: Partial<OverlaySettings['minimap']> = {}, style: OverlaySettings['style'] = 'broadcast') =>
    enabled({
      style,
      counters: off(TITLED.counters),
      profile: off(TITLED.profile),
      minimap: { ...TITLED.minimap, enabled: true, ...patch },
    })
  const render = (progress: number, settings: OverlaySettings) => {
    const { ctx, texts, points } = fakeContext()
    drawOverlay(ctx, overlayFrameAt(track, progress), settings, SIZE)
    return { texts, points }
  }
  /** arcs of the mini-map: end dot, start dot, marker */
  const dots = (progress: number, settings = minimapOnly()) => render(progress, settings).points.filter((pt) => pt.op === 'arc')

  it('is off by default', () => {
    expect(TITLED.minimap.enabled).toBe(false)
    expect(draw(0.5, enabled()).texts.map((t) => t.text)).not.toContain('N')
  })

  it('puts the marker on the start dot, then on the end dot', () => {
    const noCards = { ...minimapOnly(), title: off(TITLED.title), end: off(TITLED.end) }
    const [end, start, marker] = dots(0, noCards)
    expect(marker.r).toBeGreaterThan(start.r!)
    expect([marker.x, marker.y]).toEqual([start.x, start.y])
    const last = dots(1, noCards)
    expect([last[2].x, last[2].y]).toEqual([end.x, end.y])
    const middle = dots(0.5, noCards)
    expect([middle[0].x, middle[1].x]).toEqual([end.x, start.x])
    expect([middle[2].x, middle[2].y]).not.toEqual([start.x, start.y])
    expect([middle[2].x, middle[2].y]).not.toEqual([end.x, end.y])
  })

  it('keeps the aspect ratio of the track', () => {
    const outline = track.outline!
    // the first point starts the outline of the panel
    const route = render(0.5, minimapOnly({ northArrow: false }))
      .points.filter((pt) => pt.op !== 'arc')
      .slice(1)
    const xs = route.map((pt) => pt.x)
    const ys = route.map((pt) => pt.y)
    const ratio = (Math.max(...xs) - Math.min(...xs)) / (Math.max(...ys) - Math.min(...ys))
    expect(ratio).toBeCloseTo(outline.width / outline.height, 6)
  })

  it.each(FREE_STYLES)('style %s: stays inside the safe area at every anchor', (style) => {
    for (const anchor of OVERLAY_ANCHORS) {
      for (const size of [1, 2]) {
        const { texts, points } = render(0.5, minimapOnly({ anchor, size }, style))
        expect(texts.map((t) => t.text)).toEqual(['N'])
        // the glass frame of a style without panel reaches a little beyond its widget, into the margin
        const slack = 1 + (OVERLAY_THEMES[style].panel ? 0 : BACKING_OUTSET_X * (Math.min(SIZE.width, SIZE.height) / 100))
        for (const pt of [...points, ...texts]) {
          const r = 'r' in pt ? (pt.r ?? 0) : 0
          expect(pt.x - r).toBeGreaterThanOrEqual(SIZE.width * SAFE_MARGIN - slack)
          expect(pt.x + r).toBeLessThanOrEqual(SIZE.width * (1 - SAFE_MARGIN) + slack)
          expect(pt.y - r).toBeGreaterThanOrEqual(SIZE.height * SAFE_MARGIN - slack)
          expect(pt.y + r).toBeLessThanOrEqual(SIZE.height * (1 - SAFE_MARGIN) + slack)
        }
      }
    }
  })

  it('stacks under another widget of the same anchor', () => {
    const alone = render(0.5, minimapOnly({ anchor: 'top-right' }))
    const withProfile = render(0.5, { ...minimapOnly({ anchor: 'top-right' }), profile: { ...TITLED.profile, anchor: 'top-right' } })
    const shift = TITLED.profile.height * SIZE.height + 2 * (Math.min(SIZE.width, SIZE.height) / 100)
    const n = (r: ReturnType<typeof render>) => r.texts.find((t) => t.text === 'N')!
    expect(n(withProfile).y - n(alone).y).toBeCloseTo(shift, 6)
    expect(n(withProfile).x).toBeCloseTo(n(alone).x, 6)
  })

  it('crossfades with the cards like the other live widgets', () => {
    const settings = minimapOnly()
    const n = (progress: number) => render(progress, settings).texts.find((t) => t.text === 'N')
    expect(n(0.02)).toBeUndefined()
    expect(n(0.09)?.alpha).toBeGreaterThan(0)
    expect(n(0.09)?.alpha).toBeLessThan(1)
    expect(n(0.5)?.alpha).toBe(1)
    expect(n(0.99)).toBeUndefined()
  })

  it('draws the north arrow on request only', () => {
    expect(render(0.5, minimapOnly({ northArrow: false })).texts).toEqual([])
  })
})

describe('legend of the track colouring', () => {
  const legend = trackLegend([sampleTrack], 'elevation')!
  const render = (settings: OverlaySettings, extras: OverlayExtras) => {
    const { ctx, texts } = fakeContext()
    drawOverlay(ctx, overlayFrameAt(track, 0.5), settings, SIZE, {}, extras)
    return texts
  }
  const title = (texts: TextCall[]) => texts.find((t) => t.text === legend.label)

  it('is painted while a colouring is on, even with the overlay off, and not without colouring', () => {
    expect(trackLegend([sampleTrack], 'none')).toBeNull()
    expect(TITLED.enabled).toBe(false)
    const texts = render(TITLED, { trackLegend: { ...legend, anchor: 'bottom-left' } })
    expect(title(texts)).toBeDefined()
    expect(texts.filter((t) => t.text.endsWith(' m'))).toHaveLength(2)
    expect(render(TITLED, { trackLegend: null })).toEqual([])
  })

  it("stacks a second legend (the data ribbon's) with the first at the same anchor", () => {
    const speed = trackLegend([sampleTrack], 'speed')!
    const anchor = 'top-right' as const
    const texts = render(TITLED, { trackLegend: { ...legend, anchor }, ribbonLegend: { ...speed, anchor } })
    const first = texts.find((t) => t.text === legend.label)!
    const second = texts.find((t) => t.text === speed.label)!
    expect(first).toBeDefined()
    expect(second).toBeDefined()
    expect(Math.abs(first.y - second.y)).toBeGreaterThan(SIZE.height * 0.03)
  })

  it('sits at the chosen anchor inside the safe area, and stacks with the widgets of that anchor', () => {
    for (const anchor of ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const) {
      const at = title(render(TITLED, { trackLegend: { ...legend, anchor } }))!
      expect(at.x < SIZE.width / 2).toBe(anchor.endsWith('left'))
      expect(at.y < SIZE.height / 2).toBe(anchor.startsWith('top'))
      expect(at.x).toBeGreaterThanOrEqual(SIZE.width * SAFE_MARGIN - 1)
      expect(at.x).toBeLessThanOrEqual(SIZE.width * (1 - SAFE_MARGIN) + 1)
    }
    const extras: OverlayExtras = { trackLegend: { ...legend, anchor: 'top-right' } }
    const alone = title(render(enabled({ counters: { ...TITLED.counters, enabled: false }, profile: { ...TITLED.profile, enabled: false } }), extras))!
    const withMap = title(render(enabled({ minimap: { ...TITLED.minimap, enabled: true, anchor: 'top-right' } }), extras))!
    expect(withMap.y).toBeGreaterThan(alone.y)
  })

  it('« Position libre » moves both legends together, the second still under the first', () => {
    const speed = trackLegend([sampleTrack], 'speed')!
    const anchor = 'top-left' as const
    const at = (free?: { x: number; y: number }) => {
      const texts = render(TITLED, { trackLegend: { ...legend, anchor, free }, ribbonLegend: { ...speed, anchor, free } })
      return [texts.find((t) => t.text === legend.label)!, texts.find((t) => t.text === speed.label)!]
    }
    const [first, second] = at()
    const [movedFirst, movedSecond] = at({ x: 0.5, y: 0.25 })
    const safe = { w: SIZE.width * (1 - 2 * SAFE_MARGIN), h: SIZE.height * (1 - 2 * SAFE_MARGIN) }
    expect(movedFirst.x - first.x).toBeCloseTo(0.5 * safe.w, 0)
    expect(movedFirst.y - first.y).toBeCloseTo(0.25 * safe.h, 0)
    expect(movedSecond.y - movedFirst.y).toBeCloseTo(second.y - first.y, 0)
  })
})

describe('leaderboard', () => {
  const rows = [
    { rank: 1, name: 'Chloé', color: '#3F6B4A', gap: 'Tête' },
    { rank: 2, name: 'Bob', color: '#A9CCD9', gap: '+1 min 20' },
  ]
  const drawBoard = (settings: OverlaySettings, leaderboard: OverlayExtras['leaderboard']) => {
    const { ctx, texts } = fakeContext()
    drawOverlay(ctx, overlayFrameAt(track, 0.5), settings, SIZE, {}, { leaderboard })
    return texts.map((t) => t.text).join(' | ')
  }
  const on = enabled({ leaderboard: { ...TITLED.leaderboard, enabled: true } })

  it('is off by default', () => {
    expect(drawBoard(enabled(), rows)).not.toMatch(/classement/i)
  })

  it.each(OVERLAY_STYLES)('style %s: one line per racer under its heading', (style) => {
    const joined = drawBoard({ ...on, style }, rows)
    expect(joined.toLowerCase()).toContain('classement')
    for (const text of ['1', 'Chloé', 'Tête', '2', 'Bob', '+1 min 20']) expect(joined).toContain(text)
  })

  it('needs two racers', () => {
    expect(drawBoard(on, rows.slice(0, 1))).not.toMatch(/classement/i)
    expect(drawBoard(on, undefined)).not.toMatch(/classement/i)
  })
})

describe('entrance and exit of the texts', () => {
  const item = { startS: 10, durationS: 4 }
  const ANIMATED = ['aucune', 'fondu-glissement', 'revelation'] as const

  it('goes from hidden to in place, never back', () => {
    for (const animation of ANIMATED) {
      expect(textMotion(animation, 1)).toEqual(SHOWN)
      const steps = Array.from({ length: 21 }, (_, i) => textMotion(animation, i / 20))
      const cover = steps.map((m) => m.opacity * m.reveal)
      expect(cover).toEqual([...cover].sort((a, b) => a - b))
      expect(steps.map((m) => m.offsetY)).toEqual(steps.map((m) => m.offsetY).sort((a, b) => b - a))
    }
    expect(textMotion('fondu-glissement', 0)).toEqual({ opacity: 0, offsetY: 1, reveal: 1 })
    expect(textMotion('revelation', 0)).toEqual(HIDDEN)
    expect(textMotion('aucune', 0)).toEqual(SHOWN)
  })

  it('comes in over half a second, goes out faster, at most a third of its time each', () => {
    const at = (timeS: number, durationS = 4) => filmTextMotion({ startS: 10, durationS }, timeS, 'fondu-glissement')
    expect(at(10.4).offsetY).toBeGreaterThan(0)
    expect(at(10 + TEXT_IN_S)).toEqual(SHOWN)
    expect(at(14 - TEXT_OUT_S - 0.01)).toEqual(SHOWN)
    expect(at(13.9).opacity).toBeLessThan(1)
    expect(at(9.99)).toEqual(HIDDEN)
    expect(at(14)).toEqual(HIDDEN)
    // 0.6 s on screen: 0.2 s in, 0.2 s whole, 0.2 s out
    expect(at(10.21, 0.6).opacity).toBe(1)
    expect(at(10.39, 0.6).opacity).toBe(1)
  })

  it('« Fondu » is the fade of the films made before the choice, for every kind of text', () => {
    const film = (timeS: number): OverlayTime => ({ timeS, openingS: 6, flightS: 60, totalS: 72 })
    const title = { end: 0.1 }
    const end = { start: 0.9, window: { startS: 55, endS: 70 } }
    for (let timeS = 0; timeS <= 72; timeS += 0.1) {
      expect(filmTextMotion(item, timeS, 'fondu')).toEqual({ ...SHOWN, opacity: filmTextOpacity(item, timeS) })
      expect(titleCardMotion(film(timeS), title, 'fondu')).toEqual({ ...SHOWN, opacity: titleCardOpacityOf(film(timeS), title) })
      expect(endCardMotion(film(timeS), end, 'fondu')).toEqual({ ...SHOWN, opacity: endCardOpacityOf(film(timeS), end) })
    }
  })

  it('a text follows the film unless it has its own; a closing card that ends the film stays', () => {
    expect(filmTextMotion({ ...item, animation: 'aucune' }, 10.1, 'fondu-glissement')).toEqual(SHOWN)
    const time = { timeS: 71.99, openingS: 6, flightS: 60, totalS: 72 }
    expect(endCardMotion(time, { start: 0.9 }, 'fondu-glissement')).toEqual(SHOWN)
    expect(endCardMotion(time, { start: 0.9, window: { startS: 60, endS: 72 } }, 'revelation')).toEqual(SHOWN)
  })

  it('is drawn: shifted down while it slides, clipped while it is uncovered, untouched once in place', () => {
    const at = (textAnimation: TextAnimation, timeS: number) => {
      const { ctx, texts, calls } = fakeContext()
      const settings = { ...DEFAULT_OVERLAY, textAnimation }
      drawOverlay(ctx, overlayFrameAt(track, 0.5), settings, SIZE, {}, { time: { ...progressTime(0.5), timeS }, texts: [FILM_TEXT] })
      return { alpha: texts[0].alpha, moved: calls.filter((call) => call.startsWith('translate')).length, cut: calls.includes('rect(4)') }
    }
    expect(at('fondu-glissement', 0.2)).toMatchObject({ moved: 1, cut: false })
    expect(at('fondu-glissement', 0.2).alpha).toBeLessThan(1)
    expect(at('revelation', 0.2)).toEqual({ alpha: 1, moved: 0, cut: true })
    for (const animation of TEXT_ANIMATIONS) expect(at(animation, 2)).toEqual({ alpha: 1, moved: 0, cut: false })
  })

  it('moves on every frame of an export: two frames of an entrance are never taken for the same', () => {
    const state = (textAnimation: TextAnimation, timeS: number) =>
      overlayTimedState({ ...DEFAULT_OVERLAY, textAnimation }, [FILM_TEXT], { ...progressTime(0), timeS, totalS: 60 })
    for (const animation of ['fondu', 'fondu-glissement', 'revelation'] as const) expect(state(animation, 0.2)).not.toEqual(state(animation, 0.22))
    expect(state('fondu-glissement', 2)).toEqual(state('fondu-glissement', 2.5))
  })
})

describe('timeline texts', () => {
  const texts: FilmText[] = [
    { ...FILM_TEXT, startS: 0.4, durationS: 0.4, subtitle: 'Frontière' },
    { ...FILM_TEXT, id: 'text-2', startS: 0.45, durationS: 0.3, text: 'Vers Trient' },
  ]
  const render = (progress: number, settings: OverlaySettings, extras: OverlayExtras = { texts }) => {
    const { ctx, texts: drawn } = fakeContext()
    drawOverlay(ctx, overlayFrameAt(track, progress), settings, SIZE, {}, extras)
    return drawn
  }
  const find = (drawn: TextCall[], text: string) => drawn.find((t) => t.text.toLocaleLowerCase('fr') === text.toLocaleLowerCase('fr'))

  it('draws each text inside its window only, with its subtitle', () => {
    expect(find(render(0.3, enabled()), 'Col de Balme')).toBeUndefined()
    const middle = render(0.6, enabled())
    expect(find(middle, 'Col de Balme')?.alpha).toBe(1)
    expect(find(middle, 'Frontière')).toBeDefined()
    expect(find(render(0.81, enabled()), 'Col de Balme')).toBeUndefined()
    // the film time drives them, not the progress
    expect(find(render(0.1, enabled(), { texts, time: { ...progressTime(0.1), timeS: 0.6 } }), 'Col de Balme')).toBeDefined()
  })

  it('stacks the texts sharing an anchor', () => {
    const drawn = render(0.6, enabled())
    const first = find(drawn, 'Col de Balme')!
    const second = find(drawn, 'Vers Trient')!
    expect(second.y).toBeGreaterThan(first.y)
  })

  it('at a free position, a share of the safe area from its anchor, and out of the stack', () => {
    const only = (free: FilmText['free']) => find(render(0.6, enabled(), { texts: [{ ...texts[0], anchor: 'top-left', free }] }), 'Col de Balme')!
    const a = only({ x: 0, y: 0 })
    const b = only({ x: 0.1, y: 0.05 })
    expect(b.x - a.x).toBeCloseTo(0.1 * SIZE.width * (1 - 2 * SAFE_MARGIN), 6)
    expect(b.y - a.y).toBeCloseTo(0.05 * SIZE.height * (1 - 2 * SAFE_MARGIN), 6)
    // the other text of its anchor closes up as if it were not there
    const alone = find(render(0.6, enabled(), { texts: [texts[1]] }), 'Vers Trient')!
    const beside = find(render(0.6, enabled(), { texts: [{ ...texts[0], free: { x: 0, y: 0 } }, texts[1]] }), 'Vers Trient')!
    expect(beside.y).toBeCloseTo(alone.y, 6)
  })

  it.each(OVERLAY_STYLES)('style %s: stays inside the safe area at every anchor and size', (style) => {
    const off = { ...enabled({ style }), counters: { ...TITLED.counters, enabled: false }, profile: { ...TITLED.profile, enabled: false } }
    for (const anchor of OVERLAY_ANCHORS) {
      for (const size of [0.5, 2]) {
        const long = { ...FILM_TEXT, startS: 40, durationS: 20, anchor, size, text: 'Une très longue légende '.repeat(40), subtitle: 'Sous-titre' }
        // mid-flight of a 100 s film: no card
        const drawn = render(0.5, off, { texts: [long], time: { timeS: 50, openingS: 0, flightS: 100, totalS: 100 } })
        // two lines and the subtitle
        expect(drawn).toHaveLength(3)
        for (const { x, y } of drawn) {
          expect(x).toBeGreaterThanOrEqual(SIZE.width * SAFE_MARGIN - 1)
          expect(x).toBeLessThanOrEqual(SIZE.width * (1 - SAFE_MARGIN) + 1)
          expect(y).toBeGreaterThanOrEqual(SIZE.height * SAFE_MARGIN - 1)
          expect(y).toBeLessThanOrEqual(SIZE.height * (1 - SAFE_MARGIN) + 1)
        }
        // two lines, the second cut with an ellipsis
        expect(drawn[1].text.endsWith('…')).toBe(true)
      }
    }
  })

  it('draws a text in its own font when it has one', () => {
    const own = [{ ...FILM_TEXT, startS: 0.4, durationS: 0.4, font: 'mono' as const }]
    expect(find(render(0.6, enabled(), { texts: own }), 'Col de Balme')?.font).toContain(OVERLAY_FONT_FAMILIES.mono)
    expect(find(render(0.6, enabled()), 'Col de Balme')?.font).not.toContain(OVERLAY_FONT_FAMILIES.mono)
  })

  it('is drawn with the overlay off too', () => {
    expect(find(render(0.6, DEFAULT_OVERLAY), 'Col de Balme')).toBeDefined()
  })
})

describe('source credits', () => {
  const credits = ['Relief : © Mapterhorn', 'Imagerie : © IGN']
  const FULL = { ...DEFAULT_OVERLAY.credits, mode: 'full' as const }
  const render = (settings: OverlaySettings, extras: OverlayExtras = { credits }, progress = 0.5) => {
    const { ctx, texts, calls } = fakeContext()
    drawOverlay(ctx, overlayFrameAt(track, progress), settings, SIZE, {}, extras)
    return { texts, calls, joined: texts.map((t) => t.text).join(' | ') }
  }

  const short = ['© Mapterhorn', '© IGN']

  it('are discreet by default: the short form in small capitals, no box, drawn even without the rest of the overlay', () => {
    expect(TITLED.credits.mode).toBe('short')
    const { texts, calls } = render(TITLED, { credits, shortCredits: short })
    expect(texts.map((t) => t.text)).toEqual(['© MAPTERHORN · © IGN'])
    expect(texts[0].alpha).toBeLessThan(1)
    expect(calls).not.toContain('fill')
  })

  it('run up the side edge of a tall frame, on one line, and stay along the bottom of a wide or nearly square one', () => {
    // long enough to take two lines across a 9:16 frame
    const many = Array.from({ length: 6 }, (_, i) => `© Source numéro ${i + 1} des données`)
    const at = (size: { width: number; height: number }) => {
      const { ctx, texts, calls } = fakeContext()
      drawOverlay(ctx, overlayFrameAt(track, 0.5), TITLED, size, {}, { credits: many, shortCredits: many })
      const px = Number(/(\d+(?:\.\d+)?)px/.exec(texts[0]?.font ?? '')?.[1])
      return { lines: texts.length, turned: calls.includes('rotate(1)'), px }
    }
    // a tall frame that is no format of the vertical feeds
    expect(at({ width: 1080, height: 1840 })).toEqual({ lines: 1, turned: true, px: expect.any(Number) })
    expect(at({ width: 1920, height: 1080 })).toMatchObject({ lines: 1, turned: false })
    // half as large again as across the bottom of a frame of the same short side
    expect(at({ width: 1080, height: 1840 }).px).toBeCloseTo(1.5 * at({ width: 1920, height: 1080 }).px, 6)
    expect(at({ width: 1080, height: 1350 }).turned).toBe(false)
    expect(at({ width: 1080, height: 1350 }).lines).toBeGreaterThan(1)
  })

  it('leave the interface of the vertical feeds free: the left edge of a 9:16 frame, the top edge of a 4:5 one', () => {
    // at the bottom right by default; in a tall frame the text is turned a quarter, its y is then the distance from the edge
    const first = (size: { width: number; height: number }, extras: OverlayExtras = { credits, shortCredits: short }) => {
      const { ctx, texts } = fakeContext()
      drawOverlay(ctx, overlayFrameAt(track, 0.5), TITLED, size, {}, extras)
      return texts[0]
    }
    expect(first({ width: 1080, height: 1840 }).y).toBeGreaterThan(540)
    expect(first({ width: 1080, height: 1920 }).y).toBeLessThan(540)
    expect(first({ width: 1080, height: 1080 }).y).toBeGreaterThan(540)
    expect(first({ width: 1080, height: 1350 }).y).toBeLessThan(675)
  })

  it('stand above the caption of a vertical feed at the end of the film', () => {
    const lowest = (size: { width: number; height: number }) => {
      const { ctx, texts } = fakeContext()
      drawOverlay(ctx, overlayFrameAt(track, 1), DEFAULT_OVERLAY, size, {}, { credits, shortCredits: short, time: progressTime(1) })
      return Math.max(...texts.map((t) => t.y))
    }
    expect(lowest({ width: 1080, height: 1920 })).toBeLessThan(1480)
    expect(lowest({ width: 1080, height: 1350 })).toBeLessThan(1195)
    // elsewhere along the bottom edge
    expect(lowest({ width: 1920, height: 1080 })).toBeGreaterThan(1000)
  })

  it('give the whole sentence in the corner with the full mode', () => {
    const full = { ...TITLED, credits: { ...TITLED.credits, mode: 'full' as const } }
    expect(render(full, { credits, shortCredits: short }).texts.map((t) => t.text)).toEqual(['Relief : © Mapterhorn · Imagerie : © IGN'])
  })

  it('leave the film alone with « à la fin seulement »', () => {
    const off = { ...DEFAULT_OVERLAY, credits: { ...DEFAULT_OVERLAY.credits, mode: 'end' as const } }
    expect(render(off, { credits, shortCredits: short }).calls).toEqual([])
    expect(render({ ...off, enabled: true }, { credits, shortCredits: short }).joined).not.toContain('Mapterhorn')
  })

  it('close the film in full, whatever the mode, in place of the corner credits', () => {
    for (const mode of ['short', 'full', 'end'] as const) {
      const settings = { ...DEFAULT_OVERLAY, credits: { ...DEFAULT_OVERLAY.credits, mode } }
      const { joined } = render(settings, { credits, shortCredits: short }, 1)
      expect(joined, mode).toContain('Relief : © Mapterhorn')
      expect(joined, mode).toContain('Imagerie : © IGN')
      expect(joined, mode).not.toContain('MAPTERHORN')
    }
  })

  it('end the roll of the closing card with the full sources, still on screen on the last frame', () => {
    const rolling = { ...TITLED, end: { ...TITLED.end, credits: 'Merci' } }
    const { texts } = render(rolling, { credits, shortCredits: short }, 0.97)
    const lines = texts.map((t) => t.text)
    expect(lines).toContain('Merci')
    expect(lines).toContain('SOURCES')
    expect(lines.join(' ')).toContain('Relief : © Mapterhorn')
    // the roll holds with the sources in the frame, and the corner credit gives way to them
    const last = render(rolling, { credits, shortCredits: short }, 1).texts
    const title = last.find((t) => t.text === 'SOURCES')!
    expect(title.y).toBeGreaterThan(0)
    expect(Math.max(...last.map((t) => t.y))).toBeLessThanOrEqual(SIZE.height)
    expect(last.map((t) => t.text)).not.toContain('© MAPTERHORN · © IGN')
  })

  it('fade the short form with the full form, not above it', () => {
    // 81.25 % of the film: the full credits are half in
    const fading = render(TITLED, { credits, shortCredits: short }, 0.8125).texts
    const corner = fading.find((t) => t.text === '© MAPTERHORN · © IGN')!
    expect(corner.alpha).toBeCloseTo(0.35, 2)
    expect(render(TITLED, { credits, shortCredits: short }, 0.5).texts[0].alpha).toBeCloseTo(0.7, 6)
  })

  it('close the film in its last seconds, whatever the window of the closing card', () => {
    const early = { ...DEFAULT_OVERLAY, end: { ...DEFAULT_OVERLAY.end, enabled: true, window: { startS: 5, endS: 20 } } }
    const at = (timeS: number) => {
      const { ctx, texts } = fakeContext()
      drawOverlay(ctx, overlayFrameAt(track, 0.99), early, SIZE, {}, { credits, time: { timeS, openingS: 0, flightS: 100, totalS: 100 } })
      return texts.map((t) => t.text).join(' | ')
    }
    expect(at(60)).not.toContain('Relief')
    expect(at(99)).toContain('Relief : © Mapterhorn')
  })

  it('keep the permanent credit of a source in the corner with « à la fin seulement » (Esri)', () => {
    const off = { ...DEFAULT_OVERLAY, credits: { ...DEFAULT_OVERLAY.credits, mode: 'end' as const } }
    const esri = ['Powered by Esri — Source: Esri, Vantor']
    expect(render(off, { credits, shortCredits: short, permanentCredits: esri }).texts.map((t) => t.text)).toEqual(['POWERED BY ESRI — SOURCE: ESRI, VANTOR'])
    expect(render(off, { credits, shortCredits: short }).calls).toEqual([])
  })

  it('lift the sources above a closing card anchored at the bottom of a tall frame', () => {
    const tall = { width: 1080, height: 1620 }
    const settings = { ...TITLED, end: { ...TITLED.end, anchor: 'bottom-center' as const } }
    const { ctx, texts } = fakeContext()
    // five sentences: the block is taller than the margin under the safe area, so it would cover the card
    const many = Array.from({ length: 5 }, (_, i) => `Source ${i} : © un fournisseur de données ouvertes`)
    drawOverlay(ctx, overlayFrameAt(track, 0.99), settings, tall, {}, { credits: many, time: { timeS: 1, openingS: 0, flightS: 1, totalS: 1 } })
    const isSource = (text: string) => text === 'SOURCES' || many.includes(text)
    const sources = texts.filter((t) => isSource(t.text))
    const card = texts.filter((t) => !isSource(t.text))
    expect(sources).toHaveLength(6)
    expect(card.length).toBeGreaterThan(0)
    expect(Math.max(...sources.map((t) => t.y))).toBeLessThan(Math.min(...card.map((t) => t.y)))
  })

  it('sit in the chosen corner, along the edge outside the safe area', () => {
    const at = (position: OverlaySettings['credits']['position']) => render({ ...TITLED, credits: { mode: 'full', position } }).texts[0]
    const u = Math.min(SIZE.width, SIZE.height) / 100
    expect(at('bottom-right').x).toBeCloseTo(SIZE.width * (1 - SAFE_MARGIN) - 0.6 * u, 6)
    expect(at('bottom-left').x).toBeCloseTo(SIZE.width * SAFE_MARGIN + 0.6 * u, 6)
    for (const position of ['bottom-right', 'bottom-left'] as const) expect(at(position).y).toBeGreaterThan(SIZE.height * (1 - SAFE_MARGIN))
    for (const position of ['top-right', 'top-left'] as const) expect(at(position).y).toBeLessThan(SIZE.height * SAFE_MARGIN)
  })

  it('wrap a long line over the safe width', () => {
    const long = Array.from({ length: 12 }, (_, i) => `Source ${i} : © un fournisseur de données ouvertes`)
    const { texts } = render({ ...TITLED, credits: FULL }, { credits: long })
    expect(texts.length).toBeGreaterThan(1)
    expect(texts.map((t) => t.text).join(' ')).toBe(long.join(' · '))
  })

  it('hold the Open-Meteo credit once the weather is shown', () => {
    const settings = enabled({ weather: { ...TITLED.weather, enabled: true }, credits: FULL })
    const hours = 14
    const values = {} as Record<WeatherVariable, number[]>
    for (const v of WEATHER_VARIABLES) values[v] = new Array<number>(hours).fill(1)
    const series: WeatherSeries = {
      time: Array.from({ length: hours }, (_, h) => Date.UTC(2025, 6, 12, 5) + h * 3_600_000),
      stations: [{ lon: 6.77, lat: 45.86, values }],
    }
    const { ctx, texts } = fakeContext()
    drawOverlay(ctx, overlayFrameAt(prepareOverlayTrack(sampleTrack, series), 0.5), settings, SIZE, {}, { credits: [...credits, openMeteoAttribution()] })
    const joined = texts.map((t) => t.text).join(' ')
    expect(joined.split(openMeteoAttribution()).length).toBe(2)
    expect(joined).toContain('Mapterhorn')
  })
})

describe('dip of a shot transition', () => {
  const credits = ['Relief : © Mapterhorn']
  const render = (settings: OverlaySettings, extras: OverlayExtras) => {
    const drawn = fakeContext()
    drawOverlay(drawn.ctx, overlayFrameAt(track, 0.5), settings, SIZE, {}, extras)
    return drawn
  }

  it('one full-frame layer at its opacity, even without the overlay, under the credits only', () => {
    const { order, calls } = render(enabled({ text: { ...TITLED.text, enabled: true, text: 'Bonjour' }, credits: { ...TITLED.credits, mode: 'full' } }), {
      credits,
      dip: { color: 'black', alpha: 0.6 },
    })
    expect(calls.filter((c) => c === 'fillRect(4)').length).toBeGreaterThanOrEqual(1)
    const dip = order.indexOf('rect black 0.6')
    expect(dip).toBeGreaterThan(0)
    // the overlay text under it, the credits line over it
    expect(order.slice(0, dip)).toContain('text')
    expect(order.slice(dip + 1)).toEqual(['text'])
    const off = { ...DEFAULT_OVERLAY, credits: { ...DEFAULT_OVERLAY.credits, mode: 'end' as const } }
    expect(render(off, { dip: { color: 'white', alpha: 1 } }).order).toEqual(['rect white 1'])
    expect(render(off, { dip: { color: 'white', alpha: 0 } }).calls).toEqual([])
    expect(render(off, { dip: null }).calls).toEqual([])
  })
})

describe('stage card « À la suite »', () => {
  const off = { ...DEFAULT_OVERLAY, credits: { ...DEFAULT_OVERLAY.credits, mode: 'end' as const } }
  const stage: StageCard = {
    fields: STAGE_CARD_FIELDS,
    name: 'Jour 2',
    index: 1,
    count: 3,
    startTime: Date.UTC(2026, 6, 2, 8),
    distanceM: 18_400,
    ascentM: 1250,
    startS: 40,
    durationS: 5,
    anchor: 'center',
    size: 1,
  }
  const draw = (settings: OverlaySettings, timeS: number, card = stage, dip: OverlayExtras['dip'] = null) => {
    const drawn = fakeContext()
    drawOverlay(drawn.ctx, overlayFrameAt(track, 0.5), settings, SIZE, {}, { time: { timeS, openingS: 0, flightS: 100, totalS: 100 }, stage: card, dip })
    return drawn
  }
  const render = (settings: OverlaySettings, timeS: number, card = stage) =>
    draw(settings, timeS, card)
      .texts.map((t) => t.text)
      .join(' ')

  it('the figures chosen, as on a day card: duration and start instead of the D+, no date', () => {
    const chosen = render(off, 42, { ...stage, outingS: 6 * 3600, fields: { ...STAGE_CARD_FIELDS, ascent: false, date: false, duration: true, start: true } })
    expect(chosen.toLowerCase()).not.toContain(formatLongDate(stage.startTime!))
    expect(chosen).not.toMatch(/1\s250/)
    expect(chosen).toContain('6 h 00')
  })

  it('name, number, date, distance and D+ inside its window, even without the overlay', () => {
    const shown = render(off, 42)
    expect(shown).toContain('Jour 2')
    expect(shown).toMatch(/Étape 2 sur 3/i)
    expect(shown.toLowerCase()).toContain(formatLongDate(stage.startTime!))
    expect(shown).toContain('18,4')
    expect(shown).toMatch(/1\s250/)
    expect(render(off, 39)).toBe('')
    expect(render(off, 45)).toBe('')
  })

  it('the film can word its own card: its text and subtitle with the stage’s figures filled in', () => {
    const own = { ...stage, text: '{name} — jour {n}', subtitle: '{distance} · {ascent}' }
    const shown = render(off, 42, own)
    expect(shown).toContain('Jour 2 — jour 2')
    expect(shown).toContain('18,4')
    expect(shown).toMatch(/1\s250 m/i)
    expect(shown).not.toMatch(/Étape 2 sur 3/i)
    expect(render(off, 42, { ...own, text: '', subtitle: undefined })).toBe('')
  })

  it('drawn over the dip it lives in, not under it', () => {
    const { order } = draw(off, 42, stage, { color: 'black', alpha: 1 })
    expect(order.indexOf('rect black 1')).toBeGreaterThanOrEqual(0)
    expect(order.slice(order.indexOf('rect black 1') + 1)).toContain('text')
    expect(order.slice(0, order.indexOf('rect black 1'))).not.toContain('text')
  })

  it('the first stage gives way to the title card of the film', () => {
    const first = { ...stage, index: 0, startS: 0 }
    expect(render(off, 2, first)).toContain('Jour 2')
    expect(render(enabled({}), 2, first)).not.toMatch(/Étape 1 sur 3/i)
  })
})

describe('timeline photos', () => {
  const image = { image: {} as CanvasImageSource, width: 3000, height: 2000 }
  const assets = { photo: (src: string) => (src === 'photo-1' ? image : undefined) }
  const full: FilmMedia = { id: 'media-1', startS: 40, durationS: 20, kind: 'image', src: 'photo-1', ...MEDIA_DEFAULTS }
  const card: FilmMedia = { ...full, id: 'media-2', layout: 'carte', anchor: 'top-right', kenBurns: false, caption: 'Lac Blanc' }
  const noCredits = { ...TITLED, credits: { ...TITLED.credits, mode: 'end' as const } }
  /** a 100 s film without cards */
  const at = (timeS: number) => ({ timeS, openingS: 0, flightS: 100, totalS: 100 })
  const render = (settings: OverlaySettings, media: FilmMedia[], timeS: number, extras: OverlayExtras = {}) => {
    const drawn = fakeContext()
    drawOverlay(drawn.ctx, overlayFrameAt(track, 0.5), settings, SIZE, assets, { media, time: at(timeS), ...extras })
    return drawn
  }

  it('full screen: covers the frame inside its window, under everything, even without the overlay', () => {
    expect(render(noCredits, [full], 39).images).toEqual([])
    const { images, order } = render({ ...TITLED, credits: { ...TITLED.credits, mode: 'full' } }, [full], 50, { credits: ['Relief : © Mapterhorn'] })
    expect(images).toHaveLength(1)
    expect(images[0].args.slice(4)).toEqual([0, 0, SIZE.width, SIZE.height])
    expect(images[0].alpha).toBe(1)
    expect(order).toEqual(['image', 'text'])
    expect(render(noCredits, [full], 40.2).images[0].alpha).toBeCloseTo(0.5, 6)
    expect(render(noCredits, [full], 60).images).toEqual([])
    // not loaded yet, or a video without its frame: nothing
    expect(render(noCredits, [{ ...full, src: 'photo-2' }], 50).calls).toEqual([])
    expect(render(noCredits, [{ ...full, kind: 'video' }], 50).calls).toEqual([])
  })

  it('card: at a free position, a share of the safe area from its anchor, like the other widgets', () => {
    const corner = (free: FilmMedia['free']) => render(noCredits, [{ ...card, anchor: 'top-left', caption: undefined, free }], 50).images[0].args.slice(0, 2)
    const [x0, y0] = corner({ x: 0, y: 0 })
    const [x1, y1] = corner({ x: 0.1, y: 0.05 })
    expect(x1 - x0).toBeCloseTo(0.1 * SIZE.width * (1 - 2 * SAFE_MARGIN), 6)
    expect(y1 - y0).toBeCloseTo(0.05 * SIZE.height * (1 - 2 * SAFE_MARGIN), 6)
  })

  it('boxes: a card and a text of the timeline are named for the preview, without a layout id', () => {
    const drawn = fakeContext()
    const text = { ...FILM_TEXT, id: 'text-9', startS: 40, durationS: 20 }
    const boxes = drawOverlay(drawn.ctx, overlayFrameAt(track, 0.5), noCredits, SIZE, assets, {
      media: [card, { ...full, id: 'media-3', caption: 'Légende' }],
      texts: [text],
      time: at(50),
    })
    expect(
      boxes
        .map((b) => b.id)
        .filter((id) => /^(media|text):/.test(id))
        .sort(),
    ).toEqual(['media:media-2', 'text:text-9'])
  })

  it('video: the frame at its time in the file, full screen without Ken Burns or as a card', () => {
    const asked: number[] = []
    const frame = { image: {} as CanvasImageSource, width: 1920, height: 1080 }
    const video = (_item: FilmMedia, clipS: number) => (asked.push(clipS), frame)
    const clip: FilmMedia = { ...full, kind: 'video', src: 'video-1', inS: 3 }
    const draw = (media: FilmMedia, timeS: number) => {
      const drawn = fakeContext()
      drawOverlay(drawn.ctx, overlayFrameAt(track, 0.5), noCredits, SIZE, { ...assets, video }, { media: [media], time: at(timeS) })
      return drawn.images
    }
    expect(draw(clip, 42)[0].args.slice(4)).toEqual([0, 0, SIZE.width, SIZE.height])
    expect(asked).toEqual([5])
    // Ken Burns is for photos: the crop holds still
    expect(draw(clip, 42)[0].args.slice(0, 4)).toEqual(draw(clip, 58)[0].args.slice(0, 4))
    expect(draw({ ...clip, layout: 'carte' }, 50)).toHaveLength(1)
    expect(draw(clip, 61)).toEqual([])
    // a playing clip changes every frame: the export renders the held frames again
    expect(overlayTimedState(DEFAULT_OVERLAY, [], at(50), [{ ...clip, layout: 'carte' }])).toEqual([0, 0, 1, 50])
    // following the flight: the frame recorded under the marker, whatever the film time
    const recorded = recordedAtProgress(track.path, 0.5)!
    expect(recorded).toBeGreaterThan(0)
    const following: FilmMedia = { ...clip, inS: 0, sync: { startMs: recorded - 12_000, offsetS: 0, follow: true } }
    asked.length = 0
    draw(following, 42)
    draw(following, 58)
    expect(asked).toEqual([12, 12])
  })

  it('full screen: the Ken Burns move follows the film time, still without it', () => {
    const crop = (media: FilmMedia, timeS: number) => render(noCredits, [media], timeS).images[0].args.slice(0, 4)
    expect(crop(full, 42)).not.toEqual(crop(full, 58))
    const still = { ...full, kenBurns: false }
    expect(crop(still, 42)).toEqual(crop(still, 58))
  })

  it('full screen: the live widgets give way, the caption is drawn like a text', () => {
    const settings = enabled({ title: { ...TITLED.title, enabled: false }, end: { ...TITLED.end, enabled: false } })
    const labels = (timeS: number, media: FilmMedia[]) => render(settings, media, timeS).texts.map((t) => t.text.toLocaleLowerCase('fr'))
    expect(labels(30, [full])).toContain('distance')
    expect(labels(50, [full])).not.toContain('distance')
    const captioned = render(noCredits, [{ ...full, caption: 'Lac Blanc', anchor: 'bottom-left' }], 50).texts
    expect(captioned.map((t) => t.text)).toEqual(['Lac Blanc'])
    expect(captioned[0].x).toBeCloseTo(SIZE.width * SAFE_MARGIN, 6)
  })

  it.each(OVERLAY_STYLES)('card, style %s: picture and caption inside the safe area at every anchor and size', (style) => {
    for (const anchor of OVERLAY_ANCHORS) {
      for (const size of [0.5, 2]) {
        const { images, texts } = render({ ...noCredits, style }, [{ ...card, anchor, size, caption: 'Une très longue légende '.repeat(20) }], 50)
        expect(images).toHaveLength(1)
        const [x, y, w, h] = images[0].args
        expect(w / h).toBeCloseTo(1.5, 6)
        expect(x).toBeGreaterThanOrEqual(SIZE.width * SAFE_MARGIN - 1)
        expect(x + w).toBeLessThanOrEqual(SIZE.width * (1 - SAFE_MARGIN) + 1)
        expect(y).toBeGreaterThanOrEqual(SIZE.height * SAFE_MARGIN - 1)
        expect(y + h).toBeLessThanOrEqual(SIZE.height * (1 - SAFE_MARGIN) + 1)
        expect(texts).toHaveLength(1)
        expect(texts[0].text.endsWith('…')).toBe(true)
        expect(texts[0].y).toBeGreaterThan(y + h)
        expect(texts[0].y).toBeLessThanOrEqual(SIZE.height * (1 - SAFE_MARGIN) + 1)
      }
    }
  })

  it('times the photos for the export: opacity, and the time while a full-screen photo moves', () => {
    expect(overlayTimedState(DEFAULT_OVERLAY, [], at(50), [full, card])).toEqual([0, 0, 1, 50, 1])
    expect(overlayTimedState(DEFAULT_OVERLAY, [], at(30), [full, card])).toEqual([0, 0, 0, 0])
    expect(overlayTimedState(enabled(), [], at(50), [{ ...full, kenBurns: false }])).toEqual([0, 0, 1])
  })

  it('Ken Burns crop: inside the picture, frame proportions, zoom from 1 to KEN_BURNS_ZOOM', () => {
    for (let seed = 0; seed < 8; seed++) {
      for (const t of [0, 0.3, 1]) {
        for (const [iw, ih] of [
          [3000, 2000],
          [2000, 3000],
          [1920, 1080],
        ]) {
          const c = kenBurnsCrop(iw, ih, 1920, 1080, t, seed, true)
          expect(c.sx).toBeGreaterThanOrEqual(-1e-9)
          expect(c.sy).toBeGreaterThanOrEqual(-1e-9)
          expect(c.sx + c.sw).toBeLessThanOrEqual(iw + 1e-9)
          expect(c.sy + c.sh).toBeLessThanOrEqual(ih + 1e-9)
          expect(c.sw / c.sh).toBeCloseTo(1920 / 1080, 6)
        }
      }
    }
    // portrait picture covering a landscape frame: full width at zoom 1
    expect(kenBurnsCrop(2000, 3000, 1920, 1080, 0, 0, true).sw).toBeCloseTo(2000, 6)
    expect(kenBurnsCrop(2000, 3000, 1920, 1080, 1, 0, true).sw).toBeCloseTo(2000 / KEN_BURNS_ZOOM, 6)
    expect(kenBurnsCrop(2000, 3000, 1920, 1080, 0, 1, true).sw).toBeCloseTo(2000 / KEN_BURNS_ZOOM, 6)
    const still = kenBurnsCrop(2000, 3000, 1920, 1080, 0.9, 3, false)
    expect(still.sx).toBeCloseTo(0, 6)
    expect(still.sy).toBeCloseTo((3000 - still.sh) / 2, 6)
  })
})

describe('colours and fonts of one widget', () => {
  it("draw that widget with its own font, the others with the overlay's", () => {
    const settings = enabled({ title: { ...TITLED.title, enabled: false }, counters: { ...TITLED.counters, overrides: { numberFont: 'mono' } } })
    const { texts } = draw(0.5, settings)
    const value = texts.find((t) => /km/.test(t.text) || /^\d/.test(t.text))
    expect(value?.font).toContain('monospace')
    const plain = draw(0.5, enabled({ title: { ...TITLED.title, enabled: false } })).texts
    expect(plain.some((t) => t.font.includes('monospace'))).toBe(false)
  })
})

describe('text backing of a style without panel', () => {
  const run = (style: OverlaySettings['style'], textBacking?: (typeof TEXT_BACKINGS)[number]) => {
    const { ctx, calls, offsets } = fakeContext()
    const overrides = textBacking ? { textBacking } : undefined
    drawOverlay(ctx, overlayFrameAt(track, 0.5), enabled({ style, ...(overrides ? { overrides } : {}) }), SIZE)
    return { strokes: calls.filter((c) => c.startsWith('strokeText')).length, offsets }
  }

  it('is a frosted glass frame by default: a rounded panel filled and edged behind the widget, nothing drawn off the canvas', () => {
    const fills = (backing?: (typeof TEXT_BACKINGS)[number]) => {
      const { ctx, calls } = fakeContext()
      drawOverlay(ctx, overlayFrameAt(track, 0.5), enabled({ style: 'editorial', ...(backing ? { overrides: { textBacking: backing } } : {}) }), SIZE)
      return calls.filter((c) => c.startsWith('fill(') || c.startsWith('stroke(')).length
    }
    expect(run('editorial')).toEqual({ strokes: 0, offsets: [] })
    expect(run('editorial', 'blur')).toEqual(run('editorial'))
    expect(fills()).toBeGreaterThan(fills('shadow'))
  })

  it('is the shadow of the text only: no rectangle, no outline', () => {
    expect(run('editorial', 'shadow')).toEqual({ strokes: 0, offsets: [] })
  })

  it('is the outline of the text only: no rectangle', () => {
    const { strokes, offsets } = run('editorial', 'outline')
    expect(strokes).toBeGreaterThan(0)
    expect(offsets).toEqual([])
  })

  it('leaves the styles with a panel alone', () => {
    for (const backing of TEXT_BACKINGS) expect(run('broadcast', backing).strokes).toBe(0)
  })
})

describe('styles with a structure', () => {
  const U = SIZE.height / 100
  const SAFE_LEFT = SIZE.width * SAFE_MARGIN
  const styled = (style: OverlaySettings['style'], patch: Partial<OverlaySettings> = {}): OverlaySettings => ({
    ...withStyleLayout(TITLED, style),
    enabled: true,
    ...patch,
  })
  const off = <T extends { enabled: boolean }>(w: T): T => ({ ...w, enabled: false })
  const render = (settings: OverlaySettings, progress: number, extras: OverlayExtras = {}, data = track) => {
    const result = fakeContext()
    drawOverlay(result.ctx, overlayFrameAt(data, progress), settings, SIZE, {}, extras)
    return result
  }
  const hours = 14
  const constant = (v: number) => new Array<number>(hours).fill(v)
  const weatherValues = {} as Record<WeatherVariable, number[]>
  for (const v of WEATHER_VARIABLES) weatherValues[v] = constant(0)
  Object.assign(weatherValues, { temperature: constant(14), weatherCode: constant(1), windSpeed: constant(12), windDirection: constant(315) })
  const withWeather = prepareOverlayTrack(sampleTrack, {
    time: Array.from({ length: hours }, (_, h) => Date.UTC(2025, 6, 12, 5) + h * 3_600_000),
    stations: [{ lon: 6.77, lat: 45.86, values: weatherValues }],
  })
  const inFrame = (pt: { x: number; y: number }) => pt.x >= 0 && pt.x <= SIZE.width && pt.y >= 0 && pt.y <= SIZE.height
  const px = (t: TextCall) => Number(/(\d+(?:\.\d+)?)px/.exec(t.font)![1])

  describe('Cinéma', () => {
    const BAR = 0.11 * SIZE.height
    const cinema = (patch: Partial<OverlaySettings> = {}) => styled('cinema', patch)
    const inBottomBar = (t: TextCall) => t.y > SIZE.height - BAR
    const inTopBar = (t: TextCall) => t.y < BAR

    it('draws a pure black bar at the top and at the bottom, even with every widget off', () => {
      const bare = cinema({ counters: off(TITLED.counters), profile: off(TITLED.profile) })
      const bars = render(bare, 0.5).rects.filter((r) => r.fill === '#000000')
      expect(bars).toEqual([
        { x: 0, y: 0, w: SIZE.width, h: BAR, fill: '#000000', alpha: 1 },
        { x: 0, y: SIZE.height - BAR, w: SIZE.width, h: BAR, fill: '#000000', alpha: 1 },
      ])
      expect(BAR / SIZE.height).toBeCloseTo(0.11, 9)
      // the bars are part of the overlay: none while it is off
      expect(render({ ...bare, enabled: false }, 0.5).rects).toEqual([])
    })

    it('closes the film with the sources above the bottom bar, not over its counters', () => {
      const { texts } = render(cinema(), 1, { credits: ['Relief : © Mapterhorn', 'Imagerie : © IGN'] })
      const sources = texts.filter((t) => t.text === 'SOURCES' || t.text.includes('Mapterhorn'))
      expect(sources.length).toBeGreaterThan(1)
      expect(sources.filter(inBottomBar)).toEqual([])
    })

    it.each([SIZE, { width: 1080, height: 1920 }, { width: 1080, height: 1080 }])('keeps the sources at the end above the profile (%o)', (size) => {
      const credits = [
        'Relief : © Mapterhorn, données ouvertes, contributeurs et licences associées',
        'Imagerie : © Esri, Maxar, Earthstar Geographics et la communauté des utilisateurs SIG',
      ]
      const result = fakeContext()
      // no closing card (the default): the profile stays on screen under the sources
      const settings = cinema({ end: { ...TITLED.end, enabled: false } })
      drawOverlay(result.ctx, overlayFrameAt(track, 1), settings, size, {}, { credits })
      const u = Math.min(size.width, size.height) / 100
      const profileTop = size.height - 0.11 * size.height - 0.8 * u - Math.max(2 * u, settings.profile.height * size.height)
      const sources = result.texts.filter((t) => t.text === 'SOURCES' || t.text.includes('©'))
      expect(sources.length).toBeGreaterThan(1)
      for (const t of sources) expect(t.y).toBeLessThan(profileTop)
    })

    it('puts the counters on one line in the middle of the bottom bar, widely spaced and separated by dots, not in the corners', () => {
      const { texts } = render(cinema(), 0.5)
      const line = texts.filter(inBottomBar)
      const dots = line.filter((t) => t.text === '·')
      const parts = line.filter((t) => t.text !== '·')
      expect(parts.map((t) => t.text).join('|')).toMatch(/^\d+,\d\| km\|alt\. \|[\d\s]+\| m\|D\+ \|[\d\s]+\| m\|(\d+\| h \|\d\d|\d+\| min)$/)
      // the figures in one size, the words around them smaller
      const sizes = (figure: boolean) => [...new Set(parts.filter((t) => /\d/.test(t.text) === figure).map(px))]
      expect([sizes(true).length, sizes(false).length]).toEqual([1, 1])
      expect(sizes(false)[0]).toBeLessThan(sizes(true)[0])
      // the dots at a regular step, around the middle of the frame
      expect(dots).toHaveLength(3)
      expect(dots[1].x).toBeCloseTo(SIZE.width / 2, 6)
      expect(dots[2].x - dots[1].x).toBeCloseTo(dots[1].x - dots[0].x, 6)
      // one baseline, left to right, centred on the frame
      for (const t of line) expect(t.y).toBeCloseTo(line[0].y, 6)
      const xs = parts.map((t) => t.x)
      expect(xs).toEqual([...xs].sort((a, b) => a - b))
      expect((xs[0] + xs[xs.length - 1]) / 2).toBeGreaterThan(SIZE.width * 0.4)
      expect((xs[0] + xs[xs.length - 1]) / 2).toBeLessThan(SIZE.width * 0.6)
      expect(xs[0]).toBeGreaterThan(SIZE.width * 0.25)
      expect(xs[xs.length - 1]).toBeLessThan(SIZE.width * 0.75)
      // small type, no label on the line
      expect(line[0].font).toMatch(/^500 \d+(\.\d+)?px "IBM Plex Sans"/)
      expect(texts.map((t) => t.text.toLowerCase())).not.toContain('distance')
      expect(texts.filter((t) => !inBottomBar(t) && !inTopBar(t))).toEqual([])
    })

    it('keeps the place of each figure of the line while its digits change, and of the dots always', () => {
      const line = (progress: number) => render(cinema(), progress).texts.filter(inBottomBar)
      const [first, second] = [line(0.3), line(0.7)]
      const dots = (l: TextCall[]) => l.filter((t) => t.text === '·').map((t) => t.x)
      expect(dots(second)).toEqual(dots(first))
      const altitude = (l: TextCall[]) => l[l.findIndex((t) => t.text === 'alt. ') + 1]
      expect(altitude(second).text).not.toBe(altitude(first).text)
      expect(altitude(second).x).toBe(altitude(first).x)
    })

    it('keeps every counter of the line between the margins of a portrait frame, however many', () => {
      const fields = Object.fromEntries(COUNTER_IDS.map((id) => [id, true])) as OverlaySettings['counters']['fields']
      const result = fakeContext()
      const size = { width: 1080, height: 1920 }
      drawOverlay(result.ctx, overlayFrameAt(track, 0.5), cinema({ counters: { ...cinema().counters, fields, size: 2 } }), size)
      const line = result.texts.filter((t) => t.y > 0.89 * size.height)
      expect(line.filter((t) => t.text === '·').length).toBeGreaterThan(3)
      for (const t of line) {
        expect(t.x).toBeGreaterThanOrEqual(size.width * SAFE_MARGIN)
        expect(t.x + t.text.length * px(t) * 0.5).toBeLessThanOrEqual(size.width * (1 - SAFE_MARGIN))
      }
    })

    it('splits a counter into its figures and its words', () => {
      const split = (text: string) =>
        subtitleRuns(text)
          .map((run) => (run.figure ? `[${run.text}]` : run.text))
          .join('')
      expect(split('alt. 2\u202f450 m')).toBe('alt. [2\u202f450] m')
      expect(split('12,4 km')).toBe('[12,4] km')
      expect(split('≈ 4 h 12')).toBe('≈ [4] h [12]')
      expect(split('−8 %')).toBe('[−8] %')
      expect(split('5:42 min/km')).toBe('[5:42] min/km')
      expect(split('– min/km')).toBe('– min/km')
    })

    it('fills a portrait frame with the picture: no bars, a gradient behind the figures only while they show', () => {
      const rects = (settings: OverlaySettings, progress = 0.5) => {
        const result = fakeContext()
        drawOverlay(result.ctx, overlayFrameAt(withWeather, progress), settings, { width: 1080, height: 1920 })
        return result.rects.filter((r) => r.w === 1080)
      }
      const [shade, ...others] = rects(cinema())
      expect(shade).toMatchObject({ x: 0, h: 0.22 * 1920, fill: 'gradient', alpha: 1 })
      expect(shade.y + shade.h).toBeCloseTo(1920, 6)
      expect(others).toEqual([])
      // the weather sits at the top: a second gradient there
      expect(rects(cinema({ weather: { ...cinema().weather, enabled: true } })).map((r) => r.y)).toContain(0)
      // nothing to read, nothing darkened: every widget off, or hidden by the opening card
      expect(rects(cinema({ counters: off(TITLED.counters), profile: off(TITLED.profile) }))).toEqual([])
      expect(rects(cinema(), 0.02)).toEqual([])
    })

    it('draws the bars or the gradient the user chose, whatever the shape of the frame', () => {
      const fills = (cinemaEdges: OverlaySettings['cinemaEdges'], width: number, height: number) => {
        const result = fakeContext()
        drawOverlay(result.ctx, overlayFrameAt(track, 0.5), cinema({ cinemaEdges }), { width, height })
        return result.rects.filter((r) => r.w === width).map((r) => r.fill)
      }
      const [bars, fade] = [['#000000', '#000000'], ['gradient']]
      for (const [width, height, byShape] of [
        [1920, 1080, bars],
        [1080, 1080, bars],
        [1080, 1920, fade],
      ] as const) {
        expect(fills(undefined, width, height)).toEqual(byShape)
        expect(fills('bars', width, height)).toEqual(bars)
        expect(fills('fade', width, height)).toEqual(fade)
      }
    })

    it('runs the profile as a thin line along the top edge of the bottom bar, full width, with no area under it', () => {
      const { points, fills, calls } = render(cinema({ counters: off(TITLED.counters) }), 0.5)
      const ridge = points.filter((pt) => pt.op !== 'arc')
      const barTop = SIZE.height - BAR
      expect(Math.min(...ridge.map((pt) => pt.x))).toBeCloseTo(0, 6)
      expect(Math.max(...ridge.map((pt) => pt.x))).toBeCloseTo(SIZE.width, 6)
      for (const pt of ridge) {
        expect(pt.y).toBeLessThanOrEqual(barTop)
        expect(pt.y).toBeGreaterThan(barTop - 0.05 * SIZE.height - U)
      }
      // only the position dot is filled
      expect(fills).toHaveLength(1)
      expect(calls).toContain('arc(5)')
    })

    it('puts the weather in the top bar at the left and the map just under the top bar at the right', () => {
      const both = cinema({
        counters: off(TITLED.counters),
        profile: off(TITLED.profile),
        weather: { ...TITLED.weather, enabled: true, anchor: 'top-left' },
        minimap: { ...TITLED.minimap, enabled: true, anchor: 'top-right' },
      })
      const { texts, points } = render(both, 0.5, {}, withWeather)
      const weather = texts.find((t) => t.text.toLowerCase().includes('plutôt dégagé'))!
      expect(weather.text).toMatch(/14 °C/)
      expect(inTopBar(weather)).toBe(true)
      expect(weather.x).toBeCloseTo(SAFE_LEFT, 6)
      // the map: what is drawn in the upper half (the weather credit has its box at the foot of the frame)
      const map = points.filter((pt) => (pt.op === 'moveTo' || pt.op === 'lineTo') && pt.y < SIZE.height / 2)
      expect(map.length).toBeGreaterThan(10)
      // in the picture, not squeezed into the bar
      for (const pt of map) {
        expect(pt.y).toBeGreaterThan(BAR)
        expect(pt.x).toBeGreaterThan(SIZE.width * 0.8)
        expect(pt.x).toBeLessThanOrEqual(SIZE.width)
      }
    })

    it('leaves the opening card centred, in widely spaced light capitals, and the other widgets out of the bars', () => {
      const opening = render(cinema(), 0.02).texts
      const title = opening.find((t) => t.text === t.text.toLocaleUpperCase('fr') && /[A-Z]{4}/.test(t.text))!
      expect(title.font).toMatch(/^300 .*Fraunces/)
      expect(title.x).toBeCloseTo(SIZE.width / 2, 0)
      expect(title.y).toBeGreaterThan(BAR)
      expect(title.y).toBeLessThan(SIZE.height - BAR)
      const texts: FilmText[] = [
        { ...FILM_TEXT, startS: 0.4, durationS: 0.4, anchor: 'bottom-left' },
        { ...FILM_TEXT, id: 'text-2', startS: 0.4, durationS: 0.4, anchor: 'top-left', text: 'Départ' },
      ]
      const drawn = render(cinema(), 0.6, { texts }).texts
      expect(drawn.find((t) => t.text === 'Col de Balme')!.y).toBeLessThan(SIZE.height - BAR)
      expect(drawn.find((t) => t.text === 'Départ')!.y).toBeGreaterThan(BAR)
    })

    it('draws a counter moved out of its slot as an ordinary widget again', () => {
      const moved = cinema({ counters: { ...TITLED.counters, anchor: 'top-left' } })
      const { texts } = render(moved, 0.5)
      expect(texts.map((t) => t.text.toLowerCase())).toContain('distance')
      expect(texts.filter(inBottomBar).filter((t) => t.text !== '·')).toEqual([])
    })
  })

  describe('Journal de bord', () => {
    const SHEET = 0.24 * SIZE.width
    const PAD = 2.6 * U
    const journal = (patch: Partial<OverlaySettings> = {}) =>
      styled('journal', { minimap: { ...withStyleLayout(TITLED, 'journal').minimap, enabled: true }, ...patch })

    it('glues a full-height cream sheet to the left edge, about a quarter of the width, under everything else', () => {
      const { rects, order } = render(journal(), 0.5)
      expect(rects[0]).toMatchObject({ x: 0, y: 0, h: SIZE.height, fill: 'rgba(244, 237, 218, 0.9)', alpha: 1 })
      expect(rects[0].w).toBeCloseTo(SHEET, 6)
      expect(order[0]).toMatch(/^rect /)
      // the sheet is drawn even when nothing else is on
      const bare = journal({ counters: off(TITLED.counters), profile: off(TITLED.profile), minimap: off(TITLED.minimap) })
      expect(render(bare, 0.5).rects[0].w).toBeCloseTo(SHEET, 6)
      expect(render({ ...journal(), enabled: false }, 0.5).rects).toEqual([])
    })

    it('stacks the title in italic serif, the counters as rows with dotted leaders, the map, then the profile with its altitude ticks', () => {
      const { texts, calls } = render(journal(), 0.5)
      const header = texts.find((t) => t.font.startsWith('italic'))!
      expect(header.font).toMatch(/Fraunces/)
      expect(header.x).toBeCloseTo(PAD, 6)
      const rows = ['Distance', 'Altitude', 'D+', 'Temps'].map((label) => texts.find((t) => t.text === label)!)
      // labels on one left edge, one row under the other, values on the right edge of the sheet
      for (const row of rows) expect(row.x).toBeCloseTo(PAD, 6)
      for (let i = 1; i < rows.length; i++) expect(rows[i].y).toBeGreaterThan(rows[i - 1].y)
      const values = rows.map((row) => texts.find((t) => t.y === row.y && t.x > row.x)!)
      expect(values[0].text).toMatch(/^\d+,\d km$/)
      for (const value of values) expect(value.x).toBeCloseTo(SHEET - PAD, 6)
      // one dotted leader per row, plus the one of the profile
      expect(calls.filter((c) => c === 'setLineDash(1)').length).toBeGreaterThanOrEqual(rows.length)
      const north = texts.find((t) => t.text === 'N')!
      const ticks = texts.filter((t) => /^[\d ]+ m$/.test(t.text) && t.y > north.y)
      expect(ticks).toHaveLength(2)
      expect(header.y).toBeLessThan(rows[0].y)
      expect(rows[rows.length - 1].y).toBeLessThan(north.y)
      expect(north.y).toBeLessThan(ticks[0].y)
      // highest altitude above the lowest, both on the left axis of the chart
      expect(ticks[0].y).toBeLessThan(ticks[1].y)
      expect(Number(ticks[0].text.replace(/\D/g, ''))).toBe(Math.round(track.profile!.maxEle))
      expect(Number(ticks[1].text.replace(/\D/g, ''))).toBe(Math.round(track.profile!.minEle))
    })

    it('puts nothing in the right half of the frame', () => {
      const settings = journal({ weather: { ...TITLED.weather, enabled: true, anchor: 'middle-left' }, credits: { ...TITLED.credits, mode: 'end' as const } })
      const { texts: all, points } = render(settings, 0.5, {}, withWeather)
      // the credit of the weather is required, and drawn on its own in the corner
      const texts = all.filter((t) => t.text !== OPEN_METEO_SHORT.toUpperCase())
      expect(texts.length).toBeGreaterThan(10)
      for (const t of texts) expect(t.x).toBeLessThanOrEqual(SHEET)
      for (const pt of points) expect(pt.x).toBeLessThanOrEqual(SHEET)
      expect(texts.map((t) => t.text)).toEqual(expect.arrayContaining(['Météo', 'Température', 'Vent']))
    })

    it('replaces the content of the sheet with the totals in the same list form for the closing card', () => {
      const { texts } = render(journal(), 0.99)
      for (const label of ['Distance', 'Dénivelé +', 'Altitude max', 'Durée', 'Vitesse max']) {
        expect(texts.find((t) => t.text === label)?.x).toBeCloseTo(PAD, 6)
      }
      // the live rows are gone, the title stays (as the closing card's name)
      expect(texts.map((t) => t.text)).not.toContain('Temps')
      expect(texts.some((t) => t.font.startsWith('italic'))).toBe(true)
      for (const t of texts) expect(t.x).toBeLessThanOrEqual(SHEET)
    })

    it('keeps the free widgets and the credits out of the sheet', () => {
      const texts: FilmText[] = [{ ...FILM_TEXT, startS: 0.4, durationS: 0.4, anchor: 'top-left' }]
      const drawn = render(journal({ credits: { ...TITLED.credits, mode: 'full' } }), 0.6, { texts, credits: ['Relief : © Mapterhorn'] }).texts
      expect(drawn.find((t) => t.text === 'Col de Balme')!.x).toBeGreaterThan(SHEET)
      const credit = drawn.find((t) => t.text.startsWith('Relief'))!
      expect(credit.x).toBeGreaterThan(SHEET)
      expect(credit.x).toBeLessThanOrEqual(SIZE.width)
    })

    it('draws a widget out of the left column as an ordinary widget', () => {
      const moved = journal({ counters: { ...TITLED.counters, anchor: 'top-right' } })
      const { texts } = render(moved, 0.5)
      expect(texts.find((t) => t.text.toLowerCase() === 'distance')!.x).toBeGreaterThan(SIZE.width / 2)
    })
  })

  describe('Tableau sportif', () => {
    const BAND_Y = 0.8 * SIZE.height
    const tableau = (patch: Partial<OverlaySettings> = {}) =>
      styled('tableau', { minimap: { ...withStyleLayout(TITLED, 'tableau').minimap, enabled: true }, ...patch })
    const inBand = (t: TextCall) => t.y > BAND_Y

    it('draws a translucent dark band across the bottom fifth of the frame, under an accent line', () => {
      const { rects } = render(tableau(), 0.5)
      expect(rects[0]).toMatchObject({ x: 0, y: BAND_Y, w: SIZE.width, h: 0.2 * SIZE.height, fill: 'rgba(12, 18, 23, 0.82)' })
      expect(rects[1]).toMatchObject({ x: 0, y: BAND_Y, w: SIZE.width, fill: '#E8501A' })
      expect(render({ ...tableau(), enabled: false }, 0.5).rects).toEqual([])
    })

    it('spreads the counters as big numbers evenly across the band, the unit in the accent and a small capital label under each', () => {
      const { texts } = render(tableau(), 0.5)
      const labels = ['DISTANCE', 'ALTITUDE', 'D+', 'TEMPS'].map((label) => texts.find((t) => t.text === label)!)
      for (const label of labels) expect(inBand(label)).toBe(true)
      for (const label of labels) expect(label.y).toBeCloseTo(labels[0].y, 6)
      // cells of the same width over the safe width, labels centred in them
      const cell = (SIZE.width - 2 * SAFE_LEFT) / labels.length
      labels.forEach((label, i) => expect(label.x).toBeCloseTo(SAFE_LEFT + (i + 0.5) * cell, 6))
      // the number above its label, in bold condensed figures, much bigger than the label
      const number = texts.find((t) => /^\d+,\d$/.test(t.text) && inBand(t))!
      expect(number.font).toMatch(/^700 .*Condensed/)
      expect(number.y).toBeLessThan(labels[0].y)
      expect(px(number)).toBeGreaterThan(3 * px(labels[0]))
      expect(number.color).toBe('#FFFFFF')
      const unit = texts.find((t) => t.text === 'km')!
      expect(unit.color).toBe('#E8501A')
      expect(unit.y).toBeCloseTo(number.y, 6)
      expect(px(unit)).toBeLessThan(px(number))
      // none in the corners of the frame: all between the first and the last cell
      for (const t of texts.filter(inBand)) {
        expect(t.x).toBeGreaterThan(SAFE_LEFT)
        expect(t.x).toBeLessThan(SIZE.width - SAFE_LEFT)
      }
    })

    it('fills the band with the profile as a faded area, over its whole width', () => {
      const { points, fills } = render(tableau({ counters: off(TITLED.counters), minimap: off(TITLED.minimap) }), 0.5)
      expect(fills).toContain('rgba(255, 255, 255, 0.14)')
      const area = points.filter((pt) => pt.op !== 'arc')
      expect(Math.min(...area.map((pt) => pt.x))).toBeCloseTo(0, 6)
      expect(Math.max(...area.map((pt) => pt.x))).toBeCloseTo(SIZE.width, 6)
      for (const pt of area) {
        expect(pt.y).toBeGreaterThanOrEqual(BAND_Y)
        expect(pt.y).toBeLessThanOrEqual(SIZE.height)
      }
    })

    it('keeps its texts readable on a light accent: ink title, thinner covered part under the counters', () => {
      const accent = '#C5E86C'
      const light = tableau({ overrides: { ...TITLED.overrides, accent } })
      expect(render(light, 0.02).texts.find((t) => /[A-Z]{4}/.test(t.text) && t.y < BAND_Y)!.color).toBe('#1C2A33')
      const { fills } = render(light, 0.5)
      expect(fills).toContain('rgba(197, 232, 108, 0.35)')
      expect(render(tableau(), 0.5).fills).toContain('#E8501A')
    })

    it('puts the title on an accent stripe at the top left, and the map in a circle at the top right', () => {
      const opening = render(tableau(), 0.02)
      const stripe = opening.rects.find((r) => r.fill === '#E8501A' && r.y < BAND_Y)!
      expect(stripe.x).toBe(0)
      expect(stripe.y).toBeCloseTo(SIZE.height * SAFE_MARGIN, 6)
      const title = opening.texts.find((t) => t.color === '#FFFFFF' && /[A-Z]{4}/.test(t.text))!
      expect(title.x).toBeGreaterThan(0)
      expect(title.x).toBeLessThan(stripe.w)
      expect(title.y).toBeGreaterThan(stripe.y)
      expect(title.y).toBeLessThan(stripe.y + stripe.h)
      const { points } = render(tableau(), 0.5)
      const [ring] = points.filter((pt) => pt.op === 'arc' && (pt.r ?? 0) > 5 * U)
      expect(ring.r).toBeCloseTo(10 * U, 6)
      expect(ring.x).toBeCloseTo(SIZE.width - SAFE_LEFT - 10 * U, 6)
      expect(ring.y).toBeCloseTo(SIZE.height * SAFE_MARGIN + 10 * U, 6)
      for (const pt of points.filter((p) => p.op !== 'arc' && p.x > SIZE.width / 2 && p.y < BAND_Y)) {
        expect(Math.hypot(pt.x - ring.x, pt.y - ring.y)).toBeLessThanOrEqual(ring.r! + 1e-6)
      }
    })

    it('fills the map circle once: no rectangle of the panel inside it', () => {
      const band = 'rgba(12, 18, 23, 0.82)'
      const count = (settings: OverlaySettings) => render(settings, 0.5).fills.filter((f) => f === band).length
      expect(count(tableau()) - count(tableau({ minimap: off(TITLED.minimap) }))).toBe(1)
    })

    it('keeps the free widgets above the band, and draws a counter out of its slot as an ordinary widget', () => {
      const texts: FilmText[] = [{ ...FILM_TEXT, startS: 0.4, durationS: 0.4, anchor: 'bottom-left' }]
      expect(render(tableau(), 0.6, { texts }).texts.find((t) => t.text === 'Col de Balme')!.y).toBeLessThan(BAND_Y)
      const { texts: moved } = render(tableau({ counters: { ...TITLED.counters, anchor: 'top-center' } }), 0.5)
      expect(moved.filter(inBand).filter((t) => t.text.toLowerCase() === 'distance')).toEqual([])
      expect(moved.map((t) => t.text.toLowerCase())).toContain('distance')
    })
  })

  it.each(['cinema', 'journal', 'tableau'] as const)('%s: every point and text of a frame stays inside it, at every moment of the film', (style) => {
    const layout = withStyleLayout(TITLED, style)
    const settings = styled(style, { minimap: { ...layout.minimap, enabled: true }, weather: { ...layout.weather, enabled: true } })
    for (const progress of [0, 0.02, 0.09, 0.5, 0.92, 1]) {
      const { texts, points } = render(settings, progress, {}, withWeather)
      for (const pt of [...texts, ...points]) expect(inFrame(pt)).toBe(true)
    }
  })
})

describe('day card of a multi-day track', () => {
  const off = { ...DEFAULT_OVERLAY, credits: { ...DEFAULT_OVERLAY.credits, mode: 'end' as const } }
  const day: DayCard = {
    figures: { n: 2, count: 3, date: '2026-07-02', startTime: Date.UTC(2026, 6, 2, 8), distanceM: 18_400, ascentM: 1250, durationS: 7 * 3600 + 30 * 60 },
    startS: 40,
    durationS: 5,
    anchor: 'center',
    size: 1,
    fields: { date: true, distance: true, ascent: true, duration: false, start: false, weather: false },
  }
  const render = (timeS: number, card: DayCard = day, settings: OverlaySettings = off) => {
    const drawn = fakeContext()
    drawOverlay(drawn.ctx, overlayFrameAt(track, 0.5), settings, SIZE, {}, { time: { timeS, openingS: 0, flightS: 100, totalS: 100 }, day: card })
    return drawn.texts.map((t) => t.text).join(' ')
  }

  it('« Jour n », the date and the chosen figures inside its window, even without the overlay', () => {
    const shown = render(42)
    expect(shown).toContain('Jour 2')
    expect(shown.toLowerCase()).toContain(formatLongDate(day.figures.startTime!))
    expect(shown).toContain('18,4')
    expect(shown).toMatch(/1\s250/)
    expect(shown).not.toMatch(/7\s*h/)
    expect(render(39)).toBe('')
    expect(render(45)).toBe('')
  })

  it('each figure only when chosen: duration, start time, weather, date', () => {
    const all = { ...day.fields, duration: true, start: true }
    const shown = render(42, { ...day, fields: all })
    expect(shown).toMatch(/7\s*h\s*30/)
    expect(shown).toMatch(/départ/i)
    expect(render(42, { ...day, fields: { ...all, distance: false, ascent: false, date: false } })).not.toContain('18,4')
    expect(render(42, { ...day, fields: { ...day.fields, date: false } }).toLowerCase()).not.toContain(formatLongDate(day.figures.startTime!))
    const weather = {
      minTemperatureC: 8,
      maxTemperatureC: 17,
      precipitationMm: 0,
      snowfallCm: 0,
      maxWindKmh: 25,
      maxGustsKmh: 40,
      dominant: { label: 'Ciel dégagé', icon: 'clear' as const },
    }
    expect(render(42, { ...day, figures: { ...day.figures, weather }, fields: { ...day.fields, weather: true } })).toMatch(/ciel dégagé/i)
    expect(render(42, { ...day, figures: { ...day.figures, weather } })).not.toMatch(/ciel dégagé/i)
  })

  it('the film can word the title: {n}, {count} and {date}', () => {
    expect(render(42, { ...day, title: 'Étape {n}/{count}' })).toContain('Étape 2/3')
  })

  it("its own colours, fonts and text backing over the overlay's, the overlay unchanged", () => {
    const colours = (card: DayCard, settings = off) => {
      const drawn = fakeContext()
      drawOverlay(drawn.ctx, overlayFrameAt(track, 0.5), settings, SIZE, {}, { time: { timeS: 42, openingS: 0, flightS: 100, totalS: 100 }, day: card })
      return drawn
    }
    const plain = colours(day)
    const own = colours({ ...day, overrides: { text: '#123456', titleFont: 'mono' } })
    expect(plain.texts.some((t) => t.color === '#123456')).toBe(false)
    expect(own.texts.some((t) => t.color === '#123456')).toBe(true)
    expect(own.texts.some((t) => t.font.includes('monospace'))).toBe(true)
    // a style without panel: the glass frame by default (its fill), the text's shadow alone when chosen
    const editorial = { ...off, style: 'editorial' as const }
    expect(colours(day, editorial).fills.length).toBeGreaterThan(0)
    expect(colours({ ...day, overrides: { textBacking: 'shadow' } }, editorial).fills).toEqual([])
  })
})

describe('cards placed on the timeline', () => {
  // 6 s opening, 60 s flight, 5 s closing
  const at = (timeS: number) => ({ timeS, openingS: 6, flightS: 60, totalS: 71 })

  it('a closing card that reached the end of the film follows it when the film is shorter or longer', () => {
    const card = { start: 0.9, window: { startS: 61, endS: 71, toEnd: true } }
    // the same card in a 50 s film: still shown on the last frame, and not before its length
    const short = (timeS: number) => ({ timeS, openingS: 6, flightS: 39, totalS: 50 })
    expect(endCardOpacityOf(short(49.9), card)).toBeGreaterThan(0.9)
    expect(endCardOpacityOf(short(38), card)).toBe(0)
    // and in a 90 s film it is not cut at the old end
    const long = (timeS: number) => ({ timeS, openingS: 6, flightS: 79, totalS: 90 })
    expect(endCardOpacityOf(long(89.9), card)).toBeGreaterThan(0.9)
    expect(endCardOpacityOf(long(75), card)).toBe(0)
    // a window that only went past the end slides back instead of vanishing
    expect(endCardOpacityOf(short(49), { start: 0.9, window: { startS: 61, endS: 71 } })).toBeGreaterThan(0)
  })

  it('without a window: as before, from the first frame to a fraction of the flight, and from one to the last frame', () => {
    expect(titleCardOpacityOf(at(3), { end: 0.1 })).toBe(titleCardOpacity(at(3), 0.1))
    expect(titleCardOpacityOf(at(20), { end: 0.1 })).toBe(0)
    expect(endCardOpacityOf(at(70), { start: 0.9 })).toBe(endCardOpacity(at(70), 0.9))
  })

  it('opening card: fades in and out inside its window, nothing outside', () => {
    const card = { end: 0.1, window: { startS: 10, endS: 20 } }
    expect(titleCardOpacityOf(at(9.9), card)).toBe(0)
    expect(titleCardOpacityOf(at(10), card)).toBe(0)
    expect(titleCardOpacityOf(at(15), card)).toBe(1)
    expect(titleCardOpacityOf(at(10.3), card)).toBeGreaterThan(0)
    expect(titleCardOpacityOf(at(10.3), card)).toBeLessThan(1)
    expect(titleCardOpacityOf(at(19.7), card)).toBeLessThan(1)
    expect(titleCardOpacityOf(at(20), card)).toBe(0)
  })

  it('the live widgets wait behind a card that opens the film: covered from the first frame, not only once it has faded in', () => {
    expect(titleCardOpacityOf(at(0), { end: 0.1 })).toBe(0)
    expect(titleCoverOf(at(0), { end: 0.1 }, 'fondu')).toBe(1)
    expect(titleCoverOf(at(0.2), { end: 0.1, window: { startS: 2, endS: 12 } }, 'fondu')).toBe(1)
    expect(titleCoverOf(at(8), { end: 0.1 }, 'fondu')).toBe(titleCardOpacityOf(at(8), { end: 0.1 }))
    expect(titleCoverOf(at(20), { end: 0.1 }, 'fondu')).toBe(0)
    // a card placed later in the film leaves the widgets on before it
    expect(titleCoverOf(at(9.9), { end: 0.1, window: { startS: 10, endS: 20 } }, 'fondu')).toBe(0)
  })

  it('closing card: from its start to the end of its window; to the last frame it stays whole', () => {
    expect(endCardOpacityOf(at(50), { start: 0.9, window: { startS: 52, endS: 62 } })).toBe(0)
    expect(endCardOpacityOf(at(57), { start: 0.9, window: { startS: 52, endS: 62 } })).toBe(1)
    expect(endCardOpacityOf(at(61.8), { start: 0.9, window: { startS: 52, endS: 62 } })).toBeLessThan(1)
    expect(endCardOpacityOf(at(62), { start: 0.9, window: { startS: 52, endS: 62 } })).toBe(0)
    expect(endCardOpacityOf(at(71), { start: 0.9, window: { startS: 52, endS: 71 } })).toBe(1)
  })

  it('the rolling credits roll inside the window of the card', () => {
    const time = (timeS: number) => at(timeS)
    expect(creditsRollProgress(time(52), 0.9, { startS: 52, endS: 62 })).toBe(0)
    expect(creditsRollProgress(time(62), 0.9, { startS: 52, endS: 62 })).toBe(1)
    const half = creditsRollProgress(time(58), 0.9, { startS: 52, endS: 62 })
    expect(half).toBeGreaterThan(0)
    expect(half).toBeLessThan(1)
  })
})

describe('drawValueTag (the figure above the marker)', () => {
  const SIZE_TAG = { width: 512, height: 128 }
  const styles = Object.keys(OVERLAY_THEMES) as OverlayStyleId[]
  const panelStyle = styles.find((id) => OVERLAY_THEMES[id].panel)!

  it('draws the figure and its unit with no panel, once for each of its two shadows', () => {
    const { ctx, texts, fills } = fakeContext()
    drawValueTag(ctx, SIZE_TAG, { style: panelStyle, overrides: undefined }, { value: '142', unit: 'bpm' })
    expect(texts.map((t) => t.text)).toEqual(['142', 'bpm', '142', 'bpm'])
    expect(fills).toHaveLength(0)
  })

  it('reads on any ground: a style with a dark text gets a white figure', () => {
    for (const style of styles) {
      const { ctx, texts } = fakeContext()
      drawValueTag(ctx, SIZE_TAG, { style, overrides: undefined }, { value: '142', unit: '' })
      expect(texts[0].color).toMatch(/^#[0-9a-f]{6}$/i)
    }
  })

  it('follows the colour chosen for the overlay, and draws no unit for a figure without one', () => {
    const { ctx, texts } = fakeContext()
    drawValueTag(ctx, SIZE_TAG, { style: panelStyle, overrides: { text: '#ff0000' } }, { value: '1:05:09', unit: '' })
    expect(texts.map((t) => t.text)).toEqual(['1:05:09', '1:05:09'])
    expect(texts[0].color).toBe('#ff0000')
  })

  it('keeps the figure inside the canvas', () => {
    const { ctx, texts } = fakeContext()
    drawValueTag(ctx, SIZE_TAG, { style: styles[0], overrides: undefined }, { value: '12 345 678 901 234', unit: 'km/h' })
    expect(texts[0].x).toBeGreaterThanOrEqual(0)
  })
})
