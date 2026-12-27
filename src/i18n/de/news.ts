import type { Messages } from '../messages'

const messages: Messages['news'] = {
  title: 'Neuheiten',
  badge: 'Neu',
  hint: 'Was sich in OpenFlyover geändert hat, Version für Version.',
  version: 'Version {version}',
  'v19.imagery.title': 'Französische Überseegebiete und Spanien',
  'v19.imagery.text': 'IGN-Fotos und Plan IGN decken die französischen Überseegebiete ab, Spanien erhält seine topografische Karte.',
  'v19.confirm.title': 'Kein Verlust durch einen Klick',
  'v19.confirm.text': 'Einen Export abbrechen, eine gezeichnete Route schließen oder ein Offline-Paket löschen: erst nach Bestätigung.',
  'v19.clock.title': 'Die Uhrzeit der Tour',
  'v19.clock.text': 'Uhrzeit und Daten im Film folgen der Zeitzone der Tour, wenn die Datei sie angibt.',
  'v19.files.title': 'Mehr Dateien lassen sich öffnen',
  'v19.files.text': 'Ältere GPX- und KML-Dateien behalten ihre Umlaute und Akzente, eine nie abgeschlossene FIT-Datei wird geöffnet.',
  'v18.opening.title': 'Zwei neue Filmanfänge',
  'v18.opening.text': 'Mit „Horizont“ steigt der Titel hinter den Bergen auf, „Relief“ beginnt auf der IGN-Karte.',
  'v18.ending.title': 'Mit dem Profil enden',
  'v18.ending.text': 'Unter Abschluss macht „Profil“ aus dem Track das Höhenprofil, unter dem Namen und den Zahlen.',
  'v18.horizon.title': 'Den Horizont wählen',
  'v18.horizon.text': 'Bei „Blick vom Gipfel“ legt ein Kompass fest, welcher Teil des Horizonts zu sehen ist.',
  'v18.loop.title': 'Eine Schleife zum Teilen',
  'v18.loop.text': 'Unter Exportieren dreht sich „Schleife“ in 12 s um den Track, von morgens bis abends, und wiederholt sich ohne Schnitt.',
  'v18.poster.title': 'Ein Tag als Poster',
  'v18.poster.text': 'Unter Poster beleuchtet „Ganzer Tag“ die Ansicht vom Morgen links bis zum Abend rechts.',
  'v18.images.title': 'Getreuere Bilder',
  'v18.images.text': 'IGN-Fotos verlieren ihren Grauschleier, ferne Berge gehen in die Farbe des Himmels über.',
  'v17.stages.title': 'Einen langen Track in Etappen aufteilen',
  'v17.stages.text':
    'Unter Track, Track-Werkzeuge teilt „In Etappen aufteilen“ nach Tag, nach Pause oder manuell. Jede Etappe hat ihre Farbe, ihre Aktivität und ihre Karte.',
  'v17.looks.title': 'Eine Stimmung mit einem Klick',
  'v17.looks.text':
    'Oben in Licht legt „Stimmung“ Sonne, Wolken, Schnee und Farben gemeinsam fest: Goldene Stunde, Sanfter Morgen, Mittagssonne, Winter oder Klare Nacht.',
  'v17.harmony.title': 'Farben, die zusammenpassen',
  'v17.harmony.text': 'Im Overlay stimmt die „Farbharmonie“ Track, Marker, Beschriftungen und Overlay ab. Acht Harmonien, mit einem Schritt rückgängig.',
  'v17.texts.title': 'Texte mit Auftritt',
  'v17.texts.text':
    '„Animation der Texte“ blendet Titel und Karten ein, lässt sie gleiten oder deckt sie auf. Der Stil Kino füllt das Bild eines Hochformat-Films.',
  'v17.labels.title': 'Ruhige Beschriftungen',
  'v17.labels.text': 'Beschriftungen blenden ein und aus und behalten ihren Platz. Es gibt drei Größen, je nach Bedeutung des Ortes.',
  'v17.scene.title': 'Ein lebendigeres Relief',
  'v17.scene.text': 'Der Schnee ist weiß und zeigt die Hänge, Dörfer leuchten bei Einbruch der Nacht, und der Track hat einen Rand, der ihn vom Boden abhebt.',
  'v16.extract.title': 'Einen Ausschnitt exportieren',
  'v16.extract.text':
    'Setzen Sie auf der Timeline mit I und O oder im Menü „⋯“ einen Wiedergabebereich. Der Export bietet dann „Wiedergabebereich“ an und rendert nur diesen Teil.',
  'v16.boundaries.title': 'Grenzen auf dem Relief',
  'v16.boundaries.text':
    'Länder, Regionen, Départements und Parks werden auf der Karte gewählt, im Reiter Grenzen des Kartenfensters. Jede Grenze hat ihren Namen, ihre Farbe und ihre Linie.',
  'v16.summit.title': 'Der Blick vom Gipfel',
  'v16.summit.text':
    'Ein Stopp kann die Kamera „Blick vom Gipfel“ nutzen: Sie senkt sich über den Punkt und dreht sich um den Horizont, mit den Namen der fernen Gipfel.',
  'v16.keys.title': 'Keyframes wie im Schnittprogramm',
  'v16.keys.text': 'Jeder Keyframe wählt seine Interpolation: Easy Ease, Linear, Weich aus, Weich ein oder Halten. Die Pfeile ◀ ▶ bleiben sichtbar.',
  'v16.ui.title': 'Eine durchgehend überarbeitete Oberfläche',
  'v16.ui.text':
    'Der Export nennt, was er erzeugt, die Suche findet mehr Einstellungen, und das Telefon hat größere Schaltflächen und seine Suche im Menü „⋯“.',
  'v15.projects.title': 'Besser geschützte Projekte',
  'v15.projects.text':
    'Der Startbildschirm listet Ihre letzten Projekte, und ein in einem anderen Tab geöffnetes Projekt weist darauf hin. Speichern schreibt die bekannte Datei erneut, auch nach dem Schließen.',
  'v15.ui.title': 'Natürlichere Bedienung',
  'v15.ui.text':
    'Der Wert eines Reglers lässt sich eintippen, die Suche findet jede Einstellung, und auf dem Telefon schließt die Zurück-Taste, was geöffnet ist.',
  'v15.map.title': 'Eine Karte, die nicht mehr blockiert',
  'v15.map.text': 'Die Bedienfelder öffnen sich, während die Karte lädt, und eine Kachel wird nicht mehr doppelt angefordert.',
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
