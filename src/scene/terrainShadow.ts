/**
 * Cast shadows of the relief under the atmosphere's sun (a DirectionalLight).
 *
 * One shadow map, refitted every frame to the part of the scene that can receive a visible shadow: the view frustum
 * cut at a distance that grows with the camera height (and shrinks, down to 3 km, for a camera that looks at ground
 * a few hundred metres away: the same map is then 3 to 10 times sharper), intersected with the bounding box of the drawn
 * terrain meshes.
 * Its near plane is pushed towards the sun so a ridge outside the view still casts into it (the terrain engine keeps
 * those ready tiles visible for that purpose; three culls them from the main pass). The ortho bounds are quantised and
 * snapped to whole texels so the shadows do not shimmer when the camera moves. A tile is only drawn into the map when
 * its box, swept along the sun down to the lowest terrain, meets the view frustum (`mayShadowView`): the others cannot
 * shade anything the view sees.
 * `fitShadowFrustum` and `shadowDistance` are pure and unit-tested.
 */
import { Box3, Frustum, LightShadow, Matrix4, OrthographicCamera, Plane, Vector3 } from 'three'
import type { Camera, Light, Mesh, Object3D } from 'three'

/** Shadows are computed at least this far from the camera (metres)... */
export const MIN_SHADOW_DISTANCE_M = 30_000
/** ...and up to this many times the camera height above the lowest terrain (overview: the whole area). */
export const SHADOW_DISTANCE_PER_HEIGHT = 5
/** A camera that looks at ground this far away (metres, along its axis) or farther draws shadows as far as MIN_SHADOW_DISTANCE_M ("Avion"). */
export const FULL_SHADOW_AIM_M = 2000
/** Closer than that, shadows are still drawn at least this far (metres): a close camera sees about as far as that with detail. */
export const NEAR_SHADOW_DISTANCE_M = 3000
/** Normal offset of the shadow lookup, in shadow texels (hides the acne of slopes grazed by a low sun). */
export const NORMAL_BIAS_TEXELS = 1.5
/** Constant depth offset of the shadow lookup (metres). */
export const DEPTH_BIAS_M = 2
/** PCF filter radius (texels): soft edges of a few metres, about the penumbra of a ridge a kilometre away. */
export const SHADOW_RADIUS = 2
/** Ortho extents grow by steps of 2^(1/8) (~9 %) so the texel size only changes when the region really does. */
const EXTENT_STEPS_PER_OCTAVE = 8

/** What the last shadow pass draws (export diagnostic): the terrain tiles that can shade the view, with the share of off-screen casters. */
export interface ShadowPassCount {
  tiles: number
  triangles: number
  /** of those, the tiles outside the view (kept visible for the shadow map only) */
  offscreenTiles: number
  offscreenTriangles: number
}

export const lastShadowPass: ShadowPassCount = { tiles: 0, triangles: 0, offscreenTiles: 0, offscreenTriangles: 0 }

/** Zero the count: a render without shadow map then leaves it at zero. */
export function resetShadowPass(): void {
  lastShadowPass.tiles = lastShadowPass.triangles = lastShadowPass.offscreenTiles = lastShadowPass.offscreenTriangles = 0
}

/**
 * True unless the box, swept from its top down along `-towardsSun` to `floorY` (at most `reach` metres), and grown by
 * `margin`, lies wholly outside one plane of the view `frustum`: no point of the box can then shade a point the view sees.
 * Conservative (separating planes only), allocation-free.
 */
export function mayShadowView(box: Box3, towardsSun: Vector3, frustum: Frustum, floorY: number, reach: number, margin: number): boolean {
  const { min, max } = box
  const cx = (min.x + max.x) / 2
  const cy = (min.y + max.y) / 2
  const cz = (min.z + max.z) / 2
  const hx = (max.x - min.x) / 2
  const hy = (max.y - min.y) / 2
  const hz = (max.z - min.z) / 2
  const sweep = towardsSun.y > 1e-3 ? Math.min(reach, Math.max(0, max.y - floorY) / towardsSun.y) : reach
  for (let i = 0; i < 6; i++) {
    const { normal, constant } = frustum.planes[i]
    // best signed distance of the box (centre + extent) and of the box moved down the sun ray
    const toBox = normal.x * cx + normal.y * cy + normal.z * cz + constant + Math.abs(normal.x) * hx + Math.abs(normal.y) * hy + Math.abs(normal.z) * hz
    const moved = -sweep * normal.dot(towardsSun)
    if (toBox + Math.max(0, moved) + margin < 0) return false
  }
  return true
}

export interface ShadowFit {
  left: number
  right: number
  bottom: number
  top: number
  near: number
  far: number
  /** largest side of a shadow texel (metres) */
  texelSize: number
}

/**
 * How far from the camera shadows are drawn: a few camera heights, never less than MIN_SHADOW_DISTANCE_M, unless the
 * camera is close to the ground it looks at (`aimDistance`): the distance then falls with the
 * square of that distance, from MIN_SHADOW_DISTANCE_M at FULL_SHADOW_AIM_M down to NEAR_SHADOW_DISTANCE_M, so that
 * the one shadow map is spent on what a close camera sees. It never exceeds the distance of a far camera.
 */
export function shadowDistance(cameraY: number, terrainMinY: number, aimDistance = Infinity): number {
  const far = Math.max(MIN_SHADOW_DISTANCE_M, SHADOW_DISTANCE_PER_HEIGHT * (cameraY - terrainMinY))
  const near = MIN_SHADOW_DISTANCE_M * (aimDistance / FULL_SHADOW_AIM_M) ** 2
  return Math.min(far, Math.max(NEAR_SHADOW_DISTANCE_M, near))
}

/**
 * How far the camera is from the ground it looks at (metres): its height over the ground right under it divided by the
 * sine of the angle of its axis below the horizon, which is where the axis meets flat ground. Continuous in the camera
 * position and direction (a marched ray that grazes a crest and then the valley is not, and steps in 8 %), and one height
 * sample. Infinity when the axis does not point down, or the ground under the camera is unknown: the far distance is kept.
 * Pure: the same view and terrain always give the same distance.
 */
export function aimDistance(eye: Vector3, forward: Vector3, groundY: (point: Vector3) => number | undefined): number {
  const ground = groundY(eye)
  if (ground === undefined || forward.y > -1e-3) return Infinity
  return Math.max(0, eye.y - ground) / -forward.y
}

const EPSILON_M = 1e-3
const _planes: Plane[] = Array.from({ length: 12 }, () => new Plane())
const _point = new Vector3()
const _cross = new Vector3()
const _corner = new Vector3()

/** Smallest 2^(k/8) >= value (value > 0). */
function quantizeUp(value: number): number {
  return 2 ** (Math.ceil(Math.log2(value) * EXTENT_STEPS_PER_OCTAVE) / EXTENT_STEPS_PER_OCTAVE)
}

/** Snap [min, max] to a quantised width aligned on whole texels; returns [start, width]. */
function snapRange(min: number, max: number, mapSize: number): [number, number] {
  // the padding covers the up-to-one-texel shift of the snapped start (see quantizeUp: <= 9 % growth)
  const width = quantizeUp(Math.max(max - min, 1) * (1 + 2 / mapSize))
  const texel = width / mapSize
  return [Math.floor(min / texel) * texel, width]
}

/** Intersection point of three planes, or false when two of them are (nearly) parallel. */
function intersectPlanes(a: Plane, b: Plane, c: Plane, target: Vector3): boolean {
  const det = a.normal.dot(_cross.crossVectors(b.normal, c.normal))
  if (Math.abs(det) < 1e-9) return false
  // p = (-da (nb x nc) - db (nc x na) - dc (na x nb)) / det, with n.p + d = 0
  target.copy(_cross).multiplyScalar(-a.constant)
  target.addScaledVector(_cross.crossVectors(c.normal, a.normal), -b.constant)
  target.addScaledVector(_cross.crossVectors(a.normal, b.normal), -c.constant)
  target.divideScalar(det)
  return true
}

/**
 * Ortho bounds, in the light's view space (`lightView` = world → light view, looking down -Z), covering
 * the receivers (view `frustum` ∩ half-space `forward·(p − eye) <= maxDistance` ∩ `terrainBox`) and the casters
 * (the whole terrain box towards the light). Null when the view does not see any terrain.
 *
 * The receiver region is a convex polytope bounded by 12 planes (the frustum without its far plane, the
 * distance cut, the six box faces); its vertices are the triple plane intersections inside every plane.
 */
export function fitShadowFrustum(
  frustum: Frustum,
  eye: Vector3,
  forward: Vector3,
  maxDistance: number,
  terrainBox: Box3,
  lightView: Matrix4,
  mapSize: number,
): ShadowFit | null {
  if (terrainBox.isEmpty()) return null
  // three's Frustum planes: 0..3 sides, 4 far, 5 near; normals point inwards (n.p + d >= 0 inside)
  for (let i = 0; i < 4; i++) _planes[i].copy(frustum.planes[i])
  _planes[4].copy(frustum.planes[5])
  _planes[5].set(_point.copy(forward).negate(), forward.dot(eye) + maxDistance)
  const { min, max } = terrainBox
  _planes[6].set(_point.set(1, 0, 0), -min.x)
  _planes[7].set(_point.set(-1, 0, 0), max.x)
  _planes[8].set(_point.set(0, 1, 0), -min.y)
  _planes[9].set(_point.set(0, -1, 0), max.y)
  _planes[10].set(_point.set(0, 0, 1), -min.z)
  _planes[11].set(_point.set(0, 0, -1), max.z)

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  const n = _planes.length
  for (let i = 0; i < n - 2; i++) {
    for (let j = i + 1; j < n - 1; j++) {
      for (let k = j + 1; k < n; k++) {
        if (!intersectPlanes(_planes[i], _planes[j], _planes[k], _point)) continue
        let inside = true
        for (let p = 0; p < n && inside; p++) inside = _planes[p].distanceToPoint(_point) >= -EPSILON_M
        if (!inside) continue
        _point.applyMatrix4(lightView)
        if (_point.x < minX) minX = _point.x
        if (_point.x > maxX) maxX = _point.x
        if (_point.y < minY) minY = _point.y
        if (_point.y > maxY) maxY = _point.y
        if (_point.z < minZ) minZ = _point.z
      }
    }
  }
  if (minX > maxX) return null

  // casters: anything of the terrain box between the receivers and the sun
  let maxZ = -Infinity
  for (let c = 0; c < 8; c++) {
    _corner.set(c & 1 ? max.x : min.x, c & 2 ? max.y : min.y, c & 4 ? max.z : min.z).applyMatrix4(lightView)
    if (_corner.z > maxZ) maxZ = _corner.z
  }

  const [left, width] = snapRange(minX, maxX, mapSize)
  const [bottom, height] = snapRange(minY, maxY, mapSize)
  return {
    left,
    right: left + width,
    bottom,
    top: bottom + height,
    // view space looks down -Z: near/far are distances along -Z, with a metre of slack on both ends
    near: -maxZ - 1,
    far: -minZ + 1,
    texelSize: Math.max(width, height) / mapSize,
  }
}

// ---------------------------------------------------------------------------
// Light shadow
// ---------------------------------------------------------------------------

const _frustum = new Frustum()
const _viewProjection = new Matrix4()
const _eye = new Vector3()
const _forward = new Vector3()
const _towardsSun = new Vector3()
const _box = new Box3()

/**
 * Shadow of the sun light fitted to the terrain seen by the view camera (see the module comment). The renderer
 * calls `updateMatrices(light, viewCamera)` right before drawing the shadow map, once cameras, lights and
 * terrain visibility are final for the frame.
 */
export class TerrainShadow extends LightShadow<OrthographicCamera> {
  // what DirectionalLightShadow adds to LightShadow (that class is not exported by three)
  readonly isDirectionalLightShadow = true
  /** group of the terrain tile meshes (the engine's) */
  terrain: Object3D
  /** local y of the ground under a point (the camera), undefined where the terrain is not known */
  private readonly groundUnder: ((point: Vector3) => number | undefined) | undefined

  constructor(terrain: Object3D, mapSize: number, groundUnder?: (point: Vector3) => number | undefined) {
    super(new OrthographicCamera())
    this.terrain = terrain
    this.groundUnder = groundUnder
    this.mapSize.set(mapSize, mapSize)
    this.radius = SHADOW_RADIUS
  }

  override updateMatrices(light: Light, viewCamera?: Camera): void {
    super.updateMatrices(light) // places the shadow camera on the light, looking at its target
    const fit = viewCamera ? this.fit(viewCamera) : null
    if (!fit) return
    const camera = this.camera
    camera.left = fit.left
    camera.right = fit.right
    camera.bottom = fit.bottom
    camera.top = fit.top
    camera.near = fit.near
    camera.far = fit.far
    camera.updateProjectionMatrix()
    this.normalBias = NORMAL_BIAS_TEXELS * fit.texelSize
    this.bias = -DEPTH_BIAS_M / (fit.far - fit.near)
    super.updateMatrices(light) // shadow matrix and culling frustum with the new projection
    this.selectCasters(fit)
    this.countPass()
  }

  override dispose(): void {
    for (const mesh of this.terrain.children as Mesh[]) mesh.castShadow = true // the engine's default
    super.dispose()
  }

  /**
   * Only the tiles that can shade the view cast into the map (three skips a mesh whose `castShadow` is off, the main
   * pass ignores it). The margin keeps what the PCF taps and the normal offset reach beside the receivers.
   * `_frustum` and `_box` still hold the view's and the drawn tiles', set by `fit` just before.
   */
  private selectCasters(fit: ShadowFit): void {
    const margin = (SHADOW_RADIUS + NORMAL_BIAS_TEXELS + 2) * fit.texelSize
    const floorY = _box.min.y - margin
    _towardsSun.setFromMatrixColumn(this.camera.matrixWorld, 2) // the shadow camera looks down -Z, away from the sun
    const meshes = this.terrain.children
    for (let i = 0; i < meshes.length; i++) {
      const mesh = meshes[i] as Mesh
      const bounds = mesh.visible ? mesh.geometry?.boundingBox : null
      if (bounds) mesh.castShadow = mayShadowView(bounds, _towardsSun, _frustum, floorY, fit.far - fit.near, margin)
    }
  }

  /** The tiles three draws in the shadow map (those that cast and its culling frustum meets), apart from those the view sees. */
  private countPass(): void {
    resetShadowPass()
    const shadowFrustum = this.getFrustum()
    for (const mesh of this.terrain.children as Mesh[]) {
      if (!mesh.visible || !mesh.castShadow || !shadowFrustum.intersectsObject(mesh)) continue
      const geometry = mesh.geometry
      const triangles = (geometry.index?.count ?? geometry.getAttribute('position').count) / 3
      lastShadowPass.tiles++
      lastShadowPass.triangles += triangles
      // `_frustum` still holds the view's, set by `fit` just before
      if (!_frustum.intersectsObject(mesh)) {
        lastShadowPass.offscreenTiles++
        lastShadowPass.offscreenTriangles += triangles
      }
    }
  }

  private fit(view: Camera): ShadowFit | null {
    _box.makeEmpty()
    const meshes = this.terrain.children
    for (let i = 0; i < meshes.length; i++) {
      const mesh = meshes[i] as Mesh
      const bounds = mesh.visible ? mesh.geometry?.boundingBox : null
      if (bounds) _box.union(bounds) // tile meshes sit at the origin of an identity group
    }
    if (_box.isEmpty()) return null
    _viewProjection.multiplyMatrices(view.projectionMatrix, view.matrixWorldInverse)
    _frustum.setFromProjectionMatrix(_viewProjection, view.coordinateSystem)
    view.getWorldPosition(_eye)
    view.getWorldDirection(_forward)
    const aim = this.groundUnder ? aimDistance(_eye, _forward, this.groundUnder) : Infinity
    const distance = shadowDistance(_eye.y, _box.min.y, aim)
    return fitShadowFrustum(_frustum, _eye, _forward, distance, _box, this.camera.matrixWorldInverse, this.mapSize.x)
  }
}
