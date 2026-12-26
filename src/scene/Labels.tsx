/**
 * Labels — names anchored on the draped relief, drawn inside WebGL so a canvas capture (video export) includes them:
 * GPX waypoints, points of interest (`film.pois`), the sources registered in `labelSources.ts` and the distant summits of the 'sommet'
 * stops, asked for here (`syncSkylines`) and shown during their stop alone.
 * The start and the finish of every track always have a flag pin.
 * A thin line, drawn in the texture of the label, joins it to its point on the ground.
 *
 * Each label is a Sprite (sizeAttenuation off: constant screen size). Sprites skip the depth test; instead, every frame,
 * a label is hidden when its line of sight passes under the relief and fades out when it is far away, and colliding labels are
 * dropped by priority; a record of the outing shows once the marker reaches it. Opacity is a pure function of the view, the progress, the film time and the overlay settings
 * (no temporal smoothing) so any frame renders the same in isolation.
 *
 * Anchors are draped like the track and re-draped (debounced) when the terrain engine reports new tiles.
 * Must be rendered inside TerrainLayer.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { AlwaysDepth, CanvasTexture, Group, type Camera, LinearFilter, SRGBColorSpace, Sprite, SpriteMaterial, Vector3 } from 'three'
import type { LocalFrame, TerrainEngine } from '../core/types'
import { LOOP_CLOSING_S, LOOP_S } from '../export/dayLoop'
import { exportLoopTime, exportRenderScale, isExportBusy, registerDrapeFlush, drapesHeld, useExportStore } from '../export/store'
import { useMediaStore } from '../film/media'
import { paramAt } from '../film/paramKeys'
import { markerAt, SUMMIT_EYE_M } from '../flyover/filmCamera'
import { trackPathOf } from '../flyover/path'
import { filmTrackOf, playsBilan } from '../flyover/sequence'
import { appliedSmoothingM, smoothedTrackPath } from '../flyover/smooth'
import type { PoiIcon } from '../film/model'
import { OVERLAY_THEMES, resolveLabelStyle } from '../overlay/themes'
import type { LabelStyle } from '../overlay/themes'
import { useLanguage, withLanguage } from '../i18n'
import { syncSkylines, useSkylineStore } from '../osm/skyline'
import { useRetryStore } from '../state/retry'
import { useAppStore } from '../state/store'
import {
  kmLabels,
  endpointLabels,
  photoLabels,
  createClearanceMemo,
  distanceFade,
  isHeld,
  isResting,
  labelStepS,
  LABEL_DRAWN_OPACITY,
  entersFrame,
  LABEL_ENTER_GAP_PX,
  LABEL_LEAVE_FRAME,
  LABEL_SIZE_FACTORS,
  newLabelPresence,
  poiLabels,
  portraitLabelBoost,
  resolveOverlaps,
  revealFade,
  sightClear,
  skylineLabels,
  skylineStops,
  spriteScaleForPixels,
  summitsInSight,
  stepPresence,
  waypointLabels,
  type LandmarkKind,
  type LabelPresence,
  type LabelSize,
  type LandmarkLabel,
  type OverlapCandidate,
  type ScreenRect,
} from './labelModel'
import { summitShown, terrainVersion } from './filmView'
import { externalLabels, useLabelSources } from './labelSources'
import { setLabelsFading, setShownLabelRects } from './labelRects'
import { reliefClearance } from './markerSprite'
import { POI_ICON_PATHS } from './poiIcons'
import { useFilmLandmarks, useFilmTrack } from './usePacing'
import { useTerrainContext } from './terrainContext'
import { wakeScene } from './renderOnDemand'
import { REDRAPE_DEBOUNCE_MS, REDRAPE_MAX_WAIT_MS, buildDrapeBuffer, computeDrapedPositions, type DrapeBuffer } from './trackLineSet'
import type { HeightSampler } from '../flyover/flights'
import { useDebouncedCallback } from './useDebouncedCallback'

/** Label text size and panel geometry (CSS pixels, before `LABEL_SIZE_FACTORS`). */
export const LABEL_FONT_PX = 13
const PANEL_H = 24
const PAD_X = 8
const STRIPE_W = 3
/** Line from the panel to the dot on the ground (CSS pixels, the same for every size): the accent, edged with the panel colour. */
const STEM_H = 24
const STEM_W = 1.25
const STEM_EDGE = 1
const DOT_R = 3
/** Pictogram of a point of interest (24 × 24 view box), `PIN_PX` wide, `PIN_X` from the left, before the text. */
const PIN_PX = 14
const PIN_X = 6
const PIN_GAP = 4
/** Texture pixels per CSS pixel (sharp on high-density screens); larger labels are drawn finer, up to 4 (memory). */
const TEXTURE_SCALE = 2
const textureScaleFor = (size: number) => Math.min(4, Math.max(TEXTURE_SCALE, Math.ceil(size)))
/** A label's text is wrapped to two lines at most this wide (CSS pixels), then cut with « … ». */
const MAX_TEXT_PX = 220
const LINE_H = 16
/** Drawn after the terrain, the track and the flyover marker. */
export const LABEL_RENDER_ORDER = 10
/** Wait after the last change of the film before the distant summits of its stops are asked for. */
const SKYLINE_DELAY_MS = 800
/** Below this opacity a label is not drawn and does not reserve screen space. */
const MIN_OPACITY = 0.02

interface LabelTexture {
  texture: CanvasTexture
  /** CSS pixels */
  width: number
  height: number
  /** sprite.center.y: the anchor dot, as a fraction of the height from the bottom */
  anchorY: number
}

/** Font of the labels: the body font of the overlay style (the same faces as the overlay, loaded with it). */
function labelFont(scale: number, family: string): string {
  return `600 ${LABEL_FONT_PX * scale}px ${family}`
}

/**
 * `text` over one line, or two at a word break, none wider than `maxPx` CSS pixels with the font of `ctx` (set at
 * `scale`); only what still does not fit is cut with « … ».
 */
function wrapLabel(ctx: CanvasRenderingContext2D, text: string, maxPx: number, scale: number): string[] {
  const fits = (s: string) => ctx.measureText(s).width / scale <= maxPx
  const cut = (s: string) => {
    let out = s
    while (out.length > 1 && !fits(`${out}…`)) out = out.slice(0, -1).trimEnd()
    return `${out}…`
  }
  if (fits(text)) return [text]
  const words = text.split(' ')
  let first = words[0]
  let next = 1
  while (next < words.length && fits(`${first} ${words[next]}`)) first += ` ${words[next++]}`
  const rest = words.slice(next).join(' ')
  if (rest === '') return [fits(first) ? first : cut(first)]
  return [fits(first) ? first : cut(first), fits(rest) ? rest : cut(rest)]
}

/** Canvas texture of one label, its line and its dot, or null where 2D canvases are unavailable (jsdom). */
function drawLabelTexture(
  rawText: string,
  kind: LandmarkKind,
  icon: PoiIcon,
  size: LabelSize,
  look: LabelStyle,
  family: string,
  s: number,
): LabelTexture | null {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.font = labelFont(s, family)
  const pin = kind === 'poi' || kind === 'endpoint'
  // left of the text: the accent stripe and its padding, or a padding, the pin and a gap
  const lead = pin ? PIN_X + PIN_PX + PIN_GAP : STRIPE_W + PAD_X
  const lines = rawText ? wrapLabel(ctx, rawText, MAX_TEXT_PX, s) : []
  const textW = Math.max(0, ...lines.map((line) => ctx.measureText(line).width / s))
  // without text, a square panel around the pin
  const width = pin && lines.length === 0 ? 2 * PIN_X + PIN_PX : Math.ceil(lead + PAD_X + textW)
  const panelH = PANEL_H + Math.max(0, lines.length - 1) * LINE_H
  // the panel and its text take the size of the label, the line and the dot do not
  const factor = LABEL_SIZE_FACTORS[size]
  const outerW = Math.ceil(width * factor)
  const outerPanelH = panelH * factor
  const height = Math.ceil(outerPanelH + STEM_H + 2 * DOT_R + 2)
  canvas.width = outerW * s
  canvas.height = height * s
  ctx.scale(s * factor, s * factor)
  const accent = look.accents[kind]

  ctx.save()
  ctx.beginPath()
  ctx.roundRect(0, 0, width, panelH, look.radius)
  ctx.clip()
  ctx.fillStyle = look.panel
  ctx.globalAlpha = 0.9
  ctx.fillRect(0, 0, width, panelH)
  ctx.globalAlpha = 1
  ctx.fillStyle = accent
  if (!pin) ctx.fillRect(0, 0, STRIPE_W, panelH)
  ctx.restore()
  if (pin) drawPin(ctx, PIN_X, (panelH - PIN_PX) / 2, accent, icon)

  ctx.font = labelFont(1, family)
  ctx.fillStyle = look.text
  ctx.textBaseline = 'middle'
  const firstY = panelH / 2 - ((lines.length - 1) * LINE_H) / 2 + 0.5
  lines.forEach((line, i) => ctx.fillText(line, lead, firstY + i * LINE_H))

  ctx.setTransform(s, 0, 0, s, 0, 0)
  const cx = outerW / 2
  const dotY = height - DOT_R - 1
  const line = (color: string, lineWidth: number) => {
    ctx.strokeStyle = color
    ctx.lineWidth = lineWidth
    ctx.beginPath()
    ctx.moveTo(cx, outerPanelH)
    ctx.lineTo(cx, dotY)
    ctx.stroke()
  }
  line(look.panel, STEM_W + 2 * STEM_EDGE)
  line(accent, STEM_W)
  ctx.beginPath()
  ctx.arc(cx, dotY, DOT_R, 0, Math.PI * 2)
  ctx.fillStyle = accent
  ctx.fill()
  ctx.strokeStyle = look.panel
  ctx.lineWidth = STEM_EDGE
  ctx.stroke()

  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.minFilter = LinearFilter
  texture.generateMipmaps = false
  return { texture, width: outerW, height, anchorY: (DOT_R + 1) / height }
}

/** The pictogram of a point of interest, its top left corner at (x, y). */
function drawPin(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, icon: PoiIcon): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(PIN_PX / 24, PIN_PX / 24)
  ctx.strokeStyle = color
  ctx.lineWidth = 2.5
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.stroke(new Path2D(POI_ICON_PATHS[icon]))
  ctx.restore()
}

interface LabelEntry {
  label: LandmarkLabel
  sprite: Sprite
  material: SpriteMaterial
  tex: LabelTexture
  /** whether it is on screen and how far its fade is, from one frame of the film to the next */
  presence: LabelPresence
  /** on screen when the labels were last set at once: on the first frame of a « Boucle », which its last one joins */
  opening?: boolean
}

interface LabelSet {
  entries: LabelEntry[]
  buffer: DrapeBuffer
  positions: Float32Array
  /** the lines of sight, kept while the camera, the relief and the label stay as they are */
  sight: ReturnType<typeof createClearanceMemo>
  /** film time of the last frame drawn, null before the first one */
  timeS: number | null
}

function disposeLabelSet(set: LabelSet | null): void {
  if (!set) return
  for (const entry of set.entries) {
    entry.sprite.removeFromParent()
    entry.material.dispose()
  }
}

function drapeLabelSet(set: LabelSet, engine: TerrainEngine | null, exaggeration: number): void {
  const sampler: HeightSampler | null = engine ? (lon, lat) => engine.sampleHeight(lon, lat) : null
  computeDrapedPositions(set.buffer, sampler, exaggeration, set.positions)
  set.entries.forEach((entry, i) => entry.sprite.position.fromArray(set.positions, i * 3))
}

/**
 * Finds the summits in sight from a 'sommet' stop, for its compass: the test the labels pass during the look around, from
 * the eyes of the stop. Nothing while the relief around it is loading. About 10 ms.
 */
function findSummitsInSight(stopId: string, engine: TerrainEngine, frame: LocalFrame, exaggeration: number): void {
  const state = useAppStore.getState()
  const { summits, inSight } = useSkylineStore.getState()
  const track = filmTrackOf(state.tracks, state.settings.race)
  const stop = state.settings.film.stops.find((s) => s.id === stopId)
  const clearanceAt = reliefClearance(engine, frame, exaggeration)
  if (!track || !stop || !summits[stopId] || !clearanceAt || engine.stats.pendingVisibleTiles) return
  const path = smoothedTrackPath(track, appliedSmoothingM(state))
  const sample: HeightSampler = (lon, lat) => engine.sampleHeight(lon, lat)
  const eye = markerAt(path, stop.atM / path.lengthM, frame, sample, exaggeration, SUMMIT_EYE_M)
  if (clearanceAt(eye.x, eye.y, eye.z) === undefined) return
  const named = summits[stopId].filter((s) => !state.settings.landmarks.hiddenIds.includes(s.id))
  const at = computeDrapedPositions(buildDrapeBuffer(named, frame), sample, exaggeration, new Float32Array(named.length * 3))
  const seen = summitsInSight(
    eye,
    named.map((_, i) => new Vector3().fromArray(at, i * 3)),
    clearanceAt,
  )
  useSkylineStore.setState({ inSight: { ...inSight, [stopId]: named.filter((_, i) => seen[i]) } })
}

const cameraPosition = new Vector3()
const projected = new Vector3()

/**
 * Per-frame visibility: distance fade, occlusion cut, screen culling, de-cluttering by priority, fade under the
 * share of the image (`renderScale`: `exportRenderScale` of the canvas, the preview's as the video's), and colour divided by the
 * renderer exposure (unlit sprites, like the track). While the film runs (`stepS`), a label comes in and goes out once
 * and slowly: labelModel.ts, "Stability in time".
 */
function updateLabelSet(
  set: LabelSet,
  camera: Camera,
  size: { width: number; height: number },
  exposure: number,
  engine: TerrainEngine | null,
  frame: LocalFrame | null,
  exaggeration: number,
  /** opacity of the « Étiquettes » keys of the film at this progress (1 without a key) */
  keyOpacity = 1,
  renderScale = 1,
  /** common size and range of the labels (`settings.labels`) */
  look: { size: number; rangeKm: number } = { size: 1, rangeKm: 70 },
  /** distance of the marker along the film track (metres): a label with a `revealAtM` waits for it */
  progressM = Infinity,
  /** film seconds since the last frame (`labelStepS`): null sets the labels at once, 0 leaves them as they are */
  stepS: number | null = null,
  /** end of a « Boucle »: the labels go back to those of its first frame */
  closing = false,
): void {
  if (keyOpacity < MIN_OPACITY) {
    for (const entry of set.entries) entry.sprite.visible = false
    setShownLabelRects([])
    setLabelsFading(false)
    return
  }
  camera.getWorldPosition(cameraPosition)
  const scale = renderScale * look.size
  const pixel = spriteScaleForPixels(1, size.height, camera.projectionMatrix.elements[5]) * scale
  const clearanceAt = reliefClearance(engine, frame, exaggeration)
  set.sight.begin([cameraPosition.x, cameraPosition.y, cameraPosition.z, engine, frame, exaggeration, engine && terrainVersion(engine)])

  // the same frame of the film drawn again (video export): the labels keep what its first drawing decided
  const decided = stepS === 0
  const remembers = stepS !== null
  const drawn: { entry: LabelEntry; rect: ScreenRect; opacity: number }[] = []
  const asking: LabelEntry[] = []
  const candidates: OverlapCandidate[] = []
  for (let i = 0; i < set.entries.length; i++) {
    const entry = set.entries[i]
    const { sprite, tex, presence } = entry
    sprite.visible = false
    // a distant summit is there for the look around of its stop: « Portée » is the flight's
    const skyline = entry.label.skylineOf !== undefined
    projected.copy(sprite.position).project(camera)
    if (
      (skyline && entry.label.skylineOf !== summitShown.skylineOf) ||
      projected.z > 1 ||
      Math.abs(projected.x) > LABEL_LEAVE_FRAME ||
      Math.abs(projected.y) > LABEL_LEAVE_FRAME
    ) {
      if (!decided) stepPresence(presence, false, stepS)
      continue
    }
    const distanceM = cameraPosition.distanceTo(sprite.position)
    let opacity = skyline ? summitShown.skylineOpacity : distanceFade(distanceM, look.rangeKm * 1000)
    opacity *= summitShown.namesOpacity
    if (entry.label.revealAtM !== undefined) opacity *= revealFade(progressM, entry.label.revealAtM)
    const x = ((projected.x + 1) / 2) * size.width
    const y = ((1 - projected.y) / 2) * size.height
    const w = tex.width * scale
    const h = tex.height * scale
    const below = h * tex.anchorY
    const rect = { left: x - w / 2, right: x + w / 2, top: y - h + below, bottom: y + below }
    // on screen: drawn while its fade lasts, even once it has lost its place
    drawn.push({ entry, rect, opacity })
    if (decided) continue
    if (closing) {
      stepPresence(presence, entry.opening === true, stepS)
      continue
    }
    // « Toujours »: the relief does not hide it, and it does not wait to come back
    const always = entry.label.always === true
    const comesIn = remembers && !presence.on && !always
    let wanted = opacity >= LABEL_DRAWN_OPACITY && (always || !isResting(presence)) && (!comesIn || entersFrame(projected.x, projected.y))
    // the line of sight last: it costs a few samples of the relief
    if (wanted && !always && clearanceAt) {
      const clearanceM = set.sight.clearance(i, cameraPosition, sprite.position, clearanceAt, skyline)
      wanted = sightClear(clearanceM, distanceM, remembers ? presence.on : undefined)
    }
    if (!wanted) {
      stepPresence(presence, false, stepS)
      continue
    }
    asking.push(entry)
    const candidate: OverlapCandidate = { rect, priority: entry.label.priority, always }
    if (remembers) {
      candidate.on = presence.on
      candidate.held = isHeld(presence)
    }
    candidates.push(candidate)
  }
  if (!decided) {
    const kept = resolveOverlaps(candidates, remembers ? LABEL_ENTER_GAP_PX * scale : 0)
    asking.forEach((entry, i) => stepPresence(entry.presence, kept[i], stepS))
  }
  if (!remembers) for (const entry of set.entries) entry.opening = entry.presence.on
  setShownLabelRects(drawn.filter(({ entry }) => entry.presence.on).map(({ rect }) => rect))
  setLabelsFading(drawn.some(({ entry }) => entry.presence.shown > 0 && entry.presence.shown < 1))
  for (const { entry, opacity } of drawn) {
    const fade = entry.presence.shown * keyOpacity
    if (fade < MIN_OPACITY) continue
    entry.sprite.visible = true
    entry.sprite.scale.set(entry.tex.width * pixel, entry.tex.height * pixel, 1)
    // the fade lowers the opacity and the cut of the material together: the shape of the label stays whole to the end
    entry.material.opacity = Math.max(opacity, LABEL_DRAWN_OPACITY) * fade
    entry.material.alphaTest = LABEL_DRAWN_OPACITY * fade
    entry.material.color.setScalar(1 / exposure)
  }
}

export function Labels() {
  // the texts of the labels are worded when they are made
  const language = useLanguage()
  const tracks = useAppStore((s) => s.tracks)
  // climbs and kilometres along the film: the first track, or the tracks « À la suite »
  const filmTrack = useFilmTrack()
  // a « Bilan » names no start, finish or kilometre: two pins per outing would crowd a year
  const bilan = useAppStore((s) => playsBilan(s.settings.race, s.tracks.length))
  const show = useAppStore((s) => s.settings.labels)
  const exaggeration = useAppStore((s) => s.settings.exaggeration)
  const pois = useAppStore((s) => s.settings.film.pois)
  const hiddenIds = useAppStore((s) => s.settings.landmarks.hiddenIds)
  const media = useAppStore((s) => s.settings.film.media)
  const table = useMediaStore((s) => s.table)
  const sources = useLabelSources((s) => s.sources)
  const summits = useSkylineStore((s) => s.summits)
  // a record of the outing shows once the marker reaches it, unless it is « Toujours »
  const filmLandmarks = useFilmLandmarks()
  const pinnedIds = useAppStore((s) => s.settings.landmarks.pinnedIds)
  const { engine, frame } = useTerrainContext()

  const groupRef = useRef<Group>(null)
  const setRef = useRef<LabelSet | null>(null)
  const texturesRef = useRef(new Map<string, LabelTexture>())
  const [fontVersion, setFontVersion] = useState(0)
  // the labels follow the overlay style (font, panel) and the colours chosen by kind
  const overlayStyle = useAppStore((s) => s.settings.overlay.style)
  const labelColors = useAppStore((s) => s.settings.overlay.labelColors)
  const look = useMemo(() => resolveLabelStyle(overlayStyle, labelColors), [overlayStyle, labelColors])
  const family = (OVERLAY_THEMES[overlayStyle] ?? OVERLAY_THEMES.editorial).bodyFamily
  const texturesLookRef = useRef<unknown>(null)
  const boost = useThree((s) => portraitLabelBoost(s.size.width, s.size.height))
  const texScale = textureScaleFor(show.size * boost)

  const labels = useMemo(
    () =>
      withLanguage(language, () => {
        const out: LandmarkLabel[] = []
        const first = filmTrack
        if (show.waypoints) out.push(...waypointLabels(tracks))
        if (first && !bilan) out.push(...kmLabels(first, show.kmStep))
        // « À la suite », every stage is flown: each one's start and finish named
        const flown = filmTrack !== tracks[0]
        if (!bilan) tracks.forEach((track, i) => out.push(...endpointLabels(track, show.endpoints && (i === 0 || flown))))
        if (show.photos) out.push(...photoLabels(media, table))
        // a point of interest hidden with its eye (« Repères et points d'intérêt ») gets no label
        out.push(...poiLabels(pois.filter((poi) => !hiddenIds.includes(poi.id))))
        const revealAtM = new Map(filmLandmarks?.filter((l) => l.kind === 'record' && !pinnedIds.includes(l.id)).map((l) => [`osm:${l.id}`, l.alongM]))
        for (const label of externalLabels(sources)) out.push(revealAtM.has(label.id) ? { ...label, revealAtM: revealAtM.get(label.id) } : label)
        out.push(...skylineLabels(summits, out, hiddenIds))
        return out
      }),
    [tracks, filmTrack, bilan, show, pois, hiddenIds, media, table, sources, summits, filmLandmarks, pinnedIds, language],
  )

  // the distant summits of the 'sommet' stops; a stop dragged along the timeline is asked for once it rests
  const film = useAppStore((s) => s.settings.film)
  const landmarks = useAppStore((s) => s.settings.landmarks)
  const camera = useAppStore((s) => s.settings.camera)
  const tries = useRetryStore((s) => s.tries)
  useEffect(() => {
    const timer = setTimeout(() => syncSkylines(skylineStops(film, filmTrack, { landmarks, camera }), tries), SKYLINE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [film, filmTrack, landmarks, camera, tries])
  useEffect(() => () => syncSkylines([]), [])

  // Redraw the textures once the web font is available (the first ones may use the fallback font).
  useEffect(() => {
    let alive = true
    document.fonts
      ?.load(labelFont(1, family))
      .then(() => {
        if (alive) setFontVersion((v) => v + 1)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [family])

  // read by the build effect, which must not run again for them
  const engineRef = useRef(engine)
  const exaggerationRef = useRef(exaggeration)
  useEffect(() => {
    engineRef.current = engine
    exaggerationRef.current = exaggeration
  }, [engine, exaggeration])

  const drape = useCallback((current: TerrainEngine | null, factor: number) => {
    if (setRef.current) drapeLabelSet(setRef.current, current, factor)
    wakeScene()
  }, [])

  // Build the sprites (textures are cached by kind, size and text, redrawn when the web font arrives), then drape them.
  useEffect(() => {
    const group = groupRef.current
    if (!group) return
    wakeScene()
    disposeLabelSet(setRef.current)
    setRef.current = null
    const textures = texturesRef.current
    // the drawn textures depend on the font and on the look of the labels
    const stamp = { fontVersion, look, family, texScale }
    const previous = texturesLookRef.current as typeof stamp | null
    if (!previous || previous.fontVersion !== fontVersion || previous.look !== look || previous.family !== family || previous.texScale !== texScale) {
      for (const tex of textures.values()) tex.texture.dispose()
      textures.clear()
      texturesLookRef.current = stamp
    }
    const used = new Set<string>()
    const entries: LabelEntry[] = []
    if (frame) {
      for (const label of labels) {
        const size = label.size ?? 'normal'
        const key = `${label.kind}\n${label.icon ?? ''}\n${size}\n${label.text}`
        let tex = textures.get(key)
        if (!tex) {
          tex = drawLabelTexture(label.text, label.kind, label.icon ?? 'epingle', size, look, family, texScale) ?? undefined
          if (!tex) continue
          textures.set(key, tex)
        }
        used.add(key)
        const material = new SpriteMaterial({
          map: tex.texture,
          transparent: true,
          depthTest: true, // must be on for the depth write to happen…
          depthFunc: AlwaysDepth, // …but always passes, so the label stays above the relief
          depthWrite: true,
          alphaTest: LABEL_DRAWN_OPACITY, // lowered with the fade of the label (`updateLabelSet`)
          sizeAttenuation: false,
        })
        const sprite = new Sprite(material)
        sprite.name = `label:${label.id}`
        sprite.center.set(0.5, tex.anchorY)
        sprite.renderOrder = LABEL_RENDER_ORDER
        sprite.visible = false
        group.add(sprite)
        entries.push({ label, sprite, material, tex, presence: newLabelPresence() })
      }
    }
    for (const [key, tex] of textures) {
      if (used.has(key)) continue
      tex.texture.dispose()
      textures.delete(key)
    }
    if (!frame || entries.length === 0) return
    const buffer = buildDrapeBuffer(
      entries.map((e) => e.label),
      frame,
    )
    setRef.current = { entries, buffer, positions: new Float32Array(buffer.count * 3), sight: createClearanceMemo(), timeS: null }
    drape(engineRef.current, exaggerationRef.current)
    // the relief and the exaggeration only move the sprites (the effect below), they do not rebuild them
  }, [labels, frame, fontVersion, look, family, texScale, drape])

  // the sprites follow the relief: a new engine or a slider tick drapes them again, without rebuilding them
  useEffect(() => {
    drape(engine, exaggeration)
  }, [engine, exaggeration, drape])

  const redrape = useDebouncedCallback(drape, REDRAPE_DEBOUNCE_MS, REDRAPE_MAX_WAIT_MS, drapesHeld)
  // the video export runs the pending re-drape right away instead of waiting for the debounce
  useEffect(
    () =>
      registerDrapeFlush(() => {
        const pending = redrape.isPending()
        redrape.flush()
        return pending
      }),
    [redrape],
  )
  useEffect(() => {
    if (!engine) return
    const unsubscribe = engine.onChange(() => redrape(engine, exaggeration))
    return () => {
      unsubscribe()
      redrape.cancel()
    }
  }, [engine, exaggeration, redrape])

  // The compass of a 'sommet' stop: its summits in sight are found once, when the film stands there (its relief is loaded
  // for that view), and again when something they depend on changes.
  const terrainSource = useAppStore((s) => s.settings.terrainSourceId)
  const demClean = useAppStore((s) => s.settings.demClean)
  useEffect(() => {
    useSkylineStore.setState({ inSight: {} })
    wakeScene()
  }, [engine, frame, exaggeration, summits, hiddenIds, terrainSource, demClean])
  const standsAtRef = useRef('')
  useFrame(() => {
    const stopId = summitShown.skylineOf
    const arrives = stopId !== standsAtRef.current
    standsAtRef.current = stopId
    if (!stopId || !engine || !frame || useSkylineStore.getState().inSight[stopId]) return
    // the terrain has not seen the view of this frame yet: it says on the next one whether tiles are missing
    if (arrives) wakeScene()
    else findSummitsInSight(stopId, engine, frame, exaggeration)
  })

  useEffect(
    () => () => {
      disposeLabelSet(setRef.current)
      setRef.current = null
      for (const tex of texturesRef.current.values()) tex.texture.dispose()
      texturesRef.current.clear()
    },
    [],
  )

  useFrame(({ camera, gl, size }) => {
    if (!setRef.current) {
      setShownLabelRects([])
      setLabelsFading(false)
      return
    }
    const { playback, settings, tracks } = useAppStore.getState()
    // the share of the image the video gives them (`exportRenderScale`): the preview shows them as the film will
    const renderScale = exportRenderScale(size.width, size.height) * portraitLabelBoost(size.width, size.height)
    // the « Étiquettes » keys are anchored in metres along the film track, like the other parameter keys
    const flown = filmTrackOf(tracks, settings.race)
    const progressM = playback.progress * (flown ? trackPathOf(flown).lengthM : 0)
    const keyOpacity = paramAt(settings.film, 1, 'labels', progressM)
    // the labels come in and go out in film time: the step since the last frame, null when there is none to remember
    const exportState = useExportStore.getState()
    const loopS = exportLoopTime()
    const timeS = loopS ?? playback.timeS
    const stepS = loopS === 0 ? null : labelStepS(setRef.current.timeS, timeS, isExportBusy(exportState.phase) && !exportState.request?.still)
    setRef.current.timeS = timeS
    updateLabelSet(
      setRef.current,
      camera,
      size,
      gl.toneMappingExposure,
      engine,
      frame,
      exaggeration,
      keyOpacity,
      renderScale,
      settings.labels,
      // the records of the outing wait for the marker: a loop has none
      loopS === null ? progressM : 0,
      stepS,
      loopS !== null && loopS > LOOP_S - LOOP_CLOSING_S,
    )
  })

  return <group ref={groupRef} name="labels" />
}
