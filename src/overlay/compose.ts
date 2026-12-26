/**
 * One frame of the overlay: `drawOverlay` picks the widgets of the settings (`draw.ts`), the structure of the style
 * (`structures.ts`) and lays them out. In its own file because `structures.ts` imports `draw.ts`: in `draw.ts` it would
 * make the two import each other.
 */
import { clipTimeS } from '../film/model'
import type { FilmText, TransitionDip } from '../film/model'
import { profileBoxIn, profileSettled } from '../flyover/profileEnding'
import { getLanguage } from '../i18n'
import { phoneInterfaceFor } from '../ui/safeZoneLayout'
import { openMeteoAttribution } from '../weather/openMeteo'
import { OPEN_METEO_SHORT, recordedAtProgress } from './data'
import type { OverlayFrame } from './data'
import type { CreditsPosition, LaidOutWidget, LogoSettings, OverlaySettings, PlacedWidget, StyledWidget } from './settings'
import { EDGE_MARGIN, SAFE_MARGIN, inStyleSlot, placedSettings, widgetOverrides, withProfileEnding, withoutTitleCard } from './settings'
import { resolveOverlayTheme } from './themes'
import {
  VERTICAL_CREDITS_RATIO,
  cardFigures,
  cardHasGraphics,
  coverOf,
  countersWidget,
  creditLines,
  creditsRollProgress,
  dayWidget,
  drawCornerCredits,
  drawCredits,
  drawCreditsRoll,
  drawEndProfile,
  drawEndSources,
  drawFullPhoto,
  drawShortCredits,
  endCardMotion,
  endSourcesOpacity,
  liveBesideEnding,
  endWidget,
  filmTextMaxWidths,
  filmTextMotion,
  filmTextOpacity,
  filmTextWidget,
  fitWidgets,
  layoutWidgets,
  leaderboardWidget,
  minimapWidget,
  photoCardWidget,
  profileWidget,
  progressTime,
  stackedWidget,
  stageWidget,
  textWidget,
  titleCardMotion,
  titleCoverOf,
  titleWidget,
  trackLegendWidget,
  weatherWidget,
  withMotion,
  HIDDEN,
  SHOWN,
} from './draw'
import type { Fit, OverlayAssets, OverlayContext2D, OverlayExtras, OverlayImage, OverlaySize, Painter, TextMotion, Widget } from './draw'
import { styleArea, styleStructure } from './structures'
import type { Rect, Structure } from './structures'

/** `widget` in its place, as far as its entrance or its exit has it. */
function drawWidget(p: Painter, widget: Widget, { x, y, scale }: Fit): void {
  const box = { x, y, w: widget.width * scale, h: widget.height * scale }
  withMotion(p, { offsetY: 0, reveal: 1, ...widget.motion, opacity: widget.opacity }, box, () => {
    if (scale < 1) {
      p.ctx.translate(x, y)
      p.ctx.scale(scale, scale)
      widget.draw(0, 0)
    } else widget.draw(x, y)
  })
}

/** Full-frame layer of a dip to black or white. */
function drawDip({ ctx, size }: Painter, dip: TransitionDip): void {
  ctx.save()
  ctx.globalAlpha = dip.alpha
  ctx.fillStyle = dip.color
  ctx.fillRect(0, 0, size.width, size.height)
  ctx.restore()
}

function logoWidget(p: Painter, settings: LogoSettings, logo: OverlayImage | null | undefined): Widget | null {
  if (!logo || !settings.image || logo.width <= 0 || logo.height <= 0) return null
  const { u, ctx } = p
  const s = settings.size
  let h = 9 * u * s
  let w = (h * logo.width) / logo.height
  const maxW = 28 * u * s
  if (w > maxW) {
    h *= maxW / w
    w = maxW
  }
  return {
    anchor: settings.anchor,
    width: w,
    height: h,
    opacity: settings.opacity,
    draw(x, y) {
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(logo.image, x, y, w, h)
    },
  }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * `area` kept clear of the interface the vertical feeds draw over a frame of this size (`phoneInterfaceFor`): the bars
 * across the top and the bottom narrow it (`top` and `bottom` tell how much of the frame they cover), the buttons on the
 * side are boxes to `avoid`. Any other format: `area` as it is.
 */
function clearOfInterface(area: Rect, size: OverlaySize): { area: Rect; avoid: Rect[]; top: number; bottom: number; vertical: boolean } {
  const zones = phoneInterfaceFor(size.width, size.height)
  const avoid: Rect[] = []
  let top = 0
  let bottom = 0
  for (const { box } of zones) {
    const zone = { x: box.left * size.width, y: box.top * size.height, w: box.width * size.width, h: box.height * size.height }
    if (zone.w < 0.99 * size.width) avoid.push(zone)
    else if (zone.y === 0) top = zone.h
    else bottom = size.height - zone.y
  }
  const y = Math.max(area.y, top)
  return {
    area: zones.length > 0 ? { ...area, y, h: Math.min(area.y + area.h, size.height - bottom) - y } : area,
    avoid,
    top,
    bottom,
    vertical: zones.length > 0,
  }
}

/** Room (u) under the profile that ends the film: its labels, then the sources, longer in a narrow frame. */
const PROFILE_LABELS_U = 4.8
const PROFILE_SOURCES_U = { wide: 10.5, tall: 14 }
/** Room (u) between the top of the profile and the figures over it: about the height of a figure. */
const END_CARD_GAP_U = 6.5
/** `Widget.hit` of the title and figures over that profile. */
const END_OVER_PROFILE = 'end-profile'

/**
 * Box of the profile that ends the film in a frame of `size`: at the bottom of what the style and, in the vertical
 * formats, the interface of the feeds leave free. The scene brings the line of the track to it (`ProfileLine`), the overlay
 * draws the rest around it.
 */
export function closingProfileBox(settings: OverlaySettings, size: OverlaySize, margins = true): Rect {
  const share = margins ? SAFE_MARGIN : EDGE_MARGIN
  const whole = { x: size.width * share, y: size.height * share, w: size.width * (1 - 2 * share), h: size.height * (1 - 2 * share) }
  const free = (settings.enabled && styleArea(settings.style, size, share)) || whole
  const { area, avoid } = margins ? clearOfInterface(free, size) : { area: free, avoid: [] }
  // the buttons on the side: as much left free on the other one, the profile stays in the middle
  const side = Math.max(0, ...avoid.map((zone) => area.x + area.w - zone.x))
  const u = Math.min(size.width, size.height) / 100
  const below = (PROFILE_LABELS_U + (size.height >= size.width ? PROFILE_SOURCES_U.tall : PROFILE_SOURCES_U.wide)) * u
  return profileBoxIn({ ...area, x: area.x + side, w: area.w - 2 * side }, size, below)
}

/** Layout passes kept by settings, then track, then what they were made for (frame size, area, widgets shown): see `adaptedLayout`. */
const layoutPasses = new WeakMap<object, WeakMap<object, Map<string, Map<string, Fit>>>>()

/**
 * Where the widgets of the settings (those `Widget.id` names) sit in a frame of this size, nothing overlapping or cut
 * (`fitWidgets`). The pass works on every widget the film shows at some time, `every` builds them all at full opacity,
 * not on those on screen (`shown`): a widget fading in or out never makes another move. The opening and the closing
 * card never share the screen with the live widgets, so they only keep clear of what stays (text, logos). Done once per
 * frame size, area and set of widgets on screen (a widget changing size starts it again), not at every frame.
 */
function adaptedLayout(
  settings: OverlaySettings,
  track: object,
  shown: readonly Widget[],
  every: () => Widget[],
  size: OverlaySize,
  gap: number,
  area: Rect,
  avoid: readonly Rect[],
): ReadonlyMap<string, Fit> {
  const adapted = shown.filter((w) => w.id)
  if (adapted.length === 0) return new Map()
  const key = [
    size.width,
    size.height,
    getLanguage(),
    JSON.stringify([area, avoid]),
    ...adapted.map((w) => `${w.id}:${Math.round(w.width * 10)}x${Math.round(w.height * 10)}`),
  ].join('|')
  let byTrack = layoutPasses.get(settings)
  if (!byTrack) layoutPasses.set(settings, (byTrack = new WeakMap()))
  let passes = byTrack.get(track)
  if (!passes) byTrack.set(track, (passes = new Map()))
  let fits = passes.get(key)
  if (!fits) {
    const byId = new Map(every().map((w) => [w.id, w]))
    for (const w of adapted) byId.set(w.id, w)
    const widgets = [...byId.values()]
    const isCard = (w: Widget) => w.id === 'title' || w.id === 'end'
    const live = widgets.filter((w) => !isCard(w))
    fits = new Map<string, Fit>()
    const liveFits = fitWidgets(live, size, gap, area, avoid)
    live.forEach((w, i) => fits!.set(w.id!, liveFits[i]))
    // the text and the logos are drawn over the cards
    const stays = live.flatMap((w, i) =>
      w.id === 'text' || w.id!.startsWith('logo')
        ? [{ x: liveFits[i].x, y: liveFits[i].y, w: w.width * liveFits[i].scale, h: w.height * liveFits[i].scale }]
        : [],
    )
    for (const card of widgets.filter(isCard)) fits.set(card.id!, fitWidgets([card], size, gap, area, [...avoid, ...stays])[0])
    if (passes.size >= 16) passes.clear()
    passes.set(key, fits)
  }
  return fits
}

/** A widget of the settings as drawn: which one (`Widget.id`) and its box in the frame, the scale of the layout pass applied. */
export interface DrawnWidget extends Rect {
  /** `Widget.id`, or `Widget.hit` for the items of the timeline */
  id: string
  /** the area `layoutWidgets` placed the widgets in (the safe area, or what the style's structure leaves of it): offsets are measured from it */
  area: Rect
}

/**
 * Draw the overlay of one frame. The context's current transform maps `size` (user units) onto the canvas;
 * the caller clears the canvas first (the overlay only adds). Synchronous and deterministic: the same
 * arguments always give the same image. The source credits, the photos of the timeline, the legend of the track
 * colouring and the dip of a shot transition are drawn even while the rest of the overlay is off. The dip covers everything but the credits: it is a
 * transition of the whole picture (widgets left over a black frame would float), short, and the credits the
 * licences require stay legible on top. Returns the boxes of the widgets of the settings it drew.
 */
export function drawOverlay(
  ctx: OverlayContext2D,
  frame: OverlayFrame,
  chosen: OverlaySettings,
  size: OverlaySize,
  assets: OverlayAssets = {},
  extras: OverlayExtras = {},
): DrawnWidget[] {
  if (size.width <= 0 || size.height <= 0) return []
  const time = extras.time ?? progressTime(frame.progress)
  const { profileEnding, besideOpening } = time
  const given = besideOpening === undefined ? chosen : withoutTitleCard(chosen)
  const settings = profileEnding ? withProfileEnding(given) : given
  const mode = settings.credits.mode
  const credits = mode === 'full' ? [...(extras.credits ?? [])] : [...(mode === 'short' ? (extras.shortCredits ?? []) : (extras.permanentCredits ?? []))]
  // photos and clips inside their window whose picture or frame is loaded (a clip following the flight: its frame
  // recorded under the marker)
  const recordedMs = extras.media?.some((m) => m.sync?.follow) ? recordedAtProgress(frame.track.path, frame.progress) : undefined
  const photos = (extras.media ?? []).flatMap((item) => {
    const opacity = filmTextOpacity(item, time.timeS)
    const visible = opacity > 0.001
    const image = !visible ? undefined : item.kind === 'video' ? assets.video?.(item, clipTimeS(item, time.timeS, recordedMs)) : assets.photo?.(item.src)
    return image ? [{ item, opacity, image }] : []
  })
  const dip = extras.dip && extras.dip.alpha > 0.001 ? extras.dip : null
  // the first stage's card gives way to the title card of the film
  const stage = extras.stage && !(extras.stage.index === 0 && settings.title.enabled) ? extras.stage : null
  const animation = settings.textAnimation
  const stageMotion = stage ? filmTextMotion(stage, time.timeS, animation) : HIDDEN
  const day = extras.day ?? null
  const dayMotion = day ? filmTextMotion(day, time.timeS, animation) : HIDDEN
  const legend = extras.trackLegend ?? null
  const weatherO = extras.weatherOpacity ?? 1
  // the titles and the texts of the timeline are drawn with the overlay off too
  const titles = settings.title.enabled || settings.end.enabled || (extras.texts?.length ?? 0) > 0
  // the full credits close the film, whatever the mode: on the closing card (its roll when it has one), else along the bottom edge
  const sources = extras.credits ?? []
  // with a roll on the closing card they close it (`drawCreditsRoll`), else they fade in along the bottom edge over the last seconds
  const rollsSources = settings.end.enabled && creditLines(settings.end.credits).length > 0
  const endSources = sources.length > 0 && !rollsSources ? endSourcesOpacity(time) : 0
  if (
    !settings.enabled &&
    !titles &&
    credits.length === 0 &&
    endSources <= 0.001 &&
    photos.length === 0 &&
    !dip &&
    stageMotion.opacity <= 0.001 &&
    dayMotion.opacity <= 0.001 &&
    !legend
  )
    return []
  const transform = typeof ctx.getTransform === 'function' ? ctx.getTransform() : null
  const p: Painter = {
    ctx,
    theme: resolveOverlayTheme(settings.style, settings.overrides),
    u: Math.min(size.width, size.height) / 100,
    px: transform ? Math.hypot(transform.a, transform.b) || 1 : 1,
    size,
    margin: extras.margins === false ? EDGE_MARGIN : SAFE_MARGIN,
    frost: extras.frost,
    uncovered: { right: Infinity },
  }

  ctx.save()
  // full-screen photos under everything else
  let cover = 0
  for (const { item, opacity, image } of photos) {
    if (item.layout !== 'plein-ecran') continue
    drawFullPhoto(p, item, image, opacity, time.timeS)
    cover = Math.max(cover, opacity)
  }

  const widgets: Widget[] = []
  const add = (w: Widget | null) => {
    if (w && w.opacity > 0.001) widgets.push(w)
  }
  /** `hit`: set for the texts of the timeline, not for the caption of a full-screen photo */
  const texts: { item: FilmText; motion: TextMotion; hit?: string }[] = []
  let roll = null as (() => void) | null
  // how much of the full credits the film shows now (the roll's or the bottom block's): the corner credits give way to them
  let sourcesCover = endSources
  let weatherShown = false
  let structure: Structure | null = null
  // the opening title and the closing card, overlay on or off (their own switches)
  const titleMotion = settings.title.enabled ? titleCardMotion(time, settings.title, animation) : HIDDEN
  const endMotion = settings.end.enabled ? endCardMotion(time, settings.end, animation) : HIDDEN
  const rolling = creditLines(settings.end.credits).length > 0
  // a widget in a slot of the style's structure is drawn by the structure, the others as ordinary widgets; the structure
  // holds the live widgets, so with the overlay off the cards are ordinary ones
  // a card with more than a style's structure shows is drawn as a card: credits, graphics, the opening's figures or line
  const ownCard = (key: LaidOutWidget) =>
    key === 'end'
      ? rolling || cardHasGraphics(settings.end)
      : key === 'title' && (cardHasGraphics(settings.title) || cardFigures('title', settings.title).length > 0 || Boolean(settings.title.line?.trim()))
  const slot = (key: LaidOutWidget) => settings.enabled && inStyleSlot(settings, key) && !ownCard(key)
  // live widgets give way to the full-screen photos, the stage cards and the cards (an opening card that is part of the
  // structure, a header or a stripe, leaves them as they are)
  let live =
    1 - Math.max(slot('title') || !settings.title.enabled ? 0 : titleCoverOf(time, settings.title, animation), coverOf(endMotion), cover, coverOf(stageMotion))
  // ... to the line that becomes the profile, and to the title or the map the film starts with
  live = Math.min(live, liveBesideEnding(time), time.besideOpening ?? 1)
  // a widget with its own colours or fonts draws with its own theme
  const of = (key: StyledWidget): Painter =>
    settings[key].overrides ? { ...p, theme: resolveOverlayTheme(settings.style, widgetOverrides(settings, key)) } : p
  // a widget at a free position: its share of the safe area, in pixels of this frame; `id` tells the layout pass which one it is
  const safe = { w: size.width * (1 - 2 * p.margin), h: size.height * (1 - 2 * p.margin) }
  const placed = (key: PlacedWidget, w: Widget | null, index = 0): Widget | null => {
    const free = placedSettings(settings, key, index).free
    return w && { ...w, id: key === 'logo' ? `logo${index}` : key, ...(free && { offset: { x: free.x * safe.w, y: free.y * safe.h } }) }
  }
  if (settings.enabled)
    structure = styleStructure({
      p,
      of,
      frame,
      settings,
      slot,
      live,
      weatherOpacity: weatherO,
      titleMotion,
      endCover: coverOf(endMotion),
      markerColor: extras.markerColor,
    })
  // the widgets of the settings, given to `put`: the cards as far as these motions have them, the live widgets at this opacity
  const collect = (put: (w: Widget | null) => void, title: TextMotion, end: TextMotion, liveO: number, onRoll?: (card: Widget, credits: string[]) => void) => {
    if (title.opacity > 0 && !slot('title')) put(placed('title', { ...titleWidget(of('title'), frame, settings, title.opacity, assets), motion: title }))
    if (end.opacity > 0 && !slot('end')) {
      const card = endWidget(of('end'), frame, settings, end.opacity, assets)
      const credits = creditLines(settings.end.credits)
      // with credits, the card heads a roll drawn over the other widgets instead of being laid out with them
      // over the profile the card has no place of its own: neither laid out with the others nor dragged
      if (profileEnding) put({ ...card, motion: end, hit: END_OVER_PROFILE })
      else if (credits.length === 0) put(placed('end', { ...card, motion: end }))
      else onRoll?.(card, credits)
    }
    if (settings.enabled) {
      if (settings.counters.enabled && liveO > 0 && !slot('counters')) put(placed('counters', countersWidget(of('counters'), frame, settings, liveO)))
      if (settings.profile.enabled && liveO > 0 && !slot('profile'))
        put(placed('profile', profileWidget(of('profile'), frame, settings, liveO, extras.markerColor)))
      if (settings.weather.enabled && liveO * weatherO > 0 && !slot('weather'))
        put(placed('weather', weatherWidget(of('weather'), frame, settings, liveO * weatherO)))
      if (settings.minimap.enabled && liveO > 0 && !slot('minimap'))
        put(placed('minimap', minimapWidget(of('minimap'), frame, settings, liveO, extras.markerColor)))
      if (settings.leaderboard.enabled && liveO > 0) put(placed('leaderboard', leaderboardWidget(of('leaderboard'), extras.leaderboard ?? [], settings, liveO)))
      if (settings.text.enabled) put(placed('text', textWidget(of('text'), settings)))
      settings.logos.forEach((logo, i) => {
        if (logo.enabled) put(placed('logo', logoWidget(p, logo, assets.logos?.[i]), i))
      })
    }
  }
  collect(add, titleMotion, endMotion, live, (card, lines) => {
    roll = () => {
      const progress = creditsRollProgress(time, settings.end.start, settings.end.window)
      // the card and the lines under it come and go as one, across the frame
      withMotion(p, endMotion, { x: 0, y: 0, w: size.width, h: size.height }, () => {
        sourcesCover = drawCreditsRoll(of('end'), card, lines, settings.end.size, progress, sources)
      })
    }
  })
  weatherShown =
    widgets.some((w) => w.id === 'weather') || (slot('weather') && settings.weather.enabled && frame.weather !== undefined && live * weatherO > 0.001)
  // texts of the timeline inside their window, overlay on or off
  for (const item of extras.texts ?? []) {
    const motion = filmTextMotion(item, time.timeS, animation)
    if (motion.opacity > 0.001) texts.push({ item, motion, hit: `text:${item.id}` })
  }
  // the legend of the track colouring follows the colouring, overlay on or off
  if (live > 0) {
    const legends = [legend, extras.ribbonLegend].flatMap((l) => (l ? [trackLegendWidget(p, l, live)] : []))
    // at a free position the two legends move together, one above the other
    const free = legend?.free ?? extras.ribbonLegend?.free
    if (free && legends.length > 0) add({ ...stackedWidget(legends, 2 * p.u), hit: 'legend', offset: { x: free.x * safe.w, y: free.y * safe.h } })
    else legends.forEach((w, i) => add(i === 0 ? { ...w, hit: 'legend' } : w))
  }
  // photo cards after the widgets of their anchor; the caption of a full-screen photo is drawn like a text
  for (const { item, opacity, image } of photos) {
    const caption = item.caption?.trim()
    if (item.layout === 'carte') {
      const card = photoCardWidget(p, item, image, opacity)
      add(card && { ...card, hit: `media:${item.id}`, ...(item.free && { offset: { x: item.free.x * safe.w, y: item.free.y * safe.h } }) })
    } else if (caption) texts.push({ item: { ...item, text: caption, free: undefined }, motion: { ...SHOWN, opacity } })
  }
  // texts after the widgets of their anchor
  // a text at a free position leaves its anchor's stack: it neither narrows the others nor is narrowed by them
  const textWidth = structure ? structure.area.w : size.width * (1 - 2 * p.margin)
  const stacked = texts.filter(({ item }) => !item.free)
  const maxWidths = filmTextMaxWidths(
    stacked.map(({ item }) => item.anchor),
    textWidth,
    2 * p.u,
  )
  texts.forEach(({ item, motion, hit }) => {
    const { free } = item
    const widget = filmTextWidget(p, item, motion.opacity, free ? textWidth : maxWidths[stacked.findIndex((s) => s.item === item)])
    add(widget && { ...widget, motion, hit, ...(free && { offset: { x: free.x * safe.w, y: free.y * safe.h } }) })
  })

  // inside the safe area (what the style's structure leaves of it), and in the vertical formats clear of the platforms' interface
  const area = structure?.area ?? { x: size.width * p.margin, y: size.height * p.margin, w: safe.w, h: safe.h }
  const clear = extras.margins === false ? { area, avoid: [], top: 0, bottom: 0, vertical: false } : clearOfInterface(area, size)
  const positions = layoutWidgets(widgets, size, 2 * p.u, area)
  // the widgets of the settings no longer in their stack's place but where the layout pass puts them for this frame
  const fits = adaptedLayout(
    settings,
    frame.track,
    widgets,
    () => {
      const every: Widget[] = []
      collect((w) => w?.id && every.push(w), settings.title.enabled ? SHOWN : HIDDEN, settings.end.enabled ? SHOWN : HIDDEN, 1)
      return every
    },
    size,
    2 * p.u,
    clear.area,
    [...clear.avoid, ...(structure?.obstacles ?? [])],
  )
  const profileBox = profileEnding ? closingProfileBox(settings, size, extras.margins) : undefined
  const boxes = widgets.map((w, i): Fit => {
    if (w.hit === END_OVER_PROFILE && profileBox) {
      const above = { x: profileBox.x + 2 * p.u, y: clear.area.y, w: profileBox.w - 4 * p.u, h: profileBox.y - END_CARD_GAP_U * p.u - clear.area.y }
      // the free text and the logos stay to the end
      const stays = [...fits].flatMap(([id, at]) => {
        const kept = id === 'text' || id.startsWith('logo') ? widgets.find((other) => other.id === id) : undefined
        return kept ? [{ x: at.x, y: at.y, w: kept.width * at.scale, h: kept.height * at.scale }] : []
      })
      return fitWidgets([w], size, 2 * p.u, above, [...clear.avoid, ...stays])[0]
    }
    return (w.id ? fits.get(w.id) : undefined) ?? { ...positions[i], scale: 1 }
  })
  if (profileEnding && profileBox && extras.endProfile)
    drawEndProfile(p, extras.endProfile, frame.track.stats, profileBox, profileSettled(profileEnding, time.timeS))
  // the structure of the style (bars, sheet, band and what sits in them) under the other widgets
  structure?.draw()
  widgets.forEach((widget, i) => drawWidget(p, widget, boxes[i]))
  roll?.()
  if (dip) drawDip(p, dip)
  // the card of a stage over the dip, which it lives in: laid out on its own
  if (stage && stageMotion.opacity > 0.001) {
    const card = stageWidget(
      p,
      stage,
      stageMotion.opacity,
      filmTextMaxWidths([stage.anchor], structure ? structure.area.w : size.width * (1 - 2 * p.margin), 2 * p.u)[0],
    )
    if (card && card.opacity > 0.001) {
      const [at] = layoutWidgets([card], size, 2 * p.u, area)
      drawWidget(p, { ...card, motion: stageMotion }, { ...at, scale: 1 })
    }
  }
  // the card of a day, laid out on its own like a stage's (its box goes to the preview with the widgets')
  const dayBoxes: DrawnWidget[] = []
  if (day && dayMotion.opacity > 0.001) {
    const widget = dayWidget(
      day.overrides ? { ...p, theme: resolveOverlayTheme(settings.style, { ...settings.overrides, ...day.overrides }) } : p,
      day,
      dayMotion.opacity,
    )
    const card = day.free ? { ...widget, offset: { x: day.free.x * safe.w, y: day.free.y * safe.h } } : widget
    const [at] = layoutWidgets([card], size, 2 * p.u, area)
    drawWidget(p, { ...card, motion: dayMotion }, { ...at, scale: 1 })
    dayBoxes.push({ id: 'day', area, x: at.x, y: at.y, w: card.width, h: card.height })
  }
  if (weatherShown || (endMotion.opacity > 0 && settings.end.showWeather && frame.track.stats.weather)) {
    // required by the Open-Meteo licence: with the other credits (in every mode, even « à la fin seulement »)
    const meteo = mode === 'full' ? openMeteoAttribution() : OPEN_METEO_SHORT
    if (!credits.includes(meteo)) credits.push(meteo)
  }
  // the corner credits give way to the full form at the end of the film
  if (credits.length > 0 && sourcesCover < 0.999) {
    ctx.save()
    ctx.globalAlpha = 1 - sourcesCover
    // in the vertical formats they leave the corner the interface covers: the side edge, the top edge of a frame with no top bar
    const tall = size.height >= VERTICAL_CREDITS_RATIO * size.width
    const at = settings.credits.position
    const position = !clear.vertical ? at : ((tall ? at.replace('right', 'left') : at.replace('bottom', 'top')) as CreditsPosition)
    const along = clear.vertical ? { x: clear.area.x, y: clear.top, w: clear.area.w, h: size.height - clear.top - clear.bottom } : structure?.area
    drawCornerCredits(p, position, along, (q, corner, area) =>
      mode === 'full' ? drawCredits(q, credits, corner, area) : drawShortCredits(q, credits, corner, area),
    )
    ctx.restore()
  }
  if (endSources > 0.001) {
    const obstacles = [
      ...widgets.map((w, i) => ({ x: boxes[i].x, y: boxes[i].y, w: w.width * boxes[i].scale, h: w.height * boxes[i].scale })),
      ...(structure?.obstacles ?? []),
      // with its labels
      ...(profileBox ? [{ ...profileBox, h: profileBox.h + PROFILE_LABELS_U * p.u }] : []),
    ]
    // under the profile they are on the dimmed relief in every style, where the dark ink of the light ones would not show
    const ink = profileEnding ? { ...p, theme: { ...p.theme, text: '#FFFFFF', textShadow: undefined } } : p
    drawEndSources(ink, sources, endSources, clear.vertical ? clear.area : structure?.area, obstacles)
  }
  ctx.restore()
  return widgets
    .flatMap((w, i) =>
      w.hit !== END_OVER_PROFILE && (w.id || w.hit)
        ? [{ id: (w.id || w.hit)!, area, x: boxes[i].x, y: boxes[i].y, w: w.width * boxes[i].scale, h: w.height * boxes[i].scale }]
        : [],
    )
    .concat(dayBoxes)
}
