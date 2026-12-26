/**
 * FlyoverRig — plays the film along the first track: advances the store's playback progress and film time on the film
 * clock (`film/clock.ts`), moves the marker on the draped track (`markerSprite.ts`) and drives the camera
 * (`flyover/filmCamera.ts`; with several tracks, `flyover/follow.ts` gives the stage or the racers). See
 * docs/architecture/flyover-camera.md "Flyover".
 *
 * The view is a pure function of the progress, the film time and the settings (no smoothing state), so the video
 * export renders any frame independently by setting both.
 *
 * The camera is driven while playing (orbit controls disabled) and whenever the progress, the film time of a view that
 * moves with time, or the camera and film settings change while paused; otherwise the user orbits freely, and on a
 * camera keyframe the view moved with the mouse is written into the key.
 */
import { useEffect, useMemo, useRef, type RefObject } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Color, Vector3, type Group, type Object3D, type Sprite } from 'three'
import { markerAt, markerFadeM } from '../film/markerKeys'
import { pinsMoveWithTime } from '../film/photoPins'
import { useMediaStore } from '../film/media'
import { keyAt, updateCameraKey } from '../film/timeline'
import { flightDistanceM } from '../flyover/camera'
import { captureKey, registerKeyCapture } from '../flyover/cameraKeys'
import { clampWorkArea, loopTime } from '../film/workArea'
import { lookAtView, situationFramingOf, situationTarget, viewMovesWithTime } from '../flyover/filmCamera'
import { FLAT_LIFT_M, reliefShare, showsHorizon } from '../flyover/openingStyle'
import { smoothedTrackPath, appliedSmoothingM } from '../flyover/smooth'
import { registerFramingCapture, useRegionStore } from '../osm/region'
import { getSettingsHistory } from '../project/history'
import { useAppStore } from '../state/store'
import { MAX_POLAR_ANGLE_RAD } from './CameraRig'
import { filmFollow, filmViewAt, keyFramingOfView, sceneOpening, showSummit } from './filmView'
import { useOpeningStore } from './openingStore'
import { useTerrainContext } from './terrainContext'
import { useHandViewStore } from './handView'
import { frameDelta, wakeScene } from './renderOnDemand'
import { trackUnderMarker } from '../flyover/sequence'
import {
  figureHeading,
  leadMarkerAnchor,
  leadMarkerColors,
  litColor,
  markerLook,
  MARKER_DEPTH_PULL_M,
  MODEL_BALLS,
  MODEL_REST_PHASE,
  markerRadius,
  setMarkerOpacity,
  setMarkerReferenceDistance,
  setMarkerViewportHeight,
  pullMarkerForward,
  placeMarker,
  releaseMarkerTexture,
  showPastView,
  trackDirection,
  useMarkerImages,
  useMarkerLabelFont,
} from './markerSprite'
import { DEFAULT_MARKER, FIGURE_TURN_S, figureMotion, figureStride } from './markerSettings'
import type { MarkerFigure, MarkerSettings } from './markerSettings'
import { createMarkerModel, disposeMarkerModel, hasMarkerModel, standModel } from './markerModels'
import type { MarkerModel } from './markerModels'
import { editFilm, useFilmClock, useFilmTrack } from './usePacing'
import type { HeightSampler } from '../flyover/flights'

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/** What FlyoverRig needs from the default controls (drei OrbitControls with makeDefault). */
interface DefaultControls {
  target: Vector3
  enabled: boolean
  maxPolarAngle: number
  /** `start` / `end` of a drag, wheel or pinch, `change` at each move of the camera */
  addEventListener?(type: 'start' | 'end' | 'change', listener: () => void): void
  removeEventListener?(type: 'start' | 'end' | 'change', listener: () => void): void
}

const modelFill = new Color()
const modelAhead = new Vector3()
const modelAt = new Vector3()

/** « Revenir à la vue du film » shows once the camera is this far from the film's: this share of its distance to its aim, at least HAND_MOVE_MIN_M. */
const HAND_MOVE_SHARE = 0.05
const HAND_MOVE_MIN_M = 5

/**
 * Flattens `object` to `share` of its height around `flatY`, `liftM` higher once flat: scaled as a whole, no tile is built
 * again. Nothing is done while it does not change (every frame but those of the map a film may start with).
 */
function flatten(object: Object3D | null | undefined, share: number, flatY: number, liftM = 0): void {
  const y = (flatY + liftM) * (1 - share)
  if (!object || (object.scale.y === share && object.position.y === y)) return
  object.scale.y = share
  object.position.y = y
  // at once: the tiles of this very frame are chosen with it, and the group of the terrain does not update its own
  object.updateMatrix()
  object.updateMatrixWorld(true)
}

/** `lines` (the tracks) and `draped` (the water, the glaciers…): what lies on the terrain, flattened with it on the map a film may start with. */
export function FlyoverRig({ lines, draped }: { lines: RefObject<Group | null>; draped: RefObject<Group | null> }) {
  const track = useFilmTrack()
  const tracks = useAppStore((s) => s.tracks)
  const race = useAppStore((s) => s.settings.race)
  const smoothingM = useAppStore(appliedSmoothingM)
  const { engine, frame } = useTerrainContext()
  const controls = useThree((s) => s.controls) as unknown as DefaultControls | null

  // the marker and the camera follow the same smoothed positions as the drawn line (TrackLines)
  const path = useMemo(() => (track ? smoothedTrackPath(track, smoothingM) : null), [track, smoothingM])
  // the same function as the other views' (`filmFollow`), so the film camera keeps what it computed (`computeFilmView`)
  const follow = useMemo(() => filmFollow(tracks, race, smoothingM), [tracks, race, smoothingM])
  const clock = useFilmClock()
  /** clock the store's film time was computed with */
  const clockRef = useRef(clock)
  const markerRef = useRef<Sprite>(null)
  /** the look the marker leaves while it cross-fades into the next one (marker keys) */
  const fadeRef = useRef<Sprite>(null)
  /** the 3D models of the figures shown so far (`MarkerSettings.model3d`), made when first asked for, one visible at a time */
  const modelGroupRef = useRef<Group>(null)
  const modelsRef = useRef(new Map<MarkerFigure, MarkerModel>())
  const baseImage = useAppStore((s) => s.settings.marker.image)
  const markerKeys = useAppStore((s) => s.settings.film.markerKeys)
  const pictures = useMediaStore((s) => s.table)
  const markerImages = useMarkerImages(
    useMemo(() => [baseImage, ...markerKeys.map((k) => (k.imageId ? (pictures[k.imageId]?.data ?? '') : ''))], [baseImage, markerKeys, pictures]),
  )
  useMarkerLabelFont(useAppStore((s) => s.settings.marker.label !== 'aucune'))
  /** view the camera was last placed for; start at the mount values so the initial fit is kept */
  const { playback: mount, settings: mountSettings } = useAppStore.getState()
  const mountTimeS = mount.timeS ?? clock.timeAtProgress(mount.progress)
  const appliedRef = useRef({
    progress: mount.progress,
    timeS: mountTimeS,
    timed: viewMovesWithTime(clock, mountTimeS, mountSettings.camera),
  })
  const appliedSettingsRef = useRef(mountSettings)
  /** requests of « Revenir à la vue du film » already answered */
  const returnsRef = useRef(useHandViewStore.getState().returns)
  const appliedRegionRef = useRef(useRegionStore.getState().frame)
  const camera = useThree((s) => s.camera)
  const canvas = useThree((s) => s.gl.domElement)
  // The view is dragged to look around: the cursor says so, and a press on it during the playback pauses the film (a
  // drag did nothing, the controls being disabled while the film drives the camera).
  useEffect(() => {
    canvas.classList.add('cursor-grab', 'active:cursor-grabbing')
    const onPointerDown = () => {
      const store = useAppStore.getState()
      if (!store.playback.playing) return
      store.setPlaying(false)
      // the controls take this very gesture: the next frame would enable them too late
      if (controls) controls.enabled = true
    }
    // capture: before the listener of the controls, on the same element
    canvas.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      canvas.removeEventListener('pointerdown', onPointerDown, true)
      canvas.classList.remove('cursor-grab', 'active:cursor-grabbing')
    }
  }, [canvas, controls])

  useEffect(() => {
    const sprites = [markerRef.current, fadeRef.current]
    const models = modelsRef.current
    return () => {
      sprites.forEach(releaseMarkerTexture)
      leadMarkerAnchor.shown = false
      setMarkerReferenceDistance(null)
      models.forEach(disposeMarkerModel)
      models.clear()
    }
  }, [])

  // « Revenir à la vue du film »: the next frame places the camera again
  useEffect(() => useHandViewStore.subscribe((s, previous) => s.returns !== previous.returns && wakeScene()), [])

  // « Capturer la vue actuelle »: the framing of this camera around the target of the region view
  useEffect(() => {
    if (!path || path.count === 0 || !frame) return
    return registerFramingCapture((highlighted) => {
      const sampler: HeightSampler | null = engine ? (lon, lat) => engine.sampleHeight(lon, lat) : null
      const { exaggeration } = useAppStore.getState().settings
      const region = highlighted ? useRegionStore.getState().frame : null
      return situationFramingOf(camera.position, situationTarget(path, frame, sampler, exaggeration, region))
    })
  }, [path, frame, engine, camera])

  // « Ajouter une image clé »: the pose of this camera at the playhead, as the film will show it at the keyframe
  useEffect(() => {
    if (!path || path.count === 0 || !frame) return
    return registerKeyCapture(() => {
      const { progress, timeS } = useAppStore.getState().playback
      const lookAt = controls?.target ?? camera.getWorldDirection(new Vector3()).add(camera.position)
      const framing = keyFramingOfView(path, clock, progress, timeS, frame, engine, follow, camera.position, lookAt)
      const ahead = lookAt.clone().sub(camera.position)
      return { atM: progress * path.lengthM, framing, bearingDeg: (Math.atan2(ahead.x, -ahead.z) * 180) / Math.PI }
    })
  }, [path, frame, engine, camera, controls, clock, follow])

  // The camera keyframe the playhead is on (reached with the arrows) follows the view while it is moved with the mouse:
  // each move of the camera writes its pose into the key, live, so the inspector shows it; one undo step per gesture.
  const keyGestureRef = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (!path || path.count === 0 || !frame || !controls?.addEventListener) return
    const follow = () => {
      if (!keyGestureRef.current) return
      const { playback } = useAppStore.getState()
      const current = clockRef.current
      const key = keyAt(current.cameraKeys, Math.min(playback.timeS ?? current.timeAtProgress(playback.progress), current.totalTime()))
      const captured = key && captureKey()
      if (key && captured) editFilm((f) => ({ film: updateCameraKey(f, key.id, captured.framing) }), { step: false })
    }
    const start = () => {
      keyGestureRef.current ??= getSettingsHistory().beginGesture()
      // the hand takes the camera over: no more bank (the film's roll is not a key's)
      camera.up.set(0, 1, 0)
    }
    const end = () => {
      follow()
      keyGestureRef.current?.()
      keyGestureRef.current = null
    }
    controls.addEventListener?.('start', start)
    controls.addEventListener?.('change', follow)
    controls.addEventListener?.('end', end)
    return () => {
      controls.removeEventListener?.('start', start)
      controls.removeEventListener?.('change', follow)
      controls.removeEventListener?.('end', end)
    }
  }, [path, frame, controls, camera])

  useFrame(({ camera, size, gl, controls: orbit }, delta) => {
    setMarkerViewportHeight(size.height)
    const store = useAppStore.getState()
    const { playing, speed } = store.playback
    const { settings } = store
    setMarkerReferenceDistance(path && path.count > 0 ? flightDistanceM(path, settings.camera) : null)
    // after a change of the film, keep the film time (the timeline edits in film time) and take its progress
    if (clockRef.current !== clock) {
      clockRef.current = clock
      const { timeS } = store.playback
      if (timeS !== null) {
        const t = Math.min(timeS, clock.totalTime())
        store.setProgress(clock.progressAtTime(t), t < clock.totalTime() ? t : null)
      }
    }
    if (playing) {
      const { progress, timeS } = useAppStore.getState().playback
      // resynchronise after a scrub or a change of the film (no film time)
      const from = timeS === null ? clock.positionAt(progress) : { timeS, progress }
      const position = clock.advance(from, frameDelta(delta), speed)
      // the work area loops: past its out point the playback comes back to the in point
      const area = clampWorkArea(store.workArea, clock.totalTime())
      const wrapped = area ? loopTime(from.timeS, position.timeS, area) : null
      if (wrapped !== null) store.setProgress(clock.progressAtTime(wrapped), wrapped)
      // the film ends at its total time, after the closing: without a film time, progress 1 stops the playback
      else store.setProgress(position.progress, position.timeS < clock.totalTime() ? position.timeS : null)
    }
    const { progress, timeS: storedTimeS } = useAppStore.getState().playback
    const timeS = storedTimeS ?? clock.timeAtProgress(progress)

    const orbitControls = orbit as unknown as DefaultControls | null
    if (orbitControls) orbitControls.enabled = !playing
    const marker = markerRef.current
    const leaving = fadeRef.current
    if (!marker || !leaving) return
    if (!path || path.count === 0 || !frame) {
      marker.visible = false
      leaving.visible = false
      showSummit(null)
      return
    }

    // the highlighted region a 'situation' shot frames, once loaded (osm/region.ts)
    const region = useRegionStore.getState().frame
    // the export places its camera with the same function
    const aspect = size.height > 0 ? size.width / size.height : 1
    const view = filmViewAt(path, clock, progress, timeS, frame, engine, aspect, follow)
    marker.visible = true
    const markerOpacity = view.markerOpacity ?? 1
    showSummit(view)
    const relief = reliefShare(sceneOpening(clock), timeS)
    const flatY = useOpeningStore.getState().relief.plan?.view.target.y ?? 0
    flatten(engine?.group, relief, flatY)
    flatten(draped.current, relief, flatY, FLAT_LIFT_M.draped)
    flatten(lines.current, relief, flatY, FLAT_LIFT_M.track)
    // the look around the horizon, or up at the title behind the mountains, is lower than the free camera may go: its limit
    // would move the paused view off the film's
    if (orbitControls) orbitControls.maxPolarAngle = view.skylineOf || showsHorizon(sceneOpening(clock), timeS) ? Math.PI : MAX_POLAR_ANGLE_RAD

    const applied = appliedSettingsRef.current
    const cameraChanged =
      settings.camera !== applied.camera ||
      settings.flyoverDurationS !== applied.flyoverDurationS ||
      settings.film !== applied.film ||
      settings.race !== applied.race ||
      settings.labels.photoPins !== applied.labels.photoPins ||
      region !== appliedRegionRef.current
    const placed = appliedRef.current
    // the turn towards a photo's pin follows the film time, even while the marker holds
    const timed = viewMovesWithTime(clock, timeS, settings.camera) || pinsMoveWithTime(settings.labels, settings.film)
    const moved = progress !== placed.progress || ((timed || placed.timed) && timeS !== placed.timeS)
    const { returns } = useHandViewStore.getState()
    const returning = returns !== returnsRef.current
    returnsRef.current = returns
    if (playing || moved || cameraChanged || returning) {
      appliedRef.current = { progress, timeS, timed }
      appliedSettingsRef.current = settings
      appliedRegionRef.current = region
      camera.position.copy(view.position)
      lookAtView(camera, view)
      orbitControls?.target.copy(view.target)
    }
    // not the film's camera: moved away by the user (the button « Revenir à la vue du film » shows); a lift of the
    // camera over sharper relief tiles (a few metres) is not a move
    const off = camera.position.distanceTo(view.position)
    useHandViewStore.getState().setAway(off > Math.max(HAND_MOVE_MIN_M, HAND_MOVE_SHARE * view.position.distanceTo(view.target)))
    // after the camera move: the figure faces the way the track runs in this very frame; the colour, figure and name
    // of the track under the marker (the stage « À la suite »)
    const under = trackUnderMarker(store.tracks, settings.race, progress)?.track ?? track
    const imageOf = (id: string) => useMediaStore.getState().table[id]?.data ?? ''
    const blend = markerAt(settings.film, settings.marker, progress * path.lengthM, markerFadeM(path.lengthM, clock.flightS), imageOf)
    const exposureGain = 1 / gl.toneMappingExposure
    // the figure turns round over FIGURE_TURN_S: the film camera that long ago tells where the track ran then (the
    // racers read it too); not while the camera is the user's (moved away from the film's by orbiting a paused film)
    const pastS = timeS - FIGURE_TURN_S
    const figure = settings.marker.kind === 'figurine' || blend.from.kind === 'figurine' || blend.to.kind === 'figurine'
    const past = figure && off < 1 ? filmViewAt(path, clock, clock.progressAtTime(Math.max(0, pastS)), Math.max(0, pastS), frame, engine, aspect, follow) : null
    showPastView(pastS, past)
    const distanceAt = (t: number) => clock.progressAtTime(Math.max(0, t)) * path.lengthM
    const draw = (sprite: Sprite, look: MarkerSettings, weight: number): number => {
      const heading = look.kind === 'figurine' ? figureHeading(path, distanceAt, timeS, view.marker, frame, camera, past, settings.exaggeration) : null
      const colors = leadMarkerColors(look, under?.color ?? '#FFFFFF')
      const shown = markerLook(look, under, true, markerImages.get(look.image) ?? null)
      const heightBalls = placeMarker(
        sprite,
        view.marker,
        camera,
        shown,
        colors,
        heading?.facing ?? 1,
        exposureGain,
        timeS,
        heading?.lean,
        shown.animated ? figureMotion(clock, timeS) : undefined,
      )
      pullMarkerForward(sprite, camera)
      setMarkerOpacity(sprite, weight * markerOpacity)
      return heightBalls
    }
    // a change of look: the new one fades in over the old, which stays opaque until it is settled
    leaving.visible = blend.mix < 1 && markerOpacity > 0
    if (leaving.visible) draw(leaving, blend.from, 1)
    // a figurine with a 3D model (`model3d`) is that model, standing on its point and facing along the track, in place of its sprite
    const models = modelsRef.current
    for (const model of models.values()) model.root.visible = false
    const wanted = markerLook(blend.to, under, true)
    const group = modelGroupRef.current
    let modelShown = false
    if (group && blend.to.kind === 'figurine' && blend.to.model3d && markerOpacity > 0 && hasMarkerModel(wanted.figure)) {
      let model = models.get(wanted.figure)
      if (!model) {
        model = createMarkerModel(wanted.figure) ?? undefined
        if (model) {
          models.set(wanted.figure, model)
          group.add(model.root)
        }
      }
      if (model) {
        modelShown = true
        // the colour of the track, unless the disc colour was changed from the ink of the badges (a model has no disc)
        const own = blend.to.figureColor === DEFAULT_MARKER.figureColor ? '' : blend.to.figureColor
        const colors = leadMarkerColors({ ...blend.to, figureColor: own }, under?.color ?? '#FFFFFF')
        const fill = litColor(colors.badgeFill, exposureGain, modelFill)
        model.setColor(fill.r, fill.g, fill.b)
        // its own colours, or the colour of the track (or the figure colour chosen by hand) on its main part; the racers keep the colour of their track (RaceMarkers.tsx)
        model.setNatural?.(blend.to.modelColors === 'natural')
        model.setAccent?.(blend.to.accentColor)
        if (model.setLight) {
          const light = litColor('#FFFFFF', exposureGain, modelFill)
          model.setLight(light.r, light.g, light.b)
        }
        model.pose(wanted.animated ? figureStride(clock, timeS) : MODEL_REST_PHASE)
        trackDirection(path, distanceAt(timeS), view.marker, frame, settings.exaggeration, modelAhead)
        // the same place and size on screen as the sprite, pulled towards the camera so the slope under it never sinks it
        const height = MODEL_BALLS * markerRadius(camera, view.marker, blend.to.size)
        const distance = camera.position.distanceTo(view.marker)
        const pull = distance > 0 ? 1 - Math.min(MARKER_DEPTH_PULL_M, distance / 2) / distance : 1
        modelAt.copy(view.marker).sub(camera.position).multiplyScalar(pull).add(camera.position)
        standModel(model, modelAt, modelAhead, height * pull)
        model.root.visible = true
      }
    }
    // the sprite stays hidden while the model stands in for it
    marker.visible = !modelShown && markerOpacity > 0
    const drawnBalls = marker.visible ? draw(marker, blend.to, blend.mix) : 1
    // where the panel of « Donnée au-dessus du marqueur » stands: above a 3D model, or above the ball or the badge
    leadMarkerAnchor.shown = markerOpacity > 0
    leadMarkerAnchor.position.copy(view.marker)
    leadMarkerAnchor.radius = markerRadius(camera, view.marker, blend.to.size)
    leadMarkerAnchor.heightBalls = modelShown ? MODEL_BALLS : drawnBalls
  })

  // unlit and drawn over the terrain (cut by the relief in front of it): readable on the track colour and on dark forest alike
  return (
    <>
      <group ref={modelGroupRef} name="flyover-marker-model" />
      <sprite ref={fadeRef} name="flyover-marker-from" visible={false} renderOrder={2}>
        <spriteMaterial depthWrite={false} />
        {/* its shadow on the ground (`placeMarker`) */}
        <sprite name="marker-shadow" renderOrder={1.9}>
          <spriteMaterial depthWrite={false} />
        </sprite>
      </sprite>
      <sprite ref={markerRef} name="flyover-marker" visible={false} renderOrder={2}>
        <spriteMaterial depthWrite={false} />
        {/* its shadow on the ground (`placeMarker`) */}
        <sprite name="marker-shadow" renderOrder={1.9}>
          <spriteMaterial depthWrite={false} />
        </sprite>
      </sprite>
    </>
  )
}
