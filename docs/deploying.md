# Deploying and building

How to put OpenFlyover on a web server, and how to build the desktop application. For using the app, see the
[user guide](user-guide.html). To run your own copy of the service from nothing (Caddy, Docker, HTTPS, updates, your own
map servers), start with [`self-hosting.md`](self-hosting.md); this page keeps the server details.

- [Website on a server](#website-on-a-server)
- [Desktop application](#desktop-application)

## Website on a server

OpenFlyover is a static site: no server code, no database. A small personal server or shared hosting (OVH for example)
is enough. Your server only sends the site files. Each visitor's browser fetches the tiles, the weather and the
landmarks itself.

1. Build the site: `npm ci && npm run build`.
2. Copy the contents of `dist/` (about 18 MB) to the site root.
3. Serve it over HTTPS.

### GitHub Pages

The repository publishes the site itself at <https://openflyover.github.io/openflyover/> (workflow
`.github/workflows/pages.yml`, on every push to `master` or by hand), with the user guide at `docs/user-guide.html` (« Guide d'utilisation »
in the OpenFlyover menu; its links to the repository's Markdown files rewritten to GitHub). GitHub Pages only serves the files: the 3D view,
the clouds and the export run in each visitor's browser, on their graphics card, as with any other host. One-time
setting: *Settings* › *Pages* › *Build and deployment* › *Source*: **GitHub Actions**. The site lives under
`/openflyover/`, so the build gets `BASE_PATH=/openflyover/` (Vite `base`); a build without it serves from the domain
root. For the Strava import, the redirect domain of your Strava application is `openflyover.github.io`.

### HTTPS required

Outside `localhost`, the browser reserves some features for HTTPS pages (a "secure context"): the WebCodecs video
encoder, but also the creation of track identifiers at import. Over plain HTTP, neither import nor export works. A
Let's Encrypt certificate or the one from your hosting provider is enough.

### nginx

```nginx
server {
    listen 443 ssl;
    server_name flyover.example.org;
    ssl_certificate     /etc/letsencrypt/live/flyover.example.org/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/flyover.example.org/privkey.pem;

    root /var/www/openflyover;

    location / {
        try_files $uri =404;
    }

    location /assets/ {
        add_header Cache-Control "public, max-age=31536000, immutable";
    }

    location = /sw.js {
        add_header Cache-Control "no-cache";
    }

    location = /manifest.webmanifest {
        types { application/manifest+json webmanifest; }
        add_header Cache-Control "no-cache";
    }

    location ~ ^/(atmosphere|clouds)/ {
        types { image/x-exr exr; application/octet-stream bin; image/png png; }
    }
}
```

Files in `/assets/` have a fingerprint in their name: they can be cached for a year. The `/atmosphere/` and `/clouds/`
folders contain the sky and cloud textures, as `.exr`, `.bin` and `.png`; nginx does not know `.exr` and `.bin`.

### Installable web app (service worker)

The build contains `sw.js` (service worker) and `manifest.webmanifest`, at the root of the site or of its subfolder:
installing the site on a phone and the offline app shell need nothing else from the server, HTTPS apart. The worker
precaches the app (~3.7 MB) on the first visit, once the page has loaded and the browser is idle (the files the page has
just loaded come from the browser's cache, not from the server a second time), and the sky and cloud textures (~12 MB) the first time they are shown;
it never caches the tiles, the weather, the landmarks nor Strava (see [`architecture/desktop-mobile.md`](architecture/desktop-mobile.md#installable-web-app-and-mobile),
"Installable web app and mobile").

- `sw.js` and `manifest.webmanifest` must not be cached for long: `Cache-Control: no-cache` (nginx above). Browsers
  check `sw.js` without their HTTP cache anyway, so a new release reaches a visitor on their next visit, then the app
  offers « Nouvelle version disponible ».
- `manifest.webmanifest`: type `application/manifest+json` (nginx does not know `.webmanifest`).
- GitHub Pages: nothing to set; it sends every file with `max-age=600` and the right types.
- Removing the app from a site: deploying without `sw.js` is not enough (the installed worker keeps serving the cached
  app); deploy a `sw.js` that unregisters itself.

### Apache

On Apache hosting, add a `.htaccess` file at the root:

```apache
AddType image/x-exr .exr
AddType font/woff2 .woff2
AddType application/manifest+json .webmanifest
<Files "sw.js">
  Header set Cache-Control "no-cache"
</Files>
```

### Known limitations

- The build is made for the **root of the domain** by default. To serve it from a subfolder, build with the base path in the
  environment (`BASE_PATH=/subfolder/ npm run build`, which is what the GitHub Pages workflow does): the app builds its
  public URLs (`/samples/`, `/favicon.svg`, textures, `/oauth-callback.html`) from `import.meta.env.BASE_URL`, and Vite
  rewrites the others (`/fonts/` in `src/ui/fonts.css`, `index.html`).
- If you add a strict `Content-Security-Policy`, allow `worker-src blob:`: a hidden tab then waits for tiles on the timer of a small inline worker. Without it the export still works, but keeps one processor core busy while it waits in the background.
- A build ships **without** a `Content-Security-Policy` unless it is made with `SITE_CSP=1` (`SITE_CSP=1 npm run build`), which writes the policy below into the page as a `<meta>` tag (without `frame-ancestors`, which only a header can set), with the hash of the inline script already computed (`siteCsp` in `vite.config.ts`). The official site on GitHub Pages is built that way, since GitHub Pages sends no header of ours. Use it as is when your site keeps the default map, landmark and weather servers; with your own servers, send the policy as a header instead, with your hosts. A policy is recommended either way: the Strava application's secret and tokens are kept in the browser's `localStorage`, which any script running on the page could read, and a strict policy is what keeps foreign scripts out. A policy that fits the app (the same hosts as the desktop application, `src-tauri/tauri.conf.json`, plus Strava):

  ```
  default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'sha256-<hash of the inline script of index.html>'; style-src 'self' 'unsafe-inline';
  font-src 'self' data:; media-src 'self' blob:; worker-src 'self' blob:; base-uri 'self'; form-action 'self'; frame-ancestors 'none';
  img-src 'self' data: blob: https://tiles.mapterhorn.com https://s3.amazonaws.com/elevation-tiles-prod/ https://data.geopf.fr https://wmts.geo.admin.ch https://services.arcgisonline.com https://wayback.maptiles.arcgis.com https://mapsneu.wien.gv.at https://tiles.maps.eox.at https://www.ign.es https://www.wmts.nrw.de https://wmtsod1.bayernwolke.de https://ags.cuzk.gov.cz https://service.pdok.nl https://wmts.geoportail.lu https://cyberjapandata.gsi.go.jp https://basemap.nationalmap.gov https://*.tile.opentopomap.org;
  connect-src 'self' blob: data: https://tiles.mapterhorn.com https://s3.amazonaws.com/elevation-tiles-prod/ https://data.geopf.fr https://wmts.geo.admin.ch https://services.arcgisonline.com https://wayback.maptiles.arcgis.com https://mapsneu.wien.gv.at https://tiles.maps.eox.at https://www.ign.es https://www.wmts.nrw.de https://wmtsod1.bayernwolke.de https://ags.cuzk.gov.cz https://service.pdok.nl https://wmts.geoportail.lu https://cyberjapandata.gsi.go.jp https://basemap.nationalmap.gov https://*.tile.opentopomap.org https://metadata.maptiles.arcgis.com https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/ https://archive-api.open-meteo.com https://api.open-meteo.com https://overpass-api.de https://maps.mail.ru https://nominatim.openstreetmap.org https://www.strava.com https://routing.openstreetmap.de
  ```

  (one line in the header). `'wasm-unsafe-eval'` lets the decoder of the 3D models run (WebAssembly); without it the marker figurines do not load. The hash is the one of the small script in `dist/index.html` (the dark-theme and iOS lines before the first paint); a new release can change it, so compute it again from the built file: copy the text between the two `<script>` tags (the one without `src`) into a file `inline.js`, then run `openssl dgst -sha256 -binary inline.js | base64`. If you use your own map, landmark or weather servers ([self-hosting](self-hosting.md)), replace the matching hosts. `frame-ancestors` only works as a header, not in a `<meta>` tag.
- **On the desktop application** the Strava identifiers and tokens are in the web view's `localStorage` in the application's own data folder (no system keychain is used yet): anyone who can read your user profile can read them. Disconnect from Strava in the app to forget the tokens, and revoke the application's access from your Strava account if the computer is shared.
- A public site remains subject to the terms of the sources ([Data sources](sources.md)).
- A long video takes a lot of memory (about twice its size) where it cannot be written directly to disk (Firefox,
  Safari); Chrome, Edge and the desktop application write it as the export progresses.


## Desktop application

It is the same code as the website, in a native [Tauri 2](https://v2.tauri.app/) window (`src-tauri/` folder). The
"Ouvrir" and "Enregistrer" buttons and the end of an export open the system file dialogs. The application reads and
writes only the files chosen in these dialogs, its offline packs and "Mes projets" in its own folder (`tiles/` and
`projects/` in the application data folder), the project files the system opens with it (double-click on a `.opnflvr`
file), and the two folders given on the command line (`--rendu`, `--sortie`).
Tiles, weather and landmarks come from the same sources as online: an Internet connection is required, except for a
track prepared for offline use.

It has been run on Windows. The macOS and Linux installers are built on GitHub; they have not been run on a real machine yet.

### Prerequisites

- Node.js 24 and the website dependencies (`npm ci`);
- stable Rust (<https://rustup.rs>), 1.95 or later;
- the system libraries, depending on the platform:

| System | To install | Web engine |
|---|---|---|
| Windows 10 / 11 | Visual Studio "C++ Build Tools" (MSVC). WebView2 ships with Windows 11; otherwise the installer adds it | Edge (Chromium) |
| macOS 11 or later | `xcode-select --install` | Safari (WebKit) |
| Linux (Ubuntu 22.04, Debian 12 or newer) | `sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev` | WebKitGTK |

Ubuntu 20.04 does not work: it has neither `libwebkit2gtk-4.1` nor a recent enough GLib (2.70) for Tauri 2.

### Running and building

```bash
npm ci
npm run tauri:dev     # starts the development server, then the window; reloads on every change
npm run tauri:build   # builds dist/, then the application and its installers
```

`tauri:build` puts the application in `src-tauri/target/release/` and the installers in
`src-tauri/target/release/bundle/`: `.msi` and `.exe` (NSIS) on Windows, `.app` and `.dmg` on macOS, `.deb`,
`.rpm` and `.AppImage` on Linux. Each system builds its own installers. They are not signed: Windows and
macOS show a warning on first launch.
A local build has no update button: the update packages are made only when the update key is present and
`src-tauri/updater.conf.json` is merged (`npm run tauri:build -- --config src-tauri/updater.conf.json`, see
[`installers.md`](installers.md#automatic-updates-maintainer-setup)).


Command-line batch rendering (one film per track in a folder) is described in the
[user guide](user-guide.html#desktop).

GitHub also builds the installers for the three systems (*Actions* › "Desktop installers" › *Run workflow*, or a `v*`
tag, which publishes a release with the installers), signed as soon as the certificates are added to the repository secrets: see
[`installers.md`](installers.md), which also explains the update key that enables « Rechercher une mise à jour » in the
application.

The icons come from three sources. `src-tauri/icons/source/icon.svg` is the full icon (a glass mark over contour lines),
`icon-maskable.svg` is its Android version (full-bleed ground, mark inside the 80 % circle) and `public/favicon.svg` is the
flat logo used below 64 px. To regenerate the files, render them with a headless browser at their exact size:

- `icon.svg` gives `public/icons/icon-512.png`, `icon-192.png` and, in `src-tauri/icons/`, `icon.png` (512), `128x128.png`
  and `128x128@2x.png` (256);
- the same file without the rounded corners (`rx="112"` removed) gives `apple-touch-icon.png` (180 px, opaque);
- `icon-maskable.svg` gives `icon-maskable-512.png`;
- `favicon.svg` gives `32x32.png`, and the frames of 16, 24, 32 and 48 px of `icon.ico` and of 16 and 32 px of `icon.icns`;
  the larger frames come from `icon.svg`.

`npx tauri icon` does not fit here: it scales one image to every size, so the small frames would keep the glass and the
contour lines. The `.ico` and `.icns` are lists of PNG frames; keep only the files listed in `src-tauri/tauri.conf.json`.

### Current limitations

- **Video export on Linux**: WebKitGTK does not have WebCodecs; the application then encodes the movie with the system
  `ffmpeg`, which must be installed (`sudo apt install ffmpeg`): MP4 H.264, with AAC audio (WebM VP9 and Opus if the
  name ends with ".webm"). Without ffmpeg, the export panel
  says so and the still image works. The overlay alone (transparent WebM) goes through `ffmpeg` too
  ([`architecture/desktop-mobile.md`](architecture/desktop-mobile.md#video-export-without-webcodecs-linux), "Video export without WebCodecs (Linux)"; not verified yet). On Windows (Edge)
  and on macOS (WebKit, WebCodecs since Safari 16.4), video export should go through WebCodecs as in the
  browser (not verified yet).
- Preferences and caches stay in the window storage (like `localStorage` in a browser), specific to the
  application.
