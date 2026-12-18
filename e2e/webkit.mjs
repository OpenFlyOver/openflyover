/**
 * A short smoke test in WebKit, the engine of Safari, at the size of an iPhone: `e2e/run.mjs` only runs Chromium, and
 * the faults seen on iOS (a black terrain, a page that zooms on a field, a toast off the screen) never show there.
 * WebKit on a computer is not Safari on a phone: this catches what the engine refuses, not what the device does. The
 * phone checks of the handbook (« Manual checks ») stay.
 *
 *   npx playwright install webkit   (once)
 *   npm run e2e:webkit
 *
 * Starts its own Vite server, like `run.mjs`. Fails on a page error, and on each check below.
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { devices, webkit } from 'playwright'
import { createServer } from 'vite'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const OUT = mkdtempSync(join(tmpdir(), 'openflyover-webkit-'))
const STEP_MS = 60_000

const log = (text) => console.log(`[webkit] ${text}`)

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

/** Share of the pixels of a PNG screenshot region that are neither black nor the flat grey of a tile not loaded. */
async function litShare(page, selector) {
  return page.evaluate(async (sel) => {
    const source = document.querySelector(`${sel} canvas`)
    if (!source) return -1
    // the WebGL buffer is not kept between frames: draw the canvas into a 2D one inside a frame callback
    const bitmap = await new Promise((resolve) => requestAnimationFrame(() => resolve(createImageBitmap(source))))
    const canvas = document.createElement('canvas')
    canvas.width = 64
    canvas.height = 64
    const ctx = canvas.getContext('2d')
    ctx.drawImage(bitmap, 0, 0, 64, 64)
    const { data } = ctx.getImageData(0, 0, 64, 64)
    let lit = 0
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]]
      const dark = r + g + b < 45
      const flat = Math.abs(r - g) < 4 && Math.abs(g - b) < 4
      if (!dark && !flat) lit++
    }
    return lit / (data.length / 4)
  }, selector)
}

async function main() {
  const server = await createServer({
    root: ROOT,
    logLevel: 'warn',
    cacheDir: join(ROOT, 'node_modules/.vite-e2e-webkit'),
    server: { host: '127.0.0.1', port: 5290, strictPort: false, hmr: false, watch: null },
  })
  await server.listen()
  const url = server.resolvedUrls.local[0]
  const browser = await webkit.launch()
  const errors = []
  try {
    const context = await browser.newContext({ ...devices['iPhone 14'], locale: 'fr-FR' })
    const page = await context.newPage()
    page.setDefaultTimeout(STEP_MS)
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.goto(url, { waitUntil: 'domcontentloaded' })
    log(`${url} · WebKit ${browser.version()}`)

    await page.getByRole('button', { name: "Essayer avec l'exemple" }).tap()
    const preview = '[role="region"][aria-label="Vue 3D"]'
    await page.waitForSelector(`${preview} canvas`, { state: 'attached' })
    // the question of the activity covers the screen of a phone: the film is judged without it
    await page.getByRole('button', { name: 'Passer', exact: true }).tap()
    await page.getByRole('dialog').waitFor({ state: 'detached' })

    // the terrain shows its photos: not black, not the grey of tiles that never came
    let share = 0
    const deadline = Date.now() + STEP_MS
    while (Date.now() < deadline && share < 0.3) {
      await page.waitForTimeout(1000)
      share = await litShare(page, preview)
    }
    await page.screenshot({ path: join(OUT, 'terrain.png') })
    assert(share >= 0.3, `le terrain reste noir ou gris (${Math.round(share * 100)} % de pixels en couleur)`)
    log(`terrain : ${Math.round(share * 100)} % de pixels en couleur`)

    // a field never makes iOS zoom the page: its text is at least 16 px
    const fontPx = await page.getByRole('textbox', { name: 'Nom du projet' }).evaluate((input) => parseFloat(getComputedStyle(input).fontSize))
    assert(fontPx >= 16, `le nom du projet est en ${fontPx} px : iOS zoome la page sous 16 px`)

    // nothing wider than the screen: the page never scrolls sideways
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert(overflow <= 0, `la page dépasse l’écran de ${overflow} px en largeur`)

    assert(errors.length === 0, `erreurs de page : ${errors.join(' | ')}`)
    log('OK')
  } catch (error) {
    await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(OUT, 'echec.png') }).catch(() => {})
    if (errors.length) log(errors.join(' | '))
    log(`ÉCHEC : ${error.message} (captures : ${OUT})`)
    process.exitCode = 1
  } finally {
    await browser.close()
    await server.close()
  }
}

await main()
