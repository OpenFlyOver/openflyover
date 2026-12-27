/**
 * Days of a multi-day track and their cards (« Cartes de jour », Lumière tab): days split at every night (`dayRuns`), dated by the
 * local calendar date of their first recorded time, and the figures of each day the card can show. The card itself is drawn from these at every frame
 * (overlay/data.ts `dayCardAt`), so it follows the track, the nights and the weather; earlier versions baked it into
 * the texts of the film (`day-n`), which `withoutDayCards` removes. Pure module (no DOM, React, Three or store).
 */
import { trackNights } from '../flyover/nights'
import { sunTimes } from '../flyover/sun'
import type { TrackPath } from '../flyover/path'
import type { WeatherSeries, WeatherSummary } from '../weather/series'
import { summarizeOuting } from '../weather/series'
import type { Film, FilmText } from './model'

/** A day of the track: from its first recorded point to the first point of the next day (metres along the path). */
export interface TrackDay {
  /** local calendar date, 'YYYY-MM-DD' */
  date: string
  startM: number
  endM: number
}

const DAY_MS = 86_400_000
const pad = (n: number) => String(n).padStart(2, '0')

/**
 * Local calendar date of `ms`: on the clock of the recording when the file says its offset (`utcOffsetMin`), else on
 * this device's clock (as the timeline shows the recorded time).
 */
export function localDate(ms: number, utcOffsetMin?: number): string {
  if (utcOffsetMin !== undefined) {
    const d = new Date(ms + utcOffsetMin * 60_000)
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
  }
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** A recording gap from which a new day starts (ms) when a sunrise falls in it: the watch off for the night. */
export const DAY_GAP_MS = 4 * 3_600_000

/**
 * Where the days of `path` start (`atMs`) and the time that dates them (`dateMs`): the middle of each of its nights,
 * dated by its sunrise, and the end of each long gap over a sunrise.
 */
function dayCuts(path: TrackPath): { atMs: number; dateMs: number }[] {
  const cuts = trackNights(path).map((night) => ({
    atMs: (Math.max(night.fromMs, night.sunsetMs) + Math.min(night.toMs, night.sunriseMs)) / 2,
    dateMs: night.sunriseMs,
  }))
  let last = -1
  for (let i = 0; i < path.count; i++) {
    const time = path.time[i]
    if (Number.isNaN(time)) continue
    if (last >= 0 && time - path.time[last] >= DAY_GAP_MS && sunriseWithin(path, last, path.time[last], time)) cuts.push({ atMs: time, dateMs: time })
    if (last < 0 || time > path.time[last]) last = i
  }
  return cuts.sort((a, b) => a.atMs - b.atMs)
}

/** A sunrise at point `i` falls between `from` and `to` (ms). */
function sunriseWithin(path: TrackPath, i: number, from: number, to: number): boolean {
  const lat = path.lat[i]
  const lon = path.lon[i]
  for (let day = Math.floor(from / DAY_MS); day <= Math.floor(to / DAY_MS); day++) {
    const sunrise = sunTimes(lat, lon, new Date(day * DAY_MS)).sunrise?.getTime()
    if (sunrise !== undefined && sunrise > from && sunrise < to) return true
  }
  return false
}

/**
 * The days of `path` as point indices: its timed points cut in the middle of every night (`trackNights`: sunset and
 * sunrise both recorded), ridden or spent resting, so a race through several nights has a day between each two, and
 * at a recording gap of `DAY_GAP_MS` over a sunrise (a night ride, then the watch off until the next day). A ride from
 * 22:00 to 3:00 stays one day; a long stop in the day does not open one. Times that go back are ignored.
 */
export function dayRuns(path: TrackPath): { first: number; last: number; dateMs: number }[] {
  const cuts = dayCuts(path)
  const runs: { first: number; last: number; dateMs: number }[] = []
  let lastTime = Number.NaN
  let cut = 0
  for (let i = 0; i < path.count; i++) {
    const time = path.time[i]
    if (Number.isNaN(time) || time < lastTime) continue
    let crossed: number | null = null
    while (cut < cuts.length && cuts[cut].atMs <= time) {
      if (cuts[cut].atMs > lastTime) crossed = cuts[cut].dateMs
      cut++
    }
    const run = runs[runs.length - 1]
    if (run && crossed === null) run.last = i
    else runs.push({ first: i, last: i, dateMs: run ? (crossed ?? time) : time })
    lastTime = time
  }
  return runs
}

/**
 * Days of `path` (`dayRuns`: cut at every night), dated by the local date of the sunrise that opens them (the first
 * day by its first point; one day, or none without time, for a single-day track).
 */
export function trackDays(path: TrackPath, utcOffsetMin?: number): TrackDay[] {
  const runs = dayRuns(path)
  return runs.map((run, k) => ({
    date: localDate(run.dateMs, utcOffsetMin),
    startM: k === 0 ? 0 : path.dist[run.first],
    endM: runs[k + 1] ? path.dist[runs[k + 1].first] : path.lengthM,
  }))
}

/** Texts made by the day cards of earlier versions: `day-1`, `day-2`… */
export const isDayCard = (text: Pick<FilmText, 'id'>) => /^day-\d+$/.test(text.id)

/** Timeline id of the card of day `k` (0 for the first): its block on the « Textes » lane (`film.dayCards`). */
const DAY_CARD_PREFIX = 'card-day-'
export const dayCardId = (k: number) => `${DAY_CARD_PREFIX}${k}`
export const isDayCardItem = (item: string | null | undefined): item is string => typeof item === 'string' && item.startsWith(DAY_CARD_PREFIX)
export const dayCardIndexOf = (item: string) => Number(item.slice(DAY_CARD_PREFIX.length))

/**
 * Window of the card of day `k` on the clock (`clock.days`, there only while the cards are on): from the day's card time
 * for the cards' duration, never past the next day's card; null when there is no such day.
 */
export function dayCardWindow(days: readonly { cardS: number }[], k: number, durationS: number): { startS: number; endS: number } | null {
  const day = days[k]
  if (!day) return null
  const endS = Math.min(day.cardS + durationS, days[k + 1]?.cardS ?? Infinity)
  return endS > day.cardS ? { startS: day.cardS, endS } : null
}

/** `film` without the day cards baked into its texts by earlier versions (the other texts are kept as they are). */
export function withoutDayCards(film: Film): Film {
  return film.texts.some(isDayCard) ? { ...film, texts: film.texts.filter((text) => !isDayCard(text)) } : film
}

/** What a day card can say of its day. */
export interface DayFigures {
  /** 1 for the first day */
  n: number
  count: number
  /** local calendar date, 'YYYY-MM-DD' */
  date: string
  /** first recorded time of the day (ms since epoch) */
  startTime?: number
  /** `Track.utcOffsetMin`: the clock that time is read on (absent: this device's) */
  utcOffsetMin?: number
  distanceM: number
  /** climb of the day (absent without elevations) */
  ascentM?: number
  /** from its first to its last recorded time */
  durationS?: number
  weather?: WeatherSummary
}

/**
 * Figures of each day of `days`: distance, climb (`ascent`: the cumulative ascent at each point of the path,
 * `cumulativeAscent`), time from its first to its last recorded point and the weather along it (`series`, when fetched).
 * A day is its timed points up to the next recording gap (as `trackDays`): the last point of an evening and the
 * first of the morning can stand at the same distance. `utcOffsetMin`: as given to `trackDays`.
 */
export function dayFigures(
  path: TrackPath,
  days: readonly TrackDay[],
  ascent: ArrayLike<number> | undefined,
  series?: WeatherSeries | null,
  utcOffsetMin?: number,
): DayFigures[] {
  const runs = dayRuns(path)
  return days.map((day, k) => {
    const { first, last } = runs[k] ?? { first: 0, last: 0 }
    const figures: DayFigures = { n: k + 1, count: days.length, date: day.date, distanceM: day.endM - day.startM }
    figures.startTime = path.time[first]
    if (utcOffsetMin !== undefined) figures.utcOffsetMin = utcOffsetMin
    if (path.time[last] > path.time[first]) figures.durationS = (path.time[last] - path.time[first]) / 1000
    const gained = ascent ? ascent[last] - ascent[first] : Number.NaN
    if (Number.isFinite(gained)) figures.ascentM = Math.max(0, gained)
    if (series) {
      const weather = summarizeOuting(series, path, 60, { fromM: day.startM, toM: day.endM })
      if (weather) figures.weather = weather
    }
    return figures
  })
}
