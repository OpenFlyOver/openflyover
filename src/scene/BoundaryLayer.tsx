/**
 * BoundaryLayer — « Limites » (`settings.boundaries`), inside TerrainLayer: each boundary draped on the relief like the
 * tracks (`trackLineSet.ts`: densified, lifted, draped again when tiles change) and depth-tested, so the relief hides what
 * is behind it. One geometry per boundary, drawn twice: a dark casing, then the line in its colour, dashed or solid. The
 * names go through the 3D labels (`setLabelSource`). Nothing is mounted while the film has no boundary.
 */
import { useCallback, useEffect, useMemo } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Group, type InterleavedBufferAttribute, type Vector3 } from 'three'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import type { LocalFrame } from '../core/types'
import { exportRenderScale, registerDrapeFlush, drapesHeld } from '../export/store'
import { centroid, cumulativeDistances } from '../geo/lonLat'
import { densify } from '../import/stats'
import type { Boundary } from '../osm/boundaries'
import { useAppStore } from '../state/store'
import { LABEL_PANEL_COLOR, boundaryLabels } from './labelModel'
import { setLabelSource } from './labelSources'
import { backdrop } from './filmView'
import { wakeScene } from './renderOnDemand'
import { useTerrainContext } from './terrainContext'
import { REDRAPE_DEBOUNCE_MS, REDRAPE_MAX_WAIT_MS, buildDrapeBuffer, computeDrapedPositions } from './trackLineSet'
import { quantizedPixelSize, viewDistance } from './trackLineStyle'
import { useDebouncedCallback } from './useDebouncedCallback'

const CASING_PX = 7
const LINE_PX = 3
/** Longer than those of a dashed track, so that the two do not look alike. */
const DASH_PX = 24
const GAP_PX = 9
/** Spacing of the draped points (metres), about a cell of the finest relief; wider for a boundary longer than STEP_M × MAX_DRAPED_POINTS. */
const STEP_M = 20
const MAX_DRAPED_POINTS = 6000
const LABEL_SOURCE = 'boundaries'

export function BoundaryLayer() {
  const boundaries = useAppStore((s) => s.settings.boundaries)
  const bounds = useAppStore((s) => s.bounds)
  useEffect(() => {
    if (!bounds || boundaries.length === 0) return
    setLabelSource(LABEL_SOURCE, boundaryLabels(boundaries, centroid(bounds)))
    return () => setLabelSource(LABEL_SOURCE, [])
  }, [boundaries, bounds])
  return boundaries.map((boundary) => <BoundaryLine key={boundary.id} boundary={boundary} />)
}

/** The three.js objects of a boundary. Its parts share one geometry: `starts` lists the pieces, from a draped point to the next one of the same part. */
function buildLine(lines: Boundary['lines'], frame: LocalFrame) {
  const parts = lines.map((line) => line.map(([lon, lat]) => ({ lon, lat })))
  const lengthM = parts.reduce((sum, part) => sum + (cumulativeDistances(part).at(-1) ?? 0), 0)
  const dense = parts.map((part) => densify(part, Math.max(STEP_M, lengthM / MAX_DRAPED_POINTS)))
  const buffer = buildDrapeBuffer(dense.flat(), frame)
  const starts: number[] = []
  let at = 0
  for (const part of dense) {
    for (let i = 0; i < part.length - 1; i++) starts.push(at + i)
    at += part.length
  }
  const geometry = new LineSegmentsGeometry()
  const casing = new LineSegments2(geometry, new LineMaterial({ transparent: true, opacity: 0.75, depthWrite: false }))
  const line = new LineSegments2(geometry, new LineMaterial({ transparent: true, depthWrite: false }))
  // over the terrain, under the tracks (1 and 2)
  casing.renderOrder = 0.5
  line.renderOrder = 0.6
  const group = new Group()
  group.name = 'boundary'
  group.add(casing, line)
  const built = { buffer, starts, positions: new Float32Array(buffer.count * 3), pieces: new Float32Array(starts.length * 6), geometry, casing, line, group }
  // the dashes are measured once, on the flat: they do not slide along the line while the relief loads
  computeDrapedPositions(buffer, null, 0, built.positions)
  writePieces(built)
  line.computeLineDistances()
  return built
}
type BuiltLine = ReturnType<typeof buildLine>

/** The draped points into the pieces of the geometry, in place once its buffer exists (`setPositions` keeps `pieces` as that buffer). */
function writePieces({ starts, positions, pieces, geometry }: Pick<BuiltLine, 'starts' | 'positions' | 'pieces' | 'geometry'>): void {
  for (let i = 0; i < starts.length; i++) {
    const p = starts[i] * 3
    for (let k = 0; k < 6; k++) pieces[i * 6 + k] = positions[p + k]
  }
  const start = geometry.getAttribute('instanceStart') as InterleavedBufferAttribute | undefined
  if (!start) {
    geometry.setPositions(pieces)
    return
  }
  start.data.needsUpdate = true
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
}

function BoundaryLine({ boundary: { lines, color, dash } }: { boundary: Boundary }) {
  const exaggeration = useAppStore((s) => s.settings.exaggeration)
  const { engine, frame } = useTerrainContext()
  const controls = useThree((s) => s.controls) as unknown as { target: Vector3 } | null

  const built = useMemo(() => frame && buildLine(lines, frame), [lines, frame])
  useEffect(
    () => () => {
      built?.geometry.dispose()
      built?.casing.material.dispose()
      built?.line.material.dispose()
      wakeScene()
    },
    [built],
  )

  const drape = useCallback(() => {
    if (!built) return
    computeDrapedPositions(built.buffer, engine ? (lon, lat) => engine.sampleHeight(lon, lat) : null, exaggeration, built.positions)
    writePieces(built)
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

  // what the materials were last set for: they change only with the look, the exposure, the size or the dash scale (a power of two)
  const applied = useMemo(() => ({ built, color, dash, exposure: 0, scale: 0, pixel: 0 }), [built, color, dash])
  useEffect(wakeScene, [applied])
  useFrame(({ gl, camera, size }) => {
    if (!built) return
    const exposure = gl.toneMappingExposure / backdrop.light
    const scale = exportRenderScale(size.width, size.height)
    const pixel = quantizedPixelSize(viewDistance(camera, controls?.target ?? null), camera, size.height)
    if (exposure === applied.exposure && scale === applied.scale && pixel === applied.pixel) return
    Object.assign(applied, { exposure, scale, pixel })
    const { casing, line } = built
    // the colours of the scene are multiplied by the exposure
    casing.material.color.set(LABEL_PANEL_COLOR).multiplyScalar(1 / exposure)
    line.material.color.set(color).multiplyScalar(1 / exposure)
    casing.material.linewidth = CASING_PX * scale
    line.material.linewidth = LINE_PX * scale
    // setting `dashed` recompiles the material: only when it changes
    if (line.material.dashed !== (dash === 'tirets')) {
      line.material.dashed = dash === 'tirets'
      line.material.needsUpdate = true
    }
    line.material.dashScale = 1 / pixel
    line.material.dashSize = DASH_PX * scale
    line.material.gapSize = GAP_PX * scale
  })

  return built && <primitive object={built.group} dispose={null} />
}
