<p align="center">
  <img src="docs/images/banner.jpg" alt="OpenFlyover: your GPS track, flown in 3D, over the summit of Mont Ventoux" width="100%">
</p>

<p align="center">Turn the track of an outing into a 3D flyover film, over the real terrain, with open data.</p>

<p align="center">
  <a href="https://github.com/OpenFlyOver/openflyover/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/OpenFlyOver/openflyover?style=flat-square&labelColor=14171c&color=2557d6"></a>
  <a href="https://github.com/OpenFlyOver/openflyover/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/OpenFlyOver/openflyover/ci.yml?branch=master&label=CI&style=flat-square&labelColor=14171c"></a>
  <a href="https://github.com/OpenFlyOver/openflyover/actions/workflows/ci.yml"><img alt="Line coverage" src="https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2FOpenFlyOver%2Fopenflyover%2Fbadges%2Fcoverage.json&style=flat-square&labelColor=14171c&color=2557d6"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-2557d6?style=flat-square&labelColor=14171c"></a>
  <a href="https://openflyover.github.io/openflyover/"><img alt="Try it in the browser" src="https://img.shields.io/badge/try%20it-in%20the%20browser-2557d6?style=flat-square&labelColor=14171c"></a>
</p>

<p align="center">
  <img src="docs/images/apercu.webp" alt="Animated preview: the climb to the Pic de l'Homme, in the Pyrenees, with the names of the summits around and clouds in the valley, rendered by OpenFlyover" width="720">
</p>

<p align="center">
  <b><a href="https://openflyover.github.io/openflyover/">Try it in your browser</a></b>
  (Chrome or Edge recommended for the video export)
  &nbsp;|&nbsp;
  <b><a href="https://github.com/OpenFlyOver/openflyover/releases">Download the desktop app</a></b>
  (Windows, macOS, Linux)
</p>

You import the track of a hike, a run, a ride or a ski tour. OpenFlyover lays it on 3D terrain covered with
orthophotos (orthorectified aerial photos), flies a camera over it, and lets you edit the film on a timeline. You
export a video, a still image or a printable poster.

There is no account, no API key and no server-side code (the optional Strava import goes through your own Strava
application). Your files stay on your machine: the app only downloads
terrain, imagery, weather and landmarks from open services. The same code runs as a static website and as a desktop
application (Tauri). The interface and the texts of the films come in French, English, Spanish, Italian and German.

OpenFlyover is an open source alternative to Relive. It is inspired by [MapDirector](https://www.mapdirector.com), with open data sources only:
terrain, imagery, weather and landmarks all come from services that need no key.

## What you can do

- **Import** GPX, FIT, IGC and KML files, several tracks at once, Strava activities, or a route drawn on the map along
  the paths. Heart rate, cadence, power and temperature are used when the file has them. A long
  track can be split into stages, by day, by pause or by hand.
- **Fly over the terrain.** Six camera styles, opening and closing shots, stops and speed sections on the timeline,
  and keyframes on the camera and on most sliders. At the start, the title can rise behind the mountains, or the IGN
  map become the relief (in France). At the end, the track can become its own elevation profile.
- **Set the light and the weather.** Sun at the real time of the outing, terrain shadows, a starry night with the
  lights of the villages, and the historical weather of the day (or the forecast) with clouds that follow it.
- **Add landmarks and an overlay.** Summits, passes, huts and lakes from OpenStreetMap, plus titles, counters, a
  profile, a mini-map, your own texts, photos and videos burned into the film. A colour
  harmony matches the track, the marker, the labels and the overlay in one click.
- **Add music**, mixed into the exported video.
- **Export** MP4 or WebM in 16:9, 9:16, 1:1, 4:5 or 21:9, from 720p to 4K, a PNG or JPEG still image, or a 12 s loop
  that turns around the track from dawn to evening.
- **Print a poster** of the outing in A4, A3 or square, lit from dawn to evening if you like.
- **Work offline** once the tiles of a track are downloaded.
- **Race ghosts, chain stages.** Several tracks replayed together, or flown one after the other.

![The interface: top bar, tabs on the left, 3D view, timeline at the bottom](docs/images/interface.jpg)

| Edit on a timeline | Style the overlay |
|---|---|
| ![The timeline](docs/images/montage.jpg) | ![The overlay styles](docs/images/habillage.jpg) |

Every feature is explained in the [user guide](docs/user-guide.html).

## Quick start

```bash
git clone https://github.com/OpenFlyOver/openflyover.git
cd openflyover
npm ci
npm run dev
```

Open <http://127.0.0.1:5173> and click "Try the sample" ("Essayer avec l'exemple" in French).

You need Node.js 24, a recent Chrome or Edge (the 3D view uses WebGL 2, and the video export uses WebCodecs, the
browser's video encoding API; export is not tested in Firefox or Safari), a decent graphics card (it sets the export
speed) and an Internet connection for the tiles. The project is written in TypeScript with React, three.js, Vite and
Tauri, and tested with Vitest.

To run your own copy of the website, see [`docs/self-hosting.md`](docs/self-hosting.md).

## Documentation

| Document | For |
|---|---|
| [Vision](VISION.md) | what the project is for, how a change is judged |
| [User guide](docs/user-guide.html) | using the app: import, planning, editing, export, offline, shortcuts |
| [Project file format](docs/project-format.md) | the container, the fields, which format version added what, the promise that old projects open |
| [Knowledge base](docs/how-it-works.html) | how the app is built, explained for newcomers to web development |
| [Developer handbook](docs/handbook/index.html) | repository tour, recipes, release: to maintain the project without help |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | coordinates, shared contracts, modules: read it before coding |
| [Self-hosting](docs/self-hosting.md) | your own copy of the website: Caddy, Docker or nginx, HTTPS, updates, your own map servers |
| [Deploying and building](docs/deploying.md) | web server setup (HTTPS, nginx, Apache), desktop application build |
| [Desktop installers](docs/installers.md) | installers built on GitHub, signing, automatic updates (maintainer setup) |
| [Data sources](docs/sources.md) | attributions, licenses, offline rules and how each source was checked |
| [Export benchmark](docs/benchmark.md) | the two reference projects, how to measure the export speed, the measured results |
| [Changelog](CHANGELOG.md) | what each version brings |

The same documents, in English, are on the [wiki](https://github.com/OpenFlyOver/openflyover/wiki), rebuilt from these files on every push: edit the files, not the wiki.

The user guide is also available in [French](docs/user-guide.fr.html). It quotes the interface labels in French,
the reference language.

## Data sources and licenses

All sources are open and keyless; the code declares them in `src/terrain/sources.ts`.

| Source | Used for | License |
|---|---|---|
| Mapterhorn, AWS Terrain Tiles | terrain | open data (CC BY 4.0, OGL, public domain…) |
| IGN Géoplateforme | orthophotos and Plan IGN in France, overseas territories included (no tiles in French Polynesia; no Plan IGN in New Caledonia nor Wallis and Futuna) | Licence Ouverte Etalab 2.0 |
| swisstopo | orthophotos and national map in Switzerland | open data (OGD) |
| Esri World Imagery | world orthophotos, used where no open source covers the track | Credited "Powered by Esri", never in offline packs. Esri keeps these photos for its customers: use them sparingly in OpenFlyover, which shows a caution when Esri is chosen. To get your own access to Esri's tiles, [create a free Esri account](https://location.arcgis.com/sign-up/) ([details](docs/sources.md)) |
| EOX Sentinel-2 cloudless 2016 | world satellite photos (10 m), chosen by hand for distant views (the camera then switches to « Satellite ») | CC BY 4.0, credit EOX |
| PNOA (IGN Spain), ČÚZK, PDOK, Luxembourg, Geobasis NRW, LDBV Bayern | aerial photos of Spain, Czechia, the Netherlands, Luxembourg, North Rhine-Westphalia, Bavaria | CC BY 4.0, CC0 or Datenlizenz Zero, credit each ([details](docs/sources.md)) |
| basemap.at, GSI Japan, USGS The National Map | aerial photos of Austria, Japan, the United States | CC BY 4.0 (credit "Datenquelle: basemap.at"), Public Data License 1.0 (credit GSI), public domain (credit USGS) |
| IGN Spain (Mapa Topográfico Nacional) | topographic map of Spain | CC BY 4.0, credit the IGN España |
| OpenTopoMap | world topographic map | CC BY-SA |
| Open-Meteo | historical weather and forecast | CC BY 4.0, **non-commercial** API |
| IGN BD TOPO | summits on the horizon, in France | Etalab 2.0 open licence, credit IGN |
| OpenStreetMap (Overpass, Nominatim) | landmarks, summits on the horizon, water bodies, the region | ODbL |

The track itself is never sent: services only receive the tile area, a few points rounded to 1 km for the weather and
the rectangle around the track, or a stop, for landmarks. Displayed attributions, offline-pack rules, request limits and the
verification log: [`docs/sources.md`](docs/sources.md).

**Exported videos contain map data under its own license, so you must credit these sources when you distribute a
video.** The application burns them into each exported video and still image, and at the bottom of each poster
(terrain, imagery, and Open-Meteo / OpenStreetMap when the weather or the landmarks are loaded). During the film they are
discreet by default (the names of the holders in small capitals in a corner); "Habillage" › "Crédits des sources" can
show the whole sentence instead, or nothing but the end of the film, which always closes with the full credits.
"Copier les crédits" in the export drawer gives the text with its links for the description of the video. What each
source requires is in [`docs/sources.md`](docs/sources.md#attribution-in-the-film-short-form--full-form--where).

The OpenFlyover code is under the **MIT license** ([`LICENSE`](LICENSE), © 2026 the OpenFlyover contributors). The licenses of everything
it redistributes (packages, fonts, icons, data) are in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md), with a
summary in [`docs/sources.md`](docs/sources.md#licences-of-the-code-and-of-what-it-redistributes).

## Contributing

Bug reports, ideas, translations and pull requests are welcome. [`CONTRIBUTING.md`](CONTRIBUTING.md) explains how to set
up, test and open a pull request, and lists the project conventions. Read [`VISION.md`](VISION.md) first: a change says
which of its promises it serves. Security problems: [`SECURITY.md`](SECURITY.md).
