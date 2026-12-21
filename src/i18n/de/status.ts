import type { Messages } from '../messages'

const messages: Messages['status'] = {
  chipSr: ': {tip}',
  mapTip: 'Gelände und Luftbilder der aktuellen Ansicht',
  mapLoading: 'Karte wird geladen',
  map: 'Karte wird geladen… {value}',
  mapShort: 'Karte {value}',
  failedTip: 'Netzwerk oder Server: automatischer neuer Versuch',
  failedTiles: { one: '{count} Kartenbild mit Fehler', other: '{count} Kartenbilder mit Fehler' },
  importing: 'Import läuft…',
  perfTitle: 'Leistung',
  layersLoading: 'Wird geladen: {layers}',
  layersFailed: 'Laden fehlgeschlagen: {layers}',
  failedRetry: { one: '{count} Fehler · Wiederholen', other: '{count} Fehler · Wiederholen' },
  creditSources: 'Quellen {name}',
  credits: 'Quellenangaben',
  about: 'Info und Updates',
  sourcesTitle: 'Quellen und Lizenzen',
  version: 'Version: {version}',
  sourcesProject: 'OpenFlyover ist quelloffen: Code, Dokumentation und Downloads auf',
  sourcesNote:
    'Diese Angaben werden in die exportierten Filme eingeblendet (Overlay, „Quellenangaben“). Schriften: IBM Plex, Manrope, Barlow und Fraunces (SIL Open Font License 1.1). Icons: Lucide (ISC-Lizenz). OpenFlyover wird unter der MIT-Lizenz veröffentlicht.',
  'source.weather': 'Wetter der Tour (Open-Meteo)',
  'source.landmarks': 'Landmarken (OpenStreetMap)',
  'source.region': 'Region der Übersicht (OpenStreetMap)',
  'source.water': 'Wasser (OpenStreetMap)',
  'chip.loading': '{source}: wird geladen…',
  'chip.ready': '{source}: Laden abgeschlossen',
  'chip.error': '{source}: Laden fehlgeschlagen',
  'chip.none': '{source}: nichts rund um den Track',
  'perf.fps': '{value} fps',
  'perf.idle': '3D im Ruhezustand',
  'perf.gpu': '{textures} Texturen · {geometries} Geometrien',
  'perf.tiles': '{value} Kartenbilder',
  'perf.js': 'JS {value}',
  'perf.ram': 'RAM {used} / {total}',
  'perf.cpu': 'CPU {value} %',
  // --- « Forêts » chip, waiting for the other OpenStreetMap requests ---
  'source.forest': 'Wälder (OpenStreetMap)',
  'chip.queued': '{source}: wartet, die anderen OpenStreetMap-Ladevorgänge kommen zuerst',
  forestError: 'Wälder (OpenStreetMap): Laden fehlgeschlagen, es gibt keine Bäume. Neuer Versuch beim nächsten Track oder der nächsten Einstellungsänderung.',
  // Glaciers
  'source.glacier': 'Gletscher (OpenStreetMap)',
}

export default messages
