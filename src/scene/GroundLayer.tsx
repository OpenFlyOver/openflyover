/**
 * GroundLayer — infographics on the relief (`settings.ground`, a trial), inside TerrainLayer: the coloured zones, which
 * are a patch of the terrain material (terrain/groundZonesShader.ts, nothing drawn here), and a named boundary line.
 *
 * The line is draped like the tracks (`trackLineSet.ts`: densified, lifted, draped again when tiles change) and
 * depth-tested, so the relief hides what is behind it. One geometry drawn twice: a dark casing, then light dashes.
 * Its name goes through the 3D labels (`setLabelSource`). Nothing is mounted nor loaded while it is off.
 */
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Group, type Vector3 } from 'three'
import { Line2 } from 'three/addons/lines/Line2.js'
import { LineGeometry } from 'three/addons/lines/LineGeometry.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { exportRenderScale, registerDrapeFlush, drapesHeld } from '../export/store'
import { centroid } from '../geo/lonLat'
import { densify } from '../import/stats'
import { planarDistanceM } from '../osm/overpass'
import { useAppStore } from '../state/store'
import { setGroundZones } from '../terrain/groundZonesShader'
import sample from './groundLineSample.json'
import { LABEL_PANEL_COLOR } from './labelModel'
import { setLabelSource } from './labelSources'
import { wakeScene } from './renderOnDemand'
import { useTerrainContext } from './terrainContext'
import { REDRAPE_DEBOUNCE_MS, REDRAPE_MAX_WAIT_MS, buildDrapeBuffer, computeDrapedPositions, writeLinePositions } from './trackLineSet'
import { quantizedPixelSize, viewDistance } from './trackLineStyle'
import { useDebouncedCallback } from './useDebouncedCallback'

const CASING_PX = 7
const LINE_PX = 3
const DASH_PX = 24
const GAP_PX = 9
/** Spacing of the draped points (metres): about a cell of the finest relief. */
const STEP_M = 20
const LABEL_SOURCE = 'ground-line'
const LABEL_PRIORITY = 120

const POINTS = sample.geometry.coordinates.map(([lon, lat]) => ({ lon, lat }))

export function GroundLayer() {
  const { zones, line } = useAppStore((s) => s.settings.ground)
  const lowestM = useAppStore((s) => s.tracks[0]?.stats.minEle ?? 0)
  const { engine } = useTerrainContext()
  useEffect(() => {
    if (engine) setGroundZones(zones, lowestM, engine.group)
    wakeScene()
  }, [engine, zones, lowestM])
  return line ? <GroundLine /> : null
}

function GroundLine() {
  const exaggeration = useAppStore((s) => s.settings.exaggeration)
  const bounds = useAppStore((s) => s.bounds)
  const { engine, frame } = useTerrainContext()
  const controls = useThree((s) => s.controls) as unknown as { target: Vector3 } | null

  const built = useMemo(() => {
    if (!frame) return null
    const buffer = buildDrapeBuffer(densify(POINTS, STEP_M), frame)
    const geometry = new LineGeometry()
    const casing = new Line2(geometry, new LineMaterial({ color: LABEL_PANEL_COLOR, transparent: true, opacity: 0.75, depthWrite: false }))
    const dashes = new Line2(geometry, new LineMaterial({ dashed: true, depthWrite: false, transparent: true }))
    // over the terrain, under the tracks (1 and 2)
    casing.renderOrder = 0.5
    dashes.renderOrder = 0.6
    const group = new Group()
    group.name = 'ground-line'
    group.add(casing, dashes)
    return { buffer, positions: new Float32Array(buffer.count * 3), geometry, casing, dashes, group }
  }, [frame])
  useEffect(
    () => () => {
      built?.geometry.dispose()
      built?.casing.material.dispose()
      built?.dashes.material.dispose()
    },
    [built],
  )

  const drape = useCallback(() => {
    if (!built) return
    const sampler = engine ? (lon: number, lat: number) => engine.sampleHeight(lon, lat) : null
    writeLinePositions(built.geometry, computeDrapedPositions(built.buffer, sampler, exaggeration, built.positions))
    built.dashes.computeLineDistances()
    wakeScene()
  }, [built, engine, exaggeration])
  useEffect(drape, [drape])
  const redrape = useDebouncedCallback(drape, REDRAPE_DEBOUNCE_MS, REDRAPE_MAX_WAIT_MS, drapesHeld)
  useEffect(() => engine?.onChange(redrape), [engine, redrape])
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

  // the name, where the line passes nearest to the tracks
  useEffect(() => {
    if (!bounds) return
    const middle = centroid(bounds)
    const at = POINTS.reduce((best, p) => (planarDistanceM(p, middle) < planarDistanceM(best, middle) ? p : best))
    setLabelSource(LABEL_SOURCE, [{ id: LABEL_SOURCE, ...at, text: sample.properties.name, kind: 'place', priority: LABEL_PRIORITY }])
    return () => setLabelSource(LABEL_SOURCE, [])
  }, [bounds])

  // the materials are set again only when the exposure, the size or the dash scale (a power of two) changes
  const builtRef = useRef(built)
  const applied = useRef('')
  useEffect(() => {
    builtRef.current = built
    applied.current = ''
  }, [built])
  useFrame(({ gl, camera, size }) => {
    if (!builtRef.current) return
    const { casing, dashes } = builtRef.current
    const scale = exportRenderScale(size.width, size.height)
    const pixel = quantizedPixelSize(viewDistance(camera, controls?.target ?? null), camera, size.height)
    const key = `${gl.toneMappingExposure} ${scale} ${pixel}`
    if (key === applied.current) return
    applied.current = key
    casing.material.color.set(LABEL_PANEL_COLOR).multiplyScalar(1 / gl.toneMappingExposure)
    dashes.material.color.setScalar(1 / gl.toneMappingExposure)
    casing.material.linewidth = CASING_PX * scale
    dashes.material.linewidth = LINE_PX * scale
    dashes.material.dashScale = 1 / pixel
    dashes.material.dashSize = DASH_PX * scale
    dashes.material.gapSize = GAP_PX * scale
  })

  return built && <primitive object={built.group} dispose={null} />
}
