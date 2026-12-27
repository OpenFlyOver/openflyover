/**
 * Import entry point: dispatches a File (GPX, FIT, IGC, KML or KMZ) to the right parser and assigns colours.
 */
import { HARMONIES } from '../core/harmonies'
import type { Track } from '../core/types'
import { parseGpx } from './gpx'
import { t } from '../i18n'

/** Palette for track lines and UI swatches: bright enough to read over orthophotos (balise red first). The lines of the first harmony. */
export const TRACK_COLORS: readonly string[] = HARMONIES[0].lines

/**
 * Largest track file read (bytes), the same as the KML inflated from a KMZ (`MAX_KML_BYTES` of kmz.ts): a track of a
 * day is a few MB, a file far beyond would freeze or crash the page (a phone first) before failing.
 */
export const MAX_TRACK_FILE_BYTES = 64 * 1024 * 1024

export type SupportedExtension = 'gpx' | 'fit' | 'igc' | 'kml' | 'kmz'

/** Lower-cased extension (without the dot) when the format is supported, else undefined. */
export function supportedExtension(fileName: string): SupportedExtension | undefined {
  const match = /\.([a-z0-9]+)$/i.exec(fileName.trim())
  const ext = match?.[1].toLowerCase()
  return ext === 'gpx' || ext === 'fit' || ext === 'igc' || ext === 'kml' || ext === 'kmz' ? ext : undefined
}

/** Give each track the colour palette[(colorIndex + i) % length]. Mutates and returns `tracks`. */
export function assignColors(tracks: Track[], colorIndex = 0, palette = TRACK_COLORS): Track[] {
  const n = palette.length
  const start = ((colorIndex % n) + n) % n
  tracks.forEach((track, i) => {
    track.color = palette[(start + i) % n]
  })
  return tracks
}

/** Parse GPX text. `colorIndex` is the palette index given to the first returned track. */
export function importText(text: string, fileName: string, colorIndex = 0): Track[] {
  return assignColors(parseGpx(text, fileName), colorIndex)
}

/**
 * Text of a GPX, KML or IGC file. Its encoding is the one of its byte order mark (UTF-8, UTF-16), else the one its XML
 * declaration names (`encoding="ISO-8859-1"`, from older tools), else UTF-8, as for a name the browser does not know.
 */
async function readText(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const mark = (...head: number[]) => head.every((byte, i) => bytes[i] === byte)
  const byMark = mark(0xef, 0xbb, 0xbf) ? 'utf-8' : mark(0xff, 0xfe) ? 'utf-16le' : mark(0xfe, 0xff) ? 'utf-16be' : undefined
  const declared = /^\s*<\?xml[^>]*?\sencoding\s*=\s*["']([^"']+)["']/.exec(new TextDecoder('latin1').decode(bytes.subarray(0, 256)))?.[1]
  try {
    return new TextDecoder(byMark ?? declared ?? 'utf-8').decode(bytes)
  } catch {
    return new TextDecoder().decode(bytes)
  }
}

/** A file that is not a track format the app reads: the message of the batch then lists those it reads, once (`importFiles`). */
export class UnsupportedFormatError extends Error {}

/**
 * Parse a dropped / selected file by extension (.gpx, .fit, .igc, .kml, .kmz, case-insensitive).
 * Throws `Error('Format non supporté : …')` for anything else, and refuses a file over `MAX_TRACK_FILE_BYTES` unread.
 */
export async function importFile(file: File, colorIndex = 0): Promise<Track[]> {
  const extension = supportedExtension(file.name)
  if (extension && file.size > MAX_TRACK_FILE_BYTES) {
    const megabytes = (bytes: number) => Math.ceil(bytes / (1024 * 1024))
    throw new Error(t('imports.tooBig', { name: file.name, size: megabytes(file.size), max: megabytes(MAX_TRACK_FILE_BYTES) }))
  }
  switch (extension) {
    case 'gpx':
      return importText(await readText(file), file.name, colorIndex)
    case 'fit': {
      // the FIT decoder is loaded on the first .fit file only
      const { parseFit } = await import('./fit')
      return assignColors(await parseFit(await file.arrayBuffer(), file.name), colorIndex)
    }
    case 'igc': {
      // the flight log of a paraglider, hang glider or glider: loaded on the first .igc file only
      const { parseIgc } = await import('./igc')
      return assignColors(parseIgc(await readText(file), file.name), colorIndex)
    }
    case 'kml': {
      // loaded on the first .kml or .kmz only
      const { parseKml } = await import('./kml')
      return assignColors(parseKml(await readText(file), file.name), colorIndex)
    }
    case 'kmz': {
      const { parseKmz } = await import('./kmz')
      return assignColors(await parseKmz(await file.arrayBuffer(), file.name), colorIndex)
    }
    default: {
      const shown = /\.[^.]+$/.exec(file.name)?.[0] ?? file.name
      throw new UnsupportedFormatError(t('imports.unsupported', { shown }))
    }
  }
}
