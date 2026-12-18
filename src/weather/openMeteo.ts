/**
 * Weather of an outing from Open-Meteo (https://open-meteo.com, no key, CC BY 4.0, free tier non commercial; see
 * docs/sources.md): the archive for a past outing, the forecast for one still to come (up to 16 days ahead). A few
 * places are sampled along the track, the hourly values of its days fetched in one request and cached per place and UTC
 * day: archive days in memory and in the platform storage, forecast days in memory for at most 3 hours.
 *
 * No DOM beyond `fetch` and an optional `Storage`; no React, no Three.
 */
import { samplePath, type TrackPath } from '../flyover/path'
import { getPlatform } from '../platform'
import { WEATHER_VARIABLES, type WeatherSeries, type WeatherStation, type WeatherVariable } from './series'
import { t } from '../i18n'

export const OPEN_METEO_ARCHIVE_URL = 'https://archive-api.open-meteo.com/v1/archive'
export const OPEN_METEO_FORECAST_URL = 'https://api.open-meteo.com/v1/forecast'
export function openMeteoAttribution(): string {
  return t('weather.attribution')
}

/** Open-Meteo hourly variable of each series variable, the same in the archive and the forecast. */
const API_VARIABLES: Record<WeatherVariable, string> = {
  temperature: 'temperature_2m',
  apparentTemperature: 'apparent_temperature',
  precipitation: 'precipitation',
  rain: 'rain',
  snowfall: 'snowfall',
  snowDepth: 'snow_depth',
  cloudCover: 'cloud_cover',
  cloudCoverLow: 'cloud_cover_low',
  cloudCoverMid: 'cloud_cover_mid',
  cloudCoverHigh: 'cloud_cover_high',
  windSpeed: 'wind_speed_10m',
  windDirection: 'wind_direction_10m',
  windGusts: 'wind_gusts_10m',
  weatherCode: 'weather_code',
}

/** First day of the archive (ERA5); the last one is today (recent days come from forecasts, revised later). */
export const ARCHIVE_FIRST_DAY = '1940-01-01'
/** Days the forecast covers, today included (Open-Meteo's `forecast_days` maximum). */
export const FORECAST_DAYS = 16
/** Forecast days are kept this long (fixed windows): the forecast is updated several times a day. */
export const FORECAST_CACHE_MS = 3 * 3_600_000
/** Longer outings are not fetched (a stray timestamp would otherwise ask for decades). */
export const MAX_SPAN_DAYS = 31
/** About the model grid (~9 km): one place every 10 km along the track, start and end included. */
const SAMPLE_STEP_M = 10_000
const MAX_LOCATIONS = 12
/** Places in the same 0.05° cell and 200 m elevation band are fetched once. */
const DEDUP_CELL_DEG = 0.05
const DEDUP_ELE_M = 200
/** Days more recent than this are only cached in memory: the archive still revises them. */
const PERSIST_AFTER_DAYS = 7
const STORAGE_KEY = 'openflyover.weather.v1'
const MAX_STORED_DAYS = 300
/** A request (answer and body) that outlasts this fails like a network error, then is retried (`state/retry.ts`). */
export const WEATHER_REQUEST_TIMEOUT_MS = 30_000

const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000

/** A sampled place: rounded to 0.01° (~1 km), elevation (track altitude, 10 m) the temperature is downscaled to. */
export interface WeatherLocation {
  lon: number
  lat: number
  ele?: number
}

export type WeatherErrorKind = 'unavailable' | 'error'

/** Failure with a French message; `unavailable` = nothing to fetch for this outing (date out of range…). */
export class WeatherError extends Error {
  kind: WeatherErrorKind
  constructor(kind: WeatherErrorKind, message: string) {
    super(message)
    this.name = 'WeatherError'
    this.kind = kind
  }
}

// ---------------------------------------------------------------------------
// Request
// ---------------------------------------------------------------------------

function round(value: number, step: number): number {
  return Math.round(value / step) * step
}

/**
 * Places along the track: evenly spaced, ~10 km apart (2 to 12, start and end included), at the recorded
 * elevation when the track has one everywhere sampled; places in the same grid cell and elevation band dropped.
 */
export function sampleLocations(path: TrackPath): WeatherLocation[] {
  if (path.count === 0) return []
  const count = Math.min(MAX_LOCATIONS, Math.max(2, Math.ceil(path.lengthM / SAMPLE_STEP_M) + 1))
  const raw = []
  for (let i = 0; i < count; i++) raw.push(samplePath(path, (i / (count - 1)) * path.lengthM))
  const withEle = raw.every((p) => p.ele !== undefined)
  const seen = new Set<string>()
  const out: WeatherLocation[] = []
  for (const p of raw) {
    const ele = withEle ? round(p.ele!, 10) : undefined
    const cell = `${Math.round(p.lat / DEDUP_CELL_DEG)},${Math.round(p.lon / DEDUP_CELL_DEG)},${ele === undefined ? '' : Math.round(ele / DEDUP_ELE_M)}`
    if (seen.has(cell)) continue
    seen.add(cell)
    const location: WeatherLocation = { lon: Number(p.lon.toFixed(2)), lat: Number(p.lat.toFixed(2)) }
    if (ele !== undefined) location.ele = ele
    out.push(location)
  }
  return out
}

/** UTC day 'YYYY-MM-DD' of an instant. */
export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

function dayStartMs(day: string): number {
  return Date.parse(`${day}T00:00:00Z`)
}

/** First and last recorded time of the path, undefined when it has none. */
export function recordedSpan(path: TrackPath): { startMs: number; endMs: number } | undefined {
  let startMs = Infinity
  let endMs = -Infinity
  for (let i = 0; i < path.count; i++) {
    const t = path.time[i]
    if (Number.isNaN(t)) continue
    if (t < startMs) startMs = t
    if (t > endMs) endMs = t
  }
  return startMs <= endMs ? { startMs, endMs } : undefined
}

export type WeatherSource = 'archive' | 'forecast'

/**
 * Source and UTC days to fetch: from the day of the start minus one hour to the day of the end plus one hour (so
 * the interpolation has an hour on each side). An outing that ends by today comes from the archive, one that ends
 * later from the forecast, its end clamped to the last forecast day. Throws `unavailable` with a French reason
 * when the outing starts beyond the forecast, before the archive, or is too long.
 */
export function outingDays(startMs: number, endMs: number, nowMs: number): { source: WeatherSource; startDay: string; endDay: string } {
  const today = utcDay(nowMs)
  const lastForecastDay = utcDay(nowMs + (FORECAST_DAYS - 1) * DAY_MS)
  const startDay = utcDay(startMs - HOUR_MS)
  let endDay = utcDay(endMs + HOUR_MS)
  if (startDay > lastForecastDay) {
    throw new WeatherError('unavailable', t('weather.err.tooFar', { days: FORECAST_DAYS }))
  }
  if (startDay < ARCHIVE_FIRST_DAY) throw new WeatherError('unavailable', t('weather.err.before1940'))
  const source: WeatherSource = endDay > today ? 'forecast' : 'archive'
  if (endDay > lastForecastDay) endDay = lastForecastDay
  if ((dayStartMs(endDay) - dayStartMs(startDay)) / DAY_MS + 1 > MAX_SPAN_DAYS) {
    throw new WeatherError('unavailable', t('weather.err.tooLong', { days: MAX_SPAN_DAYS }))
  }
  return { source, startDay, endDay }
}

/**
 * Archive request (or forecast request, with `baseUrl`) for several places over whole UTC days, times as Unix
 * seconds in UTC.
 */
export function buildArchiveUrl(
  locations: readonly WeatherLocation[],
  startDay: string,
  endDay: string,
  baseUrl = OPEN_METEO_ARCHIVE_URL,
): string {
  const params = new URLSearchParams({
    latitude: locations.map((l) => l.lat.toFixed(2)).join(','),
    longitude: locations.map((l) => l.lon.toFixed(2)).join(','),
    start_date: startDay,
    end_date: endDay,
    hourly: WEATHER_VARIABLES.map((v) => API_VARIABLES[v]).join(','),
    timezone: 'GMT',
    timeformat: 'unixtime',
  })
  if (locations.length > 0 && locations.every((l) => l.ele !== undefined)) {
    params.set('elevation', locations.map((l) => String(l.ele)).join(','))
  }
  return `${baseUrl}?${params.toString()}`
}

// ---------------------------------------------------------------------------
// Response
// ---------------------------------------------------------------------------

/** 24 hourly values of each variable for one place and UTC day (null = missing), as cached. */
export type WeatherDay = Record<WeatherVariable, (number | null)[]>

const badResponse = () => t('weather.err.badResponse')

/**
 * Split an archive response (one object per place, or a bare object for a single place) into
 * `WeatherDay`s: `days[place][day]`. Throws a French `WeatherError` when the shape is not the expected one.
 */
export function parseArchiveResponse(json: unknown, placeCount: number, startDay: string, endDay: string): WeatherDay[][] {
  const list = Array.isArray(json) ? json : [json]
  if (list.length !== placeCount) throw new WeatherError('error', badResponse())
  const dayCount = (dayStartMs(endDay) - dayStartMs(startDay)) / DAY_MS + 1
  const firstHour = dayStartMs(startDay) / 1000
  return list.map((entry) => {
    const hourly = (entry as { hourly?: Record<string, unknown> } | null)?.hourly
    const time = hourly?.time
    if (!Array.isArray(time) || time.length !== dayCount * 24 || time[0] !== firstHour) {
      throw new WeatherError('error', badResponse())
    }
    const columns = {} as Record<WeatherVariable, (number | null)[]>
    for (const v of WEATHER_VARIABLES) {
      const column = hourly?.[API_VARIABLES[v]]
      // the snow depth is optional: without it the rest of the weather still loads (no snow line, `snowLine.ts`)
      if (v === 'snowDepth' && column === undefined) {
        columns[v] = time.map(() => null)
        continue
      }
      if (!Array.isArray(column) || column.length !== time.length) throw new WeatherError('error', badResponse())
      columns[v] = column.map((x) => (typeof x === 'number' && Number.isFinite(x) ? x : null))
    }
    const days: WeatherDay[] = []
    for (let d = 0; d < dayCount; d++) {
      const day = {} as WeatherDay
      for (const v of WEATHER_VARIABLES) day[v] = columns[v].slice(d * 24, d * 24 + 24)
      days.push(day)
    }
    return days
  })
}

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

export interface WeatherCache {
  get(key: string): WeatherDay | undefined
  /** `persist`: also keep it in storage (days old enough not to be revised) */
  set(key: string, day: WeatherDay, persist: boolean): void
}

/** Cache key of one place and UTC day. */
export function weatherCacheKey(location: WeatherLocation, day: string): string {
  return `${location.lat.toFixed(2)},${location.lon.toFixed(2)},${location.ele ?? ''}@${day}`
}

/** Cache key of one place and UTC day of the forecast fetched at `nowMs`: a new key every `FORECAST_CACHE_MS`. */
export function forecastCacheKey(location: WeatherLocation, day: string, nowMs: number): string {
  return `forecast/${Math.floor(nowMs / FORECAST_CACHE_MS)}/${weatherCacheKey(location, day)}`
}

interface StoredEntry {
  /** last use (ms since epoch), for the eviction of the oldest entries */
  at: number
  day: WeatherDay
}

type CacheStorage = Pick<Storage, 'getItem' | 'setItem'>

/** The platform storage (localStorage on the site: the key is unchanged, so the days already cached are kept). */
function platformStorage(): CacheStorage {
  const storage = getPlatform().storage
  return { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) }
}

/**
 * Memory cache backed by `storage` (the platform storage by default; null = memory only). The stored map holds at
 * most `maxStored` days (~1.5 kB each), the least recently used ones evicted. Every storage access is guarded:
 * a full, blocked or corrupt storage only loses persistence.
 */
export function createWeatherCache(storage: CacheStorage | null = platformStorage(), maxStored = MAX_STORED_DAYS): WeatherCache {
  const memory = new Map<string, WeatherDay>()
  let stored: Record<string, StoredEntry> | null = null

  function load(): Record<string, StoredEntry> {
    if (stored) return stored
    stored = {}
    try {
      const raw = storage?.getItem(STORAGE_KEY)
      const parsed: unknown = raw ? JSON.parse(raw) : null
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) stored = parsed as Record<string, StoredEntry>
    } catch {
      // unreadable: start empty
    }
    return stored
  }

  function save(): void {
    if (!storage || !stored) return
    const keys = Object.keys(stored)
    if (keys.length > maxStored) {
      keys.sort((a, b) => stored![a].at - stored![b].at)
      for (const key of keys.slice(0, keys.length - maxStored)) delete stored[key]
    }
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(stored))
    } catch {
      // quota or blocked storage: keep the memory cache only
    }
  }

  let savePending = false
  return {
    get(key) {
      const hit = memory.get(key)
      if (hit) return hit
      const entry = load()[key]
      if (!entry?.day) return undefined
      memory.set(key, entry.day)
      // last use, for the eviction (written with the next save)
      entry.at = Date.now()
      return entry.day
    },
    set(key, day, persist) {
      memory.set(key, day)
      if (!persist) return
      load()[key] = { at: Date.now(), day }
      // the days of one request are written together, once (the table can weigh ~450 KB)
      if (savePending) return
      savePending = true
      queueMicrotask(() => {
        savePending = false
        save()
      })
    },
  }
}

let sharedCache: WeatherCache | null = null

function getSharedCache(): WeatherCache {
  sharedCache ??= createWeatherCache()
  return sharedCache
}

// ---------------------------------------------------------------------------
// Fetch
// ---------------------------------------------------------------------------

export interface FetchWeatherOptions {
  fetch?: typeof fetch
  cache?: WeatherCache
  signal?: AbortSignal
  /** current time (ms), for the archive and forecast ranges, the persistence rule and the forecast cache */
  now?: number
}

function listDays(startDay: string, endDay: string): string[] {
  const days = []
  for (let t = dayStartMs(startDay); t <= dayStartMs(endDay); t += DAY_MS) days.push(utcDay(t))
  return days
}

/**
 * The quota Open-Meteo says is used up, from the `reason` of its 429 ("Minutely / Hourly / Daily API request limit
 * exceeded. Please try again …"): tells when a new request can go through. An unknown wording gives the generic message.
 */
function tooManyMessage(reason: unknown): string {
  const quota = typeof reason === 'string' ? /minut|hour|dail|day/i.exec(reason)?.[0].toLowerCase() : undefined
  if (quota?.startsWith('minut')) return t('weather.err.tooMany.minute')
  if (quota?.startsWith('hour')) return t('weather.err.tooMany.hour')
  if (quota?.startsWith('dail') || quota === 'day') return t('weather.err.tooMany.day')
  return t('weather.err.tooMany')
}

async function requestArchive(fetchFn: typeof fetch, url: string, signal?: AbortSignal): Promise<unknown> {
  // a network that stops answering must not hold the weather for ever, over the body as well
  const hung = new AbortController()
  const timer = setTimeout(() => hung.abort(), WEATHER_REQUEST_TIMEOUT_MS)
  const onAbort = () => hung.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    return await readArchive(fetchFn, url, hung.signal)
  } catch (e) {
    if (hung.signal.aborted && !signal?.aborted) throw new WeatherError('error', t('weather.err.network'))
    throw e
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

async function readArchive(fetchFn: typeof fetch, url: string, signal: AbortSignal): Promise<unknown> {
  let response: Response
  try {
    response = await fetchFn(url, { signal })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e
    throw new WeatherError('error', t('weather.err.network'))
  }
  if (response.status === 429) {
    const reason = await response.json().then((b: { reason?: unknown } | null) => b?.reason, () => undefined)
    throw new WeatherError('error', tooManyMessage(reason))
  }
  let body: unknown
  try {
    body = await response.json()
  } catch {
    throw new WeatherError('error', response.ok ? badResponse() : t('weather.err.http', { status: response.status }))
  }
  if (!response.ok) {
    const reason = (body as { reason?: unknown } | null)?.reason
    throw new WeatherError(
      'error',
      typeof reason === 'string' ? t('weather.err.refused', { reason }) : t('weather.err.http', { status: response.status }),
    )
  }
  return body
}

/**
 * Hourly weather of the days of `path` at a few places along it, archive or forecast (`outingDays`). Days already
 * cached are not requested again; the missing places are fetched in a single request. Throws `WeatherError`
 * (French message; `unavailable` for an untimed track or a date out of reach) or an `AbortError`.
 */
export async function fetchOutingWeather(path: TrackPath, opts: FetchWeatherOptions = {}): Promise<WeatherSeries> {
  const span = recordedSpan(path)
  if (!span) throw new WeatherError('unavailable', t('weather.err.untimed'))
  const now = opts.now ?? Date.now()
  const { source, startDay, endDay } = outingDays(span.startMs, span.endMs, now)
  const forecast = source === 'forecast'
  const days = listDays(startDay, endDay)
  const locations = sampleLocations(path)
  const cache = opts.cache ?? getSharedCache()
  const keyOf = (location: WeatherLocation, day: string) =>
    forecast ? forecastCacheKey(location, day, now) : weatherCacheKey(location, day)

  const missing = locations.filter((l) => days.some((d) => !cache.get(keyOf(l, d))))
  if (missing.length > 0) {
    const url = buildArchiveUrl(missing, startDay, endDay, forecast ? OPEN_METEO_FORECAST_URL : OPEN_METEO_ARCHIVE_URL)
    const json = await requestArchive(opts.fetch ?? fetch, url, opts.signal)
    const parsed = parseArchiveResponse(json, missing.length, startDay, endDay)
    const persistBefore = utcDay(now - PERSIST_AFTER_DAYS * DAY_MS)
    missing.forEach((location, i) => {
      days.forEach((day, d) => cache.set(keyOf(location, day), parsed[i][d], !forecast && day < persistBefore))
    })
  }

  const time: number[] = []
  for (let h = 0; h < days.length * 24; h++) time.push(dayStartMs(startDay) + h * HOUR_MS)
  const stations = locations.map((location) => cachedStation(location, days, (day) => cache.get(keyOf(location, day))))
  return forecast ? { time, stations, forecast } : { time, stations }
}

/** Hourly values of `location` over `days`, from the cache (filled just before; missing data = unreadable reply). */
function cachedStation(
  location: WeatherLocation,
  days: readonly string[],
  cachedDay: (day: string) => WeatherDay | undefined,
): WeatherStation {
  const values = {} as Record<WeatherVariable, number[]>
  for (const v of WEATHER_VARIABLES) values[v] = []
  for (const day of days) {
    const cached = cachedDay(day)
    if (!cached) throw new WeatherError('error', badResponse())
    // a day cached before the snow depth was kept has no column for it: unknown (NaN), the weather is used as it is
    for (const v of WEATHER_VARIABLES) for (const x of cached[v] ?? new Array<null>(24).fill(null)) values[v].push(x ?? Number.NaN)
  }
  const station: WeatherStation = { lon: location.lon, lat: location.lat, values }
  if (location.ele !== undefined) station.ele = location.ele
  return station
}
