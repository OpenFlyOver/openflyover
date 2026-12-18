#!/usr/bin/env node
/**
 * Builds the GitHub wiki from the documentation of the repository, so the wiki never drifts from it: the pages are
 * written into the folder given as argument (default `wiki/`) and pushed by `.github/workflows/wiki.yml` on every
 * push to master. Edit `docs/` and the root Markdown files, never the wiki.
 *
 * Markdown files are copied with their links rewritten; the three HTML documents (user guide, knowledge base,
 * handbook) are turned into Markdown with jsdom (already a dev dependency). Links to another documented file become
 * wiki links, links to any other file of the repository point to GitHub, images to their raw file. Diagrams drawn in
 * SVG are left out of the wiki: the page says where to see them.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, normalize, posix } from 'node:path'
import { JSDOM } from 'jsdom'

const REPO = process.env.GITHUB_REPOSITORY ?? 'OpenFlyOver/openflyover'
const BLOB = `https://github.com/${REPO}/blob/master/`
const RAW = `https://raw.githubusercontent.com/${REPO}/master/`
const SITE = `https://${REPO.split('/')[0].toLowerCase()}.github.io/${REPO.split('/')[1]}/`

/** Source file → wiki page, in the order of the sidebar. */
const PAGES = [
  ['README.md', 'Home', 'Home'],
  ['docs/user-guide.html', 'User-guide', 'User guide'],
  ['docs/installers.md', 'Installers', 'Desktop installers'],
  ['docs/self-hosting.md', 'Self-hosting', 'Self-hosting'],
  ['docs/deploying.md', 'Deploying', 'Deploying'],
  ['docs/sources.md', 'Data-sources', 'Data sources and licences'],
  ['docs/project-format.md', 'Project-format', 'Project file format'],
  ['docs/how-it-works.html', 'How-it-works', 'How it works'],
  ['docs/handbook/index.html', 'Handbook', 'Developer handbook'],
  ['ARCHITECTURE.md', 'Architecture', 'Architecture'],
  ['docs/architecture/overview.md', 'Architecture-overview', 'Architecture: overview'],
  ['docs/architecture/terrain.md', 'Architecture-terrain', 'Architecture: terrain'],
  ['docs/architecture/interface.md', 'Architecture-interface', 'Architecture: interface'],
  ['docs/architecture/flyover-camera.md', 'Architecture-flyover-camera', 'Architecture: flyover camera'],
  ['docs/architecture/atmosphere.md', 'Architecture-atmosphere', 'Architecture: atmosphere and scene layers'],
  ['docs/architecture/track.md', 'Architecture-track', 'Architecture: track'],
  ['docs/architecture/film.md', 'Architecture-film', 'Architecture: film'],
  ['docs/architecture/export.md', 'Architecture-export', 'Architecture: export'],
  ['docs/architecture/data.md', 'Architecture-data', 'Architecture: data'],
  ['docs/architecture/desktop-mobile.md', 'Architecture-desktop-mobile', 'Architecture: desktop and mobile'],
  ['docs/benchmark.md', 'Benchmark', 'Benchmark'],
  ['CONTRIBUTING.md', 'Contributing', 'Contributing'],
  ['VISION.md', 'Vision', 'Vision'],
  ['SECURITY.md', 'Security', 'Security'],
  ['CHANGELOG.md', 'Changelog', 'Changelog'],
]
const PAGE_OF = new Map(PAGES.map(([file, page]) => [file, page]))

/** A link found in `from`, as the wiki should write it. */
function link(href, from, image = false) {
  if (!href || /^(https?:|mailto:|data:|#)/.test(href)) return href
  const [path, anchor] = href.split('#')
  const file = normalize(join(dirname(from), decodeURI(path)))
    .split('\\')
    .join('/')
    .replace(/\/$/, '')
  const hash = anchor ? `#${anchor}` : ''
  if (!image && PAGE_OF.has(file)) return PAGE_OF.get(file) + hash
  if (!image && (file === '.' || file === '')) return `https://github.com/${REPO}`
  if (!image && /^docs\/user-guide\.\w\w\.html$/.test(file)) return SITE + file
  return (image ? RAW : BLOB) + posix.normalize(file) + hash
}

/** Markdown: rewrites `[text](href)`, `![alt](src)` and the `href`/`src` of inline HTML, outside code. */
function markdown(text, from) {
  return text
    .split(/(```[\s\S]*?```|`[^`\n]*`)/)
    .map((part, i) => (i % 2 ? part : links(part, from)))
    .join('')
}

function links(text, from) {
  return text
    .replace(/(!?)\[([^\]]*)\]\(([^)\s]+)([^)]*)\)/g, (_, bang, label, href, rest) => `${bang}[${label}](${link(href, from, !!bang)}${rest})`)
    .replace(/\b(href|src)="([^"]+)"/g, (_, attr, value) => `${attr}="${link(value, from, attr === 'src')}"`)
}

const SKIP = new Set(['SCRIPT', 'STYLE', 'NAV', 'BUTTON', 'NOSCRIPT', 'TEMPLATE', 'INPUT', 'SELECT'])
const BLOCK = new Set([
  'P',
  'DIV',
  'SECTION',
  'ARTICLE',
  'MAIN',
  'HEADER',
  'FOOTER',
  'ASIDE',
  'UL',
  'OL',
  'LI',
  'TABLE',
  'PRE',
  'BLOCKQUOTE',
  'FIGURE',
  'FIGCAPTION',
  'DETAILS',
  'SUMMARY',
  'DL',
  'DT',
  'DD',
  'HR',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'SVG',
])

/** Converts one HTML document to Markdown. */
function html(source, from) {
  const { document, Node } = new JSDOM(source).window
  const isBlock = (n) => n.nodeType === Node.ELEMENT_NODE && (BLOCK.has(n.tagName.toUpperCase()) || SKIP.has(n.tagName.toUpperCase()))
  let diagrams = 0

  const inline = (node) => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent.replace(/\s+/g, ' ').replace(/([*_`[\]<>])/g, '\\$1')
    if (node.nodeType !== Node.ELEMENT_NODE || SKIP.has(node.tagName) || node.classList.contains('num')) return ''
    const inner = () => [...node.childNodes].map(inline).join('')
    switch (node.tagName) {
      case 'STRONG':
      case 'B': {
        const s = inner().trim()
        return s ? `**${s}**` : ''
      }
      case 'EM':
      case 'I': {
        const s = inner().trim()
        return s ? `*${s}*` : ''
      }
      case 'CODE': {
        const s = node.textContent.replace(/\s+/g, ' ')
        return s.includes('`') ? `\`\` ${s} \`\`` : `\`${s}\``
      }
      case 'KBD':
        return `<kbd>${node.textContent}</kbd>`
      case 'BR':
        return '<br>'
      case 'IMG':
        return `![${node.getAttribute('alt') ?? ''}](${link(node.getAttribute('src'), from, true)})`
      case 'A': {
        const text = inner().trim()
        const href = node.getAttribute('href')
        return href ? `[${text || href}](${link(href, from)})` : text
      }
      default:
        return inner()
    }
  }

  /** The inline run of a node's children, then its block children, in order. */
  const flow = (node) => {
    const out = []
    let run = ''
    const flush = () => {
      if (run.trim()) out.push(run.trim())
      run = ''
    }
    for (const child of node.childNodes) {
      if (isBlock(child)) {
        flush()
        const b = block(child)
        if (b) out.push(b)
      } else run += inline(child)
    }
    flush()
    return out.join('\n\n')
  }

  const anchor = (node) => (node.id ? `<a id="${node.id}"></a>\n` : '')

  const list = (node, ordered) =>
    [...node.children]
      .filter((li) => li.tagName === 'LI')
      .map((li, i) => {
        const marker = ordered ? `${i + 1}. ` : '- '
        const body = flow(li)
          .split('\n')
          .map((line, j) => (j === 0 || !line ? line : ' '.repeat(marker.length) + line))
          .join('\n')
        return marker + body
      })
      .join('\n')

  const block = (node) => {
    const tag = node.tagName
    if (SKIP.has(tag)) return ''
    if (tag === 'svg' || tag === 'SVG') {
      diagrams++
      return ''
    }
    if (/^H[1-6]$/.test(tag)) return `${anchor(node)}${'#'.repeat(Number(tag[1]))} ${[...node.childNodes].map(inline).join('').trim()}`
    switch (tag) {
      case 'P':
        return [...node.childNodes].map(inline).join('').trim()
      case 'UL':
        return list(node, false)
      case 'OL':
        return list(node, true)
      case 'PRE':
        return '```\n' + node.textContent.replace(/\n$/, '') + '\n```'
      case 'HR':
        return '---'
      case 'BLOCKQUOTE':
        return flow(node)
          .split('\n')
          .map((l) => `> ${l}`)
          .join('\n')
      case 'FIGCAPTION':
        return `*${flow(node)}*`
      case 'SUMMARY':
        return ''
      case 'DETAILS': {
        const summary = node.querySelector(':scope > summary')
        return `<details><summary>${summary ? summary.textContent.trim() : 'Details'}</summary>\n\n${flow(node)}\n\n</details>`
      }
      case 'DL':
        return [...node.children]
          .map((c) => (c.tagName === 'DT' ? `**${flow(c)}**` : flow(c)))
          .filter(Boolean)
          .join('\n\n')
      case 'TABLE': {
        for (const el of node.querySelectorAll('[href]')) el.setAttribute('href', link(el.getAttribute('href'), from))
        for (const el of node.querySelectorAll('[src]')) el.setAttribute('src', link(el.getAttribute('src'), from, true))
        for (const el of node.querySelectorAll('*'))
          for (const a of [...el.attributes]) if (!['href', 'src', 'alt', 'colspan', 'rowspan'].includes(a.name)) el.removeAttribute(a.name)
        return node.outerHTML.replace(/>\s+</g, '><')
      }
      default:
        return anchor(node) + flow(node)
    }
  }

  const root = document.querySelector('main') ?? document.body
  const title = document.querySelector('h1')
  let out = flow(root)
  if (title && !root.contains(title)) out = `# ${title.textContent.trim()}\n\n${out}`
  if (diagrams)
    out += `\n\n---\n\n*This page has ${diagrams} diagram${diagrams > 1 ? 's' : ''} left out of the wiki: see them in [the original page](${BLOB}${from}).*`
  return out.replace(/\n{3,}/g, '\n\n')
}

const out = process.argv[2] ?? 'wiki'
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
for (const [file, page] of PAGES) {
  const source = readFileSync(file, 'utf8')
  const body = file.endsWith('.html') ? html(source, file) : markdown(source, file)
  writeFileSync(join(out, `${page}.md`), body.trim() + '\n')
}
writeFileSync(
  join(out, '_Sidebar.md'),
  `**OpenFlyover**\n\n${PAGES.map(([, page, title]) => `- [${title}](${page})`).join('\n')}\n\n[Try it in the browser](${SITE})\n`,
)
writeFileSync(
  join(out, '_Footer.md'),
  `This wiki is generated from the documentation of [the repository](https://github.com/${REPO}) on every push: edit the files there, not the wiki.\n`,
)
console.log(`${PAGES.length} pages written to ${out}/`)
