import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import type { LonLatBounds, TileKey } from '../core/types'
import { createLocalFrame } from '../geo/ellipsoid'
import { boundsIntersect, tileBounds } from '../geo/mercator'
import { engineAreaFor } from '../scene/terrainLayerSetup'
import { BufferGeometry, Mesh, MeshStandardMaterial, PerspectiveCamera } from 'three'
import { computeConservativeSphere, createCameraState, createRootNodes, forEachNode, selectTiles, updateCameraState } from '../terrain/quadtree'
import type { SelectionParams, TileNode } from '../terrain/quadtree'
import { demSourceTile } from '../terrain/dem'
import { buildTileUrl } from '../terrain/sources'
import { DEFAULT_SEGMENTS, DEFAULT_TUNING, OUTER_MAX_ZOOM } from '../terrain/engine'
import { datedImagerySource } from '../terrain/imageryDates'
import { getImagerySource, getTerrainSource } from '../terrain/sources'
import { HEIGHT_MARGIN_M, heightRange, planFilmTiles, sampleFilmPoses } from './filmTilePlan'
import type { FilmPose, FilmTilePlanInput } from './filmTilePlan'

/** A track of 10 km going south from Chamonix. */
const bounds: LonLatBounds = { west: 6.87, east: 6.87, south: 45.92 - 100 * 0.0009, north: 45.92 }
const frame = createLocalFrame(6.87, 45.92 - 50 * 0.0009)
const terrain = getTerrainSource('mapterhorn')
const imagery = getImagerySource('arcgis-world-imagery')
const lens = { fov: 50, near: 1, far: 5e6 }

/** Camera `behindM` north of the track point at `lat`, `heightM` above 1500 m, looking south at the track. */
function followPose(timeS: number, lat: number, heightM = 500, behindM = 700): FilmPose {
  return {
    timeS,
    position: frame.toLocal(6.87, lat + behindM / 111_320, 1500 + heightM),
    target: frame.toLocal(6.87, lat, 1500),
  }
}

const base: FilmTilePlanInput = {
  poses: [followPose(0, 45.92 - 50 * 0.0009)],
  frame,
  ...engineAreaFor(bounds, false),
  terrain,
  imagery,
  imageryZoomOffset: 0,
  exaggeration: 1,
  camera: lens,
  aspect: 16 / 9,
  viewportHeightPx: 1080,
  errorTargetPx: 3,
  trackMinM: 1000,
  trackMaxM: 2000,
  maxBytes: Infinity,
}

/** z/x/y of a Mapterhorn or Esri URL (Esri puts the row before the column) */
function keyOf(url: string): TileKey {
  const m = /\/(\d+)\/(\d+)\/(\d+)(?:\.\w+)?$/.exec(url)!
  return url.includes('arcgis') ? { z: +m[1], y: +m[2], x: +m[3] } : { z: +m[1], x: +m[2], y: +m[3] }
}
/** the root tiles of the area of `base` */
const planFilmTilesRoots = () =>
  createRootNodes(base.area, terrain.minZoom, terrain.maxZoom, { frame, segments: DEFAULT_SEGMENTS, exaggeration: 1 }, DEFAULT_TUNING.rootTileBudget)
const terrainKeys = (urls: string[]) => urls.filter((u) => u.includes('mapterhorn')).map(keyOf)

describe('planFilmTiles', () => {
  it('lists the terrain and the imagery, Esri included, down to the deepest zoom under the camera', () => {
    const { urls, planned } = planFilmTiles(base)
    expect(urls).toHaveLength(planned)
    expect(urls.some((u) => u.includes('mapterhorn'))).toBe(true)
    expect(urls.some((u) => u.includes('arcgis'))).toBe(true)
    expect(Math.max(...terrainKeys(urls).map((k) => k.z))).toBeGreaterThan(OUTER_MAX_ZOOM)
  })

  it('a region view takes the larger area, and stops at the outer zoom outside the detail area', () => {
    const region = engineAreaFor(bounds, true)
    expect(region.detailArea).toBeDefined()
    // a view from far above, looking down: the outer tiles, then the camera low on the track: the detail
    const high: FilmPose = { timeS: 0, position: frame.toLocal(6.87, 45.92, 400_000), target: frame.toLocal(6.87, 45.92 - 0.045, 1500) }
    const plan = planFilmTiles({ ...base, ...region, poses: [high, followPose(5, 45.92 - 50 * 0.0009)], camera: { ...lens, far: 2e6 } })
    const keys = terrainKeys(plan.urls)
    const outside = keys.filter((k) => !boundsIntersect(tileBounds(k), region.detailArea!))
    const inside = keys.filter((k) => boundsIntersect(tileBounds(k), region.detailArea!))
    expect(outside.length).toBeGreaterThan(0)
    expect(Math.max(...outside.map((k) => k.z))).toBeLessThanOrEqual(OUTER_MAX_ZOOM)
    expect(Math.max(...inside.map((k) => k.z))).toBeGreaterThan(OUTER_MAX_ZOOM)
    // the plain area, as the offline planner takes it, has none of the outer tiles
    const plain = planFilmTiles({ ...base, poses: [followPose(5, 45.92 - 50 * 0.0009)] })
    expect(terrainKeys(plain.urls).every((k) => boundsIntersect(tileBounds(k), base.area))).toBe(true)
  })

  it('the landscape of a region view, held at the outer zoom, keeps its own imagery level even with « Très fin »', () => {
    const region = engineAreaFor(bounds, true)
    const high: FilmPose = { timeS: 0, position: frame.toLocal(6.87, 45.92, 400_000), target: frame.toLocal(6.87, 45.92 - 0.045, 1500) }
    // lower in the descent, looking over the landscape: the outer tiles reach the outer zoom
    const lower: FilmPose = { timeS: 0, position: frame.toLocal(6.87, 45.92, 30_000), target: frame.toLocal(6.87, 45.0, 1500) }
    const plan = planFilmTiles({ ...base, ...region, imageryZoomOffset: 2, poses: [high, lower], camera: { ...lens, far: 2e6 } })
    const imageryKeys = plan.urls.filter((u) => u.includes('arcgis')).map(keyOf)
    const outside = imageryKeys.filter((k) => !boundsIntersect(tileBounds(k), region.detailArea!))
    expect(outside.length).toBeGreaterThan(0)
    // an outer tile at z11 is drawn with its own z11 imagery: no 4 × 4 sub-tiles at z13
    expect(Math.max(...outside.map((k) => k.z))).toBeLessThanOrEqual(OUTER_MAX_ZOOM)
  })

  it('the corridor follows the aspect: a landscape frame is wider than a portrait one', () => {
    const wide = planFilmTiles({ ...base, aspect: 16 / 9 })
    const tall = planFilmTiles({ ...base, aspect: 9 / 16 })
    const columns = (urls: string[]) => {
      const keys = terrainKeys(urls)
      const deepest = Math.max(...keys.map((k) => k.z))
      return new Set(keys.filter((k) => k.z === deepest).map((k) => k.x)).size
    }
    expect(columns(wide.urls)).toBeGreaterThan(columns(tall.urls))
  })

  it('orders the tiles by the film time they are needed at, the coarse ones first at equal time', () => {
    const north = followPose(0, 45.92 - 5 * 0.0009)
    const south = followPose(90, 45.92 - 95 * 0.0009)
    const { urls } = planFilmTiles({ ...base, poses: [north, south] })
    const keys = terrainKeys(urls)
    const lat = (k: TileKey) => (tileBounds(k).north + tileBounds(k).south) / 2
    const deepest = Math.max(...keys.map((k) => k.z))
    const fine = keys.filter((k) => k.z === deepest)
    // the deepest tiles of the north come before those of the south
    expect(lat(fine[0])).toBeGreaterThan(lat(fine[fine.length - 1]))
    // at the same time (one pose), no fine tile before a coarser one
    const first = planFilmTiles({ ...base, poses: [north] })
    const zooms = terrainKeys(first.urls).map((k) => k.z)
    expect(zooms).toEqual([...zooms].sort((a, b) => a - b))
  })

  it('stops at the size the device keeps, the start of the film first', () => {
    const poses = [followPose(0, 45.92 - 5 * 0.0009), followPose(90, 45.92 - 95 * 0.0009)]
    const all = planFilmTiles({ ...base, poses })
    const cut = planFilmTiles({ ...base, poses, maxBytes: all.estimatedBytes / 4 })
    expect(cut.planned).toBe(all.planned)
    expect(cut.urls.length).toBeLessThan(all.urls.length)
    expect(cut.estimatedBytes).toBeLessThanOrEqual(all.estimatedBytes / 4)
    expect(all.urls.slice(0, cut.urls.length)).toEqual(cut.urls)
  })

  it('the finer imagery levels are asked for only under the tiles at their deepest zoom', () => {
    const none = planFilmTiles(base)
    const finer = planFilmTiles({ ...base, imageryZoomOffset: 1 })
    // the relief tiles fetched are 3 levels above the mesh tiles they serve (`demSourceTile`)
    const deepest = Math.max(...terrainKeys(none.urls).map((k) => k.z)) + 3
    const imageryZooms = (urls: string[]) => new Set(urls.filter((u) => u.includes('arcgis')).map((u) => keyOf(u).z))
    expect(Math.max(...imageryZooms(none.urls))).toBe(deepest)
    expect(Math.max(...imageryZooms(finer.urls))).toBe(deepest + 1)
    // the coarser levels stay what they were: the offset is not applied to them
    expect(Math.min(...imageryZooms(finer.urls))).toBe(Math.min(...imageryZooms(none.urls)))
    // fewer finer tiles than if every tile had the offset: the tiles one level above the deepest stay at their own level
    const above = [...imageryZooms(finer.urls)].filter((z) => z <= deepest - 1)
    expect(above.length).toBeGreaterThan(0)
  })

  it('gives a dated tile the same tile of the latest photos as its fallback', () => {
    const dated = datedImagerySource(getImagerySource('ign-ortho'), 'ign:2012')
    const { urls, fallbacks } = planFilmTiles({ ...base, imagery: dated })
    const imageryUrls = urls.filter((u) => u.includes('ORTHOIMAGERY') || u.includes('geopf'))
    expect(imageryUrls.length).toBeGreaterThan(0)
    expect(fallbacks.size).toBe(imageryUrls.length)
    for (const url of imageryUrls) {
      const fallback = fallbacks.get(url)!
      expect(fallback).not.toBe(url)
      expect(fallback).toContain('ORTHOIMAGERY.ORTHOPHOTOS&')
      expect(url).toContain('ORTHOIMAGERY.ORTHOPHOTOS')
    }
    expect(planFilmTiles(base).fallbacks.size).toBe(0)
  })
})

describe('planFilmTiles with the relief already loaded', () => {
  it('gives each URL the film time it is first needed at', () => {
    const poses = [followPose(0, 45.92 - 10 * 0.0009), followPose(5, 45.92 - 90 * 0.0009)]
    const { urls, times } = planFilmTiles({ ...base, poses })
    expect(times).toHaveLength(urls.length)
    expect(times[0]).toBe(0)
    expect(times.at(-1)).toBe(5)
    expect([...times].sort((a, b) => a - b)).toEqual(times)
  })

  it('a tile spans the heights read under it, with a margin, so that fewer far tiles are taken than with the track range', () => {
    const flat = () => 1500
    const loose = planFilmTiles({ ...base, trackMinM: 1000, trackMaxM: 3000 })
    const tight = planFilmTiles({ ...base, heightAt: flat })
    expect(tight.planned).toBeLessThan(loose.planned)
    expect(tight.planned).toBeGreaterThan(0)
  })

  it('falls back on the track range where the relief has no height yet', () => {
    const none = planFilmTiles({ ...base, heightAt: () => undefined })
    expect(none.planned).toBe(planFilmTiles(base).planned)
  })

  it('heightRange: the lowest and highest of the points read, widened by the margin', () => {
    const [node] = planFilmTilesRoots()
    const [min, max] = heightRange(node, (lon) => (lon < node.bounds.west + 1e-9 ? 1000 : 1200))!
    expect(min).toBeLessThan(1000 - HEIGHT_MARGIN_M)
    expect(max).toBeGreaterThan(1200 + HEIGHT_MARGIN_M)
    expect(heightRange(node, () => undefined)).toBeNull()
  })
})

describe('planFilmTiles ledger', () => {
  const reliefOf = (node: TileNode) => buildTileUrl(terrain, demSourceTile(terrain, node.key, DEFAULT_SEGMENTS).key)
  /** a camera flying down the track, then pulled up and turned aside, so that some nodes are only ever culled */
  const poses = [
    {
      timeS: 0,
      position: frame.toLocal(6.87, 45.92 - 90 * 0.0009, 4000),
      target: frame.toLocal(6.89, 45.92 - 90 * 0.0009, 1500),
    },
    followPose(1, 45.92 - 5 * 0.0009),
    followPose(2, 45.92 - 40 * 0.0009),
    followPose(3, 45.92 - 80 * 0.0009),
  ]

  it('matches the real selection once everything is loaded: same shown and shadow tiles, same first and last times', () => {
    const plan = planFilmTiles({ ...base, poses })
    // the engine, every node ready (the settled selection), with the same spheres as the plan (no relief read)
    const ctx = { frame, segments: DEFAULT_SEGMENTS, exaggeration: 1 }
    const roots = createRootNodes(base.area, terrain.minZoom, terrain.maxZoom, ctx, DEFAULT_TUNING.rootTileBudget)
    const sphered = new WeakSet<TileNode>()
    const camera = new PerspectiveCamera(lens.fov, base.aspect, lens.near, lens.far)
    const state = createCameraState()
    const minM = base.trackMinM! - 300
    const maxM = base.trackMaxM! + 1500
    const shownAt = new Map<string, [number, number]>()
    const shadowAt = new Map<string, [number, number]>()
    const widen = (m: Map<string, [number, number]>, url: string, t: number) => {
      const old = m.get(url)
      m.set(url, old ? [Math.min(old[0], t), Math.max(old[1], t)] : [t, t])
    }
    const run = (pose: FilmPose, frameNo: number, collect: boolean) => {
      camera.position.copy(pose.position)
      camera.up.set(0, 1, 0)
      camera.lookAt(pose.target)
      camera.updateProjectionMatrix()
      updateCameraState(state, camera, base.viewportHeightPx)
      forEachNode(roots, (node) => {
        // children appear while selecting: give them the plan's sphere and mark them loaded
        if (!sphered.has(node)) {
          sphered.add(node)
          computeConservativeSphere(node.bounds, frame, node.boundingSphere, minM, maxM)
          node.state = 'ready'
          node.mesh = new Mesh(new BufferGeometry(), new MeshStandardMaterial())
        }
        node.priority = 0
      })
      const params: SelectionParams = {
        errorTargetPx: base.errorTargetPx,
        maxZoom: terrain.maxZoom,
        frame: frameNo,
        detailArea: base.detailArea,
        outerMaxZoom: OUTER_MAX_ZOOM,
      }
      selectTiles(roots, state, params)
      if (!collect) return
      // a node visited by this pass: culled when queued with a negative priority, shown otherwise (a refined parent keeps 0)
      forEachNode(roots, (node) => {
        if (node.lastVisitedFrame !== frameNo) return
        widen(node.priority < 0 ? shadowAt : shownAt, reliefOf(node), pose.timeS)
      })
    }
    // settle: the first passes create the children, whose sphere is then the plan's
    for (let i = 0; i < 12; i++) poses.forEach((pose) => run(pose, -1, false))
    poses.forEach((pose, i) => run(pose, i + 1, true))
    const expectedShown = new Set(shownAt.keys())
    const planShown = new Set([...plan.tiles].filter(([u, t]) => u.includes('mapterhorn') && t.role === 'shown').map(([u]) => u))
    const planShadow = new Set([...plan.tiles].filter(([, t]) => t.role === 'shadow').map(([u]) => u))
    const expectedShadow = new Set([...shadowAt.keys()].filter((u) => !expectedShown.has(u)))
    expect(planShown).toEqual(expectedShown)
    expect(planShadow).toEqual(expectedShadow)
    expect(planShadow.size).toBeGreaterThan(0)
    // the aggregation is exercised: some tile is met culled before it is shown, and is shown
    const culledFirst = [...shownAt].filter(([u, [first]]) => (shadowAt.get(u)?.[0] ?? Infinity) < first)
    expect(culledFirst.length).toBeGreaterThan(0)
    for (const [u] of culledFirst) expect(plan.tiles.get(u)!.role).toBe('shown')
    // first and last use: from any visit, shown or culled
    for (const [url, entry] of plan.tiles) {
      if (!url.includes('mapterhorn')) continue
      const a = shownAt.get(url)
      const b = shadowAt.get(url)
      expect(entry.firstS).toBe(Math.min(a?.[0] ?? Infinity, b?.[0] ?? Infinity))
      expect(entry.lastS).toBe(Math.max(a?.[1] ?? -Infinity, b?.[1] ?? -Infinity))
    }
  })

  it('a shadow tile has a relief URL and no imagery URL; the shown ones keep the urls of before', () => {
    const plan = planFilmTiles({ ...base, poses })
    const shadow = [...plan.tiles].filter(([, t]) => t.role === 'shadow')
    expect(shadow.length).toBeGreaterThan(0)
    expect(shadow.every(([u]) => u.includes('mapterhorn'))).toBe(true)
    expect(plan.urls.every((u) => plan.tiles.get(u)?.role === 'shown')).toBe(true)
    expect(plan.planned).toBe([...plan.tiles.values()].filter((t) => t.role === 'shown').length)
  })

  it('last use is the last pose that visits the tile; first use is the first, even a culled visit', () => {
    const plan = planFilmTiles({ ...base, poses })
    const lasts = [...plan.tiles.values()].map((t) => t.lastS)
    expect(Math.max(...lasts)).toBe(3)
    expect(lasts.some((t) => t < 3)).toBe(true)
    for (const t of plan.tiles.values()) expect(t.firstS).toBeLessThanOrEqual(t.lastS)
  })

  it('aggregates the nodes that share a relief URL: shown wins, the span covers every node', () => {
    const plan = planFilmTiles({ ...base, poses })
    // the relief is read 3 zoom levels up: fewer relief URLs than shown terrain nodes, each URL once
    const relief = [...plan.tiles].filter(([u, t]) => u.includes('mapterhorn') && t.role === 'shown')
    expect(relief.length).toBeLessThan(plan.nodes)
    expect(relief.length).toBeGreaterThan(0)
  })
})

describe('sampleFilmPoses', () => {
  const times = Array.from({ length: 301 }, (_, i) => i / 10)
  const view = (_progress: number, timeS: number) => ({ position: new Vector3(timeS, 0, 0), target: new Vector3(0, 0, 0) })

  it('takes a pose every step of film time, with the first and the last frame', () => {
    const poses = sampleFilmPoses(times, times, view, () => true, 0.5)
    expect(poses[0].timeS).toBe(0)
    expect(poses.at(-1)!.timeS).toBe(30)
    expect(poses).toHaveLength(61)
  })

  it('takes the first frame of every shot, where the camera jumps', () => {
    const poses = sampleFilmPoses(times, times, view, (a, b) => !(a < 10.05 && b > 10.05) && !(a < 10.15 && b > 10.15), 5)
    expect(poses.map((p) => p.timeS)).toContain(10.1)
  })

  it('copies the placement: a view reused by the caller does not change a pose already taken', () => {
    const shared = { position: new Vector3(), target: new Vector3() }
    const poses = sampleFilmPoses(
      [0, 1],
      [0, 1],
      (_p, t) => (shared.position.set(t, 0, 0), shared),
      () => true,
      0.5,
    )
    expect(poses.map((p) => p.position.x)).toEqual([0, 1])
  })
})
