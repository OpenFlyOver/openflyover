import type { Messages } from '../messages'

const messages: Messages['status'] = {
  chipSr: ': {tip}',
  mapTip: 'Rilievo e immagini della vista attuale',
  mapLoading: 'Caricamento della mappa',
  map: 'Caricamento della mappa… {value}',
  mapShort: 'Mappa {value}',
  failedTip: 'Rete o server: nuovo tentativo automatico',
  failedTiles: { one: '{count} immagine di mappa in errore', other: '{count} immagini di mappa in errore' },
  importing: 'Importazione in corso…',
  perfTitle: 'Prestazioni',
  layersLoading: 'Caricamento: {layers}',
  layersFailed: 'Caricamento non riuscito: {layers}',
  failedRetry: { one: '{count} errore · Riprova', other: '{count} errori · Riprova' },
  creditSources: 'Fonti {name}',
  credits: 'Crediti delle fonti',
  about: 'Informazioni e aggiornamenti',
  sourcesTitle: 'Fonti e licenze',
  version: 'Versione: {version}',
  sourcesProject: 'OpenFlyover è open source: codice, documentazione e download su',
  sourcesNote:
    'Queste indicazioni sono incorporate nei film esportati (Overlay, «Crediti delle fonti»). Caratteri: IBM Plex, Manrope, Barlow e Fraunces (SIL Open Font License 1.1). Icone: Lucide (licenza ISC). OpenFlyover è pubblicato con licenza MIT.',
  'source.weather': 'Meteo dell’uscita (Open-Meteo)',
  'source.landmarks': 'Riferimenti (OpenStreetMap)',
  'source.region': 'Regione dell’inquadratura d’insieme (OpenStreetMap)',
  'source.water': 'Acqua (OpenStreetMap)',
  'chip.loading': '{source}: caricamento…',
  'chip.ready': '{source}: caricamento completato',
  'chip.error': '{source}: caricamento non riuscito',
  'chip.none': '{source}: nulla attorno alla traccia',
  'perf.fps': '{value} fps',
  'perf.idle': '3D a riposo',
  'perf.gpu': '{textures} texture · {geometries} geometrie',
  'perf.tiles': '{value} immagini di mappa',
  'perf.js': 'JS {value}',
  'perf.ram': 'RAM {used} / {total}',
  'perf.cpu': 'CPU {value}%',
  // --- « Forêts » chip, waiting for the other OpenStreetMap requests ---
  'source.forest': 'Foreste (OpenStreetMap)',
  'chip.queued': '{source}: in attesa, gli altri caricamenti OpenStreetMap vengono prima',
  forestError:
    'Foreste (OpenStreetMap): caricamento non riuscito, non ci saranno alberi. Nuovo tentativo alla prossima traccia o alla prossima modifica delle impostazioni.',
  // Glaciers
  'source.glacier': 'Ghiacciai (OpenStreetMap)',
}

export default messages
