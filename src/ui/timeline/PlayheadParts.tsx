/**
 * The parts of the timeline that follow the playhead or the mouse and render on their own (the timeline does not render
 * at each frame of a film that plays): the readouts of the bar, the playhead line, the hover guide, the flown part of
 * the profile, the ruler as a slider.
 */
import { useSyncExternalStore } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import type { FilmClock } from '../../film/clock'
import { formatFrameTimecode, formatFilmTime, formatTimecode } from '../../film/timeline'
import { buildTrackPath, recordedTimeAt, samplePath } from '../../flyover/path'
import type { ElevationProfile } from '../../flyover/path'
import type { Playback } from '../../state/store'
import { formatClock, formatDistance, formatNumber } from '../format'
import { useT } from '../../i18n'
import { TIME, READOUT, PLAYHEAD, PROFILE_HEIGHT, HOVER_PLACE_PX, FLAG_PAD_PX, FLAG_CHAR_PX } from './constants'
import { useShownPlayback, playheadOf } from './shared'
import type { RulerPlace, Hover } from './shared'

/** The time, the distance with the elevation, and the recorded time of the bar. */
export function PlayheadReadouts({
  frozen,
  clock,
  path,
  profile,
  lengthM,
  recorded,
  frameTimecode,
  fps,
  centred,
  collapsed,
}: {
  frozen: Playback | null
  clock: FilmClock
  path: ReturnType<typeof buildTrackPath>
  profile: ElevationProfile | undefined
  lengthM: number
  /** the recorded time of the track is asked for and known */
  recorded: boolean
  frameTimecode: boolean
  fps: number
  centred: boolean
  collapsed: boolean
}) {
  const t = useT()
  const playback = useShownPlayback(frozen)
  const playheadS = playheadOf(playback, clock)
  const ele = profile && path.count > 0 ? samplePath(path, playback.progress * path.lengthM).ele : undefined
  const time = recorded && path.count > 0 ? recordedTimeAt(path, playback.progress * path.lengthM) : undefined
  return (
    <>
      {/* fixed widths (tabular digits): a longer value never wraps the bar, so the view never resizes while it plays */}
      <span className={`${TIME}${centred ? ' @max-[360px]/film-tl:min-w-0' : ''}`}>
        <strong className="text-accent-light" data-testid="timeline-time">
          {frameTimecode ? formatFrameTimecode(playheadS, fps) : formatTimecode(playheadS, true)}
        </strong>
        {/* a phone upright narrower than 360 px keeps the time alone: the buttons beside it need the room */}
        <span className={centred ? '@max-[360px]/film-tl:hidden' : undefined}>
          {' '}
          / {frameTimecode ? formatFrameTimecode(clock.totalTime(), fps) : formatTimecode(clock.totalTime())}
        </span>
      </span>
      <span className={`${READOUT} ${centred ? 'hidden' : collapsed ? '@max-[1200px]/film-tl:hidden phone-any:hidden' : '@max-[1200px]/film-tl:hidden'}`}>
        <span className="inline-block text-right" style={{ minWidth: `${formatDistance(lengthM).length + 1}ch` }}>
          {formatDistance(playback.progress * lengthM)}
        </span>{' '}
        / {formatDistance(lengthM)}
        {ele !== undefined && profile && (
          <>
            {' · '}
            <span className="sr-only">{t('timeline.bar.elevation')}</span>
            <span className="inline-block text-right" style={{ minWidth: `${formatNumber(profile.maxEle).length + 1}ch` }}>
              {formatNumber(ele)}
            </span>{' '}
            m
          </>
        )}
      </span>
      {/* apart from the readout, which a narrow timeline hides: the clock was asked for in « Réglages » */}
      {time !== undefined && (
        <span className={`${READOUT} ${centred ? 'hidden' : collapsed ? 'phone-any:hidden' : ''}`}>
          <span className="sr-only">{t('timeline.bar.recordedTime')}</span>
          <time className="inline-block min-w-[7ch] text-right" data-testid="timeline-clock" dateTime={new Date(time).toISOString()}>
            {formatClock(time)}
          </time>
        </span>
      )}
    </>
  )
}

/** The playhead: a line across the lanes. */
export function Playhead({
  frozen,
  clock,
  pad,
  pxPerS,
  centred,
}: {
  frozen: Playback | null
  clock: FilmClock
  pad: number
  pxPerS: number
  centred: boolean
}) {
  const playheadS = playheadOf(useShownPlayback(frozen), clock)
  return <div className={centred ? 'hidden' : PLAYHEAD} data-testid="timeline-playhead" style={{ left: pad + playheadS * pxPerS }} aria-hidden="true" />
}

/**
 * Where the mouse is over the lanes: a thin line, with the film time, the distance and the elevation there and the place
 * the track passes. The timeline does not render as the mouse moves, only this.
 */
export function HoverGuide({
  hover,
  clock,
  path,
  lengthM,
  places,
  xOf,
  pxPerS,
  contentWidth,
}: {
  hover: Hover
  clock: FilmClock
  path: ReturnType<typeof buildTrackPath>
  lengthM: number
  places: readonly RulerPlace[]
  xOf(timeS: number): number
  pxPerS: number
  contentWidth: number
}) {
  const timeS = useSyncExternalStore(hover.subscribe, hover.get)
  if (timeS === null || timeS < 0 || timeS > clock.totalTime()) return null
  const inFlight = timeS >= clock.openingS && timeS <= clock.openingS + clock.flightS
  const progress = clock.progressAtTime(timeS)
  const ele = inFlight && path.count > 0 ? samplePath(path, progress * path.lengthM).ele : undefined
  const place = places.find((p) => Math.abs(p.timeS - timeS) * pxPerS <= HOVER_PLACE_PX)
  const text = [
    formatFilmTime(timeS, true),
    inFlight ? formatDistance(progress * lengthM) : '',
    ele !== undefined && Number.isFinite(ele) ? `${formatNumber(ele)} m` : '',
    place?.label ?? '',
  ]
    .filter(Boolean)
    .join(' · ')
  const x = xOf(timeS)
  // the text goes to the left of the line when it would run past the end of the lanes (they would get a scrollbar for it)
  const textPx = FLAG_PAD_PX + text.length * FLAG_CHAR_PX
  const flips = x >= textPx && x + textPx > contentWidth
  return (
    <div className="pointer-events-none absolute inset-y-0 z-2 w-px bg-white/40" style={{ left: x }} data-testid="timeline-hover" aria-hidden="true">
      <span className={`absolute top-0.5 rounded-[2px] bg-ink/90 px-1 text-caption whitespace-nowrap text-white ${flips ? 'right-1' : 'left-1'}`}>{text}</span>
    </div>
  )
}

/** The part of the profile the playhead has flown, as a clip. */
export function FlownClip({ frozen, clock, id, flightStart }: { frozen: Playback | null; clock: FilmClock; id: string; flightStart: number }) {
  const playheadS = playheadOf(useShownPlayback(frozen), clock)
  return (
    <clipPath id={id}>
      <rect width={Math.max(0, playheadS - flightStart)} height={PROFILE_HEIGHT} />
    </clipPath>
  )
}

/** The ruler as a slider on the film time. Its `children` are the timeline's: they do not render with the playhead. */
export function RulerSlider({
  frozen,
  clock,
  className,
  onKeyDown,
  children,
}: {
  frozen: Playback | null
  clock: FilmClock
  className: string
  onKeyDown(e: KeyboardEvent<HTMLDivElement>): void
  children: ReactNode
}) {
  const t = useT()
  const playheadS = playheadOf(useShownPlayback(frozen), clock)
  return (
    <div
      className={className}
      role="slider"
      tabIndex={0}
      aria-label={t('timeline.ruler.label')}
      aria-valuemin={0}
      aria-valuemax={Math.round(clock.totalTime())}
      aria-valuenow={Math.round(playheadS)}
      aria-valuetext={t('timeline.ruler.valueText', { time: formatFilmTime(playheadS), total: formatFilmTime(clock.totalTime()) })}
      onKeyDown={onKeyDown}
    >
      {children}
    </div>
  )
}
