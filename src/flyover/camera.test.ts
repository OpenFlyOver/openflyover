import { describe, expect, it } from 'vitest'
import { PerspectiveCamera, Vector3 } from 'three'
import type { TrackPoint } from '../core/types'
import { createLocalFrame } from '../geo/ellipsoid'
import { buildTrack } from '../import/stats'
import {
  CHASE_DISTANCE_MIN_M,
  CINEMATIC_DISTANCE_FACTOR,
  CINEMATIC_PITCH_FACTOR,
  computeCameraView,
  flightDistanceM,
  type FlightView,
  MIN_TERRAIN_CLEARANCE_M,
  movesWithTime,
  smoothedTurn,
  TOP_DISTANCE_FACTOR,
  TOP_MIN_PITCH_DEG,
  type CameraView,
  type CameraViewOptions,
} from './camera'
import { CAMERA_FOV_DEG, CAMERA_STYLES, DEFAULT_CAMERA, type CameraSettings, type CameraStyle } from './cameraSettings'
import { lookAtView } from './filmCamera'
import { buildTrackPath, type TrackPath } from './path'

const LIFT = 3
const frame = createLocalFrame(6.85, 45.9)
const M_PER_DEG_LAT = 111_320
const M_PER_DEG_LON = M_PER_DEG_LAT * Math.cos((45.9 * Math.PI) / 180)

function pathOf(points: TrackPoint[]): TrackPath {
  return buildTrackPath(buildTrack({ name: 't', source: 'gpx', segments: [{ points }] }))
}

/** Points from east / north offsets in metres around (6.85, 45.9). */
function fromMetres(xy: [number, number][]): TrackPoint[] {
  return xy.map(([x, y]) => ({ lon: 6.85 + x / M_PER_DEG_LON, lat: 45.9 + y / M_PER_DEG_LAT, ele: 1000 }))
}

/** ~4.4 km straight north at 1000 m */
const northbound = pathOf([
  { lon: 6.85, lat: 45.88, ele: 1000 },
  { lon: 6.85, lat: 45.92, ele: 1000 },
])
/** ~3 km straight east at 1000 m */
const eastbound = pathOf(
  fromMetres([
    [-1500, 0],
    [1500, 0],
  ]),
)

/** Circle arc of radius 800 m around the origin, three quarters, clockwise (right turns) or not; 10 m steps. */
function arc(clockwise: boolean): TrackPath {
  const xy: [number, number][] = []
  const n = Math.round((1.5 * Math.PI * 800) / 10)
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * 1.5 * Math.PI
    xy.push([800 * Math.sin(a) * (clockwise ? 1 : -1), 800 * Math.cos(a)])
  }
  return pathOf(fromMetres(xy))
}

/** Square corners, a hairpin and a switchback series, every 10 m with ±2 m of deterministic GPS jitter. */
function twisty(): TrackPath {
  const corners: [number, number][] = [
    [0, 0],
    [1500, 0],
    [1500, 1000],
    [900, 1000],
    [900, 1200],
    [1500, 1200],
    [1500, 1300],
    [1300, 1400],
    [1500, 1500],
    [1300, 1600],
    [1500, 1700],
    [2500, 2500],
  ]
  const xy: [number, number][] = []
  let seed = 1
  const jitter = () => {
    seed = (seed * 16807) % 2147483647
    return (seed / 2147483647 - 0.5) * 4
  }
  for (let c = 0; c + 1 < corners.length; c++) {
    const [x0, y0] = corners[c]
    const [x1, y1] = corners[c + 1]
    const steps = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / 10))
    for (let i = 0; i < steps; i++) {
      xy.push([x0 + ((x1 - x0) * i) / steps + jitter(), y0 + ((y1 - y0) * i) / steps + jitter()])
    }
  }
  xy.push(corners[corners.length - 1])
  return pathOf(fromMetres(xy))
}

/** Smooth hills (~1.5 km wavelength, ±300 m, slopes up to ~50°) that make the clearance rules act. */
const hills = (lon: number, lat: number) => 1000 + 300 * Math.sin(lon * 330) * Math.cos(lat * 240)

/** The geometry of the styles is read without « Espace devant » and « Inclinaison dans les virages » (see their own tests below). */
function options(camera: Partial<CameraSettings> = {}, durationS = 60): CameraViewOptions {
  return { exaggeration: 1, liftM: LIFT, camera: { ...DEFAULT_CAMERA, leadRoomPct: 0, bankDeg: 0, ...camera }, durationS }
}

/** Horizontal angle (radians, clockwise from north) of the camera seen from the marker. */
function azimuthFromTarget(position: Vector3, target: Vector3): number {
  return Math.atan2(position.x - target.x, -(position.z - target.z))
}

function pitchDeg(position: Vector3, target: Vector3): number {
  const offset = position.clone().sub(target)
  return (Math.asin(offset.y / offset.length()) * 180) / Math.PI
}

describe('smoothedTurn', () => {
  // 1 km north then 1 km east: one right-angle right turn at 1000 m
  const corner = pathOf(
    fromMetres([
      [0, -1000],
      [0, 0],
      [1000, 0],
    ]),
  )
  const leftCorner = pathOf(
    fromMetres([
      [0, -1000],
      [0, 0],
      [-1000, 0],
    ]),
  )

  it('weights the turning angles with a tent: full at the vertex, half at half the window, none outside', () => {
    const at = corner.dist[1]
    expect(smoothedTurn(corner, at, 200)).toBeCloseTo(Math.PI / 2, 2)
    expect(smoothedTurn(corner, at - 100, 200)).toBeCloseTo(Math.PI / 4, 2)
    expect(smoothedTurn(corner, at - 300, 200)).toBe(0)
  })

  it('is positive for right turns and negative for left turns', () => {
    expect(smoothedTurn(leftCorner, leftCorner.dist[1], 200)).toBeCloseTo(-Math.PI / 2, 2)
  })

  it('cancels out a switchback series', () => {
    const zigzag = pathOf(
      fromMetres([
        [0, 0],
        [0, 100],
        [100, 200],
        [0, 300],
        [100, 400],
        [0, 500],
        [0, 600],
      ]),
    )
    const total = smoothedTurn(zigzag, 300, 1000)
    expect(Math.abs(total)).toBeLessThan(0.3)
  })
})

describe('computeCameraView — chase (default)', () => {
  it('targets the draped marker and sits behind it (south for a northbound track), pitched up', () => {
    const view = computeCameraView(northbound, 0.5, frame, null, options())
    // recorded elevation is used when the terrain is unknown
    const expected = frame.toLocal(6.85, 45.9, 1000 + LIFT)
    expect(view.target.distanceTo(expected)).toBeLessThan(0.01)

    const offset = view.position.clone().sub(view.target)
    expect(offset.z).toBeGreaterThan(0) // +Z = south
    expect(Math.abs(offset.x)).toBeLessThan(1)
    expect(offset.length()).toBeCloseTo(CHASE_DISTANCE_MIN_M, 3)
    expect(pitchDeg(view.position, view.target)).toBeCloseTo(30, 6)
  })

  it('applies the exaggeration to the terrain height', () => {
    const view = computeCameraView(northbound, 0.5, frame, () => 2000, { ...options(), exaggeration: 2 })
    // on flat ground the smoothed ground and the marker's own agree: the aim stands on it
    expect(view.target.distanceTo(frame.toLocal(6.85, 45.9, 2 * 2000 + LIFT))).toBeLessThan(0.01)
  })

  it('scales the distance, sets the pitch and turns the viewing direction by the heading offset', () => {
    const view = computeCameraView(northbound, 0.5, frame, null, options({ distance: 2, pitchDeg: 45, headingOffsetDeg: 90 }))
    const offset = view.position.clone().sub(view.target)
    expect(offset.length()).toBeCloseTo(2 * CHASE_DISTANCE_MIN_M, 3)
    expect(pitchDeg(view.position, view.target)).toBeCloseTo(45, 6)
    // looking east (90° right of north): the camera is west of the marker
    expect(offset.x).toBeLessThan(-800)
    expect(Math.abs(offset.z)).toBeLessThan(1)
  })

  it('keeps the camera above the terrain behind the marker', () => {
    // a wall south of the marker, much higher than the chase height
    const sample = (_lon: number, lat: number) => (lat < 45.899 ? 3000 : 1000)
    const view = computeCameraView(northbound, 0.5, frame, sample, options())
    const below = frame.toLonLat(view.position)
    expect(below.height).toBeGreaterThanOrEqual(3000 + MIN_TERRAIN_CLEARANCE_M - 0.5)
  })

  /** The camera of `view` raised by the height it measured it needs to see the marker (`raiseM`, not applied here). */
  const raised = (view: FlightView) => view.position.clone().setY(view.position.y + view.raiseM)

  it('measures the height that would clear a ridge between it and the marker, without climbing for it', () => {
    // ~140 m wide ridge south of the marker, not under the camera
    const onRidge = (lat: number) => lat > 45.8965 && lat < 45.8978
    const sample = (_lon: number, lat: number) => (onRidge(lat) ? 2000 : 1000)
    const view = computeCameraView(northbound, 0.5, frame, sample, options())
    const flat = computeCameraView(northbound, 0.5, frame, () => 1000, options())
    expect(frame.toLonLat(view.position).lat).toBeLessThan(45.8965)
    // the film climbs only where a hiding lasts (`filmCamera.ts`): this view stays where it glides
    expect(view.position.y).toBeLessThan(flat.position.y + 400)
    expect(view.raiseM).toBeGreaterThan(500)
    // from the height measured, the line clears the ridge (the ground grid, 37.5 m cells here, softens the cliffs over a cell)
    const cell = 37.5 / M_PER_DEG_LAT
    for (let f = 0; f <= 1; f += 0.01) {
      const at = frame.toLonLat(raised(view).lerp(view.target, f))
      if (onRidge(at.lat - cell) && onRidge(at.lat + cell)) expect(at.height).toBeGreaterThan(2000)
    }
  })

  describe('sight line over a mound halfway to the marker', () => {
    const flat = () => 1000
    const free = computeCameraView(northbound, 0.5, frame, flat, options())
    const half = free.position.clone().lerp(free.marker, 0.5)
    const halfAt = frame.toLonLat(half)
    // a round mound 240 m wide centred under the middle of the straight line from the camera to the marker
    const mound = (topM: number) => (lon: number, lat: number) => {
      const dx = (lon - halfAt.lon) * M_PER_DEG_LON
      const dy = (lat - halfAt.lat) * M_PER_DEG_LAT
      return 1000 + topM * Math.max(0, Math.cos((Math.PI / 2) * Math.min(1, Math.hypot(dx, dy) / 120)) ** 2)
    }
    const lineM = halfAt.height - 1000

    it('needs nothing when the line passes well over the mound', () => {
      // 60 m under the line, more than the margin kept along it
      const view = computeCameraView(northbound, 0.5, frame, mound(lineM - 60), options())
      expect(view.raiseM).toBeLessThan(1)
    })

    it('measures what clears the mound when it hides the marker', () => {
      // the top 40 m above the line: the marker is behind it
      const sample = mound(lineM + 40)
      const view = computeCameraView(northbound, 0.5, frame, sample, options())
      expect(view.raiseM).toBeGreaterThan(40)
      for (let f = 0.1; f <= 0.9; f += 0.01) {
        const at = frame.toLonLat(raised(view).lerp(view.marker, f))
        expect(at.height, `f=${f.toFixed(2)}`).toBeGreaterThan(sample(at.lon, at.lat))
      }
    })
  })

  it('measures what clears a crest narrower than a ground cell', () => {
    // a ridge 60 m wide at its foot (one grid cell is 37.5 m here), 300 m high, 170 m south of the marker (between two grid corners)
    const ridgeLat = 45.9 - 170 / M_PER_DEG_LAT
    const sample = (_lon: number, lat: number) => 1000 + 300 * Math.max(0, 1 - (Math.abs(lat - ridgeLat) * M_PER_DEG_LAT) / 30)
    const view = computeCameraView(northbound, 0.5, frame, sample, options())
    for (let f = 0; f <= 1; f += 0.001) {
      const at = frame.toLonLat(raised(view).lerp(view.marker, f))
      expect(at.height).toBeGreaterThan(sample(at.lon, at.lat))
    }
  })

  it('turns away from a slope too steep to climb over, not on a gentle one', () => {
    // a plane rising to the east; looking 80° left of the track, the camera stands east-south-east, uphill of the marker
    const plane = (slope: number) => (lon: number) => 1000 + slope * (lon - 6.85) * M_PER_DEG_LON
    const asked = (100 * Math.PI) / 180
    const azimuth = (slope: number) => {
      const view = computeCameraView(northbound, 0.5, frame, plane(slope), options({ headingOffsetDeg: -80 }))
      return azimuthFromTarget(view.position, view.marker)
    }
    expect(azimuth(0.3)).toBeCloseTo(asked, 4)
    // 45°, steeper than the pitch (30°) plus the climb allowed: swung toward the south, away from uphill (east)
    const swung = azimuth(1) - asked
    expect(swung).toBeGreaterThan((5 * Math.PI) / 180)
    expect(swung).toBeLessThan((40 * Math.PI) / 180)
  })
})

describe('computeCameraView — styles', () => {
  it('sway equals chase on a straight track', () => {
    const chase = computeCameraView(northbound, 0.5, frame, null, options())
    const sway = computeCameraView(northbound, 0.5, frame, null, options({ style: 'sway' }))
    expect(sway.position.distanceTo(chase.position)).toBeLessThan(1e-6)
  })

  it.each([true, false])('sway swings the camera to the outside of the bend (clockwise %s)', (clockwise) => {
    const path = arc(clockwise)
    const center = frame.toLocal(6.85, 45.9, 0)
    const radial = (p: Vector3) => Math.hypot(p.x - center.x, p.z - center.z)
    const chase = computeCameraView(path, 0.5, frame, null, options())
    const sway = computeCameraView(path, 0.5, frame, null, options({ style: 'sway' }))
    expect(radial(sway.position)).toBeGreaterThan(radial(chase.position) + 80)
    // the camera stands on its own smoothed line, a few decimetres inside the bend: the same distance within a metre
    expect(Math.abs(sway.position.distanceTo(sway.target) - chase.position.distanceTo(chase.target))).toBeLessThan(1)
  })

  it('orbit turns around the marker at a constant angular speed, whatever the track direction and the duration', () => {
    const start = computeCameraView(northbound, 0, frame, null, options({ style: 'orbit' }))
    expect(azimuthFromTarget(start.position, start.target)).toBeCloseTo(Math.PI, 3) // behind = south
    // one turn over the flight: a quarter of the flyover = 90° → looking east from the west
    const quarter = computeCameraView(northbound, 0.25, frame, null, options({ style: 'orbit' }))
    expect(azimuthFromTarget(quarter.position, quarter.target)).toBeCloseTo(-Math.PI / 2, 3)
    // a full turn whatever the duration: the same angle at the same progress of a film twice as long or half as long
    for (const durationS of [30, 120]) {
      const other = computeCameraView(northbound, 0.25, frame, null, options({ style: 'orbit' }, durationS))
      expect(azimuthFromTarget(other.position, other.target)).toBeCloseTo(-Math.PI / 2, 3)
    }
    // « Tours d'orbite » 2: twice the angle
    const twice = computeCameraView(northbound, 0.25, frame, null, options({ style: 'orbit', orbitTurns: 2 }))
    expect(azimuthFromTarget(twice.position, twice.target)).toBeCloseTo(0, 3)
  })

  it('top is high and nearly vertical, north-up or heading-up', () => {
    const north = computeCameraView(eastbound, 0.5, frame, null, options({ style: 'top', northUp: true }))
    const offset = north.position.clone().sub(north.target)
    expect(offset.length()).toBeCloseTo(CHASE_DISTANCE_MIN_M * TOP_DISTANCE_FACTOR, 3)
    expect(pitchDeg(north.position, north.target)).toBeCloseTo(TOP_MIN_PITCH_DEG, 6) // 30° asked, 70° minimum
    expect(azimuthFromTarget(north.position, north.target)).toBeCloseTo(Math.PI, 3) // south of the marker: north up

    const headingUp = computeCameraView(eastbound, 0.5, frame, null, options({ style: 'top', pitchDeg: 85 }))
    expect(pitchDeg(headingUp.position, headingUp.target)).toBeCloseTo(85, 6)
    expect(azimuthFromTarget(headingUp.position, headingUp.target)).toBeCloseTo(-Math.PI / 2, 3) // west: heading up
  })

  it('flightDistanceM is the distance the flight camera stands from its aim, whatever the style', () => {
    for (const style of ['chase', 'sway', 'top', 'cinematic'] as const) {
      const camera = { ...DEFAULT_CAMERA, style, distance: 1.5 }
      const view = computeCameraView(northbound, 0, frame, null, options({ style, distance: 1.5 }))
      expect(flightDistanceM(northbound, camera)).toBeCloseTo(view.position.distanceTo(view.target), 3)
    }
  })

  it('cinematic is farther and lower, with a slow lateral swing', () => {
    const start = computeCameraView(northbound, 0, frame, null, options({ style: 'cinematic' }))
    const offset = start.position.clone().sub(start.target)
    expect(offset.length()).toBeCloseTo(CHASE_DISTANCE_MIN_M * CINEMATIC_DISTANCE_FACTOR, 3)
    expect(pitchDeg(start.position, start.target)).toBeCloseTo(30 * CINEMATIC_PITCH_FACTOR, 6)
    expect(Math.abs(azimuthFromTarget(start.position, start.target))).toBeCloseTo(Math.PI, 3)
    // a quarter period (10 s of 60) later: swung by the full amplitude
    const later = computeCameraView(northbound, 10 / 60, frame, null, options({ style: 'cinematic' }))
    expect(Math.abs(Math.abs(azimuthFromTarget(later.position, later.target)) - Math.PI)).toBeCloseTo((35 * Math.PI) / 180, 3)
  })

  it('orbit and cinematic follow the film time when given: they keep moving while the progress is held', () => {
    for (const style of CAMERA_STYLES) {
      const at = (timeS?: number) => computeCameraView(northbound, 0.25, frame, null, { ...options({ style }), timeS })
      // default film time = progress × duration
      expect(at(15).position.distanceTo(at().position)).toBeCloseTo(0, 6)
      const moved = at(20).position.distanceTo(at(15).position)
      expect(moved > 1).toBe(movesWithTime(style))
    }
    // 5 s more of film at 6°/s: 30° further around the marker
    const held = computeCameraView(northbound, 0.25, frame, null, { ...options({ style: 'orbit' }), timeS: 20 })
    expect(azimuthFromTarget(held.position, held.target)).toBeCloseTo(-Math.PI / 3, 3)
  })

  it('turn smoothing in metres: the automatic window given in metres is the same view', () => {
    const path = twisty()
    const auto = 2 * Math.min(1500, Math.max(150, path.lengthM * 0.02)) * 1.5
    for (const progress of [0.2, 0.5, 0.8]) {
      const a = computeCameraView(path, progress, frame, hills, options({ style: 'sway', smoothing: 1.5 }))
      const b = computeCameraView(path, progress, frame, hills, options({ style: 'sway', smoothing: 1, turnSmoothingM: auto }))
      expect(a.position.distanceTo(b.position)).toBeLessThan(1e-6)
    }
  })

  it('time smoothing: the aim and the camera on their own progress, the marker on its own', () => {
    const at = (aimProgress?: number, cameraProgress?: number) => computeCameraView(northbound, 0.5, frame, null, { ...options(), aimProgress, cameraProgress })
    const plain = at()
    expect(at(0.5, 0.5).position.distanceTo(plain.position)).toBeLessThan(1e-6)
    const behind = at(0.48, 0.45)
    expect(behind.marker.distanceTo(plain.marker)).toBe(0)
    // northbound: the aim 2% of the track (88 m) and the camera 5% (220 m) further south
    expect(plain.target.z - behind.target.z).toBeCloseTo(-0.02 * northbound.lengthM, 0)
    expect(plain.position.z - behind.position.z).toBeCloseTo(-0.05 * northbound.lengthM, 0)
  })
})

describe('computeCameraView — continuity and clearance (every style)', () => {
  const path = twisty()
  const STEPS = 4000
  const viewsAt = (style: CameraStyle, steps: number) =>
    Array.from({ length: steps + 1 }, (_, i) => computeCameraView(path, i / steps, frame, hills, options({ style })))
  const maxStep = (views: CameraView[]) => {
    let max = 0
    for (let i = 1; i < views.length; i++) max = Math.max(max, views[i].position.distanceTo(views[i - 1].position))
    return max
  }

  it.each(CAMERA_STYLES)('%s never jumps between close progress values', (style) => {
    // ~6.3 km track, the marker moves ~1.6 m per step; a camera jump would be hundreds of metres
    const fine = viewsAt(style, STEPS)
    expect(maxStep(fine)).toBeLessThan(30)
    // continuous: halving the progress step halves the largest movement (a jump would keep its size)
    expect(maxStep(fine)).toBeLessThan(0.6 * maxStep(viewsAt(style, STEPS / 2)))
  })

  it.each(CAMERA_STYLES)('%s keeps the ground clearance under the camera', (style) => {
    for (const view of viewsAt(style, 80)) {
      const at = frame.toLonLat(view.position)
      // above the dome over the terrain around it, so at least that much above the terrain right under it
      expect(at.height).toBeGreaterThanOrEqual(hills(at.lon, at.lat) + MIN_TERRAIN_CLEARANCE_M - 0.01)
    }
  })
})

describe('computeCameraView — rough terrain (every style)', () => {
  // ±15 m bumps about 30 m wide, on flat ground or on the hills
  const BUMP = 15
  const bumps = (lon: number, lat: number) => BUMP * Math.sin(((lon - 6.85) * M_PER_DEG_LON) / 4.3 + 0.7) * Math.sin(((lat - 45.9) * M_PER_DEG_LAT) / 5.7 + 0.3)
  const flatBumpy = (lon: number, lat: number) => 1000 + bumps(lon, lat)
  const hillsBumpy = (lon: number, lat: number) => hills(lon, lat) + bumps(lon, lat)
  // 60 s at 30 fps over 80% of the 4.4 km track: the marker moves ~2 m per frame
  const FRAMES = 1800
  const heights = (sample: (lon: number, lat: number) => number, style: CameraStyle) =>
    Array.from({ length: FRAMES + 1 }, (_, i) => {
      const view = computeCameraView(northbound, 0.1 + (0.8 * i) / FRAMES, frame, sample, options({ style }))
      const at = frame.toLonLat(view.position)
      // never below the actual terrain, whatever the smoothing
      expect(at.height).toBeGreaterThanOrEqual(sample(at.lon, at.lat) + MIN_TERRAIN_CLEARANCE_M - 0.01)
      return view.position.y
    })

  it.each(CAMERA_STYLES)('%s does not ride the bumps', (style) => {
    // flat ground: the camera height barely moves from frame to frame (the point samples gave 3–35 m)
    const flat = heights(flatBumpy, style)
    for (let i = 1; i <= FRAMES; i++) expect(Math.abs(flat[i] - flat[i - 1])).toBeLessThan(BUMP / 20)
    // hills: the vertical speed changes gently from frame to frame (the point samples gave 1–70 m)
    const hilly = heights(hillsBumpy, style)
    for (let i = 1; i < FRAMES; i++) expect(Math.abs(hilly[i + 1] - 2 * hilly[i] + hilly[i - 1])).toBeLessThan(BUMP / 4)
  })

  it('keeps the marker on the draped track and is deterministic', () => {
    const at = (p: number) => computeCameraView(northbound, p, frame, hillsBumpy, options({ style: 'cinematic' }))
    const view = at(0.4)
    const below = frame.toLonLat(view.marker)
    expect(below.height).toBeCloseTo(hillsBumpy(below.lon, below.lat) + LIFT, 3)
    // no state from one call to the next: the same inputs give the same view after other frames
    at(0.7)
    const again = at(0.4)
    expect(again.position.equals(view.position)).toBe(true)
    expect(again.target.equals(view.target)).toBe(true)
  })
})

describe('computeCameraView — terrain sharpness and cliffs (every style)', () => {
  /** `sample` as a blurry tile draws it: one height every `cellM` (posts off the frame's grids), blended in between. */
  const blurred = (sample: (lon: number, lat: number) => number, cellM: number) => (lon: number, lat: number) => {
    const x = ((lon - 6.85) * M_PER_DEG_LON - 37) / cellM
    const y = ((lat - 45.9) * M_PER_DEG_LAT - 61) / cellM
    const i = Math.floor(x)
    const j = Math.floor(y)
    const post = (a: number, b: number) => sample(6.85 + (a * cellM + 37) / M_PER_DEG_LON, 45.9 + (b * cellM + 61) / M_PER_DEG_LAT)
    const tx = x - i
    const ty = y - j
    return (1 - ty) * ((1 - tx) * post(i, j) + tx * post(i + 1, j)) + ty * ((1 - tx) * post(i, j + 1) + tx * post(i + 1, j + 1))
  }

  it.each(CAMERA_STYLES)('%s: a sharper tile moves the camera height at most 3× as far as the aim point', (style) => {
    // the sight-line lift multiplied the change by up to 20 near the marker: 6.3× (« Cinéma », 88 m for 14 m)
    const blurry = blurred(hills, 150)
    for (const path of [twisty(), northbound]) {
      let aim = 0
      let height = 0
      for (let i = 0; i <= 200; i++) {
        const sharp = computeCameraView(path, i / 200, frame, hills, options({ style }))
        const soft = computeCameraView(path, i / 200, frame, blurry, options({ style }))
        aim = Math.max(aim, sharp.target.distanceTo(soft.target))
        height = Math.max(height, Math.abs(sharp.position.y - soft.position.y))
      }
      expect(height).toBeLessThan(3 * aim)
    }
  })

  it.each(CAMERA_STYLES)('%s: over 100 m cliffs the camera height changes far more smoothly than the ground', (style) => {
    // a staircase of 100 m cliffs every 500 m across the track, the marker ~2 m per frame
    const cliffs = (_lon: number, lat: number) => 1000 + 100 * Math.floor(((lat - 45.9) * M_PER_DEG_LAT) / 500)
    const FRAMES = 1800
    const views = Array.from({ length: FRAMES + 1 }, (_, i) => computeCameraView(northbound, 0.1 + (0.8 * i) / FRAMES, frame, cliffs, options({ style })))
    const jolt = (y: number[]) => Math.max(...y.slice(2).map((v, i) => Math.abs(v - 2 * y[i + 1] + y[i])))
    // the change of vertical speed per frame: the ground under the marker 100 m, the camera up to 70 m before
    expect(jolt(views.map((v) => v.position.y))).toBeLessThan(0.3 * jolt(views.map((v) => v.marker.y)))
  })
})

/** Where the marker falls in the frame of `view` (normalised device coordinates, square frame, the scene camera's field of view). */
function markerNdc(view: Pick<FlightView, 'position' | 'target' | 'marker'> & { rollRad?: number }): Vector3 {
  const camera = new PerspectiveCamera(CAMERA_FOV_DEG, 1)
  camera.position.copy(view.position)
  lookAtView(camera, view)
  camera.updateMatrixWorld()
  return view.marker.clone().project(camera)
}

describe('computeCameraView — « Espace devant »', () => {
  const LEAD = { leadRoomPct: 15, bankDeg: 0 }

  it('the marker falls back from the middle of the frame by that share of half its height, toward where it came from', () => {
    const view = computeCameraView(eastbound, 0.5, frame, null, options(LEAD))
    expect(view.aim.distanceTo(computeCameraView(eastbound, 0.5, frame, null, options()).target)).toBeLessThan(1e-9)
    // heading east, the camera behind it looking east: the aim moves east, the marker goes down the frame
    expect(view.target.x).toBeGreaterThan(view.aim.x + 20)
    const ndc = markerNdc(view)
    expect(ndc.y).toBeCloseTo(-0.15, 3)
    expect(ndc.x).toBeCloseTo(0, 2)
  })

  it('looks the same at every distance, pitch and viewing angle', () => {
    for (const camera of [
      { distance: 0.5 },
      { distance: 3 },
      { pitchDeg: 25 },
      { pitchDeg: 60 },
      { headingOffsetDeg: 90 },
      { headingOffsetDeg: 180, pitchDeg: 40 },
    ]) {
      const ndc = markerNdc(computeCameraView(eastbound, 0.5, frame, null, options({ ...LEAD, ...camera })))
      // (a camera nearly level looking along the travel would need a shift of several camera distances: eased, `LEAD_SCREEN_FLOOR`)
      expect(Math.hypot(ndc.x, ndc.y), JSON.stringify(camera)).toBeCloseTo(0.15, 2)
    }
    // seen from the side the lead is across the frame
    expect(Math.abs(markerNdc(computeCameraView(eastbound, 0.5, frame, null, options({ ...LEAD, headingOffsetDeg: 90 }))).x)).toBeGreaterThan(0.1)
  })

  it('from above with north up, it follows the travel direction on the screen and the map does not turn', () => {
    const view = computeCameraView(eastbound, 0.5, frame, null, options({ ...LEAD, style: 'top', northUp: true, pitchDeg: 85 }))
    const ndc = markerNdc(view)
    expect(ndc.x).toBeCloseTo(-0.15, 3)
    expect(ndc.y).toBeCloseTo(0, 3)
    expect(azimuthFromTarget(view.position, view.target)).toBeCloseTo(Math.PI, 6)
  })

  it('keeps that share where the clearance rules raise the camera (the film sets its height afterwards)', () => {
    const view = computeCameraView(eastbound, 0.5, frame, null, options(LEAD))
    for (const raise of [0, 300]) {
      const position = view.position.clone().setY(view.position.y + raise)
      const ndc = markerNdc({ position, target: view.leadTarget(position), marker: view.marker })
      expect(Math.hypot(ndc.x, ndc.y), `raised by ${raise} m`).toBeCloseTo(0.15, 2)
    }
  })

  it('eases to nothing as the marker stops, with the share of speed', () => {
    const lead = (marker: number) => {
      const view = computeCameraView(eastbound, 0.5, frame, null, { ...options(LEAD), motion: { marker, camera: marker } })
      return view.target.distanceTo(view.aim)
    }
    expect(lead(0)).toBe(0)
    expect(lead(0.1)).toBeGreaterThan(0)
    expect(lead(0.1)).toBeLessThan(lead(0.25))
    expect(lead(0.25)).toBeLessThan(lead(0.5))
    // full from half the pace of the flight
    expect(lead(0.5)).toBeCloseTo(lead(3), 9)
  })

  it('is none without the setting and in orbit', () => {
    for (const camera of [{ leadRoomPct: 0 }, { style: 'orbit' as const }]) {
      const view = computeCameraView(eastbound, 0.5, frame, null, options({ ...LEAD, ...camera }))
      expect(view.target.distanceTo(view.aim)).toBe(0)
    }
  })

  it('moves the camera with its aim from a high pitch (the view does not swing round), not from a low one', () => {
    const plain = (camera: Partial<CameraSettings>) => computeCameraView(eastbound, 0.5, frame, null, options(camera))
    expect(computeCameraView(eastbound, 0.5, frame, null, options({ ...LEAD, pitchDeg: 30 })).position.distanceTo(plain({ pitchDeg: 30 }).position)).toBe(0)
    const high = computeCameraView(eastbound, 0.5, frame, null, options({ ...LEAD, pitchDeg: 80 }))
    const base = plain({ pitchDeg: 80 })
    expect(high.position.distanceTo(base.position)).toBeGreaterThan(20)
    expect(high.position.clone().sub(high.target).distanceTo(base.position.clone().sub(base.target))).toBeLessThan(1e-6)
  })

  it('stays smooth along a twisty track, and the marker stays in the frame at the maximum', () => {
    const path = twisty()
    const STEPS = 1500
    let worst = 0
    const maxStep = (steps: number) => {
      let step = 0
      let previous: Vector3 | null = null
      for (let i = 0; i <= steps; i++) {
        const view = computeCameraView(path, i / steps, frame, hills, options({ leadRoomPct: 40, bankDeg: 0 }))
        const ndc = markerNdc(view)
        worst = Math.max(worst, Math.hypot(ndc.x, ndc.y))
        const lead = view.target.clone().sub(view.aim)
        if (previous) step = Math.max(step, lead.distanceTo(previous))
        previous = lead
      }
      return step
    }
    // the lead turns with the smoothed heading: halving the step halves its largest change (a break would keep its size)
    expect(maxStep(STEPS)).toBeLessThan(0.7 * maxStep(STEPS / 2))
    expect(worst).toBeLessThan(0.75)
  })
})

describe('computeCameraView — « Inclinaison dans les virages »', () => {
  const BANK = { bankDeg: 10, leadRoomPct: 0 }
  const roll = (path: TrackPath, camera: Partial<CameraSettings> = {}, motion?: { marker: number; camera: number }) =>
    computeCameraView(path, 0.5, frame, null, { ...options({ ...BANK, ...camera }), motion }).rollRad

  it('none on a straight track, banking right in a right bend and left in a left one, never past the setting', () => {
    expect(Math.abs(roll(northbound))).toBeLessThan(1e-9)
    const right = roll(arc(true))
    const left = roll(arc(false))
    expect(right).toBeGreaterThan((2 * Math.PI) / 180)
    expect(right).toBeLessThan((10 * Math.PI) / 180)
    expect(left).toBeCloseTo(-right, 9)
    // sharper bends and a livelier camera saturate at the setting, never beyond
    expect(Math.abs(roll(twisty(), { cameraSmoothingS: 0, smoothing: 0.25 }))).toBeLessThanOrEqual((10 * Math.PI) / 180 + 1e-12)
  })

  it('is proportional to the setting, and none at 0', () => {
    expect(roll(arc(true), { bankDeg: 5 }) * 2).toBeCloseTo(roll(arc(true)), 9)
    expect(roll(arc(true), { bankDeg: 0 })).toBe(0)
  })

  it("eases to nothing with the camera's speed: a camera at a stop does not bank", () => {
    const at = (camera: number) => roll(arc(true), {}, { marker: 1, camera })
    expect(at(0)).toBe(0)
    expect(at(0.3)).toBeGreaterThan(0)
    expect(at(0.3)).toBeLessThan(at(1))
    expect(at(1)).toBeLessThan(at(2))
  })

  it('is none from above (the map does not tilt) and while the camera turns round the marker', () => {
    expect(roll(arc(true), { style: 'top', northUp: false })).toBe(0)
    expect(roll(arc(true), { style: 'orbit' })).toBe(0)
  })

  it('is continuous along the track', () => {
    const path = twisty()
    const maxStep = (steps: number) => {
      const rolls = Array.from({ length: steps + 1 }, (_, i) => computeCameraView(path, i / steps, frame, null, options({ ...BANK, style: 'sway' })).rollRad)
      return Math.max(...rolls.slice(1).map((r, i) => Math.abs(r - rolls[i])))
    }
    // halving the step halves the largest change (a break would keep its size); a few degrees per 4 m at most in these switchbacks
    expect(maxStep(1500)).toBeLessThan((2 * Math.PI) / 180)
    expect(maxStep(1500)).toBeLessThan(0.7 * maxStep(750))
  })

  it('tilts the camera into the bend: its up leans to the inside, along the line of sight', () => {
    const view = computeCameraView(arc(true), 0.5, frame, null, options(BANK))
    const camera = new PerspectiveCamera(CAMERA_FOV_DEG, 1)
    camera.position.copy(view.position)
    lookAtView(camera, view)
    camera.updateMatrixWorld()
    const forward = view.target.clone().sub(view.position).normalize()
    const right = forward
      .clone()
      .cross(new Vector3(0, 1, 0))
      .normalize()
    expect(camera.up.dot(right)).toBeGreaterThan(0.03)
    const level = new Vector3(0, 1, 0).addScaledVector(forward, -forward.y).normalize()
    const tilted = camera.up.clone().addScaledVector(forward, -camera.up.dot(forward)).normalize()
    expect(tilted.angleTo(level)).toBeCloseTo(view.rollRad, 9)
    expect(camera.getWorldDirection(new Vector3()).distanceTo(forward)).toBeLessThan(1e-9)
    // no roll: the vertical
    lookAtView(camera, { ...view, rollRad: 0 })
    expect(camera.up.toArray()).toEqual([0, 1, 0])
  })
})
