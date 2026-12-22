/**
 * Labels — names anchored on the draped relief, drawn inside WebGL so a canvas capture (video export) includes them:
 * GPX waypoints, points of interest (`film.pois`), the sources registered in `labelSources.ts` and the distant summits of the 'sommet'
 * stops, asked for here (`syncSkylines`) and shown during their stop alone.
 * The start and the finish of every track always have a flag pin.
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
import { exportRenderScale, registerDrapeFlush, drapesHeld } from '../export/store'
import { useMediaStore } from '../film/media'
import { paramAt } from '../film/paramKeys'
import { trackPathOf } from '../flyover/path'
import { filmTrackOf, playsBilan } from '../flyover/sequence'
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
  occlusionFade,
  poiLabels,
  portraitLabelBoost,
  FAINT_OPACITY,
  resolveOverlaps,
  revealFade,
  skylineLabels,
  skylineStops,
  spriteScaleForPixels,
  waypointLabels,
  type LandmarkKind,
  type LandmarkLabel,
  type ScreenRect,
} from './labelModel'
import { summitShown, terrainVersion } from './filmView'
import { externalLabels, useLabelSources } from './labelSources'
import { setShownLabelRects } from './labelRects'
import { reliefClearance } from './markerSprite'
import { POI_ICON_PATHS } from './poiIcons'
import { useFilmLandmarks, useFilmTrack } from './usePacing'
import { useTerrainContext } from './terrainContext'
import { wakeScene } from './renderOnDemand'
import { REDRAPE_DEBOUNCE_MS, REDRAPE_MAX_WAIT_MS, buildDrapeBuffer, computeDrapedPositions, type DrapeBuffer } from './trackLineSet'
import type { HeightSampler } from '../flyover/flights'
import { useDebouncedCallback } from './useDebouncedCallback'

/** Label text size and panel geometry (CSS pixels). */
export const LABEL_FONT_PX = 13
const PANEL_H = 24
const PAD_X = 8
const STRIPE_W = 3
const STEM_H = 10
const DOT_R = 4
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

/** Canvas texture of one label, or null where 2D canvases are unavailable (jsdom). */
function drawLabelTexture(rawText: string, kind: LandmarkKind, icon: PoiIcon, look: LabelStyle, family: string, s: number): LabelTexture | null {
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
  const height = panelH + STEM_H + 2 * DOT_R + 2
  canvas.width = width * s
  canvas.height = height * s
  ctx.scale(s, s)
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

  const cx = width / 2
  const dotY = panelH + STEM_H + 1 + DOT_R
  ctx.strokeStyle = look.panel
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(cx, panelH)
  ctx.lineTo(cx, dotY)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(cx, dotY, DOT_R, 0, Math.PI * 2)
  ctx.fillStyle = accent
  ctx.fill()
  ctx.lineWidth = 1.5
  ctx.stroke()

  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.minFilter = LinearFilter
  texture.generateMipmaps = false
  return { texture, width, height, anchorY: (DOT_R + 1) / height }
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
}

interface LabelSet {
  entries: LabelEntry[]
  buffer: DrapeBuffer
  positions: Float32Array
  /** the lines of sight, kept while the camera, the relief and the label stay as they are */
  sight: ReturnType<typeof createClearanceMemo>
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

const cameraPosition = new Vector3()
const projected = new Vector3()

/**
 * Per-frame visibility: distance fade, occlusion cut, screen culling, de-cluttering by priority, fade under the
 * share of the image (`renderScale`: `exportRenderScale` of the canvas, the preview's as the video's), and colour divided by the
 * renderer exposure (unlit sprites, like the track).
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
): void {
  if (keyOpacity < MIN_OPACITY) {
    for (const entry of set.entries) entry.sprite.visible = false
    setShownLabelRects([])
    return
  }
  camera.getWorldPosition(cameraPosition)
  const scale = renderScale * look.size
  const pixel = spriteScaleForPixels(1, size.height, camera.projectionMatrix.elements[5]) * scale
  const clearanceAt = reliefClearance(engine, frame, exaggeration)
  set.sight.begin([cameraPosition.x, cameraPosition.y, cameraPosition.z, engine, frame, exaggeration, engine && terrainVersion(engine)])

  const candidates: { rect: ScreenRect; priority: number; faint: boolean }[] = []
  const shown: { entry: LabelEntry; opacity: number }[] = []
  for (let i = 0; i < set.entries.length; i++) {
    const entry = set.entries[i]
    const { sprite, tex } = entry
    sprite.visible = false
    // a distant summit is there for the look around of its stop: « Portée » is the flight's
    const skyline = entry.label.skylineOf !== undefined
    if (skyline && entry.label.skylineOf !== summitShown.skylineOf) continue
    let opacity = skyline ? summitShown.skylineOpacity : distanceFade(cameraPosition.distanceTo(sprite.position), look.rangeKm * 1000)
    if (entry.label.revealAtM !== undefined) opacity *= revealFade(progressM, entry.label.revealAtM)
    if (opacity < MIN_OPACITY) continue
    projected.copy(sprite.position).project(camera)
    if (projected.z > 1 || Math.abs(projected.x) > 1.2 || Math.abs(projected.y) > 1.2) continue
    if (clearanceAt) opacity *= occlusionFade(set.sight.clearance(i, cameraPosition, sprite.position, clearanceAt, skyline))
    if (opacity < MIN_OPACITY) continue
    const x = ((projected.x + 1) / 2) * size.width
    const y = ((1 - projected.y) / 2) * size.height
    const w = tex.width * scale
    const h = tex.height * scale
    const below = h * tex.anchorY
    candidates.push({
      rect: { left: x - w / 2, right: x + w / 2, top: y - h + below, bottom: y + below },
      priority: entry.label.priority,
      faint: opacity < FAINT_OPACITY,
    })
    shown.push({ entry, opacity })
  }
  const visible = resolveOverlaps(candidates)
  setShownLabelRects(candidates.filter((_, i) => visible[i]).map((c) => c.rect))
  shown.forEach(({ entry, opacity }, i) => {
    if (!visible[i]) return
    entry.sprite.visible = true
    entry.sprite.scale.set(entry.tex.width * pixel, entry.tex.height * pixel, 1)
    entry.material.opacity = opacity * keyOpacity
    entry.material.color.setScalar(1 / exposure)
  })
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

  // Build the sprites (textures are cached by kind and text, redrawn when the web font arrives), then drape them.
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
        const key = `${label.kind}\n${label.icon ?? ''}\n${label.text}`
        let tex = textures.get(key)
        if (!tex) {
          tex = drawLabelTexture(label.text, label.kind, label.icon ?? 'epingle', look, family, texScale) ?? undefined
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
          alphaTest: 0.5,
          sizeAttenuation: false,
        })
        const sprite = new Sprite(material)
        sprite.name = `label:${label.id}`
        sprite.center.set(0.5, tex.anchorY)
        sprite.renderOrder = LABEL_RENDER_ORDER
        sprite.visible = false
        group.add(sprite)
        entries.push({ label, sprite, material, tex })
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
    setRef.current = { entries, buffer, positions: new Float32Array(buffer.count * 3), sight: createClearanceMemo() }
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
      return
    }
    const { playback, settings, tracks } = useAppStore.getState()
    // the share of the image the video gives them (`exportRenderScale`): the preview shows them as the film will
    const renderScale = exportRenderScale(size.width, size.height) * portraitLabelBoost(size.width, size.height)
    // the « Étiquettes » keys are anchored in metres along the film track, like the other parameter keys
    const flown = filmTrackOf(tracks, settings.race)
    const progressM = playback.progress * (flown ? trackPathOf(flown).lengthM : 0)
    const keyOpacity = paramAt(settings.film, 1, 'labels', progressM)
    updateLabelSet(setRef.current, camera, size, gl.toneMappingExposure, engine, frame, exaggeration, keyOpacity, renderScale, settings.labels, progressM)
  })

  return <group ref={groupRef} name="labels" />
}
