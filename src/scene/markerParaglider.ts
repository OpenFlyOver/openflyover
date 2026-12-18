/**
 * The paraglider's wing and its lines, built in code (the units of the figures: the pilot is `MODEL_HEIGHT` tall): an
 * elliptical wing (aspect ratio about 5), an aerofoil section with a rounded nose and a thin trailing edge, a circular arc
 * seen from the front, tips swept back, cells suggested by ribs and by the dark openings under the nose. Lines in three
 * rows (A, B, C) gather into two risers.
 */
import { BufferAttribute, BufferGeometry, CylinderGeometry, Matrix4, Quaternion, Vector3 } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

/** Flat span of the wing and its chord at the centre, in model units (a real wing: about 11 m and 2.7 m, the pilot 1.75 m). */
const SPAN = 8
const CHORD = 1.95
/** Thickness of the section (share of the chord), and the angle of the arc at the tips (radians) */
const THICKNESS = 0.17
const ARC = 0.9
/** The tips are swept back this far (the quarter-chord line, at the tip). */
const SWEEP = 0.45
/** Cells over the span, and columns of the mesh per cell (the middle one is the rib). */
const CELLS = 31
const COLUMNS = 3
/** The wing is tipped nose-down by this much. */
const PITCH = 0.07
const RADIUS = SPAN / 2 / ARC

/** Colours of the wing by role: `main` is the one that follows the colour of the track. */
export const WING_COLORS = {
  sail: ['Sail', '#e0502a'],
  tip: ['Tip', '#dbe64c'],
  edge: ['Edge', '#6e2a1c'],
  under: ['Under', '#ece6dc'],
  intake: ['Intake', '#2b2d30'],
} as const

export interface WingPart {
  name: string
  color: string
  geometry: BufferGeometry
}

/** Half-thickness of the section at `x` (0 at the nose, 1 at the trailing edge), for a thickness of 1 (NACA 4-digit shape). */
const half = (x: number): number => 5 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4)

/** The stations of the span, from -1 to 1: even over the cells, closer together towards the rounded tips. */
function stations(): number[] {
  const inner = CELLS * COLUMNS
  const edge = 0.92
  const s: number[] = []
  for (let k = 0; k <= inner; k++) s.push(-edge + (2 * edge * k) / inner)
  const tip = 8
  for (let m = 1; m <= tip; m++) {
    const v = 1 - (1 - edge) * Math.cos(((Math.PI / 2) * m) / tip)
    s.push(v)
    s.unshift(-v)
  }
  return s
}
const STATIONS = stations()
const RIB_FIRST = STATIONS.findIndex((v) => v > -0.92 - 1e-9)

/** Where a point at chord fraction `x`, height `y` (share of the local chord), of the station `s` is, in the wing's frame (+Z ahead, +Y up). */
function at(s: number, x: number, y: number, out = new Vector3()): Vector3 {
  const chord = CHORD * Math.sqrt(1 - s * s)
  const phi = s * ARC
  return out.set(
    RADIUS * Math.sin(phi) + Math.sin(phi) * y * chord,
    RADIUS * Math.cos(phi) - RADIUS + Math.cos(phi) * y * chord,
    -SWEEP * s * s + chord * (0.25 - x),
  )
}

const tip = new Matrix4().makeRotationX(PITCH)
const place = (point: Vector3, origin: Vector3): Vector3 => point.applyMatrix4(tip).add(origin)

/** The parts of the wing, `centre` being where its middle, at a quarter of the chord and on the lower surface, is. */
export function createWing(centre: Vector3): WingPart[] {
  const M = 22
  const xs = Array.from({ length: M + 1 }, (_, j) => (1 - Math.cos((Math.PI * j) / M)) / 2)
  const N = STATIONS.length
  const surface = (side: 1 | -1): BufferGeometry => {
    const pos = new Float32Array(N * (M + 1) * 3)
    const p = new Vector3()
    for (let i = 0; i < N; i++) {
      const s = STATIONS[i]
      const cell = (i - RIB_FIRST) / COLUMNS
      // the upper surface swells a little between two ribs
      const swell = side > 0 && i >= RIB_FIRST && i <= N - 1 - RIB_FIRST ? 0.012 * Math.sin(Math.PI * (cell - Math.floor(cell))) : 0
      for (let j = 0; j <= M; j++) {
        const x = xs[j]
        const body = THICKNESS * half(x)
        const camber = 0.05 * 4 * x * (1 - x)
        const y = side > 0 ? 1.7 * body + camber + swell * (1 - x) : -0.3 * body + camber
        place(at(s, x, y, p), centre).toArray(pos, (i * (M + 1) + j) * 3)
      }
    }
    const index: number[] = []
    for (let i = 0; i < N - 1; i++)
      for (let j = 0; j < M; j++) {
        const a = i * (M + 1) + j
        const b = a + 1
        const c = a + M + 1
        const d = c + 1
        if (side > 0) index.push(a, c, b, b, c, d)
        else index.push(a, b, c, b, d, c)
      }
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(pos, 3))
    g.setIndex(index)
    g.computeVertexNormals()
    return g
  }

  const sun = new Vector3(0.3, 0.9, 0.35).normalize()
  const buckets = new Map<string, { name: string; color: string; positions: number[]; colors: number[] }>()
  const emit = (role: keyof typeof WING_COLORS, geometry: BufferGeometry, i: number, j: number, rib: boolean) => {
    const [name, color] = WING_COLORS[role]
    const bucket = buckets.get(name) ?? { name, color, positions: [], colors: [] }
    buckets.set(name, bucket)
    const position = geometry.getAttribute('position')
    const normal = geometry.getAttribute('normal')
    const index = geometry.getIndex()!
    // the two triangles of the quad (i, j)
    const first = (i * M + j) * 6
    for (let k = first; k < first + 6; k++) {
      const v = index.getX(k)
      bucket.positions.push(position.getX(v), position.getY(v), position.getZ(v))
      const lit = 0.74 + 0.26 * Math.max(0, normal.getX(v) * sun.x + normal.getY(v) * sun.y + normal.getZ(v) * sun.z)
      const shade = rib ? lit * 0.86 : lit
      bucket.colors.push(shade, shade, shade)
    }
  }
  const upper = surface(1)
  const lower = surface(-1)
  for (let i = 0; i < N - 1; i++) {
    const s = Math.abs((STATIONS[i] + STATIONS[i + 1]) / 2)
    const inner = i >= RIB_FIRST && i < N - 1 - RIB_FIRST
    const rib = inner && (i - RIB_FIRST) % COLUMNS === 0
    for (let j = 0; j < M; j++) {
      const x = (xs[j] + xs[j + 1]) / 2
      emit(s > 0.82 ? 'tip' : x < 0.1 ? 'edge' : 'sail', upper, i, j, rib)
      // under the nose, the dark openings of the cells: between two ribs
      emit(x < 0.06 && inner && !rib && s < 0.9 ? 'intake' : 'under', lower, i, j, false)
    }
  }
  return [...buckets.values()].map(({ name, color, positions, colors }) => {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
    geometry.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3))
    geometry.computeVertexNormals()
    return { name, color, geometry }
  })
}

/** Where a line leaves the wing: the lower surface at chord fraction `x`, station `s` (a share of the half span). */
export function wingPoint(centre: Vector3, s: number, x: number, out = new Vector3()): Vector3 {
  return place(at(s, x, -0.3 * THICKNESS * half(x) + 0.05 * 4 * x * (1 - x), out), centre)
}

const UP = new Vector3(0, 1, 0)
/** A thin tube from `a` to `b`. */
function tube(a: Vector3, b: Vector3, radius: number): BufferGeometry {
  const along = new Vector3().subVectors(b, a)
  const g = new CylinderGeometry(radius, radius, along.length(), 4, 1, true)
  g.deleteAttribute('uv')
  g.applyMatrix4(
    new Matrix4().compose(new Vector3().addVectors(a, b).multiplyScalar(0.5), new Quaternion().setFromUnitVectors(UP, along.normalize()), new Vector3(1, 1, 1)),
  )
  return g
}

/** All the segments joined in one geometry (a line is thinner than the outline: no outline for it). */
export function lines(segments: readonly (readonly [Vector3, Vector3])[], radius: number): BufferGeometry {
  return mergeGeometries(segments.map(([a, b]) => tube(a, b, radius)))
}

/** Rows of lines (chord fractions) and stations of the span (shares of the half span) they leave the wing from. */
export const LINE_ROWS = [0.1, 0.4, 0.7]
export const LINE_STATIONS = [0.06, 0.26, 0.46, 0.66, 0.84]
