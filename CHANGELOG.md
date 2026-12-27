# Changelog

Notable changes to OpenFlyover. The desktop installers of each version are on the
[Releases](https://github.com/OpenFlyOver/openflyover/releases) page (`docs/installers.md`).

## Unreleased

- **A transparent map tile is no longer read as the tile before it**: past the border of a regional source, a transparent tile could be taken for a white one, or a white one missed, after the tile checked just before.
- **The IGN photos and Plan IGN in the French overseas territories**: a track in Réunion, Guadeloupe, Martinique, French Guiana, Mayotte, Saint-Pierre-et-Miquelon, Saint-Martin or Saint-Barthélemy starts on the IGN aerial photos, as in mainland France, and « Relief » opens on Plan IGN there. New Caledonia and Wallis and Futuna get the photos (no Plan IGN there). French Polynesia keeps Esri World Imagery: the IGN has no tiles there.
- **The topographic map of Spain**: « IGN España — carte topographique », among the maps of « Fond de carte » for a track in Spain (the Mapa Topográfico Nacional, CC BY 4.0).
- **The picture of a card is there from the first frame**: a picture chosen for the opening or the closing card during the session could be missing
  from an « Image fixe » and from the first frames of the film. The export now waits for it, and for the logos.
- **A film that would lose its sound says so before the render**: in a browser that cannot encode the music or the sound of the clips, the
  export panel now warns under the settings. Until now the film was rendered in full, then announced « sans le son ».
- **« Reprendre » no longer loses a long export**: taking the stored frames of a large film again could exceed two minutes, and the export then
  stopped and deleted them. The time allowed now grows with what is stored, and the frames are kept if it still runs out.
- **The film shows the local time of the outing**: the « Heure de la journée » counter, the dates of the cards and of the poster and the start time of a stage
  or a day followed the time zone of the computer. They now follow the track's own, when its file says it: an outing in Nepal rendered in France reads
  the Nepalese time. Such a film changes when rendered in another time zone than the outing's; a track without it reads as before.
- **The altitude counter keeps its width below sea level**: on a track near or under sea level, the counter grew and shrank as the altitude
  went from « 35 » to « −412 ». Its width is now that of the widest altitude of the track.
- **A route service that stops answering no longer blocks the drawing**: in « Tracer un itinéraire », a leg waits 15 s at most, then goes to
  the other service or stays a straight line, and the next legs are drawn.
- **A project with a photo or a music named like an internal word opens and saves**: a media identifier such as « constructor » or
  « __proto__ », in a file written by another tool, was taken for a file that exists. Such a medium is now dropped with the usual warning.
- **Landmarks load for a track named like an internal word**: a project file whose track identifier was « constructor » or « toString »
  opened without its landmarks. The track gets a new identifier when the project opens.
- **A project file that inflates without end is refused**: a `.opnflvr` of a few kilobytes could fill the memory and freeze the page. Past
  1 GB once decompressed, the opening stops and says the project is too big.
- **Accents of older GPX and KML files**: a file written in ISO-8859-1 or in UTF-16 keeps its accented names (« Montée », not « Mont�e »),
  and a UTF-16 file is no longer refused as damaged. The encoding the file announces is followed.
- **KML written with a blank after the commas**: « 6.1, 45.2, 100 » gave points on the equator and a track across half the globe. The
  line is now read where it is.
- **A FIT recording that was never closed opens**: a watch that ran out of battery leaves a file without its length. It was refused
  as invalid; its points are now read to the end of the file.
- **Two copies of a track keep their landmarks**: with the same track imported twice, removing one while the landmarks were loading
  left the other without any. Each track now waits for the answer on its own.
- **« Rechercher un réglage » follows the arrows**: the result the arrows are on stays in view, and a screen reader reads it.
- **The language menu behaves like the other menus**: Home, End and a typed letter move in it, it stays inside the window and the chosen language ends with a check.
- **The guided tour speaks**: a screen reader reads each step as it comes, and the focus goes back to where it was when the tour stops.
- **The same tooltips everywhere**: the fold and lock buttons of a lane, the reset of the timeline options and the « Point » badge of a place show the tooltip of the app instead of the browser's.
- **A failure is said**: a message tells when « Ouvrir le dossier » cannot open the folder of an exported film, when the share sheet of a phone refuses the file, and when the file picker of « Limites » fails.
- **The download of « Hors ligne » has a name**: a screen reader says what its progress bar measures.
- **An export is no longer cancelled by one stray click**: « 42 % · Annuler », in the top bar, first asks « Annuler l'export ? ». A second click
  within four seconds cancels.
- **A drawn route is no longer lost by Escape**: « Tracer un itinéraire » asks « Abandonner le tracé ? » before it closes, once a point is on
  the map. « Continuer le tracé » keeps the drawing.
- **An offline pack is no longer deleted in one click**: « Supprimer », in « Hors ligne », asks « Supprimer définitivement » or « Annuler ».
  A deletion that fails says so, and the pack stays in the list.
- **The keyboard keeps its place when a deletion asks to confirm**: in « Mes projets » and « Historique des exports », the focus goes to « Annuler ».

## 1.8.1 (December 2026)

- **A font for the « Horizon » title**: « Police », under the title of the opening. It is the font of the title card.
- **« Relief » no longer offers « Soleil »**: the opening starts on a map, which no sun lights. The relief comes up under the sun of the flight.

## 1.8.0 (December 2026)

- **The title rises behind the mountains**: « Début du film », at the top of the opening panel, offers « Horizon ». The name of the outing comes up
  from behind the skyline under a clear sky, then the camera goes to the start. It needs relief around the start.
- **The map becomes the relief**: « Relief », in the same place, starts on the IGN map seen from above. The track draws itself, the photo
  spreads from it and the mountains rise. In France only. New and saved films keep « Carte ».
- **The track becomes the elevation profile at the end of the film**: « Fin du film », at the top of the closing panel, chooses « Carte » or
  « Profil ». With « Profil », the line leaves the relief and settles as the profile of the outing, under the name and the figures. New films
  end on it, saved films keep their card. The automatic films have a closing two or three seconds longer, for the same total length.
- **Choose what a « Vue du sommet » looks at**: « Tour d'horizon » is now a compass. Drag its sector or its two ends to choose the part of the
  horizon the camera looks at, clockwise, from 30° to 360°. Dots show the main summits in sight from the stop. « Vue actuelle » turns the sector
  to where the 3D view looks, « Tour complet » brings the full turn back. Saved films keep their turn.
- **A loop to share**: « Boucle », in the export panel, makes a 12 s clip that repeats without a cut: one turn around the track, from dawn to
  evening. The framing is automatic, then « Distance » and « Inclinaison » move it, shown in the preview; the format and the resolution are those of « Vidéo ».
- **A poster that shows the whole day**: « Journée entière », in « Affiche », lights one view from dawn on the left to evening on the right.
  « Vue d'ensemble » then looks south, « Vue actuelle de la caméra » keeps your view. Under a clear sky; an export takes two to three times as long.
- **Truer colours for the IGN photos**: they lose their grey veil. Woods and parks are green instead of almost black, scree is
  beige, snow stays white. Saved projects get it too, unless you had moved the colour sliders of « Fond de carte ».
- **A truer distance**: far ranges fade into the colour of the sky behind them, more in the valleys than on the summits, and the blue band
  under the horizon is gone. Nothing changes within 5 km of the camera, nor at night. Existing projects get it too.
- **Shorter settings for the opening title and the closing card**: the texts, what the card shows and its duration come first, « Générique »,
  « Apparence », « Cadrage » and « Soleil » unfold when needed, and a setting that has no effect is no longer shown.
- **A poster shows the whole track**: with « Trace qui se dessine », it stopped at the playback position, so a poster made at the start had no
  track at all.
- **On a phone, the back gesture no longer leaves a film in progress**: a finger sliding a setting near the edge of the screen made the
  system's back gesture, and the previous page replaced the app. With a track loaded, back now closes what is open and nothing more. The page
  no longer zooms either.
- **A way out of the user guide**: « Retour à l'application » at its top. The installed app opened the guide in a window without a back button.

## 1.7.0 (December 2026)

- **Split a long track into stages**: « Découper en étapes », in « Outils de la trace… », cuts a track « Par jour »,
  « Par pause » or by hand (« Manuel »), and the film flies the stages « À la suite ». The top view shows each stage in its colour
  before « Appliquer ». Each has, in the list of tracks, its activity, which gives the figure of the marker (swim, bike, run).
- **« Ambiance » sets the light, the sky and the colours in one click**: at the top of « Lumière », « Naturel », « Heure dorée », « Matin doux »,
  « Plein midi », « Hiver » and « Nuit claire » set the sun, the clouds, the snow, the colours and the lens effects together. One undo puts
  everything back, and each setting can still be changed.
- **« Harmonie de couleurs »**, under the style of « Habillage »: eight sets of colours that go together, for the track, its halo,
  the marker, the labels and the overlay in one click and one undo step. With several tracks or stages, each takes the next
  line colour of the harmony. The colour of a track can now be undone too.
- **Texts come in with an animation**: « Animation des textes », under the style, chooses « Aucune », « Fondu », « Fondu et
  glissement » or « Révélation » for the titles, the cards and the texts of the timeline; a text can have its own. A new
  film starts on « Fondu et glissement », a saved one keeps its fade.
- **« Cinéma » fills a portrait film**: in 9:16 and 4:5 the black bars are gone, the picture takes the whole frame and darkens
  behind the figures. In every format the line of figures is larger, its units are smaller and its dots evenly spaced.
  « Bords de l’image », under the style, chooses « Bandes noires » or « Fondu » for every format, 16:9 included.
- **Labels no longer blink while the film runs**: a label fades in and out in a third of a second, stays at least two
  seconds once shown, and waits a second before it comes back. A ridge that grazes its line of sight or a neighbour
  that touches it no longer makes it come and go. A label too far to be drawn no longer takes the place of a visible one.
- **The labels have three sizes and a line to the ground**: a town, a large lake or a summit above 3,000 m is written larger, a
  hamlet or a pond smaller, as on a paper map, and a thin line joins each name to its place. « Taille » still sizes them all.
- **A landmark set to « Toujours » keeps its label on screen**: the relief no longer hides it, and it comes before
  every label that is not « Toujours ». It still fades with the distance (« Portée »).
- **Villages come before ponds**: a lake now ranks by its size, as a place does by its population. A pond ranks with a
  hamlet, a mountain lake of 400 m stays above the villages, a lake of 3 km stays above a city. Every named water body
  ranked above every place: a film in the plains named « Mare » and « Ballastière 1 », not the villages it crossed.
  A large lake beside the track is kept even when its middle is far.
- **The track stands out on snow, the marker sits on the ground**: the line has a thin edging in a darker tone of its
  colour, and the ball or badge stands on the track with a soft shadow under it, with or without the stick. Saved projects
  get both.
- **Snow shows the relief**: by day the snow is white, no longer a flat pale pink, and its slopes are shaded by the sun, as
  are the glaciers and the frozen lakes. A low sun and the night keep their colours. Saved projects with snow get it too.
- **Lights at night**: at dusk and at night, the villages within 3 km of the track light up. Saved projects get them too;
  « Lumières la nuit », in « Jours et nuits », turns them off. Days are unchanged.
- **A shorter list of tracks**: with several tracks, « Corriger les chiffres » and « Outils de la trace… » are folded under
  « Chiffres et outils » in each card. The name, the figures, the colour and the activity stay in view.
- **« Réessayer » in the status bar**: when the weather or another layer could not be loaded, the bar says so more quietly
  and a button asks for it again at once, on a computer as on a phone.
- **The map of « Limites » shows where the film has relief**: the rest of the map is dimmed. A boundary is only kept
  there, and it looked broken where it left that zone.
- **« Nouveautés » lists the versions 1.5 and 1.6**, in the five languages: the window still ended at 1.2.
- **No word alone on a line**: a record label on the relief keeps its unit with its number (« 300 m »), and the
  « Cartes de jour » switch and its hint hold on one line in a narrow panel.
- **Fixes found by the review before the release**: correcting the figures of a track, or changing its activity, no
  longer records an undo step that undoes nothing and drops what could be redone; the landmarks already known stay on
  screen while an answer cached by an older version is asked again; in an export, a label or a day card that was still
  coming in at the start of a held view finishes coming in, as in the preview; a duration such as « 54 h 38 » no
  longer breaks across two lines; German, Spanish and Italian use one word for one thing (« Erneut versuchen » for a
  retry, « Eigene » for a custom harmony, « Meteo » on the day cards).

## 1.6.0 (December 2026)

- **Export an extract of the film**: « Étendue », at the top of the export panel, offers « Zone de lecture » once a
  play area is set on the timeline (keys I and O, or the « ⋯ » menu). The film, several formats or the export queue are
  then made between the two points only, with the sound that goes with it. « Exporter l’extrait », in the bar of the
  timeline, opens the panel on it.
- **Boundaries drawn on the relief**: countries, regions, departments, parks and protected areas around the track, chosen
  on a map in Carte › Repères et points d'intérêt › « Limites sur le relief », found by their name or read from a GeoJSON,
  GPX or KML file. Each has its name in 3D, its colour and its style (dashes or solid).
- **A stop can show the view from the summit**: with the stop camera « Vue du sommet », the camera comes down above the
  point, looks around the horizon, all of it or half, with the names of the summits up to 40 km away, then resumes the flight.
- **Every keyframe has an interpolation**: « Interpolation », in the panel of a camera or setting keyframe, offers easy
  ease (as before), linear (no pause at the keyframe), ease out, ease in, or hold (a square on the timeline);
  « Transition », in the panel of a marker keyframe, a cross dissolve (as before) or a hard cut.
- **◀ and ▶ stay visible on a lane that has keyframes**: with a mouse they only showed while the pointer was over
  the name of the lane, so the way from one keyframe to the next could not be seen.
- **Landmarks, water and forests load sooner when an OpenStreetMap server is down**: the next server is asked at once, the
  one that works is remembered, and one that does not answer is left alone for a few minutes.
- **Phone: messages show above the open panel**, and the one about the holds replaced by the automatic ones has « Annuler ».
- **Phone: « Rechercher un réglage » is in the « ⋯ » menu** of the top bar.
- **Phone: only what works there is offered**: no theme choice (the panels are always dark), no recorded time upright, no
  keyboard shortcuts, and the hints name the touch gesture instead of the mouse or a key.
- **Phone: larger touch targets** for the ◀ ◇ ▶ buttons of the panels, the colour of a track and « Réessayer ».
- **Phone: a clearer screen**: the buttons of « Affiche » stay in sight as those of the other exports, one title on the
  export sheet, « Outils de la vue » no longer moves the buttons next to it, no tab is lit once its panel is closed, and
  the timeline folds when the phone is turned on its side.
- **« Débutant » and « Confirmé » no longer show « Encodage » after an automatic film**: the H.264 set by a platform format
  counted as a setting changed by hand.
- **« Sortie » (video, PNG images, overlay alone) is at the top of the export panel**, under « Étendue »: it decides what the
  groups below it show.
- **The export button says « Exporter les images » for a PNG sequence**, where it said « Exporter la vidéo ».
- **« Intervalle d’images clés (codec) »** is the new name of « Images clés » in « Encodage », which could be taken for the
  keyframes of the film; « Modèle du nom de fichier » is now near the export button.
- **The format of the film (16:9, 9:16…) has one name, « Format »**, in the top bar, the export panel and « Mon film »; the
  group of the export panel that also holds the size and the frame rate is now « Image ».
- **« Remettre tout le film à zéro »** replaces the bare ↺ of « Options du film », which read as the reset of the two boxes
  above it.
- **The button that removes the play area is a ✕**, where it was a filled circular arrow.
- **Escape closes « Rechercher un réglage »** while its field has the focus.
- **I, O and Shift+X do nothing in « Débutant »**: they set a play area that nothing showed. A play area set before is removed
  on the way to « Débutant ».
- **◇ is on the « Vitesse » lane before its first keyframe**, next to its « + ».
- **« Ouverture » and « Clôture » lose their greyed « Supprimer »** (each part has its own remove button), and « Transition »
  is no longer under the « Soleil » heading.
- **« Badge » is next to the colours of the badge** in « Marqueur », out of « Plus d’options ».
- **« Détail de l’imagerie » is under « Date des photos »** in « Fond de carte », and « Reflets sur les lacs et rivières » and
  « Forêts » are switches, as the other whole features.
- **Shorter hints**: the name of a section in a hint is the link to it, instead of being written twice; « Couleurs » says
  what an « Étalonnage » replaces; « Modifier » opens the panel of a shot everywhere; « Texte sous le marqueur » offers
  « Aucun ».
- **« Rechercher un réglage » finds more**: the language, the mode of the interface, the versions, the presets, « Film
  automatique », « Plusieurs traces » and the settings of the export panel, which it opens.

## 1.5.0 (December 2026)

- **A KMZ file that lies about its size is refused early**: the KML inside is read up to 64 MB and no further, where a
  small archive could fill the memory of the device before it was refused.
- **« Survol · 12,6 km » can be read on the timeline in the light theme**: the label of the flight bar was nearly black
  on the dark timeline.
- **The window of the Strava connection speaks the language of the app**: Spanish, Italian and German besides French
  and English.
- **The two links at the foot of the home screen are easier to tap on a phone**: 24 px tall at least, where they were 21.
- **The website has a Content-Security-Policy**: the page of openflyover.github.io only runs its own scripts and only
  talks to the map, weather, landmark and Strava servers it uses, which protects the Strava login kept in the browser.
  A self-hosted site gets the same with `SITE_CSP=1` at build time (`docs/deploying.md`).
- **Desktop app: the 3D figures of the marker load**: the security policy of the app refused the WebAssembly decoder of the compressed models, so the marker stayed on its stand-in.
- **Two tabs no longer overwrite each other's project**: the app starts on the home screen, with your latest projects
  to choose from, instead of opening the last one by itself; and a project of « Mes projets » already open in another
  tab or window says so instead of opening a second time.
- **« Enregistrer » writes the known file again after the app was closed**: a project opened from « Mes projets » had forgotten its file, so « Enregistrer » opened « Enregistrer sous ». Its place is now kept with the project (Chrome and Edge ask once per session for the permission to write; the desktop app keeps the files picked in its dialogs writable).
- **The export drawer and the inspector open while the map loads**: they stayed on « Chargement… », or empty, until the map was complete, which is long on a slow device.
- **A text just added is ready to be typed**: its field has the focus with « Nouveau texte » selected; typing no longer ran the shortcuts of the timeline (a stop, a second text).
- **Space plays after a click on a tab of the rail**: it folded the side panel instead.
- **Ctrl+Z brings back a project closed by removing its last track**, also once the message and its « Annuler » are gone.
- **A top bar that shows what can be used**: no undo, redo, save or format before the first track; no list of formats in « Débutant », where « Mon film » already offers « Paysage » and « Vertical »; and the browser tab is named after the project.
- **The 3D view shows that it can be dragged, and a press pauses the film**: the cursor is a hand over the view; a press on it during the playback pauses the film, and a drag then turns the view, where it did nothing.
- **The back button of a phone closes what is open** (a panel, the export drawer, the inspector, a selection) instead of leaving the app; during an export it does nothing.
- **A larger preview while a panel is open on a phone**: a panel takes 42 % of the screen instead of half.
- **A calmer first film in « Débutant »**: the message « Film automatique… » no longer shows over the preview, « Mon film » and the tour being there already.
- **« Rechercher un réglage » finds the settings**: « halo » leads to « Style de la trace », « vignettage » to « Couleurs ». The search knew the titles of the sections only.
- **The value of a slider can be typed**: a click on the written value (« 4 px », « 30 % ») turns it into a field; Enter applies it, Escape leaves it. For the values written as a plain number: not a factor (« ×2 »), a colour or a value with thousands in English and German (« 4,000 m »).
- **Messages on a phone**: a message is one compact line with its icon, text and close button centred, instead of a close button on a line of its own; at most two messages show at once, so they no longer cover the view.
- **Import errors are shorter and do not linger**: the formats the app reads are listed once for the batch, not after every file, and the errors of an import go away when a later import succeeds.
- **A message is swiped away** sideways, on a touch screen or with the mouse.
- **OpenTopoMap and the offline packs ask their servers for less at once.** OpenTopoMap, a volunteer server, gets at most 6 requests at a time instead of 36, and a pack download no longer sends a second request when an answer is late.
- **A film export downloads fewer tiles twice and asks each map server for less.** The tiles fetched ahead of the frames and those the frames ask for now go through one queue: a tile wanted by both is downloaded once.
- **A phone on Wi-Fi loads its tiles as fast as a computer.** On Android, the app now reads the kind of network: the longer waits of a mobile network apply only on a mobile network.

## 1.4.0 (December 2026)

- **A record of the outing shows when the marker reaches it**: its label no longer comes and goes at the start of the
  film, behind the names of the places. A record set to « Toujours » stays shown all along.
- **A card without its title**: « Afficher le titre » in the settings of the opening and closing cards; off, only the
  figures and the other elements chosen are drawn.
- **A slider keeps the value it shows when the finger lifts**: on a phone, a short drag beside the thumb made the value
  jump on release. A tap on the rail still moves the thumb there.
- **Kilometre markers further apart**: every 20, 25, 50 or 100 km, besides every 1, 2, 5 or 10 km.
- **The remaining time of an export is no longer too high**: the frames held on the last image, which cost next to
  nothing, are not counted, and slow first frames weigh less and less.
- **The settings of the 3D labels are in « Carte »**: « Étiquettes 3D » leaves « Habillage » and sits under « Repères et
  points d'intérêt », on a phone and on a computer.
- **Larger 3D labels by default on a phone**: a new project starts 1.58 times larger; a saved project keeps its own
  size.
- **« Taille des étiquettes » shows the size on screen**: in a vertical film it includes the ×1.5 the labels already
  had there, so a new project on a phone reads about ×2.4. The films themselves do not change.

## 1.3.1 (December 2026)

- **The thumb of a switch stays inside its track**: it went too far to the right when on, most of all on a phone.
- **No empty strip under the tab bar of a phone**: the status strip shows only while the map loads or something
  failed. The « © » button goes; the credits stay in the film and in « À propos et mises à jour ».

## 1.3.0 (December 2026)

- **A clearer interface on a phone**: dark panels, « Exporter » as a word, taller timeline lanes with an icon each,
  « Ajouter » as five tiles (Arrêt, Vitesse, Texte, Photo, Musique), « Terminé / Modifier / Supprimer » for a selected
  block, a panel that leaves the preview in sight, buttons of 44 px and texts of 12 px at least.
- **A faster first map on a phone**: fewer tiles asked at once on a mobile network, a lighter first download (5.7 MB
  instead of 10.7 MB, the rest cached a minute later), lighter 3D models.
- **The region of the opening and closing shots is found in under a second**: its name and outline come from
  Nominatim, and Overpass takes over when Nominatim does not answer.
- **A setting changed on its key changes the key**: with the playhead on a camera key or a marker key, the panel shows
  the values of that key and writes to it.
- **A shorter opening title**: in an automatic film, the title lasts 60 % of the opening shot.
- **A film no longer plays by itself after an import.**
- **A vertical 9:16 film by default on a phone held upright.**
- **The keys button of the timeline is a diamond with a plus.**
- **The macOS installer is built on a runner that answers**: one universal `.dmg` for Apple Silicon and Intel.

## 1.2.1 (December 2026)

- **Dependencies of the app updated**, security fixes included: the list is in the commits since 1.2.0.

## 1.2.0 (December 2026)

- **"Recaler l'altitude sur le relief" in the track tools**: replaces the recorded elevation with the terrain's under
  each point, with nothing to type. A track recorded with a wrong elevation (a ski descent drawn as a paraglider
  flight) goes back on the ground and its ascent is computed again.
- **The ground keeps its definition in a film exported on a phone**: the level of detail no longer moves back and
  forth every few frames under the phone's memory limit.
- **Delete removes the selected block without the focus on it**: the shell took the key before it reached the
  timeline, like the other timeline shortcuts (K, J, L, I, O, X, copy, paste, duplicate).

## 1.1.2 (December 2026)

- **The terrain shows again on phones with the atmosphere on**: the haze computed the view ray from the far plane,
  which phone GPUs turned into NaN, and the whole terrain was drawn black.

## 1.1.1 (December 2026)

- **New 3D bikes at real scale**: a road bike for « Cycliste », a touring bike for « Bikepacking » and « Vélo
  électrique » (with its bags or battery). All four bikes are 1.75 m long, the size of the walkers. Models by
  jamielynne69 and takeawalk (CC BY 4.0), credited in the film.
- **Releases no longer wait for macOS**: the installers are published once Windows and Linux are built.

## 1.1.0 (December 2026)

- **A first film with no decision**: a track gets a Standard film (1 min) that plays by itself; Short, Standard and Long
  (30 s, 1 min, 1 min 30) are the automatic films. The express path replaces Beginner mode, with a "Customize" button
  that opens the editor on the same film. "Share" at the end of an export, in browsers that can share files.
- **New films start level**, from a high drone, with few landmarks, and look at the relief from the side. A photo taken
  along the track is placed there when added. Automatic stops are off by default.
- **A clearer interface**: one word per notion, help texts on one line in the five languages, a search for a setting
  on the rail, the guided tour on demand, the track style in three groups. A failed export offers "Retry".
- **Failures recover on their own**: weather and OpenStreetMap requests are retried, a crash stays in its part of
  the screen, a chunk that no longer loads offers "Reload", a track file over 64 MB is refused with a clear message.
- **Quick draft** under "Export video": the whole film in 360p, kept out of the history.
- **Track files opened from the file explorer** open in the desktop app.
- **Presets in a file**: export and import them from one device to another.
- **Imagery colours**: brightness, contrast, saturation, temperature, tint and greenery for the aerial and satellite
  images only; finer sliders centred on 0; tint, vibrance, shadows and highlights in the film grading. IGN imagery
  starts with colours closer to Esri.
- **Flat water**, and the **contour lines are removed** (old projects open without them).
- **A new README**, with a banner and an animated preview.

## 1.0.0 (December 2026)

The first stable version of OpenFlyover: the track of an outing turned into a 3D flyover film, over the real terrain,
with open data, in the browser or as a desktop application for Windows, macOS and Linux.

- **Import** GPX, FIT, IGC and KML files, several tracks at once, Strava activities, or a route drawn on the map along
  the paths. Heart rate, cadence, power and temperature are used when the file has them.
- **Fly over the terrain**: the open aerial photos of the country of the track (IGN in France, national sources
  elsewhere, Sentinel-2 by EOX as a satellite view), six camera styles, opening and closing shots, a dive from the whole
  globe, stops, 360° panoramas and speed sections.
- **Edit on a timeline**: shots, stops, nights, texts, photos and videos on their own lanes, keyframes on the camera and
  on every setting with a slider, a magnet and alignment guides.
- **Set the light and the weather**: the sun at the real time of the outing, terrain shadows, the historical weather of
  the day (or the forecast) with clouds and their shadows, a starry sky at night.
- **Add landmarks and an overlay**: summits, passes, huts and lakes from OpenStreetMap; titles, counters, a profile, a
  mini-map and day cards in several styles, dragged and resized on the preview, within the safe areas of each platform.
- **Add music**, mixed into the exported video.
- **Export** MP4 or WebM in 16:9, 9:16, 1:1, 4:5 or 21:9, from 720p to 4K, or a PNG or JPEG still image; an export that
  stalls is resumed from the frames already kept.
- **Print a poster** of the outing in A4, A3 or square.
- **Work offline** once the tiles of a track are downloaded.
- **Race ghosts, chain stages**: several tracks replayed together, or flown one after the other.
- **Five languages**: French, English, Spanish, Italian and German, for the interface and the texts of the films.
- No account, no API key, no server: your files stay on your device.
