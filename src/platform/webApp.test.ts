import { describe, expect, it, vi } from 'vitest'
import manifestText from '../../public/manifest.webmanifest?raw'
import workerSource from './serviceWorker.js?raw'
import { pickerAccept } from './platform'
import {
  afterLoadAndIdle,
  entryPath,
  REGISTER_IDLE_MS,
  sharedFileName,
  shouldRegisterServiceWorker,
  UPDATE_CHECK_MS,
  UPDATE_MIN_GAP_MS,
  wantsIosInstallHint,
  watchForUpdates,
  workerHas,
} from './webApp'

/** files of public/, as `icons/icon-192.png` */
const PUBLIC_FILES = Object.keys(import.meta.glob('../../public/**/*.{png,svg}')).map((path) => path.replace('../../public/', ''))

interface Manifest {
  id: string
  start_url: string
  scope: string
  display: string
  icons: { src: string; purpose: string }[]
  share_target?: { action: string }
}

const manifest = JSON.parse(manifestText) as Manifest

describe('shouldRegisterServiceWorker', () => {
  const browser = { isSecureContext: true, navigator: { serviceWorker: {} } }

  it('registers on the built website over HTTPS', () => {
    expect(shouldRegisterServiceWorker(browser, true)).toBe(true)
  })

  it('never in the desktop app, in development, over HTTP or without service workers', () => {
    expect(shouldRegisterServiceWorker({ ...browser, isTauri: true }, true)).toBe(false)
    expect(shouldRegisterServiceWorker({ ...browser, __TAURI_INTERNALS__: {} }, true)).toBe(false)
    expect(shouldRegisterServiceWorker(browser, false)).toBe(false)
    expect(shouldRegisterServiceWorker({ ...browser, isSecureContext: false }, true)).toBe(false)
    expect(shouldRegisterServiceWorker({ isSecureContext: true, navigator: {} }, true)).toBe(false)
  })
})

describe('wantsIosInstallHint', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1'
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15'
  const android = 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Mobile Safari/537.36'

  it('iPhone and iPad in a tab', () => {
    expect(wantsIosInstallHint({ userAgent: iphone, standalone: false })).toBe(true)
    expect(wantsIosInstallHint({ userAgent: mac, maxTouchPoints: 5, standalone: false })).toBe(true)
  })

  it('not once installed, nor on a Mac or Android', () => {
    expect(wantsIosInstallHint({ userAgent: iphone, standalone: true })).toBe(false)
    expect(wantsIosInstallHint({ userAgent: mac, maxTouchPoints: 0 })).toBe(false)
    expect(wantsIosInstallHint({ userAgent: android, maxTouchPoints: 5 })).toBe(false)
  })
})

describe('web app manifest', () => {
  it('is standalone, with any and maskable icons that exist', () => {
    expect(manifest.display).toBe('standalone')
    expect(manifest.icons.map((i) => i.purpose)).toContain('maskable')
    for (const icon of manifest.icons) expect(PUBLIC_FILES).toContain(icon.src)
  })

  it.each(['https://openflyover.github.io/openflyover/', 'https://flyover.example.org/'])('stays under the base %s', (base) => {
    const at = (url: string) => new URL(url, `${base}manifest.webmanifest`).href
    expect(at(manifest.start_url)).toBe(base)
    expect(at(manifest.scope)).toBe(base)
    expect(at(manifest.id)).toBe(base)
    for (const icon of manifest.icons) expect(at(icon.src).startsWith(base)).toBe(true)
    if (manifest.share_target) expect(at(manifest.share_target.action)).toBe(`${base}share-target`)
  })
})

describe('sharedFileName', () => {
  const bytes = (text: string) => new TextEncoder().encode(text)

  it('keeps a name with a known extension', () => {
    expect(sharedFileName('Sortie.GPX', bytes('<?xml'))).toBe('Sortie.GPX')
    expect(sharedFileName('run.fit', new Uint8Array(16))).toBe('run.fit')
    expect(sharedFileName('vol.IGC', bytes('hello'))).toBe('vol.IGC')
  })

  it('adds the extension the content says', () => {
    const fit = new Uint8Array([14, 0x10, 0, 0, 0, 0, 0, 0, ...bytes('.FIT'), 0, 0])
    expect(sharedFileName('activity_123', fit)).toBe('activity_123.fit')
    expect(sharedFileName('Komoot tour', bytes('<?xml version="1.0"?>\n<gpx version="1.1">'))).toBe('Komoot tour.gpx')
    // an IGC log: an `A` record, then its date line
    expect(sharedFileName('XCTrack flight', bytes('AXCT123 logger\r\nHFDTEDATE:150921,01\r\n'))).toBe('XCTrack flight.igc')
    expect(sharedFileName('Alphabet', bytes('ABCD\nno date line'))).toBe('Alphabet')
    expect(sharedFileName('notes', bytes('hello'))).toBe('notes')
  })
})

describe('pickerAccept', () => {
  const tracks = [{ name: 'Traces GPX, FIT, IGC ou KML', extensions: ['gpx', 'fit', 'igc', 'kml', 'kmz'] }]
  const images = [{ name: 'Images', extensions: ['png', 'jpg'] }]

  it('filters by extension, except tracks and projects on iOS (Safari greys out the types it does not know)', () => {
    expect(pickerAccept(tracks, false)).toBe('.gpx,.fit,.igc,.kml,.kmz')
    expect(pickerAccept(tracks, true)).toBe('')
    expect(pickerAccept(images, true)).toBe('.png,.jpg')
    // a project file has no type iOS knows either
    const projects = [{ name: 'Projet OpenFlyover', extensions: ['opnflvr', 'json'] }]
    expect(pickerAccept(projects, false)).toBe('.opnflvr,.json')
    expect(pickerAccept(projects, true)).toBe('')
  })
})

describe('share target', () => {
  it('posts the GPX and FIT files as multipart', () => {
    const share = (manifest as Manifest & { share_target: { method: string; enctype: string; params: { files: { name: string; accept: string[] }[] } } })
      .share_target
    expect(share.method).toBe('POST')
    expect(share.enctype).toBe('multipart/form-data')
    expect(share.params.files[0].name).toBe('tracks')
    expect(share.params.files[0].accept).toEqual(expect.arrayContaining(['.gpx', '.fit', 'application/gpx+xml']))
  })
})

describe('watchForUpdates', () => {
  it('looks for a new version every hour and when shown again, never while hidden nor twice within the gap', () => {
    vi.useFakeTimers()
    const update = vi.fn(() => Promise.resolve())
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState })
    const stop = watchForUpdates({ update }, doc, () => Date.now())
    const show = (state: DocumentVisibilityState) => {
      doc.visibilityState = state
      doc.dispatchEvent(new Event('visibilitychange'))
    }
    show('visible')
    expect(update).toHaveBeenCalledTimes(0) // just registered
    vi.advanceTimersByTime(UPDATE_CHECK_MS)
    expect(update).toHaveBeenCalledTimes(1)
    show('hidden')
    vi.advanceTimersByTime(UPDATE_CHECK_MS)
    expect(update).toHaveBeenCalledTimes(1)
    show('visible')
    expect(update).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(UPDATE_MIN_GAP_MS - 1)
    show('visible')
    expect(update).toHaveBeenCalledTimes(2)
    stop()
    vi.advanceTimersByTime(UPDATE_CHECK_MS)
    show('visible')
    expect(update).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })
})

describe('afterLoadAndIdle', () => {
  function fakeWindow(readyState: string, idle: boolean) {
    const listeners: Record<string, () => void> = {}
    const idleCallbacks: { run: () => void; timeout: number }[] = []
    const timers: { run: () => void; ms: number }[] = []
    const win = {
      document: { readyState },
      addEventListener: (type: string, listener: () => void) => void (listeners[type] = listener),
      setTimeout: (run: () => void, ms: number) => void timers.push({ run, ms }),
      ...(idle ? { requestIdleCallback: (run: () => void, o: { timeout: number }) => void idleCallbacks.push({ run, timeout: o.timeout }) } : {}),
    }
    return { win, listeners, idleCallbacks, timers }
  }

  it('waits for the load event, then for an idle moment, before running', () => {
    const run = vi.fn()
    const { win, listeners, idleCallbacks } = fakeWindow('loading', true)
    afterLoadAndIdle(win, run)
    expect(idleCallbacks).toHaveLength(0)
    listeners.load()
    expect(run).not.toHaveBeenCalled()
    expect(idleCallbacks[0].timeout).toBe(REGISTER_IDLE_MS)
    idleCallbacks[0].run()
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('goes straight to the idle moment when the page is already loaded', () => {
    const { win, listeners, idleCallbacks } = fakeWindow('complete', true)
    afterLoadAndIdle(win, vi.fn())
    expect(listeners.load).toBeUndefined()
    expect(idleCallbacks).toHaveLength(1)
  })

  it('uses a timeout where requestIdleCallback is missing', () => {
    const run = vi.fn()
    const { win, listeners, timers } = fakeWindow('loading', false)
    afterLoadAndIdle(win, run)
    listeners.load()
    expect(timers[0].ms).toBe(REGISTER_IDLE_MS)
    timers[0].run()
    expect(run).toHaveBeenCalledTimes(1)
  })
})

describe('entryPath / workerHas', () => {
  const scope = 'https://example.org/openflyover/'
  const doc = (src: string | null) => ({ querySelector: () => (src === null ? null : { src }) }) as unknown as Pick<Document, 'querySelector'>

  it('finds the entry script of the page within the scope', () => {
    expect(entryPath(doc(`${scope}assets/index-DJmkmaKt.js`), scope)).toBe('assets/index-DJmkmaKt.js')
    expect(entryPath(doc('https://other.org/assets/index-DJmkmaKt.js'), scope)).toBeNull()
    expect(entryPath(doc(null), scope)).toBeNull()
  })

  it('asks a worker whether it precaches a file, false without an answer', async () => {
    const answering = { postMessage: (data: { path: string }, ports: MessagePort[]) => ports[0].postMessage(data.path === 'a.js') }
    expect(await workerHas(answering as unknown as ServiceWorker, 'a.js')).toBe(true)
    expect(await workerHas(answering as unknown as ServiceWorker, 'b.js')).toBe(false)
    expect(await workerHas({ postMessage: () => undefined } as unknown as ServiceWorker, 'a.js', 20)).toBe(false)
  })
})

describe('service worker', () => {
  const PRECACHE = [
    './',
    'assets/index-DJmkmaKt.js',
    'assets/events-e51d7528.esm-GVOHBRHr.js',
    'assets/ExportPanel-BWYKVeN-.js',
    'assets/index-jTAbkCA5.css',
    'favicon.svg',
    'fonts/fraunces-variable-latin.woff2',
    'manifest.webmanifest',
  ]

  /** files left out of the precache; the first one is in the cache already, the second one is missing on the server */
  const DEFERRED = ['models/horse.glb', 'models/gone.glb', 'assets/en-BWYKVeN-.js']

  /** the worker evaluated against a fake `self`, with the caches it holds and the listeners it registers */
  function load(cacheNames: string[] = [], fetch: (url: string, init?: RequestInit) => Promise<unknown> = () => Promise.reject(new TypeError('offline'))) {
    const listeners: Record<string, (event: unknown) => void> = {}
    const added: Request[] = []
    const deleted: string[] = []
    const self = {
      registration: { scope: 'https://example.org/openflyover/' },
      addEventListener: (type: string, listener: (event: unknown) => void) => void (listeners[type] = listener),
      skipWaiting: vi.fn(),
      clients: { claim: vi.fn(() => Promise.resolve()) },
    }
    const caches = {
      match: (url: string) => Promise.resolve(url === 'https://example.org/openflyover/' ? 'cached page' : undefined),
      open: () =>
        Promise.resolve({
          addAll: (requests: Request[]) => Promise.resolve(void added.push(...requests)),
          match: (request: Request) => Promise.resolve(request.url.endsWith(DEFERRED[0]) ? 'cached' : undefined),
          add: (request: Request) => (request.url.endsWith(DEFERRED[1]) ? Promise.reject(new TypeError('404')) : Promise.resolve(void added.push(request))),
        }),
      keys: () => Promise.resolve(cacheNames),
      delete: (name: string) => Promise.resolve(void deleted.push(name)),
    }
    const source = workerSource
      .replace('/* PRECACHE */ []', JSON.stringify(PRECACHE))
      .replace('/* DEFERRED */ []', JSON.stringify(DEFERRED))
      .replace("/* VERSION */ 'dev'", "'v2'")
    new Function('self', 'caches', 'fetch', source)(self, caches, fetch)
    const run = async (type: string, data?: unknown) => {
      let pending: Promise<unknown> = Promise.resolve()
      listeners[type]({ data, waitUntil: (p: Promise<unknown>) => void (pending = p) })
      await pending
    }
    /** the answer of the worker to a navigation to `url` */
    const navigate = (url: string) =>
      new Promise((resolve) => listeners.fetch({ request: { url, method: 'GET', mode: 'navigate' }, respondWith: (p: Promise<unknown>) => resolve(p) }))
    return { self, added, deleted, run, listeners, navigate }
  }

  it('caches the deferred files missing from its cache when the page asks, a failed one not stopping the others', async () => {
    const { added, run } = load()
    await run('message', { type: 'CACHE_DEFERRED' })
    expect(added.map((request) => request.url)).toEqual(['https://example.org/openflyover/assets/en-BWYKVeN-.js'])
  })

  it('asks the network for the page first, revalidating the HTTP cache, so a reload shows a new release', async () => {
    const fresh = { ok: true, redirected: false, body: 'new page' }
    const fetch = vi.fn(() => Promise.resolve(fresh))
    const { navigate } = load([], fetch)
    expect(await navigate('https://example.org/openflyover/')).toBe(fresh)
    expect(fetch).toHaveBeenCalledWith('https://example.org/openflyover/', { cache: 'no-cache', credentials: 'same-origin' })
  })

  it('opens the precached page offline, after a redirect or an error, and when the network is slow', async () => {
    expect(await load().navigate('https://example.org/openflyover/')).toBe('cached page')
    for (const answer of [
      { ok: true, redirected: true },
      { ok: false, redirected: false },
    ]) {
      expect(await load([], () => Promise.resolve(answer)).navigate('https://example.org/openflyover/index.html')).toBe('cached page')
    }
    vi.useFakeTimers()
    try {
      const answer = load([], () => new Promise(() => undefined)).navigate('https://example.org/openflyover/')
      await vi.advanceTimersByTimeAsync(3000)
      expect(await answer).toBe('cached page')
    } finally {
      vi.useRealTimers()
    }
  })

  it('refuses a share posted from another site, and keeps the shares of the system', async () => {
    const post = (site: string | null) => {
      const { listeners, deleted } = load()
      const request = {
        url: 'https://example.org/openflyover/share-target',
        method: 'POST',
        headers: new Headers(site ? { 'Sec-Fetch-Site': site } : {}),
        formData: vi.fn(() => Promise.resolve(new FormData())),
      }
      const answer = new Promise<Response>((resolve) => listeners.fetch({ request, respondWith: (p: Promise<Response>) => resolve(p) }))
      return { answer, request, deleted }
    }
    const foreign = post('cross-site')
    expect((await foreign.answer).headers.get('Location')).toBe('https://example.org/openflyover/')
    expect(foreign.request.formData).not.toHaveBeenCalled()
    expect(foreign.deleted).toEqual([])
    for (const site of ['none', 'same-origin', null]) {
      const own = post(site)
      expect((await own.answer).headers.get('Location')).toBe('https://example.org/openflyover/?partage')
      expect(own.request.formData).toHaveBeenCalled()
    }
  })

  it('tells the page whether it precaches a file (the page then knows it runs this build)', async () => {
    const { listeners } = load()
    const answers: unknown[] = []
    const port = { postMessage: (v: unknown) => answers.push(v) }
    listeners.message({ data: { type: 'HAS_FILE', path: 'assets/index-DJmkmaKt.js' }, ports: [port] })
    listeners.message({ data: { type: 'HAS_FILE', path: 'assets/index-OLDHASH0.js' }, ports: [port] })
    expect(answers).toEqual([true, false])
  })

  it('precaches every file, a fingerprinted one from the HTTP cache, the others always from the network', async () => {
    const { added, run } = load()
    await run('install')
    const mode = Object.fromEntries(added.map((r) => [r.url.replace('https://example.org/openflyover/', ''), r.cache]))
    expect(Object.keys(mode)).toEqual(['', ...PRECACHE.slice(1)])
    expect(mode['assets/index-DJmkmaKt.js']).toBe('default')
    expect(mode['assets/events-e51d7528.esm-GVOHBRHr.js']).toBe('default')
    expect(mode['assets/ExportPanel-BWYKVeN-.js']).toBe('default')
    expect(mode['assets/index-jTAbkCA5.css']).toBe('default')
    for (const name of ['', 'favicon.svg', 'fonts/fraunces-variable-latin.woff2', 'manifest.webmanifest']) expect(mode[name]).toBe('reload')
  })

  it('an update still arrives the same way: the page accepts, the worker takes over and drops the older shell caches only', async () => {
    const { self, deleted, run } = load([
      'openflyover-shell-v1',
      'openflyover-shell-v2',
      'openflyover-sky-s1',
      'openflyover-sky-s0',
      'openflyover-tiles-v1:x',
      'openflyover-projects-v1',
    ])
    await run('message', { type: 'OTHER' })
    expect(self.skipWaiting).not.toHaveBeenCalled()
    await run('message', { type: 'SKIP_WAITING' })
    expect(self.skipWaiting).toHaveBeenCalledTimes(1)
    await run('activate')
    expect(deleted).toEqual(['openflyover-shell-v1', 'openflyover-sky-s1', 'openflyover-sky-s0'])
    expect(self.clients.claim).toHaveBeenCalledTimes(1)
  })
})
