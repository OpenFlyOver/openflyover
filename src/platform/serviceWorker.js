/**
 * Service worker of the website (not of the desktop app), emitted as `sw.js` by vite.config.ts, which fills the three
 * constants below. Rules (docs/architecture/desktop-mobile.md "Installable web app"):
 * - the app shell and the build files are precached at install, in a cache named after the build; a file with a
 *   fingerprint in its name (`assets/index-DJmkmaKt.js`) may come from the HTTP cache (the page has just loaded it),
 *   the others (page, worker, public files) are always asked of the network so that an update arrives;
 * - the 3D models and the chunks nobody needs to start (other languages, export, desktop: `DEFERRED`) stay out of the
 *   precache, which would compete with the first map on a phone's network: they are cached in the same cache on
 *   first use, and the rest of them a minute later when the page asks (`CACHE_DEFERRED`), so the whole app works
 *   offline as before;
 * - the sky and cloud textures (~12 MB) are cached on first use, in a cache named after their content, kept across
 *   releases;
 * - cross-origin requests (tiles, weather, Overpass, Strava) are never touched: the app has its own tile cache;
 * - a POST of the share target keeps the shared files for the page, which imports them.
 * Never deletes the caches of the app itself (offline packs, « Mes projets »).
 */
/** URLs relative to the scope, filled at build time */
const PRECACHE = /* PRECACHE */ []
/** files of the build cached after the start (see `ON_DEMAND_CHUNK` in vite.config.ts) */
const DEFERRED = /* DEFERRED */ []
/** build hash */
const VERSION = /* VERSION */ 'dev'
/** hash of the sky and cloud textures */
const SKY_VERSION = /* SKY_VERSION */ 'dev'

const SHELL_CACHE = `openflyover-shell-${VERSION}`
const SKY_CACHE = `openflyover-sky-${SKY_VERSION}`
const SHARE_CACHE = 'openflyover-share'
const OWN_CACHES = /^openflyover-(shell|sky)-/
const RUNTIME_PREFIXES = ['atmosphere/', 'clouds/']
/** the page is asked of the network first, so that a reload shows a new release; offline or past this, the precached one */
const PAGE_TIMEOUT_MS = 3000
/** a file of `assets/` whose name carries its content hash (8 characters of Vite, `-` and `_` included) */
const FINGERPRINTED = /^assets\/.+-[\w-]{8}\.[a-z0-9]+$/

const scope = () => self.registration.scope
const local = (url) => (url.startsWith(scope()) ? url.slice(scope().length) : null)

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(PRECACHE.map((path) => new Request(new URL(path, scope()), FINGERPRINTED.test(path) ? undefined : { cache: 'reload' })))),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => OWN_CACHES.test(n) && n !== SHELL_CACHE && n !== SKY_CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  )
})

// the page accepted « Nouvelle version disponible », or asks whether this worker is the build it runs (`HAS_FILE`)
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting()
  else if (event.data?.type === 'CACHE_DEFERRED') event.waitUntil(cacheDeferred())
  else if (event.data?.type === 'HAS_FILE') event.ports?.[0]?.postMessage(PRECACHE.includes(event.data.path))
})

/** The deferred files not cached yet, one at a time (a thin link stays free for the map); a failure waits for the next start. */
async function cacheDeferred() {
  const cache = await caches.open(SHELL_CACHE)
  for (const path of DEFERRED) {
    const request = new Request(new URL(path, scope()))
    try {
      if (!(await cache.match(request))) await cache.add(request)
    } catch {
      // offline, or the file of an older build: asked again at the next start
    }
  }
}

/** Shared files kept for the page (`takeSharedFiles` in webApp.ts), then the app opened. */
async function receiveShare(request) {
  const form = await request.formData()
  const files = form.getAll('tracks').filter((f) => typeof f !== 'string')
  await caches.delete(SHARE_CACHE)
  const cache = await caches.open(SHARE_CACHE)
  await Promise.all(
    files.map((file, i) => cache.put(new URL(`share/${i}`, scope()), new Response(file, { headers: { 'x-file-name': encodeURIComponent(file.name) } }))),
  )
  return Response.redirect(new URL('./?partage', scope()).href, 303)
}

/**
 * The page: the network first (revalidating the HTTP cache), so a reload shows a new release at once, its files being
 * new names that the network serves; the precached page when offline, slow (`PAGE_TIMEOUT_MS`) or not served as is.
 */
async function page(request) {
  try {
    const response = await Promise.race([
      fetch(request.url, { cache: 'no-cache', credentials: 'same-origin' }),
      new Promise((resolve) => setTimeout(resolve, PAGE_TIMEOUT_MS)),
    ])
    // a redirected response cannot answer a navigation
    if (response?.ok && !response.redirected) return response
  } catch {
    // offline
  }
  return (await caches.match(new URL('./', scope()).href, { cacheName: SHELL_CACHE })) ?? fetch(request)
}

async function fromCache(cacheName, request) {
  const cache = await caches.open(cacheName)
  // ignoreVary: servers answer `Vary: Origin`, and module scripts are requested with an Origin header
  const hit = await cache.match(request, { ignoreSearch: true, ignoreVary: true })
  if (hit) return hit
  const response = await fetch(request)
  if (response.ok) await cache.put(request, response.clone())
  return response
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const path = local(request.url)
  // another origin (tiles, weather, Overpass, Strava) or outside the scope: the network, untouched
  if (path === null) return
  if (request.method === 'POST' && path === 'share-target') {
    // the share sheet of the system posts from no site; a form on another site must not fill the share cache
    const site = request.headers.get('Sec-Fetch-Site')
    return event.respondWith(site === 'cross-site' ? Response.redirect(new URL('./', scope()).href, 303) : receiveShare(request))
  }
  if (request.method !== 'GET') return
  const name = path.split(/[?#]/)[0]
  if (request.mode === 'navigate' && (name === '' || name === 'index.html')) {
    event.respondWith(page(request))
  } else if (PRECACHE.includes(name) || DEFERRED.includes(name)) {
    event.respondWith(fromCache(SHELL_CACHE, request))
  } else if (RUNTIME_PREFIXES.some((prefix) => name.startsWith(prefix))) {
    event.respondWith(fromCache(SKY_CACHE, request))
  }
})
