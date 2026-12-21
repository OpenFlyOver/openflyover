import type { Messages } from '../messages'

const messages: Messages['news'] = {
  title: 'Neuheiten',
  badge: 'Neu',
  hint: 'Was sich in OpenFlyover geändert hat, Version für Version.',
  version: 'Version {version}',
  'v12.altitude.title': 'Höhe an das Gelände angepasst',
  'v12.altitude.text':
    'Ein Track mit falsch aufgezeichneter Höhe übernimmt die des Geländes, ohne Eingabe. Das Werkzeug steht unter Track, Werkzeuge für den Track.',
  'v11.film.title': 'Ihr erster Film, von allein',
  'v11.film.text':
    'Fügen Sie eine Strecke hinzu, und ein Film von einer Minute startet von selbst. Wählen Sie Kurz, Standard oder Lang und teilen Sie ihn nach dem Export.',
  'v11.ui.title': 'Eine klarere Oberfläche',
  'v11.ui.text': 'Ein Wort pro Begriff, eine Suche für jede Einstellung, die Führung auf Wunsch. Ein fehlgeschlagener Export bietet Wiederholen an.',
  'v11.draft.title': 'Schneller Entwurf',
  'v11.draft.text': 'Eine Taste exportiert den ganzen Film in niedriger Qualität, zum schnellen Prüfen. Ihre Einstellungen bleiben unverändert.',
  'v11.files.title': 'Dateien, die mitreisen',
  'v11.files.text':
    'Öffnen Sie eine Strecke aus dem Datei-Explorer in der Desktop-App. Bringen Sie Ihre Voreinstellungen in einer Datei auf ein anderes Gerät.',
  'v11.colours.title': 'Farben der Kartenbilder',
  'v11.colours.text': 'Helligkeit, Kontrast, Temperatur und mehr für die Luftbilder, mit feineren Reglern. Das Wasser ist glatt, die Höhenlinien sind weg.',
  'v10.film.title': 'Ihre Tour als 3D-Film',
  'v10.film.text':
    'Ziehen Sie einen GPX-, FIT-, IGC- oder KML-Track hinein: OpenFlyover überfliegt ihn in 3D, über dem echten Gelände und den offenen Luftbildern seines Landes. Sechs Kamerastile, eine Eröffnung, ein Abschluss, Stopps und 360°-Panoramen.',
  'v10.timeline.title': 'Echter Schnitt auf der Zeitleiste',
  'v10.timeline.text':
    'Einstellungen, Stopps, verlangsamte Tempoabschnitte, Nächte, Texte, Fotos und Videos werden auf der Zeitleiste platziert. Jede Einstellung mit Schieberegler kann sich mit Keyframes im Lauf des Films ändern.',
  'v10.light.title': 'Licht und Wetter des Tages',
  'v10.light.text':
    'Die Sonne steht zur echten Uhrzeit der Tour, mit den Schatten des Reliefs. Das Wetter des Tages bringt Wolken und ihre Schatten, und nachts füllt sich der Himmel mit Sternen.',
  'v10.overlay.title': 'Ein Overlay nach Ihrem Geschmack',
  'v10.overlay.text':
    'Titel, Zähler, Profil, Minikarte, OpenStreetMap-Landmarken und Tageskarten werden direkt in der Vorschau verschoben und skaliert, mit Ausrichtungshilfen und den Sicherheitsrändern jeder Plattform.',
  'v10.export.title': 'Exportieren, ohne Konto',
  'v10.export.text':
    'MP4- oder WebM-Video von 720p bis 4K, in 16:9, 9:16, 1:1, 4:5 oder 21:9, ein Standbild oder ein Poster zum Drucken. Kein Konto: Ihre Dateien bleiben auf Ihrem Gerät, im Browser wie in der Desktop-App.',
}

export default messages
