import { beforeAll, describe, expect, it } from 'vitest'
import website from '../../docs/deploying.md?raw'
import tauriConf from '../../src-tauri/tauri.conf.json?raw'
import type { ImagerySource, TileSourceBase } from '../core/types'
import { OFFLINE_POLICIES } from '../offline/policy'
import { creditEntries } from '../overlay/data'
import { SOURCE_CREDITS } from '../ui/mapStatus'
import {
  IMAGERY_SOURCES,
  TERRAIN_SOURCES,
  WORLD_IMAGERY_ID,
  buildTileUrl,
  coverageIntersects,
  defaultImageryFor,
  getImagerySource,
  getTerrainSource,
  groupImagerySources,
  loadCountryOutlines,
  maxRequestsFor,
  sourceCovers,
} from './sources'

const CHAMONIX = { lon: 6.87, lat: 45.92 }
const CHAMONIX_Z12 = { z: 12, x: 2126, y: 1458 }

function fakeSource(urlTemplate: string, extra: Partial<TileSourceBase> = {}): TileSourceBase {
  return { id: 'fake', name: 'fake', urlTemplate, minZoom: 0, maxZoom: 19, tileSize: 256, attribution: '', ...extra }
}

describe('buildTileUrl', () => {
  it('expands {z} {x} {y}', () => {
    expect(buildTileUrl(fakeSource('https://a/{z}/{x}/{y}.png'), CHAMONIX_Z12)).toBe('https://a/12/2126/1458.png')
  })

  it('expands {-y} as the TMS-flipped row without touching {y}', () => {
    const url = buildTileUrl(fakeSource('https://a/{z}/{x}/{-y}?xyz={y}'), CHAMONIX_Z12)
    // 2^12 - 1 - 1458 = 2637
    expect(url).toBe('https://a/12/2126/2637?xyz=1458')
  })

  it('flips {-y} correctly at the extremes (z = 0, first/last row, and beyond 32-bit shifts)', () => {
    const tms = fakeSource('{z}/{x}/{-y}')
    expect(buildTileUrl(tms, { z: 0, x: 0, y: 0 })).toBe('0/0/0')
    expect(buildTileUrl(tms, { z: 3, x: 0, y: 0 })).toBe('3/0/7')
    expect(buildTileUrl(tms, { z: 3, x: 0, y: 7 })).toBe('3/0/0')
    // 1 << 31 is negative in JS; 2 ** 31 - 1 - 0 = 2147483647
    expect(buildTileUrl(tms, { z: 31, x: 0, y: 0 })).toBe('31/0/2147483647')
  })

  it('expands {z-5} as the zoom minus 5 (the matrix ids of NRW)', () => {
    expect(buildTileUrl(fakeSource('https://a/{z-5}/{x}/{y}'), CHAMONIX_Z12)).toBe('https://a/7/2126/1458')
    expect(buildTileUrl(fakeSource('https://a/{z-5}/{z}'), { z: 20, x: 0, y: 0 })).toBe('https://a/15/20')
  })

  it('picks a deterministic subdomain for {s} based on the tile key', () => {
    const source = fakeSource('https://{s}.a/{z}/{x}/{y}', { subdomains: ['a', 'b', 'c'] })
    // (2126 + 1458) % 3 = 3584 % 3 = 2 -> 'c'
    expect(buildTileUrl(source, CHAMONIX_Z12)).toBe('https://c.a/12/2126/1458')
    expect(buildTileUrl(source, { z: 12, x: 2127, y: 1458 })).toBe('https://a.a/12/2127/1458')
    // same key -> same URL (cache keys must be stable)
    expect(buildTileUrl(source, CHAMONIX_Z12)).toBe(buildTileUrl(source, CHAMONIX_Z12))
  })

  it('leaves {s} untouched when the source declares no subdomains', () => {
    expect(buildTileUrl(fakeSource('https://{s}.a/{z}'), CHAMONIX_Z12)).toBe('https://{s}.a/12')
  })

  it('replaces every occurrence of a placeholder (WMTS query strings repeat none, but templates may)', () => {
    expect(buildTileUrl(fakeSource('/tiles/{z}/{z}'), { z: 3, x: 0, y: 0 })).toBe('/tiles/3/3')
  })

  it('keeps relative dev-proxy templates relative', () => {
    expect(buildTileUrl(fakeSource('/tiles/ign-ortho/wmts?TILEMATRIX={z}&TILEROW={y}&TILECOL={x}'), CHAMONIX_Z12)).toBe(
      '/tiles/ign-ortho/wmts?TILEMATRIX=12&TILEROW=1458&TILECOL=2126',
    )
  })
})

describe('getters', () => {
  it('return the requested source by id', () => {
    expect(getTerrainSource('aws-terrarium').id).toBe('aws-terrarium')
    expect(getImagerySource('swisstopo').id).toBe('swisstopo')
  })

  it('fall back to the first catalogue entry for unknown ids', () => {
    expect(getTerrainSource('nope')).toBe(TERRAIN_SOURCES[0])
    expect(getImagerySource('')).toBe(IMAGERY_SOURCES[0])
  })
})

describe('maxRequestsFor', () => {
  it('limits the HTTP/1.1 servers to the 6 connections the browser gives them (Esri, NRW, ČÚZK, PDOK), EOX to 3, OpenTopoMap to 2 a name, not the others', () => {
    const key = { z: 14, x: 8296, y: 5992 }
    for (const id of ['arcgis-world-imagery', 'nrw-dop', 'cuzk-ortofoto', 'pdok-luchtfoto']) {
      expect(maxRequestsFor(buildTileUrl(getImagerySource(id), key)), id).toBe(6)
    }
    expect(maxRequestsFor(buildTileUrl(getImagerySource('eox-s2cloudless'), key))).toBe(3)
    // a volunteer server: 2 to each of its three names (a, b, c), whichever one the tile falls on
    for (const x of [8296, 8297, 8298]) expect(maxRequestsFor(buildTileUrl(getImagerySource('opentopomap'), { ...key, x }))).toBe(2)
    expect(maxRequestsFor(buildTileUrl(getImagerySource('pnoa-es'), key))).toBe(Infinity)
    expect(maxRequestsFor(buildTileUrl(getTerrainSource('mapterhorn'), key))).toBe(Infinity)
    expect(maxRequestsFor(buildTileUrl(getImagerySource('ign-ortho'), key))).toBe(Infinity)
  })
})

describe('sourceCovers', () => {
  const ign = getImagerySource('ign-ortho')
  const swiss = getImagerySource('swisstopo')
  const esri = getImagerySource('arcgis-world-imagery')

  it('treats a source without coverage as worldwide', () => {
    expect(esri.coverage).toBeUndefined()
    expect(sourceCovers(esri, { lon: -74, lat: 40.7 })).toBe(true)
    expect(sourceCovers(esri, { west: -180, south: -85, east: 180, north: 85 })).toBe(true)
  })

  it('accepts points inside the box and rejects points outside', () => {
    expect(sourceCovers(ign, CHAMONIX)).toBe(true)
    expect(sourceCovers(ign, { lon: -74, lat: 40.7 })).toBe(false)
    expect(sourceCovers(swiss, { lon: 7.75, lat: 46.02 })).toBe(true) // Zermatt
    expect(sourceCovers(swiss, { lon: 2.35, lat: 48.86 })).toBe(false) // Paris
  })

  it('requires the whole box to be inside the coverage', () => {
    const tourDuMontBlanc = { west: 6.7, south: 45.75, east: 7.1, north: 46.05 }
    expect(sourceCovers(ign, tourDuMontBlanc)).toBe(true)
    expect(sourceCovers(swiss, tourDuMontBlanc)).toBe(true)
    const franceAndAtlantic = { west: -6.5, south: 43, east: 2, north: 48 }
    expect(sourceCovers(ign, franceAndAtlantic)).toBe(false)
  })

  it('is edge-inclusive', () => {
    const c = ign.coverage!
    expect(sourceCovers(ign, { lon: c.west, lat: c.north })).toBe(true)
    expect(sourceCovers(ign, { lon: c.east, lat: c.south })).toBe(true)
    expect(sourceCovers(ign, { lon: c.east + 1e-9, lat: c.south })).toBe(false)
  })

  it('rejects a box that only partially overlaps, in every direction', () => {
    const c = swiss.coverage!
    const inside = { west: c.west + 1, south: c.south + 1, east: c.east - 1, north: c.north - 1 }
    expect(sourceCovers(swiss, inside)).toBe(true)
    expect(sourceCovers(swiss, { ...inside, west: c.west - 0.1 })).toBe(false)
    expect(sourceCovers(swiss, { ...inside, east: c.east + 0.1 })).toBe(false)
    expect(sourceCovers(swiss, { ...inside, south: c.south - 0.1 })).toBe(false)
    expect(sourceCovers(swiss, { ...inside, north: c.north + 0.1 })).toBe(false)
  })

  it('the French overseas territories are boxes of their own: the photos in all, Plan IGN where the service has it', () => {
    const plan = getImagerySource('ign-plan')
    const reunion = { lon: 55.48, lat: -21.1 } // Piton des Neiges
    const noumea = { lon: 166.45, lat: -22.27 }
    expect(sourceCovers(ign, reunion)).toBe(true)
    expect(sourceCovers(plan, reunion)).toBe(true)
    expect(sourceCovers(ign, noumea)).toBe(true)
    expect(sourceCovers(plan, noumea)).toBe(false)
    expect(sourceCovers(ign, { lon: -149.57, lat: -17.54 })).toBe(false) // Papeete: no tile
    // a box from France to Réunion is in neither
    expect(sourceCovers(ign, { west: 2, south: -21.1, east: 55.5, north: 45 })).toBe(false)
    expect(coverageIntersects(ign, { west: 55, south: -22, east: 56, north: -20 })).toBe(true)
    expect(coverageIntersects(ign, { west: 57, south: -21, east: 58, north: -20 })).toBe(false) // Mauritius
    expect(coverageIntersects(esri, { west: 57, south: -21, east: 58, north: -20 })).toBe(true)
  })

  it('documents the known over-approximation of the IGN box (border strip without data)', () => {
    // Courmayeur (Italy) is inside the metropolitan-France box but IGN serves a white tile there;
    // callers must treat `true` as "worth trying", see docs/sources.md.
    expect(sourceCovers(ign, { lon: 6.97, lat: 45.79 })).toBe(true)
  })
})

describe('catalogue integrity (values verified 2026-10-05, see docs/sources.md)', () => {
  const all: TileSourceBase[] = [...TERRAIN_SOURCES, ...IMAGERY_SOURCES]

  it('has unique ids', () => {
    const ids = all.map((s) => s.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it.each(all.map((s) => [s.id, s] as const))('%s is well-formed', (_id, s) => {
    expect(s.name.length).toBeGreaterThan(0)
    expect(s.attribution.length).toBeGreaterThan(0)
    expect(s.minZoom).toBeGreaterThanOrEqual(0)
    expect(s.maxZoom).toBeGreaterThanOrEqual(s.minZoom)
    expect([256, 512]).toContain(s.tileSize)
    for (const p of ['{x}', '{y}']) expect(s.urlTemplate).toContain(p)
    expect(s.urlTemplate).toMatch(/\{z(-\d+)?\}/)
    expect(s.urlTemplate).not.toContain('{-y}') // all catalogue sources are XYZ (y = 0 north)
    expect(s.urlTemplate.startsWith('https://') || s.urlTemplate.startsWith('/tiles/')).toBe(true)
    if (s.subdomains) expect(s.urlTemplate).toContain('{s}')
    else expect(s.urlTemplate).not.toContain('{s}')
    if (s.coverage) {
      expect(s.coverage.west).toBeLessThan(s.coverage.east)
      expect(s.coverage.south).toBeLessThan(s.coverage.north)
    }
  })

  it('builds the exact URLs that were verified with curl at Chamonix z12', () => {
    const expected: Record<string, string> = {
      mapterhorn: 'https://tiles.mapterhorn.com/12/2126/1458.webp',
      'aws-terrarium': 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/12/2126/1458.png',
      'ign-ortho':
        'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&TILEMATRIX=12&TILEROW=1458&TILECOL=2126&FORMAT=image/jpeg',
      swisstopo: 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/12/2126/1458.jpeg',
      'arcgis-world-imagery': 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/12/1458/2126',
      'ign-plan':
        'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&TILEMATRIXSET=PM&TILEMATRIX=12&TILEROW=1458&TILECOL=2126&FORMAT=image/png',
      'swisstopo-carte': 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-farbe/default/current/3857/12/2126/1458.jpeg',
      'eox-s2cloudless': 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/12/1458/2126.jpg',
      'nrw-dop': 'https://www.wmts.nrw.de/geobasis/wmts_nw_dop/tiles/nw_dop/EPSG_3857_16/7/2126/1458',
      'bayern-dop': 'https://wmtsod1.bayernwolke.de/wmts/by_dop/smerc/12/2126/1458',
      'pnoa-es':
        'https://www.ign.es/wmts/pnoa-ma?service=WMTS&request=GetTile&version=1.0.0&layer=OI.OrthoimageCoverage&style=default&tilematrixset=GoogleMapsCompatible&TileMatrix=12&TileRow=1458&TileCol=2126&format=image/jpeg',
      'mtn-es':
        'https://www.ign.es/wmts/mapa-raster?service=WMTS&request=GetTile&version=1.0.0&layer=MTN&style=default&tilematrixset=GoogleMapsCompatible&TileMatrix=12&TileRow=1458&TileCol=2126&format=image/jpeg',
      'cuzk-ortofoto': 'https://ags.cuzk.gov.cz/arcgis1/rest/services/ORTOFOTO_WM/MapServer/tile/12/1458/2126',
      'pdok-luchtfoto': 'https://service.pdok.nl/hwh/luchtfotorgb/wmts/v1_0/Actueel_orthoHR/EPSG:3857/12/2126/1458.jpeg',
      'lu-ortho': 'https://wmts.geoportail.lu/opendata/wmts/ortho_latest/GLOBAL_WEBMERCATOR_4_V3/12/2126/1458.jpeg',
      'basemap-at': 'https://mapsneu.wien.gv.at/basemap/bmaporthofoto30cm/normal/google3857/12/1458/2126.jpeg',
      'gsi-photo': 'https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/12/2126/1458.jpg',
      'usgs-imagery': 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/12/1458/2126',
      // (2126 + 1458) % 3 = 2 -> subdomain 'c'
      opentopomap: 'https://c.tile.opentopomap.org/12/2126/1458.png',
    }
    for (const s of all) expect(buildTileUrl(s, CHAMONIX_Z12), s.id).toBe(expected[s.id])
  })

  it('terrain sources declare a known encoding and the verified tile sizes', () => {
    expect(getTerrainSource('mapterhorn')).toMatchObject({ encoding: 'terrarium', tileSize: 512, maxZoom: 17 })
    expect(getTerrainSource('aws-terrarium')).toMatchObject({ encoding: 'terrarium', tileSize: 256, maxZoom: 15 })
  })

  it('imagery sources are all 256 px with the verified max zooms', () => {
    const byId = Object.fromEntries(IMAGERY_SOURCES.map((s) => [s.id, s])) as Record<string, ImagerySource>
    expect(IMAGERY_SOURCES.every((s) => s.tileSize === 256)).toBe(true)
    expect(byId['ign-ortho'].maxZoom).toBe(19)
    expect(byId['swisstopo'].maxZoom).toBe(20)
    expect(byId['arcgis-world-imagery'].maxZoom).toBe(19)
    expect(byId['ign-plan'].maxZoom).toBe(19)
    expect(byId['swisstopo-carte'].maxZoom).toBe(19)
    expect(byId['opentopomap'].maxZoom).toBe(17)
    expect(byId['eox-s2cloudless']).toMatchObject({ minZoom: 0, maxZoom: 14 })
    expect(byId['nrw-dop']).toMatchObject({ minZoom: 5, maxZoom: 20 })
    expect(byId['bayern-dop']).toMatchObject({ minZoom: 0, maxZoom: 19 })
    expect(byId['pnoa-es']).toMatchObject({ minZoom: 0, maxZoom: 19 })
    expect(byId['mtn-es']).toMatchObject({ minZoom: 0, maxZoom: 17, map: true })
    expect(byId['cuzk-ortofoto']).toMatchObject({ minZoom: 0, maxZoom: 20 })
    expect(byId['pdok-luchtfoto']).toMatchObject({ minZoom: 0, maxZoom: 20 })
    expect(byId['lu-ortho']).toMatchObject({ minZoom: 0, maxZoom: 19 })
    expect(byId['basemap-at']).toMatchObject({ minZoom: 1, maxZoom: 19 })
    expect(byId['gsi-photo']).toMatchObject({ minZoom: 2, maxZoom: 18 })
    expect(byId['usgs-imagery']).toMatchObject({ minZoom: 0, maxZoom: 16 })
  })

  it('the national aerial photos cover their country and not the Alps of the neighbours', () => {
    const at = (lon: number, lat: number) => ({ lon, lat })
    expect(sourceCovers(getImagerySource('basemap-at'), at(12.694, 47.074))).toBe(true) // Grossglockner
    expect(sourceCovers(getImagerySource('basemap-at'), at(6.87, 45.92))).toBe(false) // Chamonix
    expect(sourceCovers(getImagerySource('gsi-photo'), at(138.731, 35.361))).toBe(true) // Fuji
    expect(sourceCovers(getImagerySource('gsi-photo'), at(6.87, 45.92))).toBe(false)
    for (const place of [at(-119.533, 37.746), at(-151.0, 63.07), at(-156.25, 20.71)]) {
      expect(sourceCovers(getImagerySource('usgs-imagery'), place)).toBe(true) // Yosemite, Denali, Maui
    }
    expect(sourceCovers(getImagerySource('usgs-imagery'), at(6.87, 45.92))).toBe(false)
  })
})

describe('groupImagerySources (the imagery picker)', () => {
  beforeAll(loadCountryOutlines)

  const ids = (at?: { lon: number; lat: number }) => Object.fromEntries(groupImagerySources(at).map((g) => [g.kind, g.sources.map((s) => s.id)]))

  it('without a track: photos, then maps, every source', () => {
    expect(ids()).toEqual({
      photos: [
        'ign-ortho',
        'swisstopo',
        'nrw-dop',
        'bayern-dop',
        'pnoa-es',
        'cuzk-ortofoto',
        'pdok-luchtfoto',
        'lu-ortho',
        'basemap-at',
        'gsi-photo',
        'usgs-imagery',
        'eox-s2cloudless',
        'arcgis-world-imagery',
      ],
      maps: ['ign-plan', 'swisstopo-carte', 'mtn-es', 'opentopomap'],
    })
  })

  it('in France: the French sources and the worldwide ones, swisstopo apart, even inside its box (Chamonix)', () => {
    const chamonix = ids({ lon: 6.869, lat: 45.924 })
    expect(chamonix.photos).toEqual(['ign-ortho', 'eox-s2cloudless', 'arcgis-world-imagery'])
    expect(chamonix.maps).toEqual(['ign-plan', 'opentopomap'])
    expect(chamonix.elsewhere).toEqual([
      'swisstopo',
      'nrw-dop',
      'bayern-dop',
      'pnoa-es',
      'cuzk-ortofoto',
      'pdok-luchtfoto',
      'lu-ortho',
      'basemap-at',
      'gsi-photo',
      'usgs-imagery',
      'swisstopo-carte',
      'mtn-es',
    ])
  })

  it('in the French overseas territories: the IGN photos, and Plan IGN where the service has it (Réunion, not New Caledonia)', () => {
    const reunion = ids({ lon: 55.48, lat: -21.1 })
    expect(reunion.photos[0]).toBe('ign-ortho')
    expect(reunion.maps).toEqual(['ign-plan', 'opentopomap'])
    const noumea = ids({ lon: 166.45, lat: -22.27 })
    expect(noumea.photos[0]).toBe('ign-ortho')
    expect(noumea.maps).toEqual(['opentopomap'])
  })

  it('in Spain: the map of the IGN España first, and never the automatic pick (a map)', () => {
    const aneto = { lon: 0.656, lat: 42.631 }
    expect(ids(aneto).maps).toEqual(['mtn-es', 'opentopomap'])
    expect(defaultImageryFor(aneto)).toBe('pnoa-es')
    expect(ids({ lon: -8.6, lat: 41.15 }).maps).toEqual(['opentopomap']) // Porto
  })

  it('in Switzerland: swisstopo first (Geneva, Zermatt)', () => {
    for (const at of [
      { lon: 6.143, lat: 46.204 },
      { lon: 7.749, lat: 46.02 },
    ]) {
      expect(ids(at).photos[0]).toBe('swisstopo')
      expect(ids(at).maps[0]).toBe('swisstopo-carte')
    }
  })
})

describe('defaultImageryFor (the photos picked for the country of the track)', () => {
  beforeAll(loadCountryOutlines)
  const at = (lon: number, lat: number) => ({ lon, lat })
  // [place, source]: a mountain or a village well inside each country, then the border cases
  const PLACES: [string, ReturnType<typeof at>, string][] = [
    ['Chamonix', at(6.87, 45.92), 'ign-ortho'],
    ['Zermatt', at(7.75, 46.02), 'swisstopo'],
    ['Aneto, Spain', at(0.656, 42.631), 'pnoa-es'],
    ['Teide, Canary Islands', at(-16.642, 28.272), 'pnoa-es'],
    ['Sněžka, Czechia', at(15.74, 50.736), 'cuzk-ortofoto'],
    ['Drachenfels, North Rhine-Westphalia', at(7.209, 50.666), 'nrw-dop'],
    ['Zugspitze, Bavaria', at(10.986, 47.421), 'bayern-dop'],
    ['Veluwe, Netherlands', at(5.8, 52.05), 'pdok-luchtfoto'],
    ['Mersch, Luxembourg', at(6.1, 49.75), 'lu-ortho'],
    ['Grossglockner, Austria', at(12.694, 47.074), 'basemap-at'],
    ['Fuji, Japan', at(138.731, 35.361), 'gsi-photo'],
    ['Yosemite, United States', at(-119.533, 37.746), 'usgs-imagery'],
    ['Maui, Hawaii', at(-156.25, 20.71), 'usgs-imagery'],
    ['Piton des Neiges, Réunion', at(55.48, -21.1), 'ign-ortho'],
    ['La Soufrière, Guadeloupe', at(-61.66, 16.04), 'ign-ortho'],
    ['Montagne Pelée, Martinique', at(-61.17, 14.81), 'ign-ortho'],
    ['Saül, French Guiana', at(-53.21, 3.62), 'ign-ortho'],
    ['Mamoudzou, Mayotte', at(45.23, -12.78), 'ign-ortho'],
    ['Miquelon', at(-56.38, 47.1), 'ign-ortho'],
    ['Marigot, Saint-Martin', at(-63.08, 18.07), 'ign-ortho'],
    ['Gustavia, Saint-Barthélemy', at(-62.85, 17.9), 'ign-ortho'],
    ['Mata-Utu, Wallis', at(-176.17, -13.28), 'ign-ortho'],
    ['Futuna', at(-178.12, -14.28), 'ign-ortho'],
    ['Nouméa, New Caledonia', at(166.45, -22.27), 'ign-ortho'],
  ]
  it.each(PLACES)('%s', (_name, place, id) => {
    expect(defaultImageryFor(place)).toBe(id)
  })

  it('falls back to Esri World Imagery where no national source applies, never to EOX (chosen by hand only)', () => {
    expect(WORLD_IMAGERY_ID).toBe('arcgis-world-imagery')
    for (const place of [
      at(-123.1, 49.28) /* Vancouver */,
      at(86.92, 27.99) /* Everest */,
      at(-150, 63.07) /* Denali: Alaska is viewable only */,
      at(12.4, 41.9) /* Rome */,
      at(9.2, 45.46) /* Milan */,
      at(-8.6, 41.15) /* Porto */,
      at(-149.57, -17.54) /* Papeete: the IGN has no tile in French Polynesia */,
      at(-63.05, 18.02) /* Philipsburg, the Dutch part of Saint-Martin */,
      at(-54.5, 5.3) /* Suriname, inside the box of French Guiana */,
      at(-52.0, 3.0) /* Brazil, inside it too */,
      at(-61.38, 15.41) /* Dominica, between Guadeloupe and Martinique */,
    ]) {
      expect(defaultImageryFor(place)).toBe('arcgis-world-imagery')
    }
  })

  it('a neighbour of a covered country gets its own photos or the worldwide ones, not a blank border strip', () => {
    expect(defaultImageryFor(at(6.5, 44.9))).toBe('ign-ortho') // Écrins
    expect(defaultImageryFor(at(11.35, 46.5))).toBe('arcgis-world-imagery') // Dolomites, Italy
    expect(defaultImageryFor(at(7.8, 51.0))).toBe('nrw-dop') // Sauerland, not the Rhineland-Palatinate next door
    expect(defaultImageryFor(at(8.2, 50.2))).toBe('arcgis-world-imagery') // Taunus, Hesse
    expect(defaultImageryFor(at(5.98, 50.755))).toBe('nrw-dop') // Vaals, on the Dutch border: the region wins over the country
  })

  it('the picked source always covers the place', () => {
    for (const [, place] of PLACES) expect(sourceCovers(getImagerySource(defaultImageryFor(place)), place)).toBe(true)
  })

  it('the picker lists the regions and countries that cover the track, and no neighbour', () => {
    const photos = (place: ReturnType<typeof at>) =>
      groupImagerySources(place)
        .find((g) => g.kind === 'photos')!
        .sources.map((s) => s.id)
    expect(photos(at(7.209, 50.666))).toEqual(['nrw-dop', 'eox-s2cloudless', 'arcgis-world-imagery'])
    expect(photos(at(15.74, 50.736))).toEqual(['cuzk-ortofoto', 'eox-s2cloudless', 'arcgis-world-imagery'])
  })
})

describe('every source is declared wherever a source must be (the recipe « Add a data source » of the handbook)', () => {
  const all = [...TERRAIN_SOURCES, ...IMAGERY_SOURCES]
  const key = { z: 12, x: 2126, y: 1458 }
  /** The entries of a directive of a content security policy that are addresses. */
  const addresses = (policy: string) => policy.split(/[\s;]+/).filter((entry) => entry.startsWith('https://'))
  /** True when `url` is allowed by `entry`: the same host (`*.` for any name in front) and, when the entry has one, the start of the path. */
  const allows = (entry: string, url: string) => {
    const [, host, path] = /^https:\/\/([^/]+)(\/.*)?$/.exec(entry)!
    const at = new URL(url)
    const hostOk = host.startsWith('*.') ? at.hostname.endsWith(host.slice(1)) : at.hostname === host
    return hostOk && (!path || at.pathname.startsWith(path))
  }
  const desktop = (JSON.parse(tauriConf) as { app: { security: { csp: Record<string, string> } } }).app.security.csp
  const websiteDirective = (name: string) => new RegExp(`^\\s*${name} (.*)$`, 'm').exec(website)![1]

  it.each(all.map((s) => [s.id, s] as const))('%s', (id, s) => {
    const url = buildTileUrl(s, key)
    for (const directive of ['img-src', 'connect-src']) {
      expect(
        addresses(desktop[directive]).some((entry) => allows(entry, url)),
        `${directive} of src-tauri/tauri.conf.json`,
      ).toBe(true)
      expect(
        addresses(websiteDirective(directive)).some((entry) => allows(entry, url)),
        `${directive} of docs/deploying.md`,
      ).toBe(true)
    }
    expect(OFFLINE_POLICIES[id], 'OFFLINE_POLICIES (src/offline/policy.ts)').toBeDefined()
    expect(SOURCE_CREDITS[id]?.length, 'SOURCE_CREDITS (src/ui/mapStatus.ts)').toBeGreaterThan(0)
    const ids = s.kind === 'terrain' ? { terrainSourceId: id, imagerySourceId: WORLD_IMAGERY_ID } : { terrainSourceId: 'mapterhorn', imagerySourceId: id }
    const page = creditEntries({ ...ids, weather: false, landmarks: false })[s.kind === 'terrain' ? 0 : 1].url
    expect(page, 'SOURCE_PAGES (src/overlay/data.ts)').toMatch(/^https:\/\//)
  })
})
