/**
 * Catalogue of open tile sources (no API key). Attribution strings MUST be shown in the UI.
 * Every value was verified empirically (HTTP status, CORS, tile size, max zoom; log in docs/sources.md). All sources
 * send `Access-Control-Allow-Origin`, so no Vite proxy entry is needed today (see TILE_PROXIES in vite.config.ts).
 */
import { t } from '../i18n'
import type { ImagerySource, LonLat, LonLatBounds, TerrainSource, TileKey, TileSourceBase } from '../core/types'
import { boundsIntersect } from '../geo/mercator'
import { FRANCE_ISLANDS, FRANCE_ISLANDS_PHOTOS, insideOutline, type Outline } from '../geo/outlines'

export const TERRAIN_SOURCES: TerrainSource[] = [
  {
    kind: 'terrain',
    id: 'mapterhorn',
    get name() {
      return t('terrain.sources.mapterhorn.name')
    },
    // tiles.json: scheme xyz, encoding "terrarium", tileSize 512, lossless WebP (VP8L).
    urlTemplate: 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp',
    minZoom: 0,
    // Depth depends on the best open DEM available locally: z17 in the Alps (Chamonix z18 -> 404),
    // z16 around New York, z12 only where Copernicus 30 m is the best source (Sahara, Himalaya).
    // A 404 at z > 12 therefore means "no finer data here", not a transient error.
    maxZoom: 17,
    tileSize: 512,
    encoding: 'terrarium',
    get attribution() {
      return t('terrain.sources.mapterhorn.attribution')
    },
  },
  {
    kind: 'terrain',
    id: 'aws-terrarium',
    name: 'AWS Terrain Tiles (Terrarium)',
    // Tilezen Joerd archive hosted by the AWS Open Data programme: PNG RGB 256 px, z0-15 everywhere.
    urlTemplate: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
    minZoom: 0,
    maxZoom: 15,
    tileSize: 256,
    encoding: 'terrarium',
    get attribution() {
      return t('terrain.sources.aws-terrarium.attribution')
    },
  },
]

/** Metropolitan France + Corsica, shared by every IGN Géoplateforme layer (an over-approximation). */
const FRANCE_BOX: LonLatBounds = { west: -5.6, south: 41.2, east: 10.0, north: 51.3 }

/** French Guiana (its extent in Natural Earth plus about 4 km): the photos and Plan IGN, like the islands of FRANCE_ISLANDS. */
const FRENCH_GUIANA_BOX: LonLatBounds = { west: -54.65, south: 2.08, east: -51.6, north: 5.8 }
const FRANCE_OVERSEAS = [FRENCH_GUIANA_BOX, ...FRANCE_ISLANDS]

export const IMAGERY_SOURCES: ImagerySource[] = [
  {
    kind: 'imagery',
    id: 'ign-ortho',
    name: 'IGN BD ORTHO (France)',
    // Géoplateforme WMTS, TileMatrixSet PM (= Web Mercator, 256 px). The layer is bound to PM_0_19.
    urlTemplate:
      'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/jpeg',
    minZoom: 0,
    maxZoom: 19,
    tileSize: 256,
    get attribution() {
      return t('terrain.sources.ign-ortho.attribution')
    },
    // Bounding box of metropolitan France + Corsica: it OVER-approximates the real coverage
    // (Italy, Switzerland, Belgium... inside the box have no data). Tiles at z <= 12 exist
    // worldwide (low-res global mosaic); from z13 the server answers either 404 or HTTP 200 with
    // a plain WHITE 1.6 KB JPEG (border strip, e.g. Courmayeur, Genève, Basel) outside France.
    coverage: FRANCE_BOX,
    alsoCovers: [...FRANCE_OVERSEAS, ...FRANCE_ISLANDS_PHOTOS],
    worldwideMaxZoom: 12,
  },
  {
    kind: 'imagery',
    id: 'swisstopo',
    get name() {
      return t('terrain.sources.swisstopo.name')
    },
    // RESTful WMTS, TileMatrixSet 3857_20 -> z0-20, JPEG 256 px. HTTP 400 "Tile out of bounds" outside the box.
    urlTemplate: 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg',
    minZoom: 0,
    maxZoom: 20,
    tileSize: 256,
    attribution: '© swisstopo (SWISSIMAGE, OGD)',
    // WGS84BoundingBox of the layer in the EPSG:3857 capabilities. Real tiles are served over the
    // whole box up to z20, but outside Switzerland/Liechtenstein they are a coarser upsampled
    // mosaic (Annecy, Chamonix, Milan, Innsbruck...): fine for a fallback, not for detail.
    coverage: { west: 5.140242, south: 45.398181, east: 11.47757, north: 48.230651 },
  },
  {
    kind: 'imagery',
    id: 'eox-s2cloudless',
    get name() {
      return t('terrain.sources.eox-s2cloudless.name')
    },
    // Chosen by hand only, never picked by the import: 10 m per pixel is pretty from afar, blurry up close (a hint says so).
    // The 2016 layer (CC BY 4.0, the only year open to a keyless application: 2018-2025 are CC BY-NC-SA). WMTS REST path
    // {TileMatrix}/{TileRow}/{TileCol} = {z}/{y}/{x}, TileMatrixSet "g". 10 m Sentinel-2 data = z14 (checked 2026-12-10: z15 to z18 are
    // the same pixels upsampled, z19 and tiles out of range answer 404 with a transparent PNG). Capped at 14: finer requests would
    // only cost the provider bandwidth. HTTP/2; its terms ask for reasonable traffic, spread out: 3 requests at once.
    urlTemplate: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg',
    minZoom: 0,
    maxZoom: 14,
    tileSize: 256,
    attribution: 'EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016 & 2017)',
    maxRequests: 3,
  },
  {
    kind: 'imagery',
    id: 'arcgis-world-imagery',
    get name() {
      return t('terrain.sources.arcgis-world-imagery.name')
    },
    // Path order is {z}/{y}/{x} (row before column). 24 LODs are advertised (z0-23) but real
    // imagery stops at z19 almost everywhere; beyond that the server returns HTTP 200 with a 2.5 KB
    // "no data" placeholder instead of 404, so the catalogue caps at 19.
    urlTemplate: 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    minZoom: 0,
    maxZoom: 19,
    tileSize: 256,
    // Esri requires "Powered by Esri" plus the data credits (copyrightText of the service).
    attribution: 'Powered by Esri — Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community',
    // HTTP/1.1 only (checked 2026-11-03): the browser's 6 connections, never more
    maxRequests: 6,
  },
  // --- National and regional aerial photos, picked by the country of the track (`defaultImageryFor`; checked 2026-12-10, 2026-10-15 for the last three) ---
  // Each one has an `outline` (geo/countryOutlines.ts): its box alone would take a neighbour's border strip for covered.
  // The regions come first, they win over a country when both apply.
  {
    kind: 'imagery',
    id: 'nrw-dop',
    get name() {
      return t('terrain.sources.nrw-dop.name')
    },
    // North Rhine-Westphalia, orthophotos DOP (10 cm). TileMatrixSet EPSG_3857_16: matrix = z - 5 ({z-5}: "00" is z5, "09" and "9" are
    // the same), then column, row = {x}/{y}; JPEG, or a PNG with transparency at the low levels and outside the Land (the server
    // answers 200 either way, 854 B fully transparent outside). z5-z21 served, z22 -> 400; native at z20 (10 cm). HTTP/1.1 only.
    urlTemplate: 'https://www.wmts.nrw.de/geobasis/wmts_nw_dop/tiles/nw_dop/EPSG_3857_16/{z-5}/{x}/{y}',
    minZoom: 5,
    maxZoom: 20,
    tileSize: 256,
    attribution: 'Geobasis NRW (DOP, Datenlizenz Deutschland – Zero 2.0)',
    coverage: { west: 5.8, south: 50.3, east: 9.5, north: 52.6 },
    maxRequests: 6,
  },
  {
    kind: 'imagery',
    id: 'bayern-dop',
    get name() {
      return t('terrain.sources.bayern-dop.name')
    },
    // Bavaria, layer by_dop (20 cm orthophotos, Sentinel-2 at the smallest scales), TileMatrixSet smerc = z/x/y, 256 px. The server
    // labels every tile image/jpeg: JPEG from z18, PNG (with transparency outside the Land: 736 B) below. z19 is the last (z20 -> 400).
    // HTTP/2. The capabilities list wmtsod1 to wmtsod4 as equal hosts: only the first is used (no sharding).
    urlTemplate: 'https://wmtsod1.bayernwolke.de/wmts/by_dop/smerc/{z}/{x}/{y}',
    minZoom: 0,
    maxZoom: 19,
    tileSize: 256,
    attribution: '© Datenquellen: Bayerische Vermessungsverwaltung, Europäische Union, enthält Copernicus Sentinel-2 Daten 2018, verarbeitet durch das BKG',
    coverage: { west: 8.9, south: 47.2, east: 13.95, north: 50.6 },
  },
  {
    kind: 'imagery',
    id: 'pnoa-es',
    get name() {
      return t('terrain.sources.pnoa-es.name')
    },
    // PNOA (IGN Spain), layer OI.OrthoimageCoverage, TileMatrixSet GoogleMapsCompatible: TileRow before TileCol. 25-50 cm orthophotos
    // (Sentinel-2 below about 1:70,000), z0-z20 answer 200 and z21 -> 400; z19 is the native level, z20 is upsampled. Outside Spain
    // the server answers 200 with its coarse mosaic of the world enlarged, about 1 kB and nearly one colour per tile (1,181 B at
    // Chamonix z16, checked 2026-12-27), or a flat tile farther away (white, 1,651 B at New York z16). HTTP/2, CORS `*`.
    urlTemplate:
      'https://www.ign.es/wmts/pnoa-ma?service=WMTS&request=GetTile&version=1.0.0&layer=OI.OrthoimageCoverage&style=default&tilematrixset=GoogleMapsCompatible&TileMatrix={z}&TileRow={y}&TileCol={x}&format=image/jpeg',
    minZoom: 0,
    maxZoom: 19,
    tileSize: 256,
    attribution: 'PNOA © Instituto Geográfico Nacional de España (CC BY 4.0 scne.es)',
    // Mainland, the Balearics and the Canaries in one box (the outline tells them from the sea, Portugal and Morocco)
    coverage: { west: -18.4, south: 27.5, east: 4.5, north: 43.9 },
  },
  {
    kind: 'imagery',
    id: 'cuzk-ortofoto',
    get name() {
      return t('terrain.sources.cuzk-ortofoto.name')
    },
    // ČÚZK, ArcGIS cache ORTOFOTO_WM (Web Mercator, 256 px): tile/{z}/{y}/{x}, JPEG (PNG with transparency at the low levels), z0-z20
    // (z21 -> 404). Outside the country: 404 from the border strip on, but a 873 B transparent PNG at z12 (Dresden). HTTP/1.1 only.
    urlTemplate: 'https://ags.cuzk.gov.cz/arcgis1/rest/services/ORTOFOTO_WM/MapServer/tile/{z}/{y}/{x}',
    minZoom: 0,
    maxZoom: 20,
    tileSize: 256,
    attribution: '© ČÚZK, 2025 (Ortofoto ČR, CC BY 4.0)',
    // fullExtent of the service, in degrees
    coverage: { west: 11.8, south: 48.5, east: 19.2, north: 51.1 },
    maxRequests: 6,
  },
  {
    kind: 'imagery',
    id: 'pdok-luchtfoto',
    get name() {
      return t('terrain.sources.pdok-luchtfoto.name')
    },
    // PDOK, layer Actueel_orthoHR (the latest 8 cm winter photos, RGB), EPSG:3857 = z/x/y, JPEG 256 px, z0-z21 answer 200 (z22 -> 400);
    // capped at z20 (18 cm), the native 8 cm level costs four times the tiles. Outside the Netherlands: a 1.6 kB flat JPEG (200).
    // HTTP/1.1 only.
    urlTemplate: 'https://service.pdok.nl/hwh/luchtfotorgb/wmts/v1_0/Actueel_orthoHR/EPSG:3857/{z}/{x}/{y}.jpeg',
    minZoom: 0,
    maxZoom: 20,
    tileSize: 256,
    attribution: 'Luchtfoto: Beeldmateriaal Nederland, PDOK (CC BY 4.0)',
    coverage: { west: 3.2, south: 50.7, east: 7.3, north: 53.6 },
    maxRequests: 6,
  },
  {
    kind: 'imagery',
    id: 'lu-ortho',
    get name() {
      return t('terrain.sources.lu-ortho.name')
    },
    // Luxembourg, layer ortho_latest (the latest edition), TileMatrixSet GLOBAL_WEBMERCATOR_4_V3 = z/x/y, JPEG 256 px; z21 answers 200
    // (z22 -> 400); capped at z19 (about 20 cm). Outside the country: a 854 B transparent PNG (200). HTTP/2.
    urlTemplate: 'https://wmts.geoportail.lu/opendata/wmts/ortho_latest/GLOBAL_WEBMERCATOR_4_V3/{z}/{x}/{y}.jpeg',
    minZoom: 0,
    maxZoom: 19,
    tileSize: 256,
    attribution: 'Administration du cadastre et de la topographie, Luxembourg (CC0)',
    coverage: { west: 5.72, south: 49.43, east: 6.55, north: 50.19 },
  },
  {
    kind: 'imagery',
    id: 'basemap-at',
    get name() {
      return t('terrain.sources.basemap-at.name')
    },
    // WMTS REST, layer bmaporthofoto30cm, style normal, TileMatrixSet google3857: path {z}/{y}/{x}, JPEG 256 px.
    // z1-z19 answer 200 (z0 and z20 -> 404). CC BY 4.0 ("Datenquelle: basemap.at", linked to https://basemap.at/).
    urlTemplate: 'https://mapsneu.wien.gv.at/basemap/bmaporthofoto30cm/normal/google3857/{z}/{y}/{x}.jpeg',
    minZoom: 1,
    maxZoom: 19,
    tileSize: 256,
    attribution: 'Datenquelle: basemap.at',
    // Austria's box; the border strips answer 200 too (Bavaria, Zugspitze), Italy and France answer 404.
    coverage: { west: 9.5, south: 46.35, east: 17.2, north: 49.02 },
  },
  {
    kind: 'imagery',
    id: 'gsi-photo',
    get name() {
      return t('terrain.sources.gsi-photo.name')
    },
    // XYZ {z}/{x}/{y}, JPEG 256 px, layer « seamlessphoto » (全国最新写真): z2-z18 answer 200 (z0, z1 and z19 -> 404;
    // GSI documents z14-z18 as the photo itself, coarser levels are a compiled mosaic). 404 outside Japan, no blank tile.
    // Public Data License 1.0 (compatible with CC BY 4.0): credit GSI with a link to the tile list.
    urlTemplate: 'https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg',
    minZoom: 2,
    maxZoom: 18,
    tileSize: 256,
    attribution: 'Source: GSI Japan (Geospatial Information Authority of Japan), GSI Tiles',
    // Japan from Yonaguni to Minamitorishima. The GRUS images of Okinotorishima (20°N), which need a credit of their own, are left out.
    coverage: { west: 122.9, south: 24.0, east: 154.0, north: 45.6 },
  },
  {
    kind: 'imagery',
    id: 'usgs-imagery',
    get name() {
      return t('terrain.sources.usgs-imagery.name')
    },
    // ArcGIS cache `USGSImageryOnly` of The National Map, {z}/{y}/{x} (row first), JPEG 256 px: NAIP 1 m over the conterminous
    // States, 10 m SPOT in Alaska, z0-z16 (z17 and above -> 404). Public domain (credit: USGS).
    urlTemplate: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}',
    minZoom: 0,
    maxZoom: 16,
    tileSize: 256,
    attribution: 'USDA, USGS The National Map: Orthoimagery',
    // The outline leaves Alaska out of the automatic pick: its 10 m SPOT imagery is viewable only (docs/sources.md).
    // The States, Alaska, Hawaii and Puerto Rico in one box: it over-approximates (Canada, Mexico answer with a
    // near-blank 200 tile, which the imagery loader detects and replaces by a coarser one).
    coverage: { west: -171.0, south: 17.5, east: -65.0, north: 72.0 },
  },
  // --- Topographic maps (verified 2026-10-07) ---
  {
    kind: 'imagery',
    id: 'ign-plan',
    map: true,
    get name() {
      return t('terrain.sources.ign-plan.name')
    },
    // Same Géoplateforme WMTS as ign-ortho; PNG RGB 256 px, PM_0_19. z20 -> 404.
    urlTemplate:
      'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/png',
    minZoom: 0,
    maxZoom: 19,
    tileSize: 256,
    get attribution() {
      return t('terrain.sources.ign-plan.attribution')
    },
    // Detailed map over France only: 404 from z13 at Zermatt, 404 everywhere around New York.
    coverage: FRANCE_BOX,
    alsoCovers: FRANCE_OVERSEAS,
  },
  {
    kind: 'imagery',
    id: 'swisstopo-carte',
    map: true,
    get name() {
      return t('terrain.sources.swisstopo-carte.name')
    },
    // Layer ch.swisstopo.pixelkarte-farbe, TileMatrixSet 3857_19 -> z0-19 (z20 -> 400), JPEG 256 px.
    urlTemplate: 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-farbe/default/current/3857/{z}/{x}/{y}.jpeg',
    minZoom: 0,
    maxZoom: 19,
    tileSize: 256,
    attribution: '© swisstopo (carte nationale, OGD)',
    // Same box as SWISSIMAGE. Outside Switzerland plus a border strip the 1:25 000 levels (z >= 16)
    // are a plain WHITE 668 B JPEG (HTTP 200): at Chamonix the map stops at z15.
    coverage: { west: 5.140242, south: 45.398181, east: 11.47757, north: 48.230651 },
  },
  {
    kind: 'imagery',
    id: 'mtn-es',
    map: true,
    get name() {
      return t('terrain.sources.mtn-es.name')
    },
    // IGN Spain, layer MTN of the same server as pnoa-es (TileRow before TileCol, JPEG 256 px, CORS `*`; checked 2026-12-27): the
    // national topographic map, 1:25,000 from z15 and its high-resolution raster at z17, the last level with a drawing of its own
    // (z18 to z20 answer 200 with z17 enlarged, z21 -> 400). Outside Spain: a flat tan tile (911 B at Chamonix z17), 200.
    urlTemplate:
      'https://www.ign.es/wmts/mapa-raster?service=WMTS&request=GetTile&version=1.0.0&layer=MTN&style=default&tilematrixset=GoogleMapsCompatible&TileMatrix={z}&TileRow={y}&TileCol={x}&format=image/jpeg',
    minZoom: 0,
    maxZoom: 17,
    tileSize: 256,
    attribution: 'Mapa Topográfico Nacional © Instituto Geográfico Nacional de España (CC BY 4.0 ign.es)',
    // Same box and outline as pnoa-es
    coverage: { west: -18.4, south: 27.5, east: 4.5, north: 43.9 },
  },
  {
    kind: 'imagery',
    id: 'opentopomap',
    map: true,
    get name() {
      return t('terrain.sources.opentopomap.name')
    },
    // PNG 256 px, z0-17. z18 answers 200 with a "max zoom layer = 17" image and no CORS header.
    // Volunteer server: usage in apps is welcome as long as it is not overloaded (no bulk download).
    urlTemplate: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    subdomains: ['a', 'b', 'c'],
    // 2 to each of the three names, 6 in all: without a limit each name took 12 requests at once, 36 to a volunteer server
    maxRequests: 2,
    minZoom: 0,
    maxZoom: 17,
    tileSize: 256,
    get attribution() {
      return t('terrain.sources.opentopomap.attribution')
    },
  },
]

export function getTerrainSource(id: string): TerrainSource {
  return TERRAIN_SOURCES.find((s) => s.id === id) ?? TERRAIN_SOURCES[0]
}

/** Groups of the imagery picker: photos, then maps, each the regional sources first; then the ones that miss the place. */
export interface ImageryGroup {
  kind: 'photos' | 'maps' | 'elsewhere'
  sources: ImagerySource[]
}

/**
 * The imagery sources grouped for the picker: the aerial photos and the maps that cover `at` (the centre of the track;
 * every source without a track; inside its `outline` when it has one), regional ones before the worldwide ones,
 * catalogue order otherwise; then the regional sources that do not cover it (swisstopo shows nothing in France). Empty groups are left out.
 */
export function groupImagerySources(at?: LonLat, sources: readonly ImagerySource[] = IMAGERY_SOURCES): ImageryGroup[] {
  const covers = (s: ImagerySource) => {
    const outline = outlineOf(s)
    return !at || (sourceCovers(s, at) && (!outline || insideOutline(at, outline)))
  }
  const regionalFirst = (list: ImagerySource[]) => [...list.filter((s) => s.coverage), ...list.filter((s) => !s.coverage)]
  const groups: ImageryGroup[] = [
    { kind: 'photos', sources: regionalFirst(sources.filter((s) => !s.map && covers(s))) },
    { kind: 'maps', sources: regionalFirst(sources.filter((s) => s.map && covers(s))) },
    { kind: 'elsewhere', sources: sources.filter((s) => !covers(s)) },
  ]
  return groups.filter((g) => g.sources.length > 0)
}

let countryOutlines: Readonly<Record<string, Outline>> | undefined

/**
 * Loads the outlines of the sources picked by country (`geo/countryOutlines.ts`), which stay out of the first screen: until it
 * resolves, `defaultImageryFor` and the picker only know France and Switzerland. Resolves at once when already loaded.
 */
export async function loadCountryOutlines(): Promise<void> {
  countryOutlines ??= (await import('../geo/countryOutlines')).COUNTRY_OUTLINES
}

const outlineOf = (source: ImagerySource): Outline | undefined => countryOutlines?.[source.id]

/** The photos of the whole world, for a track no national source covers (with its caution in the settings). */
export const WORLD_IMAGERY_ID = 'arcgis-world-imagery'

/**
 * The aerial photos to start with for a track around `at`: the open photos of the country or region whose `outline` contains it
 * (a `coverage` box alone answers blank tiles past the border; regions are listed before countries), else the worldwide ones.
 * Needs `loadCountryOutlines` for the countries other than France and Switzerland.
 */
export function defaultImageryFor(at: LonLat): string {
  const national = IMAGERY_SOURCES.find((s) => {
    const outline = !s.map && outlineOf(s)
    return outline && insideOutline(at, outline)
  })
  return (national ?? getImagerySource(WORLD_IMAGERY_ID)).id
}

export function getImagerySource(id: string): ImagerySource {
  return IMAGERY_SOURCES.find((s) => s.id === id) ?? IMAGERY_SOURCES[0]
}

/**
 * Expand {z} {x} {y} {-y} {s} in the template. {-y} is the TMS row (y = 0 at the south edge); {z-5} is the zoom minus 5 (NRW's matrix ids).
 * {s} is chosen deterministically from the key so the same tile always maps to the same URL
 * (the fetcher de-duplicates and caches by URL).
 */
/** Host of a tile URL (or of a source's template); the proxy path (`/tiles/<source>`) of a source served without CORS. */
export function hostOf(url: string): string {
  return /^https?:\/\/([^/]+)/.exec(url)?.[1] ?? (url.split('/').slice(0, 3).join('/') || url)
}

/**
 * Most requests at once to the server of `url`: `maxRequests` of the source it belongs to, no limit otherwise. `extra`:
 * sources built at run time, on a server of their own (the dated photos, `datedImagerySource`).
 */
export function maxRequestsFor(url: string, extra: readonly TileSourceBase[] = []): number {
  const host = hostOf(url)
  // a source with `subdomains` has one server per name, each with the limit
  const hostsOf = (s: TileSourceBase) => (s.subdomains ?? ['']).map((name) => hostOf(s.urlTemplate.replace('{s}', name)))
  const source = [...extra, ...TERRAIN_SOURCES, ...IMAGERY_SOURCES].find((s) => s.maxRequests !== undefined && hostsOf(s).includes(host))
  return source?.maxRequests ?? Infinity
}

export function buildTileUrl(source: TileSourceBase, key: TileKey): string {
  // 2 ** z rather than 1 << z: the shift wraps to 32 bits (negative at z = 31).
  const flippedY = 2 ** key.z - 1 - key.y
  let url = source.urlTemplate
    .replaceAll(/\{z-(\d+)\}/g, (_, offset) => String(key.z - Number(offset)))
    .replaceAll('{z}', String(key.z))
    .replaceAll('{x}', String(key.x))
    .replaceAll('{-y}', String(flippedY))
    .replaceAll('{y}', String(key.y))
  if (source.subdomains && source.subdomains.length > 0) {
    const s = source.subdomains[(key.x + key.y) % source.subdomains.length]
    url = url.replaceAll('{s}', s)
  }
  return url
}

/**
 * True when one of the source's declared coverage boxes (`coverage`, `alsoCovers`) contains the whole `area` (a lon/lat box or a
 * single point). A source without `coverage` is worldwide. Edge-inclusive; no antimeridian handling.
 * A box can over-approximate (IGN's box includes a strip of
 * Italy/Switzerland with no data): a `true` here means "worth trying", a `false` means "do not bother".
 */
export function sourceCovers(source: TileSourceBase, area: LonLatBounds | LonLat): boolean {
  if (!source.coverage) return true
  const box: LonLatBounds = 'west' in area ? area : { west: area.lon, east: area.lon, south: area.lat, north: area.lat }
  const contains = (c: LonLatBounds) => box.west >= c.west && box.east <= c.east && box.south >= c.south && box.north <= c.north
  return contains(source.coverage) || (source.alsoCovers?.some(contains) ?? false)
}

/** True when `bounds` touches one of the source's coverage boxes (a worldwide source: always). */
export function coverageIntersects(source: Pick<TileSourceBase, 'coverage' | 'alsoCovers'>, bounds: LonLatBounds): boolean {
  if (!source.coverage) return true
  return boundsIntersect(source.coverage, bounds) || (source.alsoCovers?.some((c) => boundsIntersect(c, bounds)) ?? false)
}
