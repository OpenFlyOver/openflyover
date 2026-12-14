/**
 * What a worker does for one terrain tile (`tile.worker.ts`, driven by `tileWorker.ts`): the elevation bitmap becomes a
 * cleaned height grid and the mesh arrays of the tile. These are the very functions of the main thread's path
 * (`decodeDem`, `buildTileMesh`), so the tile is the same wherever it is built. Pure of everything but the bitmap's pixel
 * read-back; also runs in-process (tests, the engine without workers).
 */
import type { BuildTileGeometryOptions, DemCleanOptions, DemEncoding, HeightGrid, LonLat, TileKey } from '../core/types'
import { createLocalFrame } from '../geo/ellipsoid'
import { decodeDem, decodeDemCrop, type DemCrop } from './dem'
import { buildTileMesh, type TileMeshArrays } from './mesh'

export interface TileJob {
  bitmap: ImageBitmap
  encoding: DemEncoding
  clean?: DemCleanOptions
  /** ground width of the tile, metres (see `decodeDem`) */
  tileWidthM: number
  key: TileKey
  /** origin of the engine's local frame, which the worker makes again (`createLocalFrame`) */
  origin: LonLat
  geometry: BuildTileGeometryOptions
  /** the tile's pixels in `bitmap`, an elevation tile of a lower zoom (`demSourceTile`); none: the whole bitmap */
  crop?: DemCrop
}

export interface TileResult {
  grid: HeightGrid
  /** with a `crop`: the heights of the mesh vertices (`cropGrids`) */
  vertexGrid?: HeightGrid
  mesh: TileMeshArrays
}

export function runTileJob(job: TileJob): TileResult {
  const frame = createLocalFrame(job.origin.lon, job.origin.lat)
  if (job.crop) {
    const { grid, vertexGrid } = decodeDemCrop(job.bitmap, job.crop, job.encoding, job.geometry.segments, job.clean, job.tileWidthM)
    return { grid, vertexGrid, mesh: buildTileMesh(job.key, vertexGrid, frame, job.geometry) }
  }
  const grid = decodeDem(job.bitmap, job.encoding, job.clean, job.tileWidthM)
  return { grid, mesh: buildTileMesh(job.key, grid, frame, job.geometry) }
}

/** The buffers of a result, to hand over to the page instead of copying them. */
export function resultBuffers({ grid, vertexGrid, mesh }: TileResult): ArrayBuffer[] {
  const arrays = [grid.data, mesh.positions, mesh.normals, mesh.uvs, mesh.index]
  if (vertexGrid) arrays.push(vertexGrid.data)
  return arrays.map((array) => array.buffer as ArrayBuffer)
}

/** What a worker does to mesh a grid the page already holds again (the exaggeration changed): no bitmap, no decoding. */
export interface MeshJob {
  grid: HeightGrid
  key: TileKey
  origin: LonLat
  geometry: BuildTileGeometryOptions
}

export function runMeshJob(job: MeshJob): TileMeshArrays {
  return buildTileMesh(job.key, job.grid, createLocalFrame(job.origin.lon, job.origin.lat), job.geometry)
}

/** The buffers of a mesh, to hand over to the page. */
export function meshBuffers({ positions, normals, uvs, index }: TileMeshArrays): ArrayBuffer[] {
  return [positions, normals, uvs, index].map((array) => array.buffer as ArrayBuffer)
}
