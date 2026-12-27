import type { Messages } from '../messages'

const messages: Messages['terrain'] = {
  'layer.elevation': 'elevation',
  'layer.imagery': 'imagery',
  'cause.network': 'network error ({detail})',
  'cause.timeout': 'no answer within {seconds} s',
  'cause.unknown': 'unknown cause',
  'cause.incompleteImagery': 'incomplete imagery',
  'dates.unknown': 'update date not provided by the service',
  'dates.updated': 'data updated on {date}',
  'sources.mapterhorn.name': 'Mapterhorn (worldwide, high resolution)',
  'sources.mapterhorn.attribution': '© Mapterhorn (open data, list of sources: mapterhorn.com/attribution)',
  'sources.aws-terrarium.attribution':
    'Terrain Tiles (Mapzen / AWS Open Data) — SRTM, GMTED2010, ETOPO1 courtesy of USGS/NOAA, EU-DEM © Copernicus, ArcticDEM and other open sources',
  'sources.ign-ortho.attribution': '© IGN — Géoplateforme (BD ORTHO, Etalab Open Licence 2.0)',
  'sources.swisstopo.name': 'swisstopo SWISSIMAGE (Switzerland)',
  'sources.eox-s2cloudless.name': 'Sentinel-2 2016 (EOX, worldwide, satellite view)',
  'sources.nrw-dop.name': 'Geobasis NRW — aerial photos (North Rhine-Westphalia)',
  'sources.bayern-dop.name': 'LDBV — aerial photos (Bavaria)',
  'sources.pnoa-es.name': 'PNOA — aerial photos (Spain)',
  'sources.cuzk-ortofoto.name': 'ČÚZK — aerial photos (Czechia)',
  'sources.pdok-luchtfoto.name': 'PDOK — aerial photos (Netherlands)',
  'sources.lu-ortho.name': 'Geoportail — aerial photos (Luxembourg)',
  'sources.arcgis-world-imagery.name': 'Esri World Imagery (worldwide)',
  'sources.basemap-at.name': 'basemap.at — aerial photos (Austria)',
  'sources.gsi-photo.name': 'GSI — aerial photos (Japan)',
  'sources.usgs-imagery.name': 'USGS — aerial photos (United States)',
  'sources.ign-plan.name': 'IGN — Plan IGN map (France)',
  'sources.ign-plan.attribution': '© IGN — Géoplateforme (Plan IGN, Etalab Open Licence 2.0)',
  'sources.swisstopo-carte.name': 'swisstopo — national map (Switzerland)',
  'sources.mtn-es.name': 'IGN España — topographic map (Spain)',
  'sources.opentopomap.name': 'OpenTopoMap — topographic map (worldwide)',
  'sources.opentopomap.attribution': 'Data: © OpenStreetMap contributors, SRTM | Rendering: © OpenTopoMap (CC BY-SA)',
}

export default messages
