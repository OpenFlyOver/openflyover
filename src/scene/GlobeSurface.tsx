/**
 * GlobeSurface — the whole Earth under the terrain, when a 'situation' shot is framed from GLOBE_FROM_KM or farther
 * (film/model.ts `usesGlobe`, the dive from space). The terrain is a flat sheet a few hundred kilometres wide: seen from thousands of kilometres up it is a
 * small patch, and the round Earth around it comes from this sphere, drawn with EOX's cloudless Sentinel-2 mosaic
 * (2016, CC BY 4.0): zoom 3 (2048 px) for the far side, zoom 4 (4096 px) on a computer for the side seen around the
 * track (`globeTiles`, ~150 tiles, a few MB), loaded once, only when the camera or the film goes that high.
 *
 * The sphere is the WGS84 ellipsoid lowered by GLOBE_DROP_M, placed with the atmosphere's world → ECEF matrix. It looks
 * like a satellite photo (`globeMaterial`): its own light, always day around the track whatever the film's sun, a
 * gentle darkening towards the limb and a blue rim of atmosphere; the scene's aerial perspective is off that high
 * (scene/cloudShaders.ts `aerialStrengthAt`), it turned into grain and a pink veil there. It shows only from
 * GLOBE_MIN_HEIGHT_M up: lower, the terrain fills the frame.
 */
import { useEffect, useMemo, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import { BufferAttribute, BufferGeometry, CanvasTexture, Color, Matrix4, Mesh, ShaderMaterial, SRGBColorSpace, Uniform, type Texture } from 'three'
import type { LocalFrame } from '../core/types'
import { deviceBudget } from '../core/deviceBudget'
import { mslLocalToEcef } from '../geo/geoid'
import { backdrop } from './filmView'
import { wakeScene } from './renderOnDemand'

/** Zoom of the mosaic: 2^3 × 2^3 tiles of 256 px. */
const GLOBE_ZOOM = 3
const GLOBE_TILE_URL = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg'
/** The sphere lies this far under sea level, so the terrain's sea covers it near the track. */
export const GLOBE_DROP_M = 3_000
/** The camera shows the globe from this height up (metres above the frame origin). */
export const GLOBE_MIN_HEIGHT_M = 300_000
/** The globe covers the flat terrain from GLOBE_COVER_FROM_M (none of it) to GLOBE_COVER_TO_M (all of it) up. */
export const GLOBE_COVER_FROM_M = 1_500_000
export const GLOBE_COVER_TO_M = 3_000_000

/** Opacity of the globe drawn over the terrain seen from `heightM` up (smoothstep on the log of the height). */
export function globeCoverAt(heightM: number): number {
  if (!(heightM > GLOBE_COVER_FROM_M)) return 0
  const t = Math.min(1, Math.log(heightM / GLOBE_COVER_FROM_M) / Math.log(GLOBE_COVER_TO_M / GLOBE_COVER_FROM_M))
  return t * t * (3 - 2 * t)
}

/** Latitude limit of Web Mercator: the rows beyond it take the colour of the last one. */
const MERCATOR_MAX_LAT = 85.0511
const WGS84_A = 6_378_137
const WGS84_E2 = 6.69437999014e-3

let loading = 0
/** Globe textures still loading: an export frame waits for them like for terrain tiles. */
export const globePending = (): number => loading

/** Latitude/longitude grid of the ellipsoid in ECEF (metres), Web Mercator texture coordinates. */
export function globeGeometry(rows = 96, columns = 192, dropM = GLOBE_DROP_M): BufferGeometry {
  const positions = new Float32Array((rows + 1) * (columns + 1) * 3)
  const uvs = new Float32Array((rows + 1) * (columns + 1) * 2)
  let p = 0
  let u = 0
  for (let r = 0; r <= rows; r++) {
    const lat = 90 - (180 * r) / rows
    const phi = (lat * Math.PI) / 180
    const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * Math.sin(phi) ** 2)
    const m = Math.max(-MERCATOR_MAX_LAT, Math.min(MERCATOR_MAX_LAT, lat)) * (Math.PI / 180)
    const v = 0.5 + Math.log(Math.tan(Math.PI / 4 + m / 2)) / (2 * Math.PI)
    for (let c = 0; c <= columns; c++) {
      const lambda = ((-180 + (360 * c) / columns) * Math.PI) / 180
      positions[p++] = (n - dropM) * Math.cos(phi) * Math.cos(lambda)
      positions[p++] = (n - dropM) * Math.cos(phi) * Math.sin(lambda)
      positions[p++] = (n * (1 - WGS84_E2) - dropM) * Math.sin(phi)
      uvs[u++] = c / columns
      uvs[u++] = v
    }
  }
  const index: number[] = []
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const a = r * (columns + 1) + c
      const b = a + columns + 1
      index.push(a, b, a + 1, a + 1, b, b + 1)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}

/** Tiles of the mosaic: GLOBE_ZOOM everywhere; on a computer GLOBE_ZOOM + 1 on the side of the Earth seen around the track. */
export interface GlobeTile {
  z: number
  x: number
  y: number
}

/** Great-circle angle (degrees) from (lon, lat) beyond which the fine tiles are not needed: the hemisphere seen from 12 000 km, and a margin. */
export const GLOBE_FINE_REACH_DEG = 80

/** Centre of a Web Mercator tile (degrees). */
function tileCentre(z: number, x: number, y: number): { lon: number; lat: number } {
  const n = 2 ** z
  const lon = ((x + 0.5) / n) * 360 - 180
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / n))) * 180) / Math.PI
  return { lon, lat }
}

function angleDeg(a: { lon: number; lat: number }, b: { lon: number; lat: number }): number {
  const r = Math.PI / 180
  const c = Math.sin(a.lat * r) * Math.sin(b.lat * r) + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.cos((a.lon - b.lon) * r)
  return Math.acos(Math.max(-1, Math.min(1, c))) / r
}

/**
 * The tiles to fetch: each GLOBE_ZOOM tile, or its four children when `fine` and the tile comes within
 * GLOBE_FINE_REACH_DEG of `centre` (one of its corners or its centre).
 */
export function globeTiles(centre: { lon: number; lat: number }, fine: boolean): GlobeTile[] {
  const count = 2 ** GLOBE_ZOOM
  const tiles: GlobeTile[] = []
  for (let y = 0; y < count; y++) {
    for (let x = 0; x < count; x++) {
      const near =
        fine && [0, 0.5, 1].some((dy) => [0, 0.5, 1].some((dx) => angleDeg(tileCentre(GLOBE_ZOOM, x + dx - 0.5, y + dy - 0.5), centre) < GLOBE_FINE_REACH_DEG))
      if (!near) tiles.push({ z: GLOBE_ZOOM, x, y })
      else
        for (const [cx, cy] of [
          [0, 0],
          [1, 0],
          [0, 1],
          [1, 1],
        ])
          tiles.push({ z: GLOBE_ZOOM + 1, x: 2 * x + cx, y: 2 * y + cy })
    }
  }
  return tiles
}

/** The mosaic in one canvas, 256 px per tile of the finest zoom asked (tiles that fail stay dark blue, like the open sea). */
async function loadMosaic(tiles: readonly GlobeTile[], signal: AbortSignal): Promise<HTMLCanvasElement> {
  const zoom = Math.max(...tiles.map((tile) => tile.z))
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 2 ** zoom * 256
  const context = canvas.getContext('2d')
  if (!context) return canvas
  context.fillStyle = '#0b2a4a'
  context.fillRect(0, 0, canvas.width, canvas.height)
  const jobs = tiles.map(({ z, x, y }) => async () => {
    const url = GLOBE_TILE_URL.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y))
    const response = await fetch(url, { signal }).catch(() => null)
    if (!response?.ok) return
    const bitmap = await createImageBitmap(await response.blob()).catch(() => null)
    if (!bitmap) return
    const size = 256 * 2 ** (zoom - z)
    context.drawImage(bitmap, x * size, y * size, size, size)
    bitmap.close()
  })
  // three at once, as the EOX source asks (terrain/sources.ts)
  const workers = Array.from({ length: 3 }, async () => {
    for (let job = jobs.shift(); job && !signal.aborted; job = jobs.shift()) await job()
  })
  await Promise.all(workers)
  return canvas
}

/**
 * `wanted`: the film opens or closes far enough to see the globe (`usesGlobe`): its images load at once, so the
 * export finds them ready. Otherwise they load the first time the camera goes up to GLOBE_MIN_HEIGHT_M.
 */
/** Brightness of the photo on the screen (1: its colours as they are, before the tone mapping). */
export const GLOBE_BRIGHTNESS = 1.15
/** Colour of the rim of atmosphere at the limb (linear). */
const GLOBE_HALO = new Color(0.32, 0.55, 1.0)

/**
 * The globe's own look: the photo as it is, lit as if the sun stood above the track (the world's +Y, the frame being
 * tangent there): darker towards the limb, never night; a blue rim where the surface turns away from the camera.
 * `cover`: drawn over the terrain (no depth test), with `opacity`.
 */
export function globeMaterial({ cover = false }: { cover?: boolean } = {}): ShaderMaterial & {
  uniforms: { map: Uniform<Texture | null>; gain: Uniform<number>; opacity: Uniform<number>; halo: Uniform<Color> }
} {
  const material = new ShaderMaterial({
    uniforms: { map: new Uniform<Texture | null>(null), gain: new Uniform(1), opacity: new Uniform(1), halo: new Uniform(GLOBE_HALO.clone()) },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec2 vUv;
      varying vec3 vNormalWorld;
      varying vec3 vPositionWorld;
      void main() {
        vUv = uv;
        vec4 world = modelMatrix * vec4(position, 1.0);
        vPositionWorld = world.xyz;
        vNormalWorld = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * world;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform sampler2D map;
      uniform float gain;
      uniform float opacity;
      uniform vec3 halo;
      varying vec2 vUv;
      varying vec3 vNormalWorld;
      varying vec3 vPositionWorld;
      void main() {
        #include <logdepthbuf_fragment>
        vec3 normal = normalize(vNormalWorld);
        vec3 toCamera = normalize(cameraPosition - vPositionWorld);
        // the sun above the track: full light around it, half of it at 90 degrees away
        float light = mix(0.45, 1.0, smoothstep(-0.1, 1.0, normal.y));
        vec3 colour = texture2D(map, vUv).rgb * light;
        float rim = pow(1.0 - clamp(dot(normal, toCamera), 0.0, 1.0), 4.0);
        colour = mix(colour, halo, 0.75 * rim);
        gl_FragColor = vec4(colour * gain, opacity);
      }`,
    transparent: cover,
    depthTest: !cover,
    depthWrite: !cover,
  })
  return material as ReturnType<typeof globeMaterial>
}

export function GlobeSurface({ frame, wanted }: { frame: LocalFrame; wanted: boolean }) {
  const [texture, setTexture] = useState<CanvasTexture | null>(null)
  const [needed, setNeeded] = useState(wanted)
  if (wanted && !needed) setNeeded(true)
  const geometry = useMemo(() => globeGeometry(), [])
  const material = useMemo(() => globeMaterial(), [])
  // the same globe drawn over the flat terrain (no depth test), fading in from GLOBE_COVER_FROM_M: from far away the
  // square of terrain, its photos and its sea of another colour, melts into the globe instead of standing out
  const cover = useMemo(() => globeMaterial({ cover: true }), [])
  const [mesh, coverMesh] = useMemo(
    () =>
      [material, cover].map((m) => {
        const part = new Mesh(geometry, m)
        part.matrixAutoUpdate = false
        part.frustumCulled = false
        part.visible = false
        // the cover first among the transparent objects: the beacon and the labels stay over it
        if (m === cover) part.renderOrder = -1
        return part
      }),
    [geometry, material, cover],
  )

  useEffect(() => {
    if (!needed) return
    const controller = new AbortController()
    loading++
    void loadMosaic(globeTiles(frame.origin, deviceBudget().kind === 'desktop'), controller.signal)
      .then((canvas) => {
        if (controller.signal.aborted) return
        const map = new CanvasTexture(canvas)
        map.colorSpace = SRGBColorSpace
        map.anisotropy = 8
        setTexture(map)
        wakeScene()
      })
      .finally(() => loading--)
    return () => controller.abort()
  }, [needed, frame])

  useEffect(() => {
    for (const m of [material, cover]) m.uniforms.map.value = texture
    return () => texture?.dispose()
  }, [material, cover, texture])

  useEffect(() => {
    const toWorld = new Matrix4().copy(mslLocalToEcef(frame)).invert()
    for (const part of [mesh, coverMesh]) {
      part.matrix.copy(toWorld)
      part.matrixWorldNeedsUpdate = true
    }
  }, [mesh, coverMesh, frame])

  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
      cover.dispose()
    },
    [geometry, material, cover],
  )

  useFrame(({ camera, gl }) => {
    // display-referred: the photo's colours reach the screen as they are, whatever the exposure
    const gain = (GLOBE_BRIGHTNESS * backdrop.light) / gl.toneMappingExposure
    material.uniforms.gain.value = gain
    cover.uniforms.gain.value = gain
    const high = camera.position.y > GLOBE_MIN_HEIGHT_M
    if (high && !needed) setNeeded(true)
    mesh.visible = texture !== null && high
    cover.uniforms.opacity.value = globeCoverAt(camera.position.y)
    coverMesh.visible = mesh.visible && cover.uniforms.opacity.value > 0
  })

  return (
    <>
      <primitive object={mesh} />
      <primitive object={coverMesh} />
    </>
  )
}
