#!/usr/bin/env node
/**
 * Generates THIRD_PARTY_NOTICES.md: licences of everything OpenFlyover redistributes.
 *
 * - npm: production packages of package-lock.json (`dev: true` entries skipped), with the LICENSE / COPYING / NOTICE
 *   files read from node_modules (run `npm ci` first). Identical texts are printed once.
 * - Rust: every registry crate of src-tauri/Cargo.lock, licence from the crates.io API (1 request per second, as
 *   crates.io asks), standard texts from the SPDX list. Results are cached in scripts/notices-cache.local (git-ignored),
 *   so a rerun is instant; a fresh checkout reads the licences of THIRD_PARTY_NOTICES.md first and only asks crates.io
 *   for the crates not in it.
 * - Bundled assets that are not npm packages (fonts, Lucide icons, geoid grid...) are described in ASSETS below.
 * - Licences that are not permissive (see PERMISSIVE) are reported on stderr and in the "Licence review" section.
 *
 * Usage: npm run notices
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CACHE = join(ROOT, 'scripts/notices-cache.local')
const USER_AGENT = 'openflyover-notices (https://github.com/OpenFlyOver/openflyover)'

// SPDX identifiers that can be redistributed in an MIT application with these notices (MPL-2.0 is file-level copyleft).
const PERMISSIVE = new Set(
  (
    'MIT MIT-0 Apache-2.0 BSD-2-Clause BSD-3-Clause ISC Zlib Unicode-3.0 Unicode-DFS-2016 0BSD CC0-1.0 Unlicense ' +
    'BSL-1.0 MPL-2.0 NCSA BlueOak-1.0.0 CDLA-Permissive-2.0 OFL-1.1 LLVM-exception'
  ).split(' '),
)

const LUCIDE_ISC = `ISC License

Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT).
All other copyright (c) for Lucide are held by Lucide Contributors 2022.

Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby
granted, provided that the above copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN
AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.`

const sh = (s) => s.replace(/\r\n/g, '\n').trim()
const readText = (p) => sh(readFileSync(join(ROOT, p), 'utf8'))

/** Bundled assets that are not npm packages or crates. `text` is printed under the asset. */
const ASSETS = [
  {
    name: 'Fraunces (variable font, public/fonts)',
    licence: 'OFL-1.1',
    note: 'https://github.com/undercasetype/Fraunces, copied without modification.',
    text: () => readText('public/fonts/OFL-Fraunces.txt'),
  },
  {
    name: 'Barlow Semi Condensed (fonts, public/fonts)',
    licence: 'OFL-1.1',
    note:
      'https://github.com/jpt/barlow, through Fontsource 5.3.0 (`@fontsource/barlow-semi-condensed`), weights 600 and 700, ' +
      '`latin` and `latin-ext`, copied without modification. Full text: `public/fonts/OFL-Barlow.txt`.',
    text: () => readText('public/fonts/OFL-Barlow.txt'),
  },
  {
    name: 'Manrope (fonts, public/fonts)',
    licence: 'OFL-1.1',
    note:
      'https://github.com/sharanda/manrope, through Fontsource 5.2.8 (`@fontsource/manrope`), weights 600 and 700, ' +
      '`latin` and `latin-ext`, copied without modification. Full text: `public/fonts/OFL-Manrope.txt`.',
    text: () => readText('public/fonts/OFL-Manrope.txt'),
  },
  {
    name: 'IBM Plex Sans and IBM Plex Sans Condensed (fonts, public/fonts)',
    licence: 'OFL-1.1',
    note: 'https://github.com/IBM/plex, copied without modification.',
    text: () => readText('public/fonts/OFL-IBM-Plex.txt'),
  },
  {
    name: 'Lucide icons (SVG paths copied in src/ui/icons.tsx)',
    licence: 'ISC (portions MIT, from Feather)',
    note: 'https://lucide.dev. Feather portions: MIT, Copyright (c) 2013-2023 Cole Bemis (standard MIT text below).',
    text: () => LUCIDE_ISC,
  },
  {
    name: 'Sky, cloud and star data served at /atmosphere/ and /clouds/',
    licence: 'MIT',
    note:
      'Files of @takram/three-atmosphere (precomputed atmosphere textures, stars.bin) and @takram/three-clouds ' +
      '(local weather, shape and turbulence textures), covered by the licence of those packages below. ' +
      'The star positions come from the Yale Bright Star Catalog, whose licence is not stated.',
  },
  {
    name: 'EGM96 geoid grid (src/geo/egm96Grid.ts)',
    licence: 'Public domain',
    note: 'Derived by scripts/gen-geoid.mjs from the NGA EGM96 15-minute grid redistributed by PROJ-data (cdn.proj.org).',
  },
  {
    name: 'Sample track (public/samples)',
    licence: 'MIT',
    note: 'Synthetic, generated by scripts/gen-sample-gpx.mjs.',
  },
  // glTF models of the figurine markers (public/models): the list the app and the film credit, src/scene/modelCredits.json
  ...JSON.parse(readFileSync(join(ROOT, 'src/scene/modelCredits.json'), 'utf8')).map((m) => ({
    name: `3D model « ${m.title} » (public/${m.file})`,
    licence: m.license,
    note: `By ${m.author}, ${m.sourceUrl}, licence ${m.licenseUrl}. Modified: ${m.modifications}.`,
  })),
]

// ---------- helpers ----------

mkdirSync(join(CACHE, 'spdx'), { recursive: true })
let lastRequest = 0
async function get(url, tries = 3) {
  for (let i = 1; ; i++) {
    const wait = lastRequest + 1100 - Date.now()
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    lastRequest = Date.now()
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } })
    if (res.ok) return res
    if (res.status === 404 || i >= tries) throw new Error(`${url}: HTTP ${res.status}`)
    await new Promise((r) => setTimeout(r, 10_000 * i))
  }
}

const cratesFile = join(CACHE, 'crates.json')
const crateCache = existsSync(cratesFile) ? JSON.parse(readFileSync(cratesFile, 'utf8')) : {}
// a crate version's licence never changes: those of the notices already committed seed the cache, so only the crates new
// since the last release are asked of crates.io (a fresh checkout or CI otherwise waits a second for each of ~500 crates)
const committedNotices = join(ROOT, 'THIRD_PARTY_NOTICES.md')
if (existsSync(committedNotices)) {
  const rust = readFileSync(committedNotices, 'utf8').split('\n## Rust crates')[1] ?? ''
  for (const [, name, version, licence] of rust.matchAll(/^- (\S+) (\S+): (.+)$/gm)) crateCache[`${name}@${version}`] ??= licence === 'unknown' ? null : licence
}

async function crateLicence(name, version) {
  const key = `${name}@${version}`
  if (!(key in crateCache)) {
    const json = await (await get(`https://crates.io/api/v1/crates/${name}/${version}`)).json()
    crateCache[key] = json.version?.license ?? null
    writeFileSync(cratesFile, JSON.stringify(crateCache, null, 1))
    process.stderr.write(`\r${Object.keys(crateCache).length} crates`)
  }
  return crateCache[key]
}

async function spdxText(id) {
  const file = join(CACHE, 'spdx', `${id}.txt`)
  if (!existsSync(file)) {
    const url = `https://raw.githubusercontent.com/spdx/license-list-data/main/text/${id}.txt`
    writeFileSync(file, await (await get(url)).text())
  }
  return sh(readFileSync(file, 'utf8'))
}

/** Parses an SPDX expression: returns { ids, ok } where ok = redistributable under MIT with these notices. */
function analyse(expr) {
  const ids = new Set()
  if (!expr) return { ids, ok: false }
  const tokens = expr.replace(/\//g, ' OR ').match(/\(|\)|[^\s()]+/g)
  let i = 0
  const orExpr = () => {
    let ok = andExpr()
    while (tokens[i] === 'OR') {
      i++
      ok = andExpr() || ok
    }
    return ok
  }
  const andExpr = () => {
    let ok = atom()
    while (tokens[i] === 'AND') {
      i++
      ok = atom() && ok
    }
    return ok
  }
  const atom = () => {
    if (tokens[i] === '(') {
      i++
      const ok = orExpr()
      i++
      return ok
    }
    const id = tokens[i++].replace(/\+$/, '')
    ids.add(id)
    const ok = PERMISSIVE.has(id)
    if (tokens[i] === 'WITH') {
      ids.add(tokens[++i])
      i++
    }
    return ok
  }
  return { ids, ok: orExpr() }
}

// ---------- npm ----------

const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8'))
const LICENCE_FILE = /^(licen[cs]e|copying|notice)/i
const npm = []
for (const [path, meta] of Object.entries(lock.packages)) {
  if (!path || meta.dev) continue
  const dir = join(ROOT, path)
  if (!existsSync(dir)) throw new Error(`${path} is not installed: run npm ci`)
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const files = readdirSync(dir)
    .filter((f) => LICENCE_FILE.test(f))
    .sort()
  const text = files.map((f) => (files.length > 1 ? `--- ${f} ---\n` : '') + sh(readFileSync(join(dir, f), 'utf8'))).join('\n\n')
  const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url
  npm.push({
    name: path.replace(/^node_modules\//, ''),
    version: pkg.version,
    licence: pkg.license ?? meta.license ?? (/^MIT License/i.test(text) ? 'MIT' : text ? 'see text' : null),
    text,
    author: typeof pkg.author === 'string' ? pkg.author : (pkg.author?.name ?? ''),
    repo: (repo ?? '').replace(/^git\+/, '').replace(/\.git$/, ''),
  })
}
npm.sort((a, b) => a.name.localeCompare(b.name))

// ---------- Rust ----------

const lockfile = readFileSync(join(ROOT, 'src-tauri/Cargo.lock'), 'utf8').replace(/\r\n/g, '\n')
const cargo = [...lockfile.matchAll(/\[\[package\]\]\nname = "([^"]+)"\nversion = "([^"]+)"\n(source = "registry[^\n]*)?/g)]
  .filter((m) => m[3])
  .map((m) => ({ name: m[1], version: m[2] }))
for (const c of cargo) c.licence = await crateLicence(c.name, c.version)
process.stderr.write('\n')

// ---------- licence review and standard texts ----------

const flagged = []
const alternatives = []
const standardIds = new Set(['MIT'])
for (const p of npm) {
  const { ids, ok } = analyse(p.licence === 'see text' ? null : p.licence)
  if (!ok) flagged.push(`npm ${p.name}@${p.version}: ${p.licence ?? 'no licence declared'}`)
  if (!p.text) ids.forEach((id) => PERMISSIVE.has(id) && standardIds.add(id))
}
for (const c of cargo) {
  const { ids, ok } = analyse(c.licence)
  if (!ok) flagged.push(`crate ${c.name} ${c.version}: ${c.licence ?? 'no licence declared on crates.io'}`)
  if (ok && [...ids].some((id) => !PERMISSIVE.has(id))) alternatives.push(`${c.name} ${c.version} (${c.licence})`)
  ids.forEach((id) => PERMISSIVE.has(id) && standardIds.add(id))
}
const mplNpm = npm.filter((p) => /MPL/.test(p.licence)).map((p) => p.name)
const mplCrates = cargo.filter((c) => /MPL/.test(c.licence ?? '')).map((c) => `${c.name} ${c.version} (${c.licence})`)

// ---------- output ----------

const out = []
out.push(`# Third-party notices

OpenFlyover itself is under the MIT license (see [LICENSE](LICENSE)). It redistributes the components below, each under
its own license. This file is generated by \`npm run notices\` (\`scripts/third-party-notices.mjs\`): do not edit it by hand.

Map tiles, terrain, weather and landmarks are downloaded at run time from open services and are not redistributed;
their attributions and licenses are in [docs/sources.md](docs/sources.md). The video encoder of the Linux desktop
application is the system's ffmpeg, which is not bundled.

## Licence review
`)
out.push(
  flagged.length
    ? `Components whose license is not on the permissive list of the generator (to review by hand):\n\n${flagged.map((f) => `- ${f}`).join('\n')}`
    : 'No GPL, LGPL, AGPL, SSPL, unknown or missing license is required by the components below.',
)
if (alternatives.length)
  out.push(`
Offered under a copyleft alternative too; the permissive option applies: ${alternatives.join(', ')}.`)
out.push(
  `\nFile-level copyleft (MPL-2.0): usable as is, the source of a modified file must be published. ` +
    (mplNpm.length ? `npm: ${mplNpm.join(', ')}. ` : '') +
    (mplCrates.length ? `Rust: ${mplCrates.join(', ')}.` : ''),
)

out.push('\n## Bundled assets\n')
for (const a of ASSETS) {
  out.push(`### ${a.name}\n\nLicense: ${a.licence}. ${a.note}\n`)
  if (a.text) out.push('```text\n' + a.text() + '\n```\n')
}

out.push(
  `## npm packages (${npm.length})\n\nProduction dependencies of \`package.json\` and their transitive dependencies (some are only partly or not at all in a given build).\n`,
)
const groups = new Map()
for (const p of npm) {
  const noText = !p.text
  const hint = noText
    ? ` (no license file in the package; standard text below${p.author ? `; author ${p.author.replace(/ <.*>/, '')}` : ''}${p.repo ? `; ${p.repo}` : ''})`
    : ''
  out.push(`- ${p.name} ${p.version}: ${p.licence ?? 'unknown'}${hint}`)
  if (!noText) groups.set(p.text, [...(groups.get(p.text) ?? []), `${p.name} ${p.version}`])
}
out.push('\n### License texts of the npm packages\n')
for (const [text, users] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
  out.push(`#### ${users.join(', ')}\n\n` + '```text\n' + text + '\n```\n')
}

out.push(
  `## Rust crates (${cargo.length})\n\nEvery registry crate of \`src-tauri/Cargo.lock\`, including those used only on one operating system or at build time. License as declared on crates.io; the copyright notice of each crate is in its source, <https://crates.io/crates/NAME/VERSION>.\n`,
)
for (const c of cargo) out.push(`- ${c.name} ${c.version}: ${c.licence ?? 'unknown'}`)

out.push(
  '\n## Standard license texts\n\nReferenced above by their SPDX identifier (texts from <https://spdx.org/licenses/>; the copyright holders are those named by each component).\n',
)
for (const id of [...standardIds].sort()) {
  try {
    out.push(`### ${id}\n\n` + '```text\n' + (await spdxText(id)) + '\n```\n')
  } catch (e) {
    console.error(`no standard text for ${id}: ${e.message}`)
  }
}

writeFileSync(join(ROOT, 'THIRD_PARTY_NOTICES.md'), out.join('\n') + '\n')
console.error(`${npm.length} npm packages, ${cargo.length} crates, ${standardIds.size} standard texts`)
if (flagged.length) console.error(`TO REVIEW:\n${flagged.join('\n')}`)
