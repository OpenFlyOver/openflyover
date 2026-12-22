/**
 * Nominatim, the geocoder of OpenStreetMap: the area around a point or the outline of an OSM element in one light
 * request, the outline already simplified by the server (Overpass needs a slow `is_in`, then megabytes of boundary).
 *
 * Usage policy of the public server (docs/sources.md): one request per second at most, no repeated request. Hence a
 * caller sends its requests one after the other, and every answer is kept 30 days in the cache shared with Overpass.
 * A request that gets no answer in `NOMINATIM_TIMEOUT_MS` fails: the caller turns to another source (`region.ts`).
 */
import { defaultOverpassDeps, hashQuery, readCache, writeCache, type OverpassDeps } from './overpass'

export const NOMINATIM_URL = 'https://nominatim.openstreetmap.org'
/** Longest wait for an answer (milliseconds): the server answers in about a second, or is down. */
export const NOMINATIM_TIMEOUT_MS = 8_000

/**
 * Result of the GET request `path` (« reverse », « lookup », « search ») with `params`, parsed by `parse` (a
 * JSON-serialisable list), from the cache or the server (`cachedGet`).
 */
export function cachedNominatimQuery<T>(
  path: string,
  params: Record<string, string>,
  parse: (json: unknown) => T[],
  signal?: AbortSignal,
  deps?: OverpassDeps,
): Promise<T[]> {
  return cachedGet(`${NOMINATIM_URL}/${path}?${new URLSearchParams({ format: 'jsonv2', ...params })}`, parse, signal, deps)
}

/** The JSON of `url` parsed by `parse`, from the cache shared with Overpass or the server. A failed or aborted request is not cached. */
export async function cachedGet<T>(url: string, parse: (json: unknown) => T[], signal?: AbortSignal, deps: OverpassDeps = defaultOverpassDeps()): Promise<T[]> {
  const key = hashQuery(url)
  const stored = readCache<T>(deps.storage, key, deps.now())
  if (stored) return stored

  const timeout = new AbortController()
  const timer = setTimeout(() => timeout.abort(), NOMINATIM_TIMEOUT_MS)
  const onAbort = () => timeout.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    if (signal?.aborted) timeout.abort()
    const response = await deps.fetch(url, { signal: timeout.signal })
    if (!response.ok) throw new Error(`${new URL(url).host}: HTTP ${response.status}`)
    const result = parse(await response.json())
    writeCache(deps.storage, key, result, deps.now())
    return result
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}
