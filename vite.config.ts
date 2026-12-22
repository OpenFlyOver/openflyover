/// <reference types="vitest/config" />
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * Takram's precomputed atmosphere textures (EXR, ~9.5 MB), star catalogue and cloud textures (weather, shapes,
 * turbulence, ~2.8 MB) live in the packages: serve them at /atmosphere/ and /clouds/ in dev and copy them into the
 * build, so nothing is downloaded from a third party nor committed here.
 */
const PACKAGE_ASSETS = [
  {
    prefix: 'atmosphere',
    dir: new URL('./node_modules/@takram/three-atmosphere/assets/', import.meta.url),
    keep: (name: string) => name.endsWith('.exr') || name === 'stars.bin',
  },
  {
    prefix: 'clouds',
    dir: new URL('./node_modules/@takram/three-clouds/assets/', import.meta.url),
    keep: (name: string) => name.endsWith('.png') || name.endsWith('.bin'),
  },
]

const ASSET_TYPES: Record<string, string> = { exr: 'image/x-exr', png: 'image/png' }

function atmosphereAssets(): Plugin {
  const names = (dir: URL, keep: (name: string) => boolean) => readdirSync(dir).filter(keep)
  const read = (dir: URL, name: string) => readFileSync(fileURLToPath(new URL(name, dir)))
  return {
    name: 'openflyover-atmosphere-assets',
    configureServer(server) {
      for (const { prefix, dir, keep } of PACKAGE_ASSETS) {
        server.middlewares.use(`/${prefix}`, (req, res, next) => {
          const name = (req.url ?? '').split('?')[0].replace(/^\//, '')
          if (!names(dir, keep).includes(name)) return next()
          res.setHeader('Content-Type', ASSET_TYPES[name.split('.').pop() ?? ''] ?? 'application/octet-stream')
          res.end(read(dir, name))
        })
      }
    },
    generateBundle() {
      for (const { prefix, dir, keep } of PACKAGE_ASSETS) {
        for (const name of names(dir, keep)) {
          this.emitFile({ type: 'asset', fileName: `${prefix}/${name}`, source: read(dir, name) })
        }
      }
    },
  }
}

/**
 * Service worker of the website (`src/platform/serviceWorker.js`), emitted as `sw.js` with its precache list: every
 * build file and public file except the sky and cloud textures (cached on first use) and the Strava callback page.
 * The 3D models and the chunks of `ON_DEMAND_CHUNK` go to a second list, cached after the start.
 * Names are relative to the scope, so the same worker serves under /openflyover/ or at a root. Build only.
 */
function serviceWorker(): Plugin {
  /** Chunks nobody needs to start: the video encoder, the export panel, the desktop app's, the other languages */
  const ON_DEMAND_CHUNK =
    /node_modules\/(mediabunny|@tauri-apps)\/|src\/export\/nativeEncoder|src\/ui\/ExportPanel\.tsx|src\/i18n\/(en|es|it|de)\/|src\/i18n\/resume\/(en|es|it|de)\.ts/
  const publicDir = fileURLToPath(new URL('./public/', import.meta.url))
  const hash = (files: [string, string | Uint8Array][]) => {
    const h = createHash('sha256')
    for (const [name, source] of [...files].sort(([a], [b]) => a.localeCompare(b))) h.update(name).update(source)
    return h.digest('hex').slice(0, 12)
  }
  return {
    name: 'openflyover-service-worker',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const built = Object.values(bundle).map((f): [string, string | Uint8Array] => [f.fileName, f.type === 'chunk' ? f.code : f.source])
      const sky = built.filter(([name]) => /^(atmosphere|clouds)\//.test(name))
      const onDemand = new Set(
        Object.values(bundle)
          .filter((f) => f.type === 'chunk' && f.moduleIds.some((id) => ON_DEMAND_CHUNK.test(id)))
          .map((f) => f.fileName),
      )
      const publicFiles = readdirSync(publicDir, { recursive: true, withFileTypes: true })
        .filter((d) => d.isFile())
        .map((d): [string, Uint8Array] => {
          const path = join(d.parentPath, d.name)
          return [relative(publicDir, path).replaceAll('\\', '/'), readFileSync(path)]
        })
        .filter(([name]) => name !== 'oauth-callback.html')
      const shell = [...built.filter(([name]) => !sky.some(([s]) => s === name)), ...publicFiles]
      const names = shell.map(([name]) => name).filter((name) => name !== 'index.html')
      const isDeferred = (name: string) => onDemand.has(name) || name.startsWith('models/')
      const precache = ['./', ...names.filter((name) => !isDeferred(name))]
      const template = readFileSync(new URL('./src/platform/serviceWorker.js', import.meta.url), 'utf8')
      const source = template
        .replace('/* PRECACHE */ []', JSON.stringify(precache))
        .replace('/* DEFERRED */ []', JSON.stringify(names.filter(isDeferred)))
        .replace("/* VERSION */ 'dev'", JSON.stringify(hash([...shell, ['sw.js', template]])))
        .replace("/* SKY_VERSION */ 'dev'", JSON.stringify(hash(sky)))
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    },
  }
}

/**
 * Content-Security-Policy of the official website, as a `<meta>` of the built page: GitHub Pages sends no header of
 * ours, and without a policy any script that got into the page could read what the app keeps in `localStorage` (the
 * Strava application's secret and tokens). Only with `SITE_CSP=1` (pages.yml): a `<meta>` would block the inline
 * scripts of `npm run dev`, the desktop app has its own policy (Tauri adds to it), and a self-hosted site may use
 * other map servers (docs/deploying.md). The hosts are those of the desktop policy (`src-tauri/tauri.conf.json`, the
 * one list to keep up to date, `'wasm-unsafe-eval'` for the decoder of the 3D models included) without its `ipc:`
 * entries; `script-src` also gets the hash of each inline script of the page.
 */
function siteCsp(): Plugin {
  return {
    name: 'openflyover-site-csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const tauri = JSON.parse(readFileSync(new URL('./src-tauri/tauri.conf.json', import.meta.url), 'utf8')) as {
          app: { security: { csp: Record<string, string> } }
        }
        // every script written in the page itself (no `src`), whatever its case or attributes
        const hashes = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi)]
          .filter(([, attributes]) => !/\bsrc\s*=/i.test(attributes))
          .map(([, , code]) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`)
        const policy = Object.entries(tauri.app.security.csp)
          .map(([directive, sources]) => {
            if (directive === 'script-src') return `${directive} ${sources} ${hashes.join(' ')}`
            if (directive === 'connect-src') return `${directive} ${sources.replace(/ (ipc:|http:\/\/ipc\.localhost)(?= )/g, '')}`
            return `${directive} ${sources}`
          })
          .join('; ')
        return { html, tags: [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head' }] }
      },
    },
  }
}

/**
 * Dev proxy for tile sources that do not send CORS headers.
 * A source whose `urlTemplate` starts with `/tiles/<id>/` is rewritten to the upstream below.
 * Keep this list in sync with src/terrain/sources.ts.
 */
const TILE_PROXIES: Record<string, string> = {
  // Empty on purpose: every catalogue source (Mapterhorn, AWS Terrain Tiles, IGN Géoplateforme,
  // swisstopo, Esri World Imagery, basemap.at, GSI, USGS, OpenTopoMap) sent Access-Control-Allow-Origin for
  // http://127.0.0.1:5173 on 2026-10-05 / 2026-10-07 (see docs/sources.md). If a provider drops CORS, add it here, e.g.
  //   'ign-ortho': 'https://data.geopf.fr',
  // and set that source's urlTemplate to '/tiles/ign-ortho/wmts?...' (the query string is preserved).
}

const proxy = Object.fromEntries(
  Object.entries(TILE_PROXIES).map(([id, target]) => [
    `/tiles/${id}`,
    {
      target,
      changeOrigin: true,
      rewrite: (path: string) => path.replace(new RegExp(`^/tiles/${id}`), ''),
    },
  ]),
)

/** shown by the diagnostic report (src/export/diagnostic.ts) */
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(version) },
  // GitHub Pages serves the site under /openflyover/ (pages.yml); '/' everywhere else, desktop app included
  base: process.env.BASE_PATH ?? '/',
  plugins: [react(), tailwindcss(), atmosphereAssets(), serviceWorker(), ...(process.env.SITE_CSP === '1' ? [siteCsp()] : [])],
  // src-tauri/target (Rust build of the desktop app) is not watched
  server: { port: 5173, proxy, watch: { ignored: ['**/src-tauri/**'] } },
  // the terrain workers are module workers (`type: 'module'`, terrain/tileWorker.ts)
  worker: { format: 'es' },
  build: {
    // the chunks above 500 kB are loaded on demand, one library each (three.js + fiber, Takram, mediabunny)
    chunkSizeWarningLimit: 800,
    rolldownOptions: {
      // React changes less often than the app: its own file stays cached across releases. The heavy features
      // (3D scene, export drawer, FIT decoder, mediabunny) are split by their dynamic import()s, see docs/architecture/overview.md.
      output: { codeSplitting: { groups: [{ name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ }] } },
    },
  },
  test: {
    // files that need the DOM say so on their first line: // @vitest-environment jsdom
    environment: 'node',
    // one isolated worker thread per file: ~6 s faster than forked processes (105 files)
    pool: 'threads',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    // every catalog in memory, so that a test can setLanguage('en') at once (the app fetches them on demand)
    setupFiles: ['src/i18n/testSetup.ts'],
    // the camera replays (several seconds alone) ran past the default 5 s on a loaded CI runner, under coverage
    testTimeout: 30_000,
    // fonts.test.ts reads this stylesheet with ?raw (other CSS stays stubbed out in tests)
    css: { include: [/src\/ui\/fonts\.css/] },
    // `npm run coverage`; CI publishes the summary as the README badge
    coverage: { provider: 'v8', include: ['src/**'], exclude: ['src/**/*.test.*', 'src/**/__fixtures__/**'], reporter: ['text-summary', 'json-summary'] },
  },
})
