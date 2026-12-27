/**
 * FlyoverCanvas — the React Three Fiber root of the viewer (layers and lighting: docs/architecture/atmosphere.md "Atmosphere").
 *
 * Without the atmosphere the canvas is transparent over a CSS sky gradient, lit by a fixed hemisphere + a sun from
 * the south-east, and tone mapping is disabled (`flat`): orthophotos are display-referred already, a filmic curve
 * would only remap their colours. The intensities keep the lit terrain close to the texture brightness: three.js
 * shades Lambert as albedo x irradiance / pi, so a flat tile gets (1.2 + 2.0 x 0.79) / pi = 0.88 of its albedo and a
 * slope facing the sun peaks just under 1.0 (nothing clips).
 *
 * Shadow maps are enabled (PCF) but only the atmosphere's sun casts them (terrainShadow.ts). Frames are drawn on
 * demand only (`renderOnDemand.ts`).
 */
import { Suspense, lazy, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import type { RootState } from '@react-three/fiber'
import type { Group } from 'three'
import { canvasAntialias, deviceBudget } from '../core/deviceBudget'
import { useAppStore } from '../state/store'
import { usePreferences } from '../ui/preferences'
import { dismissToast, showToast } from '../ui/toast'
import { ExportController } from '../export/ExportController'
import { readGpuInfo, setGpuProbe } from '../export/diagnostic'
import { setBreadcrumbProbe, writeBreadcrumb } from '../export/guard'
import { isExportBusy, useExportStore } from '../export/store'
import { hasGradingKeys } from '../film/paramKeys'
import { CAMERA_FOV_DEG } from '../flyover/cameraSettings'
import { createOverlayDrawer } from '../overlay/exportOverlay'
import { CameraRig } from './CameraRig'
import { FlyoverRig } from './FlyoverRig'
import { isIdentityGrading } from './grading'
import { lensActive } from './lens'
import { Labels } from './Labels'
import { PhotoPins } from './PhotoPins'
import { ProfileLine } from './ProfileLine'
import { RaceMarkers } from './RaceMarkers'
import { RegionHighlight } from './RegionHighlight'
import { setPerfProbe } from './perfProbe'
import { createRungGovernor, usePreviewBudget, usePreviewMeasure } from './previewQuality'
import { addFrameEffect, playbackFrameIntervalMs, useRenderOnDemand } from './renderOnDemand'
import { HEMISPHERE_GROUND, HEMISPHERE_INTENSITY, HEMISPHERE_SKY, SKY_HORIZON_COLOR, SKY_TOP_COLOR, SUN_INTENSITY, SUN_POSITION } from './sceneLighting'
import { watchTouchGesture } from './touchGesture'
import { TerrainLayer } from './TerrainLayer'
import { TrackLines } from './TrackLines'
import { chosenOpening } from './openingStore'
import { MarkerValue } from './MarkerValueLabel'
import { SnowLayer } from './SnowLayer'
import { ForestLayer } from './ForestLayer'
import { WaterLayer } from './WaterLayer'
import { GlacierLayer } from './GlacierLayer'
import { BoundaryLayer } from './BoundaryLayer'
import { TrackMenu, TrackPicker } from './TrackPicker'
import { t } from '../i18n'

// sky, clouds, post-processing and the geoid grid (~550 KB): loaded with the first track, not at startup
const AtmosphereLayer = lazy(() => import('./AtmosphereLayer').then((m) => ({ default: m.AtmosphereLayer })))
// post-processing without the atmosphere: only once a colour grading other than « Naturel » or a lens effect is chosen
const GradingComposer = lazy(() => import('./GradingComposer').then((m) => ({ default: m.GradingComposer })))
// the title behind the mountains and the map: only for a film that starts with one of them
const OpeningScene = lazy(() => import('./OpeningScene'))

/** Camera spot before the first fit (the rig snaps to the tracks as soon as they exist). */
const CAMERA = { fov: CAMERA_FOV_DEG, near: 1, far: 4e7, position: [0, 2000, 3000] as [number, number, number] }
/** `high-performance`: on a machine with two GPUs (laptops), ask for the discrete one for the scene and the export. */
const GL = { logarithmicDepthBuffer: true, alpha: true, powerPreference: 'high-performance' as const }

const wrapperStyle: CSSProperties = {
  position: 'relative',
  width: '100%',
  height: '100%',
  overflow: 'hidden',
  background: `linear-gradient(180deg, ${SKY_TOP_COLOR} 0%, ${SKY_HORIZON_COLOR} 100%)`,
}

const canvasStyle: CSSProperties = { position: 'absolute', inset: 0 }

export interface FlyoverCanvasProps {
  className?: string
  style?: CSSProperties
}

/** Limits of this device (core/deviceBudget.ts); the pixel ratio caps follow « Qualité de l'aperçu » (`usePreviewBudget`). */
const BUDGET = deviceBudget()

/**
 * Fingers moving the 3D view, told to the canvas: phones, tablets and a light preview lower the pixel ratio while they
 * move (or the film plays). The ratio goes through the `dpr` of <Canvas>: R3F sets it back on each render of the
 * canvas (`configure`, after the children's effects), so a `setDpr` from here would not hold. The export sets its own.
 */
function TouchWatch({ onChange }: { onChange(touching: boolean): void }) {
  // the orbit controls listen there too, and capture the pointer there
  const surface = useThree((s) => (s.events.connected as EventTarget | undefined) ?? s.gl.domElement)
  useEffect(() => {
    const stop = watchTouchGesture(surface, onChange)
    return () => {
      stop()
      onChange(false)
    }
  }, [surface, onChange])
  return null
}

/** « Qualité de l'aperçu » on « Auto »: the frames drawn while the film plays set the rung of the preview (`createRungGovernor`). */
function MeasurePreview() {
  const governor = useMemo(() => createRungGovernor(), [])
  useFrame(() => {
    const interval = playbackFrameIntervalMs()
    if (!useAppStore.getState().playback.playing || isExportBusy(useExportStore.getState().phase) || usePreferences.getState().previewQuality !== 'auto') return
    const rung = governor.frame(performance.now(), interval > 0 ? 1000 / interval : Infinity)
    if (rung !== usePreviewMeasure.getState().rung) usePreviewMeasure.setState({ rung })
  })
  return null
}

/** Frames only while something moves (see renderOnDemand.ts). */
function RenderOnDemand() {
  useRenderOnDemand()
  return null
}

let webgl2: boolean | undefined

/** Whether a WebGL 2 context can be created here (checked once). */
function webgl2Supported(): boolean {
  if (webgl2 === undefined) {
    const gl = document.createElement('canvas').getContext('webgl2')
    webgl2 = !!gl
    // the probe must not keep a live context (browsers allow a handful per page): let it go at once
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
  }
  return webgl2
}

/** The GPU context can be lost (driver reset, too many contexts): keep the page, say so, redraw once it is back. */
function watchContextLoss({ gl, invalidate }: RootState) {
  let toast = 0
  // memory counters of the breadcrumb left on pagehide / freeze / context loss (export/guard.ts)
  setBreadcrumbProbe(() => ({
    textures: gl.info.memory.textures,
    geometries: gl.info.memory.geometries,
    tiles: useAppStore.getState().terrainStats.loadedTiles,
    pending: useAppStore.getState().terrainStats.pendingTiles,
  }))
  // frame counter and renderer memory of the status bar's performance readout (ui/StatusBar.tsx)
  setPerfProbe({ onFrame: (count) => addFrameEffect(count), memory: () => gl.info.memory })
  // GPU of the diagnostic report (export/diagnostic.ts)
  setGpuProbe(() => readGpuInfo(gl.getContext()))
  gl.domElement.addEventListener('webglcontextlost', (e) => {
    e.preventDefault() // lets the browser restore it
    writeBreadcrumb('webglcontextlost')
    toast = showToast({ kind: 'info', text: t('scene.canvas.contextLost') })
  })
  gl.domElement.addEventListener('webglcontextrestored', () => {
    dismissToast(toast)
    invalidate()
  })
}

export function FlyoverCanvas({ className, style }: FlyoverCanvasProps) {
  const hasTracks = useAppStore((s) => s.tracks.length > 0)
  const atmosphere = useAppStore((s) => s.settings.atmosphere)
  const preview = usePreviewBudget()
  const lowersWhileMoving = preview.movingPixelRatio !== preview.maxPixelRatio
  const playing = useAppStore((s) => lowersWhileMoving && s.playback.playing)
  const [touching, setTouching] = useState(false)
  const pixelRatio = lowersWhileMoving && (playing || touching) ? preview.movingPixelRatio : preview.maxPixelRatio
  // fixed with the context: a phone that starts with the atmosphere keeps its default framebuffer without MSAA
  const [gl] = useState(() => ({ ...GL, antialias: canvasAntialias(BUDGET, useAppStore.getState().settings.atmosphere) }))
  const postProcessed = useAppStore((s) => !isIdentityGrading(s.settings.grading) || hasGradingKeys(s.settings.film) || lensActive(s.settings.lens, false))
  const opening = useAppStore((s) => chosenOpening(s) !== 'carte')
  const lines = useRef<Group>(null)
  const draped = useRef<Group>(null)
  // the video export draws the film overlay through the same code as the preview
  const overlayDrawer = useMemo(() => createOverlayDrawer(), [])
  useEffect(() => () => overlayDrawer.dispose(), [overlayDrawer])

  if (!webgl2Supported()) {
    return (
      <div className={className} style={style ? { ...wrapperStyle, ...style } : wrapperStyle} role="alert">
        <p style={{ margin: 0, padding: 24, textAlign: 'center', color: 'var(--text-1)' }}>{t('scene.canvas.noWebgl')}</p>
      </div>
    )
  }

  return (
    <div className={className} style={style ? { ...wrapperStyle, ...style } : wrapperStyle}>
      <Canvas gl={gl} camera={CAMERA} dpr={[1, pixelRatio]} frameloop="demand" flat shadows="percentage" style={canvasStyle} onCreated={watchContextLoss}>
        {!atmosphere && (
          <>
            <hemisphereLight color={HEMISPHERE_SKY} groundColor={HEMISPHERE_GROUND} intensity={HEMISPHERE_INTENSITY} />
            <directionalLight position={SUN_POSITION} intensity={SUN_INTENSITY} />
          </>
        )}
        {lowersWhileMoving && <TouchWatch onChange={setTouching} />}
        <MeasurePreview />
        {hasTracks && (
          <TerrainLayer>
            <RenderOnDemand />
            {/* what lies on the terrain: flattened with it by a film that starts with a map (FlyoverRig) */}
            <group ref={lines}>
              <TrackLines />
            </group>
            <group ref={draped}>
              <GlacierLayer />
              <WaterLayer />
              <SnowLayer />
              <BoundaryLayer />
              <ForestLayer />
            </group>
            <RegionHighlight />
            <FlyoverRig lines={lines} draped={draped} />
            {opening && (
              <Suspense fallback={null}>
                <OpeningScene />
              </Suspense>
            )}
            <MarkerValue />
            <RaceMarkers />
            <CameraRig />
            <Labels />
            <PhotoPins />
            <ProfileLine />
            <TrackPicker />
            {atmosphere && (
              // its own boundary: the rest of the scene is drawn while it loads
              <Suspense fallback={null}>
                <AtmosphereLayer />
              </Suspense>
            )}
            {!atmosphere && postProcessed && (
              <Suspense fallback={null}>
                <GradingComposer skyTop={SKY_TOP_COLOR} skyHorizon={SKY_HORIZON_COLOR} />
              </Suspense>
            )}
            <ExportController drawOverlay={overlayDrawer.draw} overlayReady={overlayDrawer.ready} />
          </TerrainLayer>
        )}
      </Canvas>
      {hasTracks && <TrackMenu />}
    </div>
  )
}
