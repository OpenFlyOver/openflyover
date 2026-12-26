/**
 * TrackLines — draws every loaded track draped on the terrain: one Line2 per segment (and its glow), depth-tested so
 * the relief hides the parts behind it; a flight also gets its curtain and its ground shadow (see "Track and marker" in docs/architecture/track.md; styles in `trackLineStyle.ts`,
 * colours in `flyover/trackColor.ts`).
 *
 * The line objects, their draping and styles are in `trackLineSet.ts` (no React, so this file only exports the
 * component and keeps fast refresh); they are managed imperatively in one <group> and disposed on unmount.
 *
 * « Trace qui se dessine » cuts each track at its marker (and « Traînée » its start) through a store subscription, so
 * it applies in the very frame FlyoverRig moves the marker (this component's frame callback runs before the rig's).
 */
import { appliedSmoothingM } from '../flyover/smooth'
import { useCallback, useEffect, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Group, Vector3 } from 'three'
import type { TerrainEngine } from '../core/types'
import { exportRenderScale, registerDrapeFlush, drapesHeld, showsWholeTrack, useExportStore } from '../export/store'
import { mapDrawnShare } from '../flyover/openingStyle'
import { coverOpacity } from '../flyover/profileEnding'
import { filmSequenceOf, orderedTracks } from '../flyover/sequence'
import { useAppStore } from '../state/store'
import type { TrackStyle } from './markerSettings'
import { useTerrainContext } from './terrainContext'
import { backdrop } from './filmView'
import { wakeScene } from './renderOnDemand'
import { quantizedPixelSize, viewDistance } from './trackLineStyle'
import { useDebouncedCallback } from './useDebouncedCallback'
import { useFilmClock } from './usePacing'
import { useRace } from './useRace'
import {
  REDRAPE_DEBOUNCE_MS,
  REDRAPE_MAX_WAIT_MS,
  applyExposure,
  applyFlightDepth,
  applyResolution,
  applyTrackColors,
  applyTrackStyle,
  cutTrackLineSet,
  dimTrackLineSet,
  disposeTrackLineSet,
  curtainLengthM,
  drapeTrackLineSet,
  drawOnDistances,
  syncTrackLineSets,
  type TrackLineSet,
} from './trackLineSet'
import { applyTrackRibbon } from './trackRibbon'

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/** Share of its colours an outing already drawn keeps in a « Bilan ». */
const BILAN_DIM = 0.45

/** What the default controls (drei OrbitControls) expose here: the point the camera looks at. */
interface DefaultControls {
  target: Vector3
}

/** Style values the materials were last set for. */
interface AppliedStyle {
  style: TrackStyle
  renderScale: number
  pixelSize: number
}

export function TrackLines() {
  const tracks = useAppStore((s) => s.tracks)
  const exaggeration = useAppStore((s) => s.settings.exaggeration)
  const colorBy = useAppStore((s) => s.settings.trackColorBy)
  const ribbon = useAppStore((s) => s.settings.trackRibbon)
  const smoothingM = useAppStore(appliedSmoothingM)
  const curtainM = curtainLengthM(useAppStore((s) => s.settings.trackStyle.flightCurtainM))
  const race = useRace()
  const { engine, frame } = useTerrainContext()
  const size = useThree((s) => s.size)
  const controls = useThree((s) => s.controls) as unknown as DefaultControls | null

  const groupRef = useRef<Group>(null)
  const setsRef = useRef<Map<string, TrackLineSet>>(new Map())
  const sizeRef = useRef(size)
  /** exposure the line colours were last compensated for (NaN = after a rebuild) */
  const exposureRef = useRef(Number.NaN)
  /** style the materials were last set for (null = after a rebuild) */
  const styleRef = useRef<AppliedStyle | null>(null)
  const raceRef = useRef(race)
  const clock = useFilmClock()
  const clockRef = useRef(clock)

  /** the cuts must be set again at the next frame: after a rebuild, a re-drape or a new race (the store's own changes call `refreshDrawOn` by themselves) */
  const drawOnStale = useRef(true)
  /** the lines are drawn whole for a poster (`showsWholeTrack`) */
  const whole = useRef(false)
  useEffect(() => {
    raceRef.current = race
    drawOnStale.current = true
  }, [race])
  useEffect(() => {
    clockRef.current = clock
    drawOnStale.current = true
  }, [clock])

  // « Trace qui se dessine »: each set cut at its marker (cutTrackLineSet does nothing when unchanged).
  const refreshDrawOn = useCallback(() => {
    drawOnStale.current = false
    const { tracks: current, playback, settings } = useAppStore.getState()
    // the distances are in the order of the stages « À la suite »
    const flown = orderedTracks(current, settings.race)
    const sequence = filmSequenceOf(current, settings.race)
    // « Bilan »: the outings draw themselves one after the other whatever the setting, the finished ones dimmer, without a tail
    const bilan = sequence?.bilan !== undefined && !whole.current
    // on the map a film may start with, the whole track draws itself, then goes back to its start
    const onMap = mapDrawnShare(clockRef.current, playback.timeS ?? clockRef.current.timeAtProgress(playback.progress))
    const distances =
      (settings.trackStyle.drawOn && !whole.current) || bilan
        ? drawOnDistances(flown, onMap ?? playback.progress, settings.race.enabled ? raceRef.current : null, sequence)
        : null
    // « Traînée »: only with the draw-on
    const trailM = distances && settings.trackTail.enabled && !bilan && onMap === null ? settings.trackTail.lengthM : Infinity
    // « Comète »: only with the draw-on, like the trail
    const { comet, cometLengthM } = settings.trackStyle
    const cometM = distances && comet && !bilan ? cometLengthM : 0
    const { profileEnding, timeAtProgress } = clockRef.current
    // once covered by the line that becomes the profile (`ProfileLine`), nothing stays on the relief
    const cover = coverOpacity(profileEnding, playback.timeS ?? timeAtProgress(playback.progress))
    if (groupRef.current) groupRef.current.visible = cover < 1
    flown.forEach((track, i) => {
      const set = setsRef.current.get(track.id)
      if (!set) return
      cutTrackLineSet(set, distances?.[i] ?? Infinity, trailM, cometM)
      const stage = sequence?.stages[i]
      const drawn = bilan && stage && i < flown.length - 1 && (distances?.[i] ?? 0) >= stage.endM - stage.startM ? BILAN_DIM : 1
      dimTrackLineSet(set, drawn)
    })
  }, [])

  // the progress set by FlyoverRig during this frame, before it is rendered
  useEffect(() => useAppStore.subscribe(refreshDrawOn), [refreshDrawOn])

  // Keep the material resolution in sync with the canvas size (Line2 also refreshes it before each
  // render, this covers objects that are not rendered yet).
  useEffect(() => {
    sizeRef.current = size
    applyResolution(setsRef.current.values(), size.width, size.height)
  }, [size])

  const drapeAll = useCallback((current: TerrainEngine | null, factor: number, curtain: number) => {
    for (const set of setsRef.current.values()) drapeTrackLineSet(set, current, factor, curtain)
    drawOnStale.current = true
    wakeScene()
  }, [])

  /** terrain, exaggeration and curtain length the lines were last draped with */
  const drapedWith = useRef<{ engine: TerrainEngine | null; exaggeration: number; curtainM: number } | null>(null)
  // Build / rebuild the lines, then drape them with the current terrain and exaggeration: all of them when these
  // changed, else only the ones built (a recolour rebuilds nothing, and drapes nothing).
  useEffect(() => {
    const group = groupRef.current
    if (!group) return
    const { width, height } = sizeRef.current
    const built = syncTrackLineSets(group, setsRef.current, tracks, frame, width, height, smoothingM)
    exposureRef.current = Number.NaN
    styleRef.current = null
    drawOnStale.current = true
    const last = drapedWith.current
    if (!last || last.engine !== engine || last.exaggeration !== exaggeration || last.curtainM !== curtainM) {
      drapedWith.current = { engine, exaggeration, curtainM }
      drapeAll(engine, exaggeration, curtainM)
    } else if (built.length > 0) {
      for (const set of built) drapeTrackLineSet(set, engine, exaggeration, curtainM)
      wakeScene()
    } else wakeScene()
  }, [tracks, frame, engine, exaggeration, drapeAll, smoothingM, curtainM])

  // Colours: after the build above (same commit), only when the mode or the set of lines changes.
  useEffect(() => {
    applyTrackColors(setsRef.current.values(), colorBy)
    exposureRef.current = Number.NaN
  }, [tracks, frame, colorBy, smoothingM])

  // « Ruban de données »: after the build and the colours (same commit); a new height only moves its top edge
  useEffect(() => {
    applyTrackRibbon(setsRef.current.values(), ribbon)
    exposureRef.current = Number.NaN
    wakeScene()
  }, [tracks, frame, smoothingM, ribbon])

  useFrame(({ gl, camera, size: canvas }) => {
    // the share of the image the video gives them (`exportRenderScale`): the preview shows them as the film will
    const renderScale = exportRenderScale(canvas.width, canvas.height)
    const style = useAppStore.getState().settings.trackStyle
    const pixelSize = style.dash === 'plein' ? 0 : quantizedPixelSize(viewDistance(camera, controls?.target ?? null), camera, canvas.height)
    const applied = styleRef.current
    if (!applied || applied.style !== style || applied.renderScale !== renderScale || applied.pixelSize !== pixelSize) {
      styleRef.current = { style, renderScale, pixelSize }
      applyTrackStyle(setsRef.current.values(), style, renderScale, pixelSize)
      // the glow colour is applied with the exposure
      exposureRef.current = Number.NaN
    }
    // a flight's width is the user's at the distance the camera looks at (the dashes' scale reference too)
    applyFlightDepth(setsRef.current.values(), viewDistance(camera, controls?.target ?? null))
    const poster = showsWholeTrack(useExportStore.getState())
    if (poster !== whole.current) {
      whole.current = poster
      drawOnStale.current = true
    }
    // after a rebuild or a re-drape (the subscription covers the progress and settings, once per change)
    if (drawOnStale.current) refreshDrawOn()
    // dimmed with the relief behind the profile ending
    const exposure = gl.toneMappingExposure / backdrop.light
    if (exposure === exposureRef.current) return
    exposureRef.current = exposure
    applyExposure(setsRef.current.values(), exposure, style.glowColor)
  })

  // Re-drape (debounced, with a bounded wait so a long tile stream cannot starve it) whenever the engine
  // reports new or removed tiles.
  const redrape = useDebouncedCallback(drapeAll, REDRAPE_DEBOUNCE_MS, REDRAPE_MAX_WAIT_MS, drapesHeld)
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
    const unsubscribe = engine.onChange(() => redrape(engine, exaggeration, curtainM))
    return () => {
      unsubscribe()
      redrape.cancel()
    }
  }, [engine, exaggeration, curtainM, redrape])

  // Release every Three resource on unmount (also exercised by StrictMode's simulated unmount).
  useEffect(
    () => () => {
      for (const set of setsRef.current.values()) disposeTrackLineSet(set)
      setsRef.current.clear()
    },
    [],
  )

  return <group ref={groupRef} name="track-lines" />
}
