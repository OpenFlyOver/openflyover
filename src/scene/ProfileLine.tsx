/**
 * ProfileLine — « Profil », the ending where the line of the track leaves the relief and becomes the elevation profile
 * (`flyover/profileEnding.ts`). The line is a copy of the film track, of at most 1500 points, drawn over the lines of
 * `TrackLines` (they stay on the relief, dimmed). At each frame of the ending, each point is placed on its way between its
 * position on the relief and its place in the profile, which is a rectangle of the screen (`closingProfileBox`): both are
 * taken as the camera sees them, so the line lies flat in the picture whatever the relief behind it. One geometry is
 * rewritten, in place; outside the ending nothing is computed. The title, the figures and the area under the profile are
 * drawn by the overlay.
 */
import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { Color, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, SRGBColorSpace, Vector3, type InterleavedBufferAttribute } from 'three'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import { smootherstep } from '../core/math'
import type { LocalFrame, Track } from '../core/types'
import { exportRenderScale } from '../export/store'
import { flightOffsetAt } from '../flyover/flights'
import { trackPathOf } from '../flyover/path'
import {
  backdropLight,
  filmProfileOf,
  coverOpacity,
  createLineMove,
  moveShare,
  openLine,
  profileLinePoints,
  profileMix,
  profileSpan,
  steepnessColors,
  valuesAlong,
  type LineMove,
} from '../flyover/profileEnding'
import type { Sequence } from '../flyover/sequence'
import { appliedSmoothingM, smoothedTrackPath } from '../flyover/smooth'
import { TRACK_METRICS, colorizeValues, metricRange, trackMetricValues, type TrackColorBy } from '../flyover/trackColor'
import { closingProfileBox } from '../overlay/compose'
import { useAppStore } from '../state/store'
import { sceneEnding, terrainVersion } from './filmView'
import type { TrackStyle } from './markerSettings'
import { useTerrainContext } from './terrainContext'
import { buildDrapeBuffer, computeDrapedPositions, type DrapeBuffer } from './trackLineSet'
import { CASING_SHADE, TRACK_GLOW_MAX_STRENGTH, casingWidth, createCasingMaterial, createGlowMaterial, lineWidthPx, setGlow } from './trackLineStyle'
import { useFilmClock, useFilmSequence, useFilmTrack } from './usePacing'
import { wakeScene } from './renderOnDemand'

/** Distance of the profile from the camera (metres), and its largest share of the way to the nearest point of the track: in front of any relief. */
const PLANE_M = 200
const PLANE_SHARE = 0.25
/** The line starts this much nearer the camera than the one it leaves, at the same place on the screen: it covers it without flicker. */
const NEARER = 0.998
/** Drawn after the scene, in this order: the veil that dims it without the atmosphere, the halo, the edging, the line. */
const ORDER = 30

const _color = new Color()
const _v = new Vector3()

/** How much wider the line gets as it becomes the profile, which is read from further than a track is followed. */
const PROFILE_WIDER = 0.6

interface Line {
  object: Group
  veil: Mesh<PlaneGeometry, MeshBasicMaterial>
  geometry: LineSegmentsGeometry
  solid: LineMaterial
  casing: LineMaterial
  glow: LineMaterial
  glowLine: LineSegments2
  casingLine: LineSegments2
  buffer: DrapeBuffer
  /** first point of each piece of the line */
  pieces: Uint32Array
  /** place of each point in the profile, 0 to 1 from its left and its bottom */
  along: Float64Array
  up: Float64Array
  /** linear rgb per point, on the relief and in the profile */
  from: Float32Array
  to: Float32Array
  /** per point, reused at each frame: on the relief, then on the screen (as tangents) at both ends of the way, distance to the camera, place now */
  ground: Float32Array
  start: Float64Array
  end: Float64Array
  depth: Float64Array
  now: Float32Array
  /** place on the screen now */
  seen: Float64Array
  move: LineMove
  /** what `ground` was computed with */
  drapedWith: string
}

/** sRGB colours to the linear ones of the materials, in place. */
function toLinear(colors: Float32Array): Float32Array {
  for (let o = 0; o < colors.length; o += 3) _color.setRGB(colors[o], colors[o + 1], colors[o + 2], SRGBColorSpace).toArray(colors, o)
  return colors
}

function buildLine(
  track: Track,
  sequence: Sequence | null,
  tracks: readonly Track[],
  frame: LocalFrame,
  smoothingM: number,
  colorBy: TrackColorBy,
): Line | null {
  const recorded = trackPathOf(track)
  const profile = filmProfileOf(recorded)
  if (!profile || recorded.count < 2) return null
  const line = profileLinePoints(
    smoothedTrackPath(track, smoothingM),
    recorded,
    track.segments.map((s) => s.points.length),
  )
  const { count } = line
  const buffer = buildDrapeBuffer(
    Array.from({ length: count }, (_, i) => ({ lon: line.lon[i], lat: line.lat[i], ele: line.ele[i] })),
    frame,
  )
  for (let i = 0; i < count; i++) buffer.flight[i] = flightOffsetAt(track.flights, line.dist[i])
  const pieces = Uint32Array.from({ length: count }, (_, i) => i).filter((i) => i + 1 < count && !line.first[i + 1])
  if (pieces.length === 0) return null

  const { from: low, to: high } = profileSpan(profile.minEle, profile.maxEle, recorded.lengthM)
  let from: Float32Array
  let to: Float32Array
  if (colorBy !== 'none') {
    // the colours the line has, over the range all the tracks share (`applyTrackColors`)
    const range = metricRange(
      tracks.flatMap((t) => trackMetricValues(t, colorBy)),
      colorBy,
    )
    const values = trackMetricValues(track, colorBy).flatMap((segment) => [...segment])
    from = toLinear(colorizeValues(valuesAlong(line, recorded, values), range ?? { min: 0, max: 0 }, TRACK_METRICS[colorBy].colormap))
    to = from
  } else {
    from = new Float32Array(count * 3)
    let k = 0
    for (let i = 0; i < count; i++) {
      while (sequence && k + 1 < sequence.stages.length && line.dist[i] >= sequence.stages[k + 1].startM && line.first[i]) k++
      _color.set(sequence?.stages[k].track.color ?? track.color).toArray(from, i * 3)
    }
    to = sequence ? from : toLinear(steepnessColors(line, track.segments, recorded))
  }

  const geometry = new LineSegmentsGeometry()
  geometry.setPositions(new Float32Array(pieces.length * 6))
  geometry.setColors(new Float32Array(pieces.length * 6))
  const white = new Color('#ffffff')
  const solid = new LineMaterial({ worldUnits: false, transparent: true })
  const casing = createCasingMaterial(white, 1, 1)
  const glow = createGlowMaterial(white, 1, 1)
  const object = new Group()
  object.name = 'profile-line'
  const veil = new Mesh(new PlaneGeometry(2, 2), new MeshBasicMaterial({ color: '#000000', transparent: true, depthTest: false, depthWrite: false }))
  veil.renderOrder = ORDER
  veil.frustumCulled = false
  object.add(veil)
  const layers = [glow, casing, solid].map((material, i) => {
    material.vertexColors = true
    material.transparent = true
    const layer = new LineSegments2(geometry, material)
    layer.renderOrder = ORDER + 1 + i
    // its points move: no bounding box to keep up to date
    layer.frustumCulled = false
    object.add(layer)
    return layer
  })
  return {
    object,
    veil,
    geometry,
    solid,
    casing,
    glow,
    glowLine: layers[0],
    casingLine: layers[1],
    buffer,
    pieces,
    along: line.dist.map((d) => d / recorded.lengthM),
    up: line.ele.map((e) => (e - low) / (high - low)),
    from,
    to,
    ground: new Float32Array(count * 3),
    start: new Float64Array(count * 2),
    end: new Float64Array(count * 2),
    depth: new Float64Array(count),
    now: new Float32Array(count * 3),
    move: createLineMove(count),
    seen: new Float64Array(count * 2),
    drapedWith: '',
  }
}

function disposeLine(line: Line): void {
  line.object.removeFromParent()
  line.geometry.dispose()
  line.veil.geometry.dispose()
  for (const material of [line.solid, line.casing, line.glow, line.veil.material]) material.dispose()
}

/** Place the points at `share` of the move from the relief to the profile, a box of the screen in tangents (`left`, `bottom`, `w`, `h`). */
function placeLine(line: Line, camera: PerspectiveCamera, share: number, box: { left: number; bottom: number; w: number; h: number }): void {
  const { buffer, pieces, ground, start, end, depth, now, seen, from, to, move } = line
  const { count } = buffer
  const mix = smootherstep(share)
  let nearest = Infinity
  for (let i = 0; i < count; i++) {
    _v.fromArray(ground, i * 3).applyMatrix4(camera.matrixWorldInverse)
    // a point beside or behind the camera has no place on the screen: it comes from the edge of what is in front
    depth[i] = Math.max(-_v.z, 2 * camera.near)
    nearest = Math.min(nearest, depth[i])
    start[2 * i] = _v.x / depth[i]
    start[2 * i + 1] = _v.y / depth[i]
    end[2 * i] = box.left + box.w * line.along[i]
    end[2 * i + 1] = box.bottom + box.h * line.up[i]
  }
  const plane = Math.max(2 * camera.near, Math.min(PLANE_M, PLANE_SHARE * nearest))
  const halfHeight = Math.tan((camera.fov * Math.PI) / 360)
  openLine(move, start, end, count, share, halfHeight * camera.aspect, halfHeight, box.bottom, seen)
  for (let i = 0; i < count; i++) {
    // even on the screen: it is the inverse of the distance that goes at a constant pace
    const z = 1 / ((1 - mix) / (depth[i] * NEARER) + mix / plane)
    _v.set(seen[2 * i] * z, seen[2 * i + 1] * z, -z)
      .applyMatrix4(camera.matrixWorld)
      .toArray(now, i * 3)
  }
  const position = line.geometry.getAttribute('instanceStart') as InterleavedBufferAttribute
  const color = line.geometry.getAttribute('instanceColorStart') as InterleavedBufferAttribute
  const xyz = position.data.array
  const rgb = color.data.array
  for (let k = 0; k < pieces.length; k++) {
    for (let j = 0; j < 6; j++) {
      const p = pieces[k] * 3 + j
      xyz[k * 6 + j] = now[p]
      rgb[k * 6 + j] = from[p] + (to[p] - from[p]) * mix
    }
  }
  position.data.needsUpdate = true
  color.data.needsUpdate = true
}

/** Width and light of the three layers: those of the line it leaves, the light divided by the exposure like there (`applyExposure`). */
function applyLook(line: Line, style: TrackStyle, renderScale: number, exposure: number, opacity: number): void {
  const { solid, casing, glow } = line
  solid.linewidth = lineWidthPx(style, renderScale)
  solid.color.setScalar(1 / exposure)
  solid.opacity = opacity
  const edge = casingWidth(style, renderScale)
  // the edging darkens the ground and cannot fade in: it takes over from the one of the line on the relief when that line is hidden
  line.casingLine.visible = opacity === 1
  casing.linewidth = edge.widthPx
  casing.uniforms.casingInner.value = edge.inner
  casing.uniforms.casingWhite.value = 1 / exposure
  casing.color.setScalar(CASING_SHADE / exposure)
  line.glowLine.visible = style.glow
  glow.linewidth = lineWidthPx(style, renderScale, true)
  glow.color.setScalar(opacity / exposure)
  setGlow(glow, style.glowIntensity * TRACK_GLOW_MAX_STRENGTH, Math.min(1, style.width / style.glowWidth))
}

export function ProfileLine() {
  const { engine, frame } = useTerrainContext()
  const clock = useFilmClock()
  const track = useFilmTrack()
  const sequence = useFilmSequence()
  const tracks = useAppStore((s) => s.tracks)
  const colorBy = useAppStore((s) => s.settings.trackColorBy)
  const smoothingM = useAppStore(appliedSmoothingM)
  const groupRef = useRef<Group>(null)

  const ends = clock.profileEnding !== null
  const line = useMemo(
    () => (ends && track && frame ? buildLine(track, sequence, tracks, frame, smoothingM, colorBy) : null),
    [ends, track, frame, sequence, tracks, smoothingM, colorBy],
  )
  useEffect(() => {
    if (!line) return
    groupRef.current?.add(line.object)
    wakeScene()
    return () => disposeLine(line)
  }, [line])

  // after FlyoverRig, which places the camera (mounted before it): the line is placed for this very view
  useFrame(({ gl, camera, size }) => {
    const ending = sceneEnding(clock)
    if (!line) return
    const { playback, settings } = useAppStore.getState()
    const timeS = playback.timeS ?? clock.timeAtProgress(playback.progress)
    line.object.visible = ending !== null && timeS > ending.startS && camera instanceof PerspectiveCamera
    if (!line.object.visible || !ending || !(camera instanceof PerspectiveCamera) || size.height <= 0) return

    const draped = `${settings.exaggeration} ${engine ? terrainVersion(engine) : ''}`
    if (line.drapedWith !== draped) {
      line.drapedWith = draped
      computeDrapedPositions(line.buffer, engine ? (lon, lat) => engine.sampleHeight(lon, lat) : null, settings.exaggeration, line.ground)
    }
    camera.updateMatrixWorld()
    const halfH = Math.tan((camera.fov * Math.PI) / 360)
    const halfW = halfH * camera.aspect
    const box = closingProfileBox(settings.overlay, size, settings.video.margins)
    placeLine(line, camera, moveShare(ending, timeS), {
      left: ((2 * box.x) / size.width - 1) * halfW,
      bottom: (1 - (2 * (box.y + box.h)) / size.height) * halfH,
      w: ((2 * box.w) / size.width) * halfW,
      h: ((2 * box.h) / size.height) * halfH,
    })
    const style = { ...settings.trackStyle, width: settings.trackStyle.width * (1 + PROFILE_WIDER * profileMix(ending, timeS)) }
    // at once the whole track, even when only its tail was drawn
    applyLook(line, style, exportRenderScale(size.width, size.height), gl.toneMappingExposure, coverOpacity(ending, timeS))

    // without the atmosphere there is no exposure to lower: a veil over the scene, just behind the line
    const { veil } = line
    veil.visible = !settings.atmosphere
    if (!veil.visible) return
    // the veil is blended on the finished picture: the share of light as the eye reads it there (gamma), not in linear light
    veil.material.opacity = 1 - backdropLight(ending, timeS) ** (1 / 2.2)
    const z = 4 * camera.near
    veil.position.set(0, 0, -z).applyMatrix4(camera.matrixWorld)
    veil.quaternion.copy(camera.quaternion)
    veil.scale.set(halfW * z * 1.01, halfH * z * 1.01, 1)
  })

  return <group ref={groupRef} />
}
