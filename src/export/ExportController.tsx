/**
 * ExportController — renders the film offline, frame by frame, when the export store receives a request.
 * Mounted inside the R3F canvas, inside TerrainLayer (it needs the terrain engine). See docs/architecture/export.md "Video export".
 *
 * During an export: playback paused, frameloop 'never' (frames are drawn by `advance` only), renderer and camera at
 * the video size with a pixel ratio of 1, pointer events off. Each frame is rendered until the view has its tiles
 * (capture.ts), composed with the overlay into an OffscreenCanvas and encoded. A frame whose tiles cannot be had (given
 * up on, or still loading at the timeout) stops the export with the tiles named. Everything is restored afterwards, on
 * success, error or cancel.
 *
 * Motion blur (`settings.lens.shutter`): one render per sub-frame of the open shutter, averaged by the composer's
 * shutter effect. `overlayOnly` skips the scene and encodes the overlay with its transparency, frame for frame.
 */
import { deviceBudget, type DeviceBudget } from '../core/deviceBudget'
import { errorMessage } from '../core/errors'
import { useEffect, useRef } from 'react'
import { useThree, type RootState } from '@react-three/fiber'
import { PerspectiveCamera, Vector3 } from 'three'
import type { Camera, Quaternion, WebGLRenderer } from 'three'
import { EffectComposer } from 'postprocessing'
import type { LocalFrame, TerrainEngine } from '../core/types'
import { filmSoundtrack } from './soundtrack'
import type { FilmClock } from '../film/clock'
import { pinsMoveWithTime } from '../film/photoPins'
import type { CameraView } from '../flyover/camera'
import { CAMERA_FOV_DEG } from '../flyover/cameraSettings'
import { lookAtView, overviewView, viewMovesWithTime } from '../flyover/filmCamera'
import { filmTrackOf, playsBilan } from '../flyover/sequence'
import { smoothedTrackPath } from '../flyover/smooth'
import { junctionBlendAt, nightAt } from '../flyover/sun'
import { loadOverlayFonts } from '../overlay/assets'
import { filmTextMotion, motionState, overlayTime, overlayTimedState } from '../overlay/draw'
import { loadFrameMedia, overlayExtras, releaseFrameMedia, sceneHiddenAt } from '../overlay/exportOverlay'
import { filmViewAt } from '../scene/filmView'
import { labelsFading } from '../scene/labelRects'
import { reliefClearance } from '../scene/markerSprite'
import { adaptiveShutterSamples, sameShot, setShutterSubFrame, shutterSamples } from '../scene/lens'
import { markerKeysMoveWithTime } from '../film/markerKeys'
import { globePending } from '../scene/GlobeSurface'
import { lastShadowPass, resetShadowPass } from '../scene/terrainShadow'
import { chosenOpening, openingReady } from '../scene/openingStore'
import { whenMarkerModelsLoaded } from '../scene/markerGlbKit'
import { useTerrainContext } from '../scene/terrainContext'
import type { HeightSampler } from '../flyover/flights'
import { useFilmClock } from '../scene/usePacing'
import { useHandViewStore } from '../scene/handView'
import { wakeScene } from '../scene/renderOnDemand'
import { holdRegion } from '../osm/region'
import { holdSkylines } from '../osm/skyline'
import { useWaterStore } from '../osm/store'
import { useAppStore } from '../state/store'
import type { Settings } from '../state/store'
import { hostOf, viewTileFailures } from '../terrain/engine'
import { BACKGROUND_PRIORITY, getStoredTileReader, sessionTileFetcher, setStoredTileReader } from '../terrain/fetch'
import type { StoredTileReader } from '../terrain/fetch'
import { FILM_STORE_KEEP_S, FILM_STORE_MAX_BYTES, FILM_STORE_REUSE_S, createFilmTileStore, withFilmTiles } from './filmTileStore'
import type { FilmTileStore } from './filmTileStore'
import { maxRequestsFor } from '../terrain/sources'
import { ERROR_TARGET_PX, engineAreaFor, engineOptionsFromSettings, usesRegionView } from '../scene/terrainLayerSetup'
import {
  DEFAULT_SETTLE,
  REPLACE_EPSILON,
  composeFrame,
  composeOverlayFrame,
  fillSky,
  ExportStalledError,
  GPU_RECOVERY_ATTEMPTS,
  renderSettledFrame,
  tileFailureMessage,
  wait,
  watchContextLoss,
  within,
  yieldToEventLoop,
  type DrawOverlay,
  type FrameOutcome,
} from './capture'
import { gpuWaitSetting, noEncodingTest, waitsForGpuFor } from './diagnostic'
import { ExportCanceledError, type VideoEncodeSession } from './encoder'
import { createSequenceEncoder, sequencePattern } from './sequenceEncoder'
import { createGpuTimer, waitForGpu } from './gpuTimer'
import { createFrameHandover } from './handover'
import { mountResumeOffer } from '../ui/resumeBoot'
import { beginRun, keepsStoredExport, projectKey, remuxLimitMs, type ResumeRun } from './resume/session'
import { openStorage } from './resume/storage'
import { getPlatform } from '../platform'
import { shadowSummary, timingsSummary } from './history'
import { compositorAttributes, createExportEncoder } from './nativeEncoder'
import { isExportStep, setExportProbe, writeBreadcrumb } from './guard'
import { effectiveRender } from './qualityTier'
import { DEFAULT_ENCODING, VIDEO_CODEC_CHOICES, buildFrameSchedule, buildFrameTimes, exportLodHeight, type VideoCodecChoice } from './schedule'
import { planFilmTiles, sampleFilmPoses } from './filmTilePlan'
import type { FilmPose } from './filmTilePlan'
import { PRELOAD_AHEAD_TILES, PRELOAD_ALONGSIDE_CONCURRENCY, PRELOAD_MAX_BYTES, dataSaverOn, preloadTiles } from './tilePreload'
import {
  EMPTY_TIMINGS,
  REPORT_INTERVAL_MS,
  flushDrapes,
  throttledReporter,
  isExportBusy,
  registerLoopPreview,
  useExportStore,
  videoFileName,
  type LoopPreview,
  type ExportRequest,
  type ExportTimings,
  holdDrapes,
  setExportLoopTime,
  setExportSunHour,
} from './store'
import { DayMix } from './dayMix'
import { loopView, type LoopOrbit } from './dayLoop'
import { framedLoop, loopOrbit, posterDayView, type DayScene } from './dayView'
import { t } from '../i18n'

export interface ExportControllerProps {
  /** 2D overlay drawn over every frame (titles, widgets) */
  drawOverlay?: DrawOverlay
  /** the logos and card pictures of the overlay are decoded (`OverlayDrawer.ready`) */
  overlayReady?: () => Promise<void>
}

/** Upcoming frames are prefetched (offsets in the device budget) every PREFETCH_EVERY rendered frames. */
const PREFETCH_EVERY = 5
/** The frame after the one just drawn, prefetched before the wait for the GPU. */
const NEXT_FRAME = [1] as const
/**
 * And at most this often (ms) while a frame waits for its tiles: the network is mostly idle then, and each prefetch
 * only reaches one level deeper (the children of a tile are selected once it is loaded).
 */
const PREFETCH_WAIT_MS = 100
/** How long (ms) the views of the frames ahead are kept while the same frame waits (`prefetchAhead`). */
const PREFETCH_VIEWS_MS = 500
/** JPEG quality of still images (PNG is lossless) */
const STILL_JPEG_QUALITY = 0.92
/** Overview still (poster): the whole track seen from the south, north up like a map. */
const FROM_SOUTH = { target: new Vector3(0, 0, 0), position: new Vector3(0, 0, 1) }
/** Layer no camera renders: hides the progress marker on an overview still. */
const HIDDEN_LAYER = 31
/** Tasks waited at the end for the GPU timings of the last renders. */
const GPU_TIMER_FLUSH_POLLS = 8

interface RunDeps {
  get: () => RootState
  engine: () => TerrainEngine | null
  frame: () => LocalFrame | null
  overlay: () => DrawOverlay | undefined
  /** the logos and card pictures of the overlay are decoded: awaited before the first frame */
  overlayReady?: () => Promise<void>
  /** film clock of the preview (the request's schedule was built from it) */
  clock: () => FilmClock
  signal: AbortSignal
  /** memory budget of the device (default: this one) */
  budget?: Pick<DeviceBudget, 'kind' | 'exportTileKeepFrames' | 'exportPrefetchAhead'>
  /** wait for the GPU to finish each render before composing it (default: `waitsForGpuFor`, on a phone or tablet unless this tab asks otherwise) */
  waitsForGpu?: boolean
  /** fetches a tile of the film before its first frame (default: into the HTTP cache, `tilePreload.ts`) */
  preloadTile?: (url: string) => Promise<unknown>
}

const noDraw = () => undefined

/**
 * `run` with nothing drawn: neither the renderer nor the post-processing composers (R3F draws through one or the other)
 * render. The layers still update (useFrame), the camera included; the shadow map, the passes and the clouds wait for the
 * render that is captured.
 */
function withoutDrawing(gl: WebGLRenderer, run: () => void): void {
  const { render } = gl
  const composerRender = EffectComposer.prototype.render
  gl.render = noDraw
  EffectComposer.prototype.render = noDraw
  try {
    run()
  } finally {
    gl.render = render
    EffectComposer.prototype.render = composerRender
  }
}

/** One frame in this many is enough for the labels of a resumed « Boucle » (a tenth of a second at 30 fps). */
const RESUMED_LABELS_EVERY = 3

const direction = new Vector3()
const toTarget = new Vector3()

/**
 * Longest wait of each export step that does not depend on the network tiles (those have their own limit,
 * `DEFAULT_SETTLE`): past it the export stops with a message (`within`) instead of freezing. Far beyond what each step
 * takes on a slow phone.
 */
export const STEP_LIMIT_MS = {
  /** the faces of the overlay, the 3D models of the markers, the photos and clips of a frame */
  assets: 60_000,
  /** the soundtrack mixed for the whole film */
  soundtrack: 180_000,
  /** where a resumable export is kept: past this, the export goes on without being resumable */
  storage: 30_000,
  /** the encoder made, a frame handed over or encoded: a graphics card or an encoder that stopped answering */
  encoder: 120_000,
  /** the end of the file (last frames, the index of the video written to the file) */
  finish: 300_000,
}

/**
 * End of a failed or canceled export: nothing written is kept (the destination file is removed). `resumeFrom`: the
 * frames kept on the device for « Reprendre » (export/resume), offered at once with the error.
 */
/** The faces, the logos and the card pictures of the overlay, before the first frame. A picture that does not come is drawn without. */
async function overlayAssetsReady(deps: RunDeps, isCanceled: () => boolean): Promise<void> {
  if (!deps.overlay()) return
  // a canvas never downloads web fonts by itself
  await within(loadOverlayFonts(), STEP_LIMIT_MS.assets, () => t('export.controller.stalledFonts'), isCanceled)
  await within(deps.overlayReady?.() ?? Promise.resolve(), STEP_LIMIT_MS.assets, () => '', isCanceled).catch((error: unknown) => {
    if (error instanceof ExportCanceledError) throw error
  })
}

async function abandon(
  error: unknown,
  request: ExportRequest,
  session: VideoEncodeSession | null,
  canceled: boolean,
  resumeFrom: number | null = null,
): Promise<void> {
  await session?.cancel().catch(() => undefined)
  // also when failing before the encoder existed
  await request.destination?.discard().catch(() => undefined)
  if (error instanceof ExportCanceledError || canceled) useExportStore.getState().canceled()
  else useExportStore.getState().fail(errorMessage(error), resumeFrom)
}

/** The frame a stored export of the project now open would resume from, null when there is none. */
async function storedResumeFrame(key: string): Promise<number | null> {
  const manifest = await (await openStorage())?.readManifest().catch(() => null)
  if (!manifest || manifest.key !== key || manifest.frames <= 0 || manifest.frames >= manifest.frameCount) return null
  return manifest.frames
}

type Still = NonNullable<ExportRequest['still']>

/** Encodes the still image (composed by the poster when it has `compose`) and hands the result to the store. */
async function finishStill(request: ExportRequest, still: Still, view: OffscreenCanvas, missingTiles = 0): Promise<void> {
  useExportStore.getState().finalizing()
  const output = still.compose ? await still.compose(view) : view
  const blob = await output.convertToBlob({ type: still.type, quality: STILL_JPEG_QUALITY })
  // a browser without a JPEG encoder answers PNG
  const jpeg = blob.type === 'image/jpeg'
  useExportStore.getState().complete({
    url: URL.createObjectURL(blob),
    fileName: videoFileName(request.baseName, jpeg ? '.jpg' : '.png'),
    mimeType: blob.type,
    sizeBytes: blob.size,
    codec: jpeg ? 'jpeg' : 'png',
    incompleteFrames: 0,
    ...(missingTiles > 0 && { missingTiles }),
  })
}

/** A still whose view is drawn without the scene (`drawView`, flat map poster): no WebGL frame, nothing to restore. */
async function runDrawnStill(request: ExportRequest, still: Still, drawView: NonNullable<Still['drawView']>, signal: AbortSignal): Promise<void> {
  const abort = new AbortController()
  const isCanceled = () => signal.aborted || useExportStore.getState().cancelRequested
  const stop = useExportStore.subscribe(() => {
    if (isCanceled()) abort.abort()
  })
  signal.addEventListener('abort', () => abort.abort(), { once: true })
  try {
    const { view, missingTiles } = await drawView(abort.signal, (done, total) => useExportStore.getState().reportTiles(done, total))
    useExportStore.getState().reportFrame(1, performance.now())
    await finishStill(request, still, view, missingTiles)
  } catch (error) {
    await abandon(error, request, null, isCanceled())
  } finally {
    stop()
  }
}

/**
 * The overlay alone over a transparent background, at the frames of the film (`schedule`, `times`): nothing waits
 * for the terrain, no WebGL frame, no sound. Each frame is drawn anew (cheap in 2D), at the film time of the frame.
 */
async function runOverlayOnly(request: ExportRequest, deps: RunDeps, schedule: number[], times: number[]): Promise<void> {
  const exportStore = useExportStore.getState
  const { width, height } = request
  const clock = deps.clock()
  const drawOverlay = deps.overlay()
  const isCanceled = () => deps.signal.aborted || exportStore().cancelRequested
  const report = throttledReporter()
  let session: VideoEncodeSession | null = null
  try {
    useAppStore.getState().setPlaying(false)
    const compositor = new OffscreenCanvas(width, height)
    const ctx = compositor.getContext('2d', compositorAttributes())
    if (!ctx) throw new Error(t('export.controller.noCompositor'))
    await overlayAssetsReady(deps, isCanceled)
    session = await within(
      createExportEncoder(compositor, { ...request, transparent: true }),
      STEP_LIMIT_MS.encoder,
      () => t('export.controller.stalledEncoder'),
      isCanceled,
    )
    for (let i = 0; i < schedule.length; i++) {
      if (isCanceled()) throw new ExportCanceledError()
      // the page answers between two frames (the frames themselves are a few ms of 2D drawing)
      await yieldToEventLoop()
      const progress = schedule[i]
      await within(loadFrameMedia(times[i], progress), STEP_LIMIT_MS.assets, () => t('export.controller.stalledMedia', { frame: i + 1 }), isCanceled)
      composeOverlayFrame(ctx, { progress, time: overlayTime(clock, progress, times[i]) }, width, height, drawOverlay)
      await within(session.addFrame(i), STEP_LIMIT_MS.encoder, () => t('export.controller.stalledEncoder'), isCanceled)
      report(i + 1, performance.now(), undefined, i === schedule.length - 1)
    }
    exportStore().finalizing()
    writeBreadcrumb('export : finalisation du fichier')
    const { blob, sizeBytes } = await within(session.finish(), STEP_LIMIT_MS.finish, () => t('export.controller.stalledFinish'), isCanceled)
    exportStore().complete({
      url: blob && URL.createObjectURL(blob),
      fileName: request.destination?.fileName ?? videoFileName(request.baseName, session.extension),
      path: request.destination?.path,
      file: request.destination?.file,
      mimeType: session.mimeType,
      sizeBytes,
      codec: `${session.codec.container}/${session.codec.codec}`,
      hardware: session.codec.hardware,
      incompleteFrames: 0,
      note: t('export.controller.noteTransparent'),
    })
  } catch (error) {
    await abandon(error, request, session, isCanceled())
  } finally {
    releaseFrameMedia()
  }
}

/**
 * « Export de test sans encodage »: no encoder, frames dropped, and the end is an error with the frames rendered. A measure
 * of the cost of the layers (`probe`) is the exception: it ends normally, with no file, for the run that waits for it.
 */
function noEncodingSession(rendered: () => number, probe: boolean): VideoEncodeSession {
  return {
    codec: { container: 'mp4', codec: 'avc' },
    audioCodec: null,
    bitrate: 0,
    mimeType: '',
    extension: '',
    addFrame: async () => undefined,
    finish: async () => {
      if (probe) return { blob: null, sizeBytes: 0 }
      throw new Error(t('export.controller.testNoFile', { n: rendered() }))
    },
    cancel: async () => undefined,
  }
}

/** The encoding of a run, filled as it is set up, so that a failure of a later step knows what to keep or drop. */
interface EncoderState {
  session: VideoEncodeSession | null
  /** the encoded frames kept on the device, to resume the export after an interruption (export/resume) */
  resumeRun: ResumeRun | null
  /** first frame to render: 0, or where the stored export stops */
  startFrame: number
  /** the frame being encoded while the next one renders (`addFrame` reads the canvas before it awaits anything) */
  encoding: Promise<void> | null
}

/** The tiles of the film fetched ahead of its frames (`startTilePreload`), filled as the fetch is set up. */
interface FilmTiles {
  /** the tiles of the film fetched alongside the frames (`preloadTiles`), stopped once the film is rendered (`done`) */
  run: Promise<void> | null
  done: boolean
  /** the tiles fetched ahead, kept until the last frame that uses them (`filmTileStore.ts`); the reader it took the place of */
  store: FilmTileStore | null
  packs: StoredTileReader | null
}

type RunEnv = ReturnType<typeof prepareRun>
type FixedView = ReturnType<typeof createFixedView>
type FrameDriver = ReturnType<typeof createFrameDriver>

/**
 * What a run reads all along: the request and its frames, the scene as it was found (`saved`, put back by `restoreScene`)
 * and the counters of the run. `noEncoding`: « Export de test sans encodage ».
 */
function prepareRun(request: ExportRequest, deps: RunDeps, schedule: number[], times: number[], noEncoding: boolean) {
  const { width, height, fps } = request
  const { kind, exportTileKeepFrames, exportPrefetchAhead } = deps.budget ?? deviceBudget()
  // A computer queues the composition behind the render: the GPU keeps the order of its commands, so the frame is complete
  // when it is read, and the page goes on preparing the next one meanwhile. Waiting for the GPU first made every image
  // pay the CPU work and the GPU work one after the other (404 ms an image instead of 139 on the reference film).
  // Kept on a phone or tablet, where nobody measured the difference, and when asked for to time the GPU (`GPU_WAIT_KEY`,
  // which can also drop it on a phone: `?export-gpu-wait=off`).
  const waitsForGpu = deps.waitsForGpu ?? waitsForGpuFor(kind, gpuWaitSetting())
  const lodHeight = exportLodHeight(height)
  const filmClock = deps.clock()
  const three = deps.get()
  const canvas = three.gl.domElement
  const saved = {
    frameloop: three.frameloop,
    size: { ...three.size },
    dpr: three.viewport.dpr,
    progress: useAppStore.getState().playback.progress,
    timeS: useAppStore.getState().playback.timeS,
    pointerEvents: canvas.style.pointerEvents,
    objectFit: canvas.style.objectFit,
  }
  const isCanceled = () => deps.signal.aborted || useExportStore.getState().cancelRequested
  const {
    tracks,
    settings: { race },
  } = useAppStore.getState()
  const track = filmTrackOf(tracks, race)
  // the path FlyoverRig places the camera on
  const path = track ? smoothedTrackPath(track, useAppStore.getState().settings.trackStyle.smoothingM) : null
  const timings: ExportTimings = { ...EMPTY_TIMINGS }
  const startedAt = performance.now()
  const report = throttledReporter()
  // GPU time of the renders, where the browser has timer queries (diagnostic, gpuTimer.ts)
  const gl = three.gl as { getContext?: () => unknown }
  const glContext = typeof gl.getContext === 'function' ? gl.getContext() : null
  const gpuTimer = createGpuTimer(glContext)
  const readGpuTimer = () => {
    if (!gpuTimer) return
    gpuTimer.poll()
    timings.gpuMs = gpuTimer.totalMs
    timings.gpuRenders = gpuTimer.measured
  }
  return {
    request,
    deps,
    schedule,
    times,
    noEncoding,
    width,
    height,
    fps,
    exportTileKeepFrames,
    exportPrefetchAhead,
    waitsForGpu,
    lodHeight,
    filmClock,
    three,
    canvas,
    saved,
    isCanceled,
    path,
    timings,
    startedAt,
    report,
    glContext,
    gpuTimer,
    readGpuTimer,
  }
}

/** The track on its relief as it is loaded now, null without one. */
function dayScene(path: DayScene['path'] | null, { frame, engine }: Pick<RunDeps, 'frame' | 'engine'>): DayScene | null {
  const local = frame()
  const terrain = engine()
  if (!path || path.count === 0 || !local) return null
  const { exaggeration } = useAppStore.getState().settings
  const sample: HeightSampler | null = terrain ? (lon, lat) => terrain.sampleHeight(lon, lat) : null
  return { path, frame: local, sample, exaggeration, clearanceAt: reliefClearance(terrain, local, exaggeration) }
}

const targetOf = (three: RootState) => (three.controls as unknown as { target?: Vector3 } | null)?.target

function placeCamera(three: RootState, view: CameraView): void {
  three.camera.position.copy(view.position)
  lookAtView(three.camera, view)
  targetOf(three)?.copy(view.target)
}

/** Longest wait of the preview for the relief around the track, and time for the view just placed to ask for it. */
const PREVIEW_RELIEF_MS = 6000
const PREVIEW_ASK_MS = 300

/**
 * « Boucle » in the preview: its first frame, before the export. The automatic turn is chosen as the export does, from the
 * overview once its relief is there, and kept while the sliders move; the scene keeps its own light.
 */
function createLoopPreview(deps: Pick<RunDeps, 'get' | 'frame' | 'engine'>): LoopPreview {
  let auto: { key: string; orbit: LoopOrbit } | null = null
  let turn = 0
  return {
    show: async (aspect) => {
      const mine = ++turn
      const stale = () => mine !== turn || isExportBusy(useExportStore.getState().phase)
      const { tracks, settings } = useAppStore.getState()
      const track = filmTrackOf(tracks, settings.race)
      const path = track ? smoothedTrackPath(track, settings.trackStyle.smoothingM) : null
      const key = JSON.stringify([tracks.map(({ id }) => id), aspect, settings.exaggeration, settings.trackStyle.smoothingM, settings.race])
      if (!path) return null
      if (auto?.key !== key) {
        const scene = dayScene(path, deps)
        if (!scene) return null
        placeCamera(deps.get(), overviewView(path, scene.frame, scene.sample, scene.exaggeration, aspect, FROM_SOUTH))
        wakeScene()
        const from = performance.now()
        do {
          await wait(PREVIEW_ASK_MS)
          if (stale()) return undefined
        } while ((deps.engine()?.stats.pendingTiles ?? 0) > 0 && performance.now() - from < PREVIEW_RELIEF_MS)
        const loaded = dayScene(path, deps)
        if (!loaded) return null
        auto = { key, orbit: loopOrbit(loaded, aspect) }
      }
      if (stale()) return undefined
      const { orbit, limits } = framedLoop(auto.orbit, settings.loop, dayScene(path, deps)?.clearanceAt ?? null)
      placeCamera(deps.get(), loopView(orbit, 0))
      useExportStore.setState({ previewsLoop: true })
      wakeScene()
      return limits
    },
    hide: () => {
      turn++
      useExportStore.setState({ previewsLoop: false })
      // an export places the camera itself, and puts it back
      if (!isExportBusy(useExportStore.getState().phase)) useHandViewStore.getState().returnToFilm()
    },
  }
}

/**
 * Views the film does not place: the overview (poster) or the camera as it is now (stills), the turn of « Boucle »
 * (`viewAt`). The progress, hence the rig, stays put (`on`);
 * the camera is placed before every render (`place`) and put back afterwards (`restore`), the progress marker hidden
 * meanwhile (`hideMarker`).
 */
function createFixedView({ request, deps, three, path, width, height }: RunEnv) {
  const overview = request.still?.overview === true
  const { loop, durationS } = request
  const fixedView = overview || request.still?.camera === true || loop !== undefined
  const controlsTarget = () => targetOf(deps.get())
  const savedView = fixedView
    ? { position: three.camera.position.clone(), quaternion: three.camera.quaternion.clone(), target: controlsTarget()?.clone() }
    : null
  const marker = fixedView && request.still?.marker !== true ? three.scene.getObjectByName('flyover-marker') : undefined
  const markerLayers = marker?.layers.mask
  const framing = request.still?.framing ?? path
  let orbit: LoopOrbit | null = null
  const viewAt = (timeS: number) => orbit && loopView(orbit, timeS / durationS)
  let held: { position: Vector3; quaternion: Quaternion } | null = null
  const placeFixedView = (timeS: number | null, second: boolean) => {
    const { camera } = deps.get()
    const view = viewAt(timeS ?? 0)
    if (loop && view) {
      const light = loop((timeS ?? 0) / durationS)
      setExportSunHour(second && light.over ? light.over.hour : light.hour)
      setExportLoopTime(timeS)
      placeCamera(deps.get(), view)
      return
    }
    if (held) {
      camera.position.copy(held.position)
      camera.quaternion.copy(held.quaternion)
      return
    }
    // a « Boucle » whose turn is not chosen yet: the overview, which loads the relief to choose it on
    if (!overview && !loop) {
      if (savedView) {
        camera.position.copy(savedView.position)
        camera.quaternion.copy(savedView.quaternion)
      }
      return
    }
    const scene = dayScene(framing, deps)
    if (!scene) return
    const placed = request.still?.hours
      ? posterDayView(scene, width / height)
      : overviewView(scene.path, scene.frame, scene.sample, scene.exaggeration, width / height, FROM_SOUTH)
    placeCamera(deps.get(), placed)
  }
  return {
    on: fixedView,
    overview,
    framing,
    viewAt,
    /** chooses the turn of a « Boucle », once: finer relief coming in would make it jump */
    chooseTurn: () => {
      const scene = dayScene(framing, deps)
      orbit = scene && framedLoop(loopOrbit(scene, width / height), useAppStore.getState().settings.loop, scene.clearanceAt).orbit
    },
    /** which turn the stored frames of a « Boucle » show: they cannot be continued with another one */
    key: () => (orbit ? `/boucle ${[...orbit.centre, orbit.radiusM, orbit.heightM].map(Math.round).join(' ')}` : ''),
    place: placeFixedView,
    /** the next renders keep this exact view, whatever finer relief comes in: they are mixed with the first one */
    hold: () => {
      const { camera } = deps.get()
      held = { position: camera.position.clone(), quaternion: camera.quaternion.clone() }
    },
    // its shadow too: a child has its own layers
    hideMarker: () => marker?.traverse((part) => part.layers.set(HIDDEN_LAYER)),
    restore: (camera: Camera) => {
      setExportSunHour(null)
      setExportLoopTime(null)
      if (markerLayers !== undefined) marker?.traverse((part) => (part.layers.mask = markerLayers))
      if (savedView) {
        camera.position.copy(savedView.position)
        camera.quaternion.copy(savedView.quaternion)
        if (savedView.target) controlsTarget()?.copy(savedView.target)
      }
    },
  }
}

/**
 * What renders one frame: the video size kept on the canvas, the clock of the scene, the wait for the tiles and the
 * look-ahead of the frames to come (`frameDeps`, read by `renderSettledFrame`). `live` is what the stages of the run
 * read and write as the frames go.
 */
function createFrameDriver(env: RunEnv, fixed: FixedView) {
  const { request, deps, schedule, times, width, height, fps, exportPrefetchAhead, lodHeight, filmClock, canvas, saved, isCanceled, path, timings } = env
  const { gpuTimer, readGpuTimer } = env
  const exportStore = useExportStore.getState
  const live = {
    /** film time set with every progress (a still keeps the current one) */
    frameTimeS: saved.timeS,
    /** frame whose tiles are waited for: the prefetches of its waits look ahead of it */
    waitingFrame: 0,
    /** a still reports its tiles: the most pending seen, and how many of them came */
    peakPending: 0,
    /** re-drapes that ran since the last breadcrumb */
    drapes: 0,
    /** « Boucle »: the frame is drawn again in the light that dissolves over the first */
    secondLight: false,
  }
  // Video size, re-applied before every render: a window resize or a re-render of <Canvas> resets them.
  const applyVideoSize = () => {
    const state = deps.get()
    if (state.viewport.dpr !== 1) state.setDpr(1)
    if (state.size.width !== width || state.size.height !== height) {
      state.setSize(width, height, saved.size.top, saved.size.left)
    }
    canvas.style.width = '100%'
    canvas.style.height = '100%'
    canvas.style.objectFit = 'contain'
  }

  let clock = 0
  const advance = (final: boolean) => {
    const t0 = performance.now()
    const app = useAppStore.getState()
    if (app.playback.playing) app.setPlaying(false)
    applyVideoSize()
    clock += 1 / fps
    if (fixed.on) fixed.place(live.frameTimeS, live.secondLight)
    if (!final) {
      // the layers update and the terrain selects its tiles; the frame is drawn once they are in (capture.ts)
      withoutDrawing(deps.get().gl, () => deps.get().advance(clock))
      timings.renderMs += performance.now() - t0
      return
    }
    readGpuTimer()
    gpuTimer?.begin()
    resetShadowPass()
    try {
      deps.get().advance(clock)
    } finally {
      gpuTimer?.end()
    }
    timings.renders++
    timings.shadowTiles += lastShadowPass.tiles
    timings.shadowTriangles += lastShadowPass.triangles
    timings.shadowOffscreenTiles += lastShadowPass.offscreenTiles
    timings.shadowOffscreenTriangles += lastShadowPass.offscreenTriangles
    timings.renderMs += performance.now() - t0
  }

  let tilesReportedAt = -Infinity
  let prefetchedAt = -Infinity
  const timedWait = async (ms: number) => {
    const t0 = performance.now()
    if (t0 - prefetchedAt >= PREFETCH_WAIT_MS) {
      prefetchedAt = t0
      prefetchAhead(live.waitingFrame)
    }
    if (request.still && t0 - tilesReportedAt >= REPORT_INTERVAL_MS) {
      tilesReportedAt = t0
      const pending = frameDeps.pendingTiles()
      live.peakPending = Math.max(live.peakPending, pending)
      exportStore().reportTiles(live.peakPending - pending, live.peakPending)
    }
    await wait(ms)
    timings.waitMs += performance.now() - t0
  }

  // Distance between the camera in use and the placement the rig would compute with the terrain loaded now.
  const cameraDrift = () => {
    // a fixed view is placed again before every render
    if (fixed.on) return 0
    const frame = deps.frame()
    if (!path || path.count === 0 || !frame) return 0
    const camera = deps.get().camera
    const { progress, timeS } = useAppStore.getState().playback
    const view = filmViewAt(path, filmClock, progress, timeS, frame, deps.engine(), width / height)
    camera.getWorldDirection(direction)
    toTarget.subVectors(view.target, camera.position)
    const offAxis = toTarget.addScaledVector(direction, -toTarget.dot(direction)).length()
    return Math.max(camera.position.distanceTo(view.position), offAxis)
  }

  // Ask the engine for the tiles of upcoming frames (`offsets` after frame `i`), after the current view's (bounded by the engine).
  const prefetchCamera = new PerspectiveCamera()
  let aheadViews: { frame: number; at: number; views: Map<number, { position: Vector3; target: Vector3; rollRad?: number }> } = {
    frame: -1,
    at: 0,
    views: new Map(),
  }
  const prefetchAhead = (i: number, offsets: readonly number[] = exportPrefetchAhead) => {
    const engine = deps.engine()
    const frame = deps.frame()
    const camera = deps.get().camera as PerspectiveCamera
    if (!engine?.prefetch || !path || path.count === 0 || !frame || !camera.isPerspectiveCamera) return
    prefetchCamera.copy(camera, false)
    // while a frame waits for its tiles, the look-ahead is asked again ten times a second with the same frames: their
    // views (placed above the relief, a costly sampling) are computed again every PREFETCH_VIEWS_MS only
    const now = performance.now()
    if (aheadViews.frame !== i || now - aheadViews.at > PREFETCH_VIEWS_MS) aheadViews = { frame: i, at: now, views: new Map() }
    for (const ahead of offsets) {
      const j = i + ahead
      if (j >= schedule.length) break
      let view = aheadViews.views.get(j)
      if (!view) {
        const placed: CameraView & { rollRad?: number } =
          fixed.viewAt(times[j]) ?? filmViewAt(path, filmClock, schedule[j], times[j], frame, engine, width / height)
        view = { position: placed.position.clone(), target: placed.target.clone(), rollRad: placed.rollRad }
        aheadViews.views.set(j, view)
      }
      prefetchCamera.position.copy(view.position)
      lookAtView(prefetchCamera, view)
      engine.prefetch(prefetchCamera, lodHeight, j)
    }
  }

  const frameDeps = {
    advance,
    // what TerrainLayer does in a render (the only data requested per view), for the camera of the last render
    updateTiles: () => {
      const camera = deps.get().camera as PerspectiveCamera
      if (camera.isPerspectiveCamera) deps.engine()?.update(camera, lodHeight)
    },
    pendingTiles: () => {
      const stats = deps.engine()?.stats
      return (stats ? (stats.pendingVisibleTiles ?? stats.pendingTiles) : 0) + globePending()
    },
    missingTiles: () => deps.engine()?.stats.missingVisibleTiles ?? 0,
    flushDrapes: () => {
      const ran = flushDrapes()
      if (ran) live.drapes++
      return ran
    },
    now: () => performance.now(),
    wait: timedWait,
    isCanceled,
    setProgress: (p: number) => {
      if (!fixed.on) useAppStore.getState().setProgress(p, live.frameTimeS)
    },
    cameraDrift,
  }

  /** A frame (1-based `frame`) without its terrain: counted, logged with its tiles, and the export stops. */
  const tilesFailed = (outcome: Exclude<FrameOutcome, 'complete'>, frame: number): Error => {
    if (outcome === 'timeout') timings.timeouts++
    else timings.givenUp++
    const failures = viewTileFailures(deps.engine())
    const message = tileFailureMessage(outcome, frame, failures, frameDeps.pendingTiles(), DEFAULT_SETTLE.timeoutMs)
    console.error(`[export] ${message}`, failures)
    writeBreadcrumb(`export : tuiles ${outcome === 'timeout' ? 'en retard' : 'abandonnées'} à l'image ${frame}`)
    return new Error(message)
  }
  return { live, applyVideoSize, prefetchAhead, frameDeps, tilesFailed }
}

/** One still image: its media, the frame once its tiles are in, then the file. */
async function renderStill(
  env: RunEnv,
  driver: FrameDriver,
  fixed: FixedView,
  still: Still,
  compositor: OffscreenCanvas,
  ctx: OffscreenCanvasRenderingContext2D,
) {
  const { request, deps, schedule, width, height, filmClock, canvas, saved, isCanceled } = env
  const { live, frameDeps, tilesFailed } = driver
  const exportStore = useExportStore.getState
  const { progress, compose } = still
  const time = overlayTime(filmClock, progress, saved.timeS)
  // pictures and video frames decoded before the render: composing must follow it in the same task
  if (!compose) await within(loadFrameMedia(time.timeS, progress), STEP_LIMIT_MS.assets, () => t('export.controller.stalledMedia', { frame: 1 }), isCanceled)
  const { hours } = still
  const mix = hours && new DayMix(width, height, hours.length)
  if (hours) useExportStore.setState({ frameCount: hours.length })
  try {
    for (let k = 0; k < (hours?.length ?? 1); k++) {
      if (hours) {
        // the page paints the progress and takes a click on « Annuler »: with its tiles in, a render never waits
        await yieldToEventLoop()
        if (isCanceled()) throw new ExportCanceledError()
        setExportSunHour(hours[k])
      }
      const outcome = await renderSettledFrame(schedule[0], frameDeps)
      if (outcome !== 'complete') throw tilesFailed(outcome, 1)
      if (mix) {
        mix.add(canvas, k)
        fixed.hold()
      }
      // a composed still (poster) draws its own text instead of the film overlay
      else composeFrame(ctx, canvas, { progress, time }, width, height, compose ? undefined : deps.overlay())
      exportStore().reportTiles(live.peakPending, live.peakPending)
      exportStore().reportFrame(k + 1, performance.now())
    }
  } finally {
    setExportSunHour(null)
  }
  mix?.write(ctx)
  await finishStill(request, still, compositor)
}

/**
 * What the film is encoded with: its soundtrack, the frames kept on the device to resume it (`enc.resumeRun`), the
 * encoder (`enc.session`) and the way the frames are handed to it.
 */
async function openEncoder(
  env: RunEnv,
  driver: FrameDriver,
  fixed: FixedView,
  enc: EncoderState,
  settings: Settings,
  compositor: OffscreenCanvas,
  ctx: OffscreenCanvasRenderingContext2D,
) {
  const { request, deps, schedule, noEncoding, width, height, fps, isCanceled, timings } = env
  const { live } = driver
  // the soundtrack from the first frame: film time 0 comes after the frames held at the start; an extract
  // (`request.window`) starts at the film time of its first frame instead
  // an image sequence has no sound, nor a loop: the music would be cut at each turn
  const audio =
    request.sequence || request.probe || request.loop
      ? null
      : await within(
          filmSoundtrack(
            settings.film,
            Math.round(request.holdStartS * fps) / fps,
            schedule.length / fps,
            request.encoding?.loudnessLufs ?? null,
            request.window ? (env.times[0] ?? 0) : 0,
          ),
          STEP_LIMIT_MS.soundtrack,
          () => t('export.controller.stalledSound'),
          isCanceled,
        )
  if (isCanceled()) throw new ExportCanceledError()
  // the web video export keeps its packets on the device; where the browser has no storage for it, nothing is kept
  // a draft or an extract keeps nothing: it would replace the final film's frames kept to resume
  if (!noEncoding && !request.sequence && !request.probe && !request.draft && !request.window && getPlatform().capabilities.videoEncoder === 'webcodecs') {
    // storage that does not answer: the export goes on, without being resumable
    const begin = async (): Promise<ResumeRun | null> => {
      const storage = await openStorage()
      if (!storage) return null
      const job = { key: projectKey() + fixed.key(), width, height, fps, frameCount: schedule.length, name: request.baseName }
      const run = await beginRun(storage, job, request.resumeStored === true)
      // a continued export keeps the codec it was begun with (VP8, the fallback, cannot be asked for: start over)
      return run.codec && !VIDEO_CODEC_CHOICES.includes(run.codec as VideoCodecChoice) ? beginRun(storage, job, false) : run
    }
    enc.resumeRun = await within(begin(), STEP_LIMIT_MS.storage, () => '', isCanceled).catch((error: unknown) => {
      if (error instanceof ExportCanceledError) throw error
      writeBreadcrumb('export : stockage de reprise indisponible')
      return null
    })
    if (enc.resumeRun) {
      enc.startFrame = enc.resumeRun.startFrame
      if (enc.startFrame > 0) writeBreadcrumb(`export : reprise à l'image ${enc.startFrame + 1} / ${schedule.length}`)
    }
  }
  // WebCodecs, else the system's ffmpeg (desktop app on Linux); the test without encoding ends on its message
  const session = noEncoding
    ? noEncodingSession(() => timings.rendered, request.probe === true)
    : request.sequence
      ? createSequenceEncoder(compositor, request.sequence.folder, request.baseName)
      : await within(
          createExportEncoder(compositor, {
            ...request,
            audio,
            resume: enc.resumeRun?.hooks,
            ...(enc.resumeRun?.codec && { encoding: { ...(request.encoding ?? DEFAULT_ENCODING), codec: enc.resumeRun.codec as VideoCodecChoice } }),
          }),
          // a continued export hands its stored packets to the muxer first: the more is stored, the longer
          STEP_LIMIT_MS.encoder + remuxLimitMs(enc.resumeRun?.priorBytes ?? 0),
          () => t('export.controller.stalledEncoder'),
          isCanceled,
        )
  enc.session = session
  enc.resumeRun?.recorder.setCodec(session.codec.container, session.codec.codec)
  writeBreadcrumb(
    noEncoding
      ? 'export : test sans encodage'
      : `export : encodeur prêt (${session.codec.container}/${session.codec.codec}${session.codec.hardware ? ' matériel' : ''}, ${(session.bitrate / 1e6).toFixed(1)} Mbit/s)`,
  )
  // WebCodecs reads any canvas: the way the frames reach it is measured on the first frames (handover.ts)
  const handover = createFrameHandover({
    compositor,
    ctx,
    width,
    height,
    measure: session.acceptsSource === true,
    onChosen: (method, medians) => {
      timings.handover = method
      // a breadcrumb keeps 80 characters: « export : image vidéo canvas ; offscreen 12.3 canvas 4.1 bitmap 8.0 ms »
      writeBreadcrumb(`export : image vidéo ${method} ; ${medians.map(([name, ms]) => `${name} ${ms.toFixed(1)}`).join(' ')} ms`)
    },
  })
  // the counters of the breadcrumbs written while it runs (pagehide included)
  const encoder = session
  setExportProbe(() => {
    const engine = deps.engine()
    const caches = engine?.caches?.()
    const counters = encoder.counters?.()
    const counts = {
      ...(engine && { tiles: engine.stats.loadedTiles, pending: engine.stats.pendingTiles, lod: engine.stats.lodFactor }),
      ...(caches && { bitmaps: caches.bitmaps, grids: caches.heightGrids }),
      ...(caches?.bitmapBytes !== undefined && { bitmapMb: Math.round(caches.bitmapBytes / 1e6) }),
      ...(counters && { inFlight: counters.inFlight }),
      ...(counters?.queue !== undefined && { queue: counters.queue }),
      drapes: live.drapes,
    }
    live.drapes = 0
    return counts
  })
  return { audio, session, handover }
}

/**
 * The tiles of the whole film fetched alongside its frames, a little ahead of them, into the app's own store: the
 * frames then wait for the GPU, not the network; the time of the plan is counted apart (`timings.preloadMs`).
 */
function startTilePreload(env: RunEnv, driver: FrameDriver, fixed: FixedView, tiles: FilmTiles, settings: Settings, localFrame: LocalFrame | null) {
  const { request, deps, schedule, times, width, height, lodHeight, filmClock, isCanceled, path, timings } = env
  const { live } = driver
  const { overview, framing } = fixed
  const aspect = width / height
  const dataSaver = dataSaverOn()
  if (dataSaver) writeBreadcrumb('export : préchargement ignoré (économiseur de données)')
  if (deps.engine() && !dataSaver && !request.probe) {
    const p0 = performance.now()
    const app = useAppStore.getState()
    // what the engine asks for (terrainLayerSetup.ts): the photos of the date chosen, the area of the opening and
    // closing views, the imagery detail; the latest photos would fill the cache with tiles no frame asks for
    const engineOptions = engineOptionsFromSettings(settings)
    const { imagery } = engineOptions
    const regionView = usesRegionView(settings.film) || playsBilan(settings.race, app.tracks.length)
    const exportCamera = deps.get().camera as PerspectiveCamera
    const filmPosesToPreload = (frame: LocalFrame, camera: PerspectiveCamera): FilmPose[] => {
      if (request.loop)
        return sampleFilmPoses(
          times,
          schedule,
          (_, timeS) => fixed.viewAt(timeS)!,
          () => true,
        )
      if (fixed.on) {
        // a still of the view as it is, or of the overview
        const view = overview && framing && framing.count > 0 ? overviewView(framing, frame, null, settings.exaggeration, aspect, FROM_SOUTH) : null
        const position = view?.position ?? camera.position.clone()
        const target = view?.target ?? position.clone().add(camera.getWorldDirection(new Vector3()).multiplyScalar(1000))
        return [{ timeS: 0, position, target }]
      }
      if (!path || path.count === 0) return []
      // the camera of the film without terrain, as the shutter samples it (`adaptiveShutterSamples` below)
      const filmTimes = request.still ? [filmClock.timeAtProgress(schedule[0])] : times
      return sampleFilmPoses(
        filmTimes,
        schedule,
        (progress, timeS) => filmViewAt(path, filmClock, progress, timeS, frame, null, aspect),
        (x, y) => sameShot(filmClock, x, y),
      )
    }
    const poses = app.bounds && localFrame && exportCamera.isPerspectiveCamera ? filmPosesToPreload(localFrame, exportCamera) : []
    const elevations = app.tracks
      .flatMap((tr) => tr.segments.flatMap((sg) => sg.points.map((pt) => pt.ele)))
      .filter((e): e is number => e !== undefined && Number.isFinite(e))
    const preload =
      app.bounds && localFrame && poses.length > 0
        ? planFilmTiles({
            poses,
            frame: localFrame,
            ...engineAreaFor(app.bounds, regionView),
            terrain: engineOptions.terrain,
            imagery,
            imageryZoomOffset: engineOptions.imageryZoomOffset,
            exaggeration: engineOptions.exaggeration,
            camera: exportCamera,
            aspect,
            viewportHeightPx: lodHeight,
            errorTargetPx: ERROR_TARGET_PX,
            // the relief the preview already loaded (the coarse tiles cover the area): tiles as tight as the engine's
            heightAt: (lon, lat) => deps.engine()?.sampleHeight(lon, lat),
            trackMinM: elevations.length > 0 ? elevations.reduce((a, b) => Math.min(a, b)) : undefined,
            trackMaxM: elevations.length > 0 ? elevations.reduce((a, b) => Math.max(a, b)) : undefined,
            maxBytes: PRELOAD_MAX_BYTES[deviceBudget().kind],
          })
        : null
    timings.preloadMs = performance.now() - p0
    if (preload && preload.urls.length > 0) {
      writeBreadcrumb(`export : plan de ${preload.poses} vues en ${Math.round(preload.planMs)} ms`)
      writeBreadcrumb(`export : préchargement de ${preload.urls.length} tuiles sur ${preload.planned}`)
      // fetched while the frames render, a little ahead of them in film time, at a low network priority and with half of
      // each server's connections: the render's own requests go first. Measured on the sample (1080×1920, 12 s, cold
      // cache, GTX 1060): fetched before the first frame, 157 s of waiting for a render of 119 s; alongside it, no wait
      const neededAt = new Map(preload.urls.map((url, k) => [url, preload.times[k]]))
      // place of each tile in the film's order, and the first one the render has not reached yet
      const placeOf = new Map(preload.urls.map((url, k) => [url, k]))
      let reached = 0
      // the tiles wait in the app's own store, read by the engine before the network, until their last frame
      const lastUseOf = (url: string) => preload.tiles.get(url)?.lastS
      const store = createFilmTileStore(lastUseOf, FILM_STORE_MAX_BYTES[deviceBudget().kind])
      tiles.packs = getStoredTileReader()
      tiles.store = store
      setStoredTileReader(withFilmTiles(store, tiles.packs))
      tiles.run = preloadTiles(preload.urls, {
        // through the view's own fetcher: a tile the render asks for meanwhile joins this request instead of being
        // downloaded twice, and both together stay within each server's limit. One try: `preloadTiles` asks again
        download:
          deps.preloadTile ??
          (async (url) => store.put(url, await sessionTileFetcher().fetchBlob(url, { priority: BACKGROUND_PRIORITY, retryNetworkErrors: false }))),
        maxRequestsOf: (url) => Math.max(1, Math.floor(maxRequestsFor(url, [imagery]) / 2)),
        concurrency: PRELOAD_ALONGSIDE_CONCURRENCY,
        fallbackOf: (url) => preload.fallbacks.get(url),
        stored: tiles.packs,
        isCanceled: () => isCanceled() || tiles.done,
        // the render is past it: the engine has asked for it already. Unless the film comes back to it later: it is
        // then fetched for the store (from the HTTP cache, the engine has just downloaded it)
        skip: (url) =>
          live.frameTimeS !== null && (neededAt.get(url) ?? Infinity) < live.frameTimeS && (lastUseOf(url) ?? -Infinity) < live.frameTimeS + FILM_STORE_REUSE_S,
        // not too far ahead of the frame being rendered: the HTTP cache would drop the tile before its frame
        hold: (url) => {
          if (live.frameTimeS !== null) while (reached < preload.times.length && preload.times[reached] < live.frameTimeS) reached++
          return (placeOf.get(url) ?? 0) - reached > PRELOAD_AHEAD_TILES
        },
      }).then(({ done, failed, failedUrls, retried, recovered }) => {
        writeBreadcrumb(
          `export : préchargement ${done} / ${preload.urls.length} en ${((performance.now() - p0) / 1000).toFixed(1)} s (${failed} échecs), ${Math.round(store.peakBytes / 1e6)} Mo gardés au plus`,
        )
        if (retried > 0) writeBreadcrumb(`export : ${retried} tuiles reprises, ${recovered} reçues`)
        const byHost = new Map<string, number>()
        for (const url of failedUrls) byHost.set(hostOf(url), (byHost.get(hostOf(url)) ?? 0) + 1)
        for (const [host, count] of [...byHost].sort((x, y) => y[1] - x[1]).slice(0, 3)) writeBreadcrumb(`export : échecs ${host} ×${count}`)
      })
    }
  }
}

/**
 * The frames of the film, one after the other: each is rendered once its tiles are in (or composed again over the view
 * kept at the start of a hold), then handed to the encoder while the next one renders.
 */
async function renderFilm(
  env: RunEnv,
  driver: FrameDriver,
  enc: EncoderState,
  tiles: FilmTiles,
  film: {
    settings: Settings
    session: VideoEncodeSession
    handover: ReturnType<typeof createFrameHandover>
    gpu: ReturnType<typeof watchContextLoss>
    localFrame: LocalFrame | null
    sceneMovesWithTime: boolean
  },
) {
  const { request, deps, schedule, times, width, height, exportTileKeepFrames, exportPrefetchAhead, waitsForGpu, filmClock, canvas, isCanceled } = env
  const { path, timings, report, glContext } = env
  const { live, prefetchAhead, frameDeps, tilesFailed } = driver
  const { settings, session, handover, gpu, localFrame, sceneMovesWithTime } = film
  const { startFrame } = enc
  const aspect = width / height
  /** wait for the frame being encoded: the encoder's back-pressure, counted apart */
  const encoded = async () => {
    if (!enc.encoding) return
    const t0 = performance.now()
    try {
      await within(enc.encoding, STEP_LIMIT_MS.encoder, () => t('export.controller.stalledEncoder'), isCanceled)
    } finally {
      enc.encoding = null
      const spent = performance.now() - t0
      timings.encodeWaitMs += spent
      timings.encodeMs += spent
    }
  }
  /** opacities of the timed overlay (cards, timeline texts, photos and clips, dips, card of a stage or a day) at a frame, '' without overlay */
  const overlayKey = (progress: number, timeS: number) => {
    if (!deps.overlay()) return ''
    const time = overlayTime(filmClock, progress, timeS)
    const { dip, stage, day, texts } = overlayExtras(time, progress)
    const cards = [stage, day].flatMap((card) => (card ? motionState(filmTextMotion(card, timeS, settings.overlay.textAnimation)) : []))
    return [...overlayTimedState(settings.overlay, texts ?? settings.film.texts, time, settings.film.media, dip?.alpha), ...cards].join()
  }
  /** progress of the renders of the last rendered frame (one, or one per sub-frame of the open shutter) */
  let previous = ''
  const shutter = settings.lens.shutter
  // most renders per frame: lowered by the quality (qualityTier.ts), one for a draft (its motion blur is not looked at) or a slow even turn
  const maxSubFrames = request.draft || request.loop ? 1 : effectiveRender(request.quality, settings.clouds).maxSubFrames
  /** the view of the last rendered frame moved with time */
  let previousTimed = false
  let previousOverlay = ''
  /**
   * The last view rendered at the start of a hold, sky included: while it holds, a frame whose overlay alone changes
   * (a text fading in, the opening card) is composed over this copy instead of rendering the same view again.
   */
  let sceneCopy: { canvas: OffscreenCanvas; ctx: OffscreenCanvasRenderingContext2D } | null = null
  let sceneCopyValid = false
  // tiles are kept for a number of film frames, not seconds (a phone also has them capped by the engine, deviceBudget.ts)
  const retention = {
    frame: 0,
    keepFrames: exportTileKeepFrames,
    prefetchKeepFrames: Math.max(0, ...exportPrefetchAhead) + 2 * PREFETCH_EVERY,
  }

  // a « Boucle » taken up again: its labels go through the frames already made, undrawn, back to where they were
  for (let i = 0; request.loop && i < startFrame; i += RESUMED_LABELS_EVERY) {
    if (isCanceled()) throw new ExportCanceledError()
    live.frameTimeS = times[i]
    frameDeps.advance(false)
  }
  for (let i = startFrame; i < schedule.length; i++) {
    if (isCanceled()) throw new ExportCanceledError()
    // once per frame the page handles its input and paints (the export never waits otherwise when tiles are cached)
    await yieldToEventLoop()
    if (exportTileKeepFrames > 0) {
      retention.frame = i
      deps.engine()?.setRetention?.(retention)
    }
    const progress = schedule[i]
    // the renders of an open shutter stay in the shot of the frame: no blend across a cut
    const keep = (t: number) => sameShot(filmClock, t, times[i])
    // fewer renders when the view barely moves over the shutter (docs/architecture/flyover-camera.md, « Objectif »); the placements are
    // computed without the terrain (null) so that the count is the same on every run
    const renders =
      path && path.count > 0 && localFrame
        ? adaptiveShutterSamples(
            times,
            schedule,
            i,
            shutter,
            (r) => filmViewAt(path, filmClock, r.progress, r.timeS, localFrame, null, aspect),
            { heightPx: height, aspect, fovDeg: CAMERA_FOV_DEG },
            keep,
            maxSubFrames,
          )
        : shutterSamples(times, schedule, i, shutter, maxSubFrames, keep)
    const rendered = renders.map((r) => r.progress).join()
    // held frames (holds, stops) repeat the composed image as is, unless the view, the scene (animated figurine,
    // drifting clouds, rippling water), the sun (a night pause, the light blending across a fade between stages), a label coming in or going
    // out (`labelsFading`) or the overlay moves with time
    const timed =
      sceneMovesWithTime ||
      viewMovesWithTime(filmClock, times[i], settings.camera) ||
      nightAt(filmClock, times[i]) !== null ||
      junctionBlendAt(filmClock, times[i]) !== null
    const overlayNow = overlayKey(progress, times[i])
    /** time spent composing this frame (ms), null when it repeats the previous one */
    let composed: number | null = null
    const sceneChanged = rendered !== previous || ((timed || previousTimed || labelsFading()) && times[i] !== live.frameTimeS)
    if (sceneChanged || overlayNow !== previousOverlay) {
      live.frameTimeS = times[i]
      tiles.store?.advance(live.frameTimeS - FILM_STORE_KEEP_S)
      previousTimed = timed
      previousOverlay = overlayNow
      // a tab killed for memory leaves no page event: the last step tells where
      if (isExportStep(timings.rendered)) writeBreadcrumb(`export : image ${i + 1} / ${schedule.length}`)
      // pictures and video frames decoded before the render: composing must follow it in the same task
      await within(loadFrameMedia(live.frameTimeS, progress), STEP_LIMIT_MS.assets, () => t('export.controller.stalledMedia', { frame: i + 1 }), isCanceled)
      const at = { progress, time: overlayTime(filmClock, progress, live.frameTimeS) }
      const overlay = deps.overlay()
      // a full-screen photo or clip covers the whole frame: the view under it is not rendered (the image is the same)
      const hidden = overlay !== undefined && !request.loop && sceneHiddenAt(at.time.timeS, progress)
      // the same view as the last one, only the overlay changed: composed over the copy kept at the start of the hold
      const reused = !hidden && !sceneChanged && sceneCopyValid && sceneCopy !== null
      if (hidden || reused) {
        const t0 = performance.now()
        composeFrame(handover.begin(), reused ? sceneCopy!.canvas : canvas, at, width, height, overlay)
        composed = performance.now() - t0
        timings.composeMs += composed
        timings.encodeMs += composed
        if (hidden) {
          // the drawing buffer no longer holds a view: the next frame renders again
          previous = ''
          sceneCopyValid = false
          if (i % PREFETCH_EVERY === 0) prefetchAhead(i)
        }
      } else {
        live.waitingFrame = i
        // a graphics card reset during the renders leaves a blank frame: the frame is rendered again once it is back
        for (let attempt = 0; ; attempt++) {
          const lossesBefore = gpu.losses
          for (let j = 0; j < renders.length; j++) {
            setShutterSubFrame(j, renders.length)
            live.frameTimeS = renders[j].timeS
            const outcome = await renderSettledFrame(renders[j].progress, frameDeps, DEFAULT_SETTLE)
            if (outcome !== 'complete') throw tilesFailed(outcome, i + 1)
          }
          if (gpu.losses === lossesBefore && !gpu.lost()) break
          if (attempt >= GPU_RECOVERY_ATTEMPTS) throw new ExportStalledError(t('export.controller.gpuLost', { frame: i + 1 }))
          writeBreadcrumb(`export : carte graphique réinitialisée à l'image ${i + 1}`)
          await gpu.recovered()
          previous = ''
          sceneCopyValid = false
        }
        live.frameTimeS = times[i]
        // the next frame's tiles load while the GPU draws this one (the wait below blocks the page, not the network nor
        // the tile workers): on a phone that wait is a fifth of a second per image
        prefetchAhead(i, NEXT_FRAME)
        // same task as the last render: the drawing buffer still holds the frame. Where the render is waited for apart, so
        // that composing and the video frame are not charged for it, that wait is counted as `gpuWaitMs`
        if (waitsForGpu) {
          const g0 = performance.now()
          waitForGpu(glContext)
          const waited = performance.now() - g0
          timings.gpuWaitMs += waited
          timings.encodeMs += waited
        }
        const t0 = performance.now()
        const second = request.loop?.(times[i] / request.durationS).over
        const target = handover.begin()
        composeFrame(target, canvas, at, width, height, second ? undefined : overlay)
        if (second) {
          live.secondLight = true
          const outcome = await renderSettledFrame(progress, frameDeps, DEFAULT_SETTLE)
          live.secondLight = false
          if (outcome !== 'complete') throw tilesFailed(outcome, i + 1)
          target.globalAlpha = second.weight
          target.drawImage(canvas, 0, 0, width, height)
          target.globalAlpha = 1
          overlay?.(target, at, width, height)
        }
        // a hold starts and its view stays (it does not move with time, or the film time stands still): kept aside for the
        // frames where only the overlay changes
        sceneCopyValid = overlay !== undefined && schedule[i + 1] === progress && ((!timed && !labelsFading()) || times[i + 1] === times[i])
        if (sceneCopyValid) {
          if (!sceneCopy) {
            const copy = new OffscreenCanvas(width, height)
            const copyCtx = copy.getContext('2d', { alpha: false })
            sceneCopy = copyCtx ? { canvas: copy, ctx: copyCtx } : null
          }
          if (sceneCopy) {
            fillSky(sceneCopy.ctx, 0, 0, width, height)
            sceneCopy.ctx.drawImage(canvas, 0, 0, width, height)
          } else sceneCopyValid = false
        }
        composed = performance.now() - t0
        timings.composeMs += composed
        timings.encodeMs += composed
        timings.rendered++
        if ((timings.rendered - 1) % PREFETCH_EVERY === 0) prefetchAhead(i)
        previous = rendered
      }
    }
    // the previous frame out of the way, this one handed over: its canvas is read now, its encoding goes on while
    // the next frame renders
    await encoded()
    const t0 = performance.now()
    const frame = await within(Promise.resolve(handover.take()), STEP_LIMIT_MS.encoder, () => t('export.controller.stalledEncoder'), isCanceled)
    // a held frame of an image sequence: the PNG already written is written again, not encoded again
    enc.encoding = composed === null && i > startFrame && session.repeatFrame ? session.repeatFrame(i) : session.addFrame(i, frame)
    handover.release(frame)
    const taken = performance.now() - t0
    timings.frameMs += taken
    timings.encodeMs += taken
    // a composed image, not a hold: what composing it and handing it over cost, for the choice of the method
    if (composed !== null) handover.record(composed + taken)
    report(i + 1 - startFrame, performance.now(), timings, i === schedule.length - 1)
  }
  await encoded()
}

/** The end of the film: the file closed, what was kept to resume it dropped, the result and its timings said. */
async function finishFilm(env: RunEnv, enc: EncoderState, session: VideoEncodeSession, audio: Awaited<ReturnType<typeof openEncoder>>['audio']) {
  const { request, schedule, isCanceled, timings, startedAt, report, gpuTimer, readGpuTimer } = env
  const exportStore = useExportStore.getState
  exportStore().finalizing()
  const { blob, sizeBytes } = await within(session.finish(), STEP_LIMIT_MS.finish, () => t('export.controller.stalledFinish'), isCanceled)
  // the film is whole: what was kept to resume it is no longer needed
  await enc.resumeRun?.recorder.discard()
  const { container, codec, hardware } = session.codec
  for (let k = 0; gpuTimer && gpuTimer.pending > 0 && k < GPU_TIMER_FLUSH_POLLS; k++) {
    await wait(16)
    readGpuTimer()
  }
  report(schedule.length - enc.startFrame, performance.now(), timings, true)
  const s = (ms: number) => (ms / 1000).toFixed(1)
  console.info(
    `[export] ${schedule.length} images (${timings.rendered} rendues) en ${s(performance.now() - startedAt)} s : ${timingsSummary(timings, performance.now() - startedAt)}` +
      `${shadowSummary(timings) ? ` ; ${shadowSummary(timings)}` : ''}` +
      `${timings.gpuRenders === 0 ? " (GPU non mesuré : voir l'attente de la carte graphique)" : ''} ; ` +
      `encodeur ${container}/${codec}${hardware ? ' matériel' : ''} ; ` +
      `${timings.timeouts} image(s) au délai, ${timings.givenUp} image(s) aux tuiles abandonnées`,
  )
  exportStore().complete({
    // null: already written to the chosen file
    url: blob && URL.createObjectURL(blob),
    fileName: request.sequence ? sequencePattern(request.baseName) : (request.destination?.fileName ?? videoFileName(request.baseName, session.extension)),
    path: request.destination?.path,
    file: request.destination?.file,
    mimeType: session.mimeType,
    sizeBytes,
    codec: `${container}/${codec}`,
    hardware,
    incompleteFrames: timings.timeouts + timings.givenUp,
    note: request.sequence
      ? t('export.controller.noteSequence', { count: schedule.length, folder: request.sequence.folder.name })
      : audio
        ? session.audioCodec
          ? t('export.controller.noteSound', { codec: session.audioCodec === 'aac' ? 'AAC' : 'Opus' })
          : t('export.controller.noteNoSound')
        : undefined,
  })
}

/** A run that did not end: its timings reported, what was encoded kept to resume it or dropped, and the reason said. */
async function failRun(error: unknown, env: RunEnv, fixed: FixedView, enc: EncoderState) {
  const { request, isCanceled, timings, report, readGpuTimer } = env
  const exportStore = useExportStore.getState
  // the frame in flight is dropped with the session; the history reads the timings of the store
  enc.encoding?.catch(() => undefined)
  readGpuTimer()
  report(exportStore().frame, performance.now(), timings, true)
  // stopped by the person, or a stored export that cannot be continued: nothing is kept; else (a failure, or a device too
  // slow to take the stored frames again) what was encoded stays
  const kept =
    !isCanceled() && !(error instanceof ExportCanceledError) && keepsStoredExport(enc.resumeRun, enc.session !== null, error instanceof ExportStalledError)
  await (kept ? enc.resumeRun?.recorder.settle() : enc.resumeRun?.recorder.discard())
  const resumeFrom = kept && enc.resumeRun ? await storedResumeFrame(projectKey() + fixed.key()).catch(() => null) : null
  await abandon(error, request, enc.session, isCanceled(), resumeFrom)
}

/** The end of every run, whatever its outcome: the fetches stopped, the engine and the scene back as they were found. */
function restoreScene(env: RunEnv, fixed: FixedView, tiles: FilmTiles, gpu: ReturnType<typeof watchContextLoss>) {
  const { deps, canvas, saved, gpuTimer } = env
  // the tiles still being fetched ahead are no longer needed (their requests in flight end by themselves)
  tiles.done = true
  void tiles.run?.catch(() => undefined)
  if (tiles.store) {
    setStoredTileReader(tiles.packs)
    tiles.store.clear()
  }
  gpu.dispose()
  gpuTimer?.dispose()
  setExportProbe(null)
  deps.engine()?.setRetention?.(null)
  deps.engine()?.setExporting?.(false)
  holdDrapes(false)
  // what was held is draped now: the preview is back
  flushDrapes()
  releaseFrameMedia()
  setShutterSubFrame(0, 1)
  holdRegion(false)
  holdSkylines(false)
  // the layout size may have changed meanwhile: measure the canvas container again
  const box = canvas.parentElement?.getBoundingClientRect()
  const restoreWidth = box && box.width > 0 ? box.width : saved.size.width
  const restoreHeight = box && box.height > 0 ? box.height : saved.size.height
  const state = deps.get()
  state.setDpr(saved.dpr)
  state.setSize(restoreWidth, restoreHeight, saved.size.top, saved.size.left)
  canvas.style.width = `${restoreWidth}px`
  canvas.style.height = `${restoreHeight}px`
  canvas.style.objectFit = saved.objectFit
  canvas.style.pointerEvents = saved.pointerEvents
  state.setFrameloop(saved.frameloop)
  useAppStore.getState().setProgress(saved.progress, saved.timeS)
  fixed.restore(state.camera)
}

// oxlint-disable-next-line react/only-export-components -- exported for its tests
export async function runExport(request: ExportRequest, deps: RunDeps): Promise<void> {
  const exportStore = useExportStore.getState
  // « Export de test sans encodage » (Projet › Diagnostic): is the encoder or the render what a phone dies of?
  const noEncoding = noEncodingTest()
  let schedule: number[]
  try {
    // the rig only places the camera when the progress changes: a still starts a hair away from the current one
    const still = request.still?.progress
    schedule = still === undefined ? buildFrameSchedule(request) : [still < 1 ? still + REPLACE_EPSILON : still - REPLACE_EPSILON]
  } catch (error) {
    await request.destination?.discard().catch(() => undefined)
    if (exportStore().begin(request.id, 0, performance.now())) exportStore().fail(errorMessage(error))
    return
  }
  if (!exportStore().begin(request.id, schedule.length, performance.now())) return
  // film time of every frame: the shots, the orbiting stops and the time-based styles move while the progress holds
  const times = request.still ? [] : buildFrameTimes(request)
  // « Début du film »: its title or its map is there before the first frame, and the scene has taken it in (a task later).
  // Without it the film starts with its card; a canceled run stops at its first frame
  if (!request.still?.drawView && chosenOpening(useAppStore.getState()) !== 'carte') {
    const isCanceled = () => deps.signal.aborted || exportStore().cancelRequested
    await within(openingReady(request.width / request.height), STEP_LIMIT_MS.assets, () => '', isCanceled).catch(() => undefined)
    await yieldToEventLoop()
  }
  if (request.overlayOnly) return runOverlayOnly(request, deps, schedule, times)
  const drawView = request.still?.drawView
  if (request.still && drawView) return runDrawnStill(request, request.still, drawView, deps.signal)

  const env = prepareRun(request, deps, schedule, times, noEncoding)
  const fixed = createFixedView(env)
  const driver = createFrameDriver(env, fixed)
  const { width, height, canvas, three, isCanceled } = env
  const gpu = watchContextLoss(canvas, env.glContext as WebGLRenderingContext | null, {
    isCanceled,
    // the tiles redraw their imagery from the sources on a new context (engine `restoreImagery`): the frame waits for it
    imageryBack: () => {
      driver.frameDeps.advance(false)
      return driver.frameDeps.missingTiles() === 0 && driver.frameDeps.pendingTiles() === 0
    },
  })
  const enc: EncoderState = { session: null, resumeRun: null, startFrame: 0, encoding: null }
  const tiles: FilmTiles = { run: null, done: false, store: null, packs: null }
  try {
    useAppStore.getState().setPlaying(false)
    // a region arriving now would change the framing mid-film (camera and highlight), a summit its names: they wait for the end
    holdRegion(true)
    holdSkylines(true)
    three.setFrameloop('never')
    // the view waits for the retries of its failed tiles, longer and longer (engine.ts)
    deps.engine()?.setExporting?.(true)
    holdDrapes(true)
    canvas.style.pointerEvents = 'none'
    driver.applyVideoSize()
    writeBreadcrumb(`export : taille ${width}×${height} appliquée`)
    fixed.hideMarker()

    const compositor = new OffscreenCanvas(width, height)
    const ctx = compositor.getContext('2d', { alpha: false, ...compositorAttributes() })
    if (!ctx) throw new Error(t('export.controller.noCompositor'))
    await overlayAssetsReady(deps, isCanceled)

    if (request.still) {
      await renderStill(env, driver, fixed, request.still, compositor, ctx)
      return
    }

    if (request.loop) {
      const outcome = await renderSettledFrame(schedule[0], driver.frameDeps, DEFAULT_SETTLE)
      if (outcome !== 'complete') throw driver.tilesFailed(outcome, 1)
      fixed.chooseTurn()
    }

    const settings = useAppStore.getState().settings
    const { audio, session, handover } = await openEncoder(env, driver, fixed, enc, settings, compositor, ctx)
    // read before the wait for the marker models, as the film is about to start
    const sceneMovesWithTime =
      markerKeysMoveWithTime(settings.film, settings.marker) ||
      pinsMoveWithTime(settings.labels, settings.film) ||
      (settings.atmosphere && settings.clouds.mode !== 'aucun') ||
      (settings.water.enabled && useWaterStore.getState().polygons > 0)
    const localFrame = deps.frame()
    startTilePreload(env, driver, fixed, tiles, settings, localFrame)
    // the 3D models of the markers are there before the first frame (not their stand-ins)
    await within(whenMarkerModelsLoaded(), STEP_LIMIT_MS.assets, () => t('export.controller.stalledModels'), isCanceled)
    // the remaining time counts from the first frame: the soundtrack, the encoder and the tiles are made once, before it
    // a resumed film counts its remaining frames: progress, time left and history are those of this run
    useExportStore.setState({ reportedAt: performance.now(), frameCount: schedule.length - enc.startFrame, skipped: enc.startFrame })

    await renderFilm(env, driver, enc, tiles, { settings, session, handover, gpu, localFrame, sceneMovesWithTime })
    await finishFilm(env, enc, session, audio)
  } catch (error) {
    await failRun(error, env, fixed, enc)
  } finally {
    restoreScene(env, fixed, tiles, gpu)
  }
}

export function ExportController({ drawOverlay, overlayReady }: ExportControllerProps) {
  const { engine, frame } = useTerrainContext()
  const get = useThree((s) => s.get)
  const requestId = useExportStore((s) => s.request?.id)

  const clock = useFilmClock()

  const engineRef = useRef(engine)
  const frameRef = useRef(frame)
  const overlayRef = useRef(drawOverlay)
  const overlayReadyRef = useRef(overlayReady)
  const clockRef = useRef(clock)
  useEffect(() => {
    engineRef.current = engine
    frameRef.current = frame
    overlayRef.current = drawOverlay
    overlayReadyRef.current = overlayReady
    clockRef.current = clock
  })

  // the scene is up: an export left unfinished by a locked screen or a closed tab is offered to resume (its own root, once)
  useEffect(mountResumeOffer, [])

  useEffect(() => registerLoopPreview(createLoopPreview({ get, engine: () => engineRef.current, frame: () => frameRef.current })), [get])

  useEffect(() => {
    const request = useExportStore.getState().request
    if (requestId === undefined || !request || request.id !== requestId) return undefined
    const abort = new AbortController()
    // deferred so a StrictMode mount / unmount / mount runs the export once
    const timer = setTimeout(() => {
      void runExport(request, {
        get,
        engine: () => engineRef.current,
        frame: () => frameRef.current,
        overlay: () => overlayRef.current,
        overlayReady: () => overlayReadyRef.current?.() ?? Promise.resolve(),
        clock: () => clockRef.current,
        signal: abort.signal,
      })
    }, 0)
    return () => {
      clearTimeout(timer)
      abort.abort()
    }
  }, [requestId, get])

  return null
}
