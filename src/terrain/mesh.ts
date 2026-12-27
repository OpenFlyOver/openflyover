/**
 * Tile geometry builder: turns a decoded elevation grid into a THREE.BufferGeometry in the local tangent frame
 * (X east, Y up, Z south). Pure CPU code (no WebGL, no DOM): runs and is tested under jsdom.
 *
 * Layout (segments = S, edge = S + 1):
 *   - vertices [0, edge²): the grid, row-major, row 0 = north edge, column 0 = west edge
 *   - vertices [edge², edge² + 4·edge): skirts, `edge` vertices per side in the order north, south, west, east
 *     (copies of the border lowered by skirtDepthM)
 *   - indices [0, 6·S²): grid triangles, counter-clockwise seen from +Y
 *   - indices [6·S², 6·S² + 24·S): skirt triangles, front face pointing away from the tile
 */
import { BufferAttribute, BufferGeometry, Vector3 } from 'three'
import type { BuildTileGeometryOptions, HeightGrid, LocalFrame, TileGeometryResult, TileKey } from '../core/types'
import { tileXToLon, tileYToLat } from '../geo/mercator'
import { sampleGrid } from './dem'

export interface TileMeshLayout {
  /** vertices per edge (= segments + 1) */
  edge: number
  gridVertexCount: number
  skirtVertexCount: number
  vertexCount: number
  gridIndexCount: number
  skirtIndexCount: number
  indexCount: number
}

/** Vertex / index counts of a tile mesh, so callers and tests can reason about buffers. */
export function tileMeshLayout(segments: number): TileMeshLayout {
  const edge = segments + 1
  const gridVertexCount = edge * edge
  const skirtVertexCount = 4 * edge
  const gridIndexCount = segments * segments * 6
  const skirtIndexCount = 4 * segments * 6
  return {
    edge,
    gridVertexCount,
    skirtVertexCount,
    vertexCount: gridVertexCount + skirtVertexCount,
    gridIndexCount,
    skirtIndexCount,
    indexCount: gridIndexCount + skirtIndexCount,
  }
}

/** Number of skirt runs (north, south, west, east). */
const SIDE_COUNT = 4

/** The buffers of a tile mesh: plain typed arrays, so a worker can build them and hand them over (`tileJob.ts`). */
export interface TileMeshArrays {
  positions: Float32Array
  normals: Float32Array
  /** grid segments per tile edge: names the triangle list and texture coordinates, which every thread makes itself */
  segments: number
  /** min / max of the (exaggerated) heights used, metres */
  minHeight: number
  maxHeight: number
}

/**
 * Build the geometry of one terrain tile in the local frame.
 * Heights come from `dem.sampleGrid` (the same bilinear, pixel-centre, NaN-safe sampler as the
 * height field; `sampleTileMeshAt` reads the result back), multiplied by `opts.exaggeration`;
 * a vertex whose four neighbours are all nodata becomes 0 m. `skirtDepthM` is applied along the
 * ellipsoid normal (the skirt vertex is the border vertex re-projected at h - skirtDepthM).
 */
export function buildTileGeometry(key: TileKey, grid: HeightGrid, frame: LocalFrame, opts: BuildTileGeometryOptions): TileGeometryResult {
  return geometryFromArrays(buildTileMesh(key, grid, frame, opts))
}

/**
 * The triangle list and the texture coordinates of a tile mesh depend on its number of segments only: every tile of the
 * same size shares one copy of each, in memory and on the graphics card (about 140 kB a tile at 64 segments, so 400 MB
 * for the 3,000 tiles a dive from high up loaded). `disposeTileGeometry` keeps them when a tile goes. Each thread builds
 * its own once per size (a worker needs the triangles for the normals): they are neither built nor handed over per tile.
 */
const sharedLayouts = new Map<number, { index: BufferAttribute; uv: BufferAttribute }>()

function sharedLayout(segments: number): { index: BufferAttribute; uv: BufferAttribute } {
  const { edge, gridVertexCount, vertexCount, indexCount } = tileMeshLayout(segments)
  // the vertex count names the layout: (segments + 1)² + 4 (segments + 1)
  let layout = sharedLayouts.get(vertexCount)
  if (layout) return layout
  const uvs = new Float32Array(vertexCount * 2)
  const index = new Uint32Array(indexCount)
  for (let j = 0; j < edge; j++) {
    for (let i = 0; i < edge; i++) {
      const vi = j * edge + i
      uvs[vi * 2] = i / segments
      uvs[vi * 2 + 1] = 1 - j / segments
    }
  }
  // --- grid indices: two triangles per cell, counter-clockwise seen from +Y ---
  // Local axes: +X east, +Z south, so (NW, SW, NE) and (NE, SW, SE) wind CCW seen from above.
  let k = 0
  for (let j = 0; j < segments; j++) {
    for (let i = 0; i < segments; i++) {
      const nw = j * edge + i
      const ne = nw + 1
      const sw = nw + edge
      const se = sw + 1
      index[k++] = nw
      index[k++] = sw
      index[k++] = ne
      index[k++] = ne
      index[k++] = sw
      index[k++] = se
    }
  }
  // --- skirts ---
  for (let side = 0; side < SIDE_COUNT; side++) {
    const base = gridVertexCount + side * edge
    for (let t = 0; t < edge; t++) {
      const gridIndex = borderVertexIndex(side, t, segments, edge)
      uvs[(base + t) * 2] = uvs[gridIndex * 2]
      uvs[(base + t) * 2 + 1] = uvs[gridIndex * 2 + 1]
    }
    // Walking the border in increasing t, the triangle (e_t, e_t+1, s_t) faces outward for the
    // north and east sides and inward for the south and west sides, which are therefore flipped.
    const flip = side === 1 || side === 2
    for (let t = 0; t < segments; t++) {
      const e0 = borderVertexIndex(side, t, segments, edge)
      const e1 = borderVertexIndex(side, t + 1, segments, edge)
      const s0 = base + t
      const s1 = s0 + 1
      if (flip) {
        index[k++] = e0
        index[k++] = s0
        index[k++] = e1
        index[k++] = e1
        index[k++] = s0
        index[k++] = s1
      } else {
        index[k++] = e0
        index[k++] = e1
        index[k++] = s0
        index[k++] = e1
        index[k++] = s1
        index[k++] = s0
      }
    }
  }
  layout = { index: new BufferAttribute(index, 1), uv: new BufferAttribute(uvs, 2) }
  sharedLayouts.set(vertexCount, layout)
  return layout
}

/** Free a tile geometry, but not the triangle list and texture coordinates the other tiles share. */
export function disposeTileGeometry(geometry: BufferGeometry): void {
  const layout = sharedLayouts.get((geometry.getAttribute('uv') as BufferAttribute | undefined)?.count ?? -1)
  if (layout && geometry.index === layout.index) geometry.setIndex(null)
  if (layout && geometry.getAttribute('uv') === layout.uv) geometry.deleteAttribute('uv')
  geometry.dispose()
}

/** The `BufferGeometry` of mesh arrays (built here or in a worker), with its bounds. */
export function geometryFromArrays({ positions, normals, segments, minHeight, maxHeight }: TileMeshArrays): TileGeometryResult {
  const geometry = new BufferGeometry()
  const shared = sharedLayout(segments)
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new BufferAttribute(normals, 3))
  geometry.setAttribute('uv', shared.uv)
  geometry.setIndex(shared.index)
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return { geometry, minHeight, maxHeight }
}

/** The arrays of `buildTileGeometry`: pure typed-array code, so it runs in a worker too. */
export function buildTileMesh(key: TileKey, grid: HeightGrid, frame: LocalFrame, opts: BuildTileGeometryOptions): TileMeshArrays {
  const { segments, exaggeration, skirtDepthM } = opts
  if (!Number.isInteger(segments) || segments < 1) {
    throw new RangeError(`buildTileGeometry: segments must be a positive integer (got ${segments})`)
  }
  const layout = tileMeshLayout(segments)
  const { edge, gridVertexCount, gridIndexCount } = layout

  const positions = new Float32Array(layout.vertexCount * 3)
  const index = sharedLayout(segments).index.array as Uint32Array
  /** exaggerated heights of the grid vertices, reused for the skirts */
  const heights = new Float64Array(gridVertexCount)

  // Lon only depends on the column and lat on the row: compute each once, in doubles.
  const lons = new Float64Array(edge)
  const lats = new Float64Array(edge)
  for (let i = 0; i < edge; i++) {
    lons[i] = tileXToLon(key.x + i / segments, key.z)
    lats[i] = tileYToLat(key.y + i / segments, key.z)
  }

  const p = new Vector3()
  let minHeight = Number.POSITIVE_INFINITY
  let maxHeight = Number.NEGATIVE_INFINITY

  // --- grid vertices -------------------------------------------------------
  for (let j = 0; j < edge; j++) {
    const v = j / segments
    for (let i = 0; i < edge; i++) {
      const u = i / segments
      let h = sampleGrid(grid, u, v)
      if (h !== h) h = 0 // nodata all around: sea level
      h *= exaggeration
      const vi = j * edge + i
      heights[vi] = h
      if (h < minHeight) minHeight = h
      if (h > maxHeight) maxHeight = h
      frame.toLocal(lons[i], lats[j], h, p)
      positions[vi * 3] = p.x
      positions[vi * 3 + 1] = p.y
      positions[vi * 3 + 2] = p.z
    }
  }

  // --- normals from the grid only (the skirts must not bend the border normals) ---
  const gridGeometry = new BufferGeometry()
  gridGeometry.setAttribute('position', new BufferAttribute(positions, 3))
  gridGeometry.setIndex(new BufferAttribute(index.subarray(0, gridIndexCount), 1))
  gridGeometry.computeVertexNormals()
  const normals = gridGeometry.getAttribute('normal').array as Float32Array

  // --- skirts --------------------------------------------------------------
  for (let side = 0; side < SIDE_COUNT; side++) {
    const base = gridVertexCount + side * edge
    for (let t = 0; t < edge; t++) {
      const gridIndex = borderVertexIndex(side, t, segments, edge)
      const col = gridIndex % edge
      const row = (gridIndex - col) / edge
      const skirtIndex = base + t
      frame.toLocal(lons[col], lats[row], heights[gridIndex] - skirtDepthM, p)
      positions[skirtIndex * 3] = p.x
      positions[skirtIndex * 3 + 1] = p.y
      positions[skirtIndex * 3 + 2] = p.z
      normals[skirtIndex * 3] = normals[gridIndex * 3]
      normals[skirtIndex * 3 + 1] = normals[gridIndex * 3 + 1]
      normals[skirtIndex * 3 + 2] = normals[gridIndex * 3 + 2]
    }
  }

  return { positions, normals, segments, minHeight, maxHeight }
}

/**
 * The heights of `grid` at the vertices of a tile mesh of `segments` a side, sampled as `buildTileMesh` samples them
 * (`sampleGrid`, nodata kept as NaN): a loaded tile keeps these 65 × 65 values (16 kB) instead of its 512 × 512 elevation
 * tile (1 MB; in doubles, 33 kB, so they are the exact values), with exactly the same mesh and the same heights read on it. Measured on a 400 km « situation » opening
 * (November 2026): the descent kept about 3,000 tiles, so 3 GB of grids, enough to stall an export.
 */
export function meshVertexGrid(grid: HeightGrid, segments: number): HeightGrid {
  if (grid.vertices === segments) return grid
  const edge = segments + 1
  const data = new Float64Array(edge * edge)
  for (let j = 0; j < edge; j++) {
    for (let i = 0; i < edge; i++) data[j * edge + i] = sampleGrid(grid, i / segments, j / segments)
  }
  return { width: edge, height: edge, data, vertices: segments }
}

/**
 * Height (metres, true scale) of the surface `buildTileGeometry` draws for `grid` at the tile coordinates (zoom `key.z`) of
 * a point: the triangle of its grid cell, not the finer grid, so what is draped on the tile lies on its mesh.
 */
export function sampleTileMeshAt(key: TileKey, grid: HeightGrid, segments: number, fx: number, fy: number): number {
  const u = Math.min(Math.max((fx - key.x) * segments, 0), segments)
  const v = Math.min(Math.max((fy - key.y) * segments, 0), segments)
  const i = Math.min(Math.floor(u), segments - 1)
  const j = Math.min(Math.floor(v), segments - 1)
  const tx = u - i
  const ty = v - j
  // the cell's two triangles share the NE-SW diagonal
  if (tx + ty <= 1) {
    const nw = vertexHeight(grid, segments, i, j)
    return nw + tx * (vertexHeight(grid, segments, i + 1, j) - nw) + ty * (vertexHeight(grid, segments, i, j + 1) - nw)
  }
  const se = vertexHeight(grid, segments, i + 1, j + 1)
  return se + (1 - tx) * (vertexHeight(grid, segments, i, j + 1) - se) + (1 - ty) * (vertexHeight(grid, segments, i + 1, j) - se)
}

function vertexHeight(grid: HeightGrid, segments: number, a: number, b: number): number {
  const h = sampleGrid(grid, a / segments, b / segments)
  return h === h ? h : 0
}

/** Grid vertex index of the t-th vertex along a border (north/south walk east, west/east walk south). */
function borderVertexIndex(side: number, t: number, segments: number, edge: number): number {
  switch (side) {
    case 0: // north: row 0
      return t
    case 1: // south: last row
      return segments * edge + t
    case 2: // west: column 0
      return t * edge
    default: // east: last column
      return t * edge + segments
  }
}
