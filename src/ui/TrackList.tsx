import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import type { StatsOverride, Track } from '../core/types'
import { useBatchStore } from '../export/batch'
import { isExportBusy, useExportStore } from '../export/store'
import { t, useT } from '../i18n'
import { tRich } from '../i18n/rich'
import { RACE_CAMERA_LABELS, RACE_CAMERAS, RACE_SYNC_LABELS, RACE_SYNC_MODES, raceAt, rankRacers, syncNeedsTime } from '../flyover/race'
import type { Race, RaceCamera, RaceSettings, RaceSync, Racer } from '../flyover/race'
import { buildTrackPath } from '../flyover/path'
import { orderedTracks, playsBilan, playsInSequence } from '../flyover/sequence'
import { metricValues } from '../flyover/trackColor'
import {
  DEFAULT_JUNCTION,
  commonCardOf,
  hasOwnCard,
  hasOwnTransition,
  junctionDefaultOf,
  withAllCardsCommon,
  withAllJunctionsCommon,
  withCardSettings,
  withDefaultCard,
  withDefaultJunction,
} from '../film/junctions'
import { nightPauseS } from '../flyover/nights'
import { TITLE_CARD_ID, cardShown } from '../film/cards'
import { dropIndexAt, idsByDate } from '../film/reorder'
import { edgeScrollSpeed } from '../film/timeline'
import { STATS_OVERRIDE_KEYS, correctedStats, statsOverrideOf } from '../import/stats'
import { isTextEntry } from '../project/history'
import { editFilm, orderTracksByDate, reorderTracks, useFilmSequence } from '../scene/usePacing'
import {
  PACE_RANGE,
  PLAN_ACTIVITIES,
  PLAN_ACTIVITY_LABELS,
  localDayAndTime,
  localDepartureMs,
  localUtcOffsetMin,
  planActivityOf,
  withEstimatedTimes,
  withoutTimes,
} from '../plan/timing'
import type { PlanActivity } from '../plan/timing'
import { FIGURE_ACTIVITIES, MARKER_FIGURES, MARKER_FIGURE_LABELS, figureOfActivity } from '../scene/markerSettings'
import type { MarkerFigure } from '../scene/markerSettings'
import { useRace } from '../scene/useRace'
import { useAppStore } from '../state/store'
import { usePlayheadStep } from './playhead'
import { canClearTerrainElevation, computeTrackElevation, hasMissingElevation, withoutTerrainElevation } from '../terrain/elevation'
import { getTerrainSource } from '../terrain/sources'
import { formatClock, formatDistance, formatDistanceGap, formatNumber, formatSecondsShort, formatTimeGap, formatTrackSummary } from './format'
import { FigureIcon } from './FigureIcon'
import { Icon } from './icons'
import { JunctionTransitionFields, StageCardFields } from './JunctionFields'
import { unsavedChangesText } from './library'
import { SectionLink } from './PanelSection'
import { chainLoadedTracks, chooseTracksToImport, removeTrackOrCloseProject } from './projectActions'
import type { CloseAnswer } from './projectActions'
import { DrawRouteDialog } from './DrawRouteDialog'
import { StravaDialog } from './StravaImport'
import { TrackToolsButton } from './TrackTools'
import { Button, ColorField, DateField, Disclosure, Menu, Radio, RadioGroup, Select, Slider, Switch, TextField, TimeField, Tip } from './primitives'
import { useCoarsePointer } from './primitives/coarse'

/** Progress steps the leaderboard follows: a few renders per second of its own rows, not one per frame. */
const PROGRESS_STEPS = 1000

/** Hint under the sync select. */
const SYNC_HINTS: Record<RaceSync, string> = {
  get elapsed() {
    return t('track.syncHint.elapsed')
  },
  get clock() {
    return t('track.syncHint.clock')
  },
  get distance() {
    return t('track.syncHint.distance')
  },
}

function gapLabel(racer: Racer): string {
  if (racer.gapMs !== undefined) return formatTimeGap(racer.gapMs)
  if (racer.gapM !== undefined) return formatDistanceGap(racer.gapM)
  return t('track.gapRef')
}

/** Live leaderboard: subscribes to the (quantised) playback progress on its own. */
function RaceBoard({ race, tracks }: { race: Race; tracks: readonly Track[] }) {
  const t = useT()
  const progress = usePlayheadStep(PROGRESS_STEPS) / PROGRESS_STEPS
  const racers = rankRacers(raceAt(race, progress))

  return (
    <ol className="flex flex-col gap-1" aria-label={t('track.board')}>
      {racers.map((racer) => {
        const track = tracks[racer.index]
        if (!track) return null
        return (
          <li key={track.id} className="grid grid-cols-[10px_minmax(0,1fr)_auto_auto] items-center gap-x-2 rounded-sm bg-surface-panel px-2 py-1 text-hint">
            <span className="size-2.5 rounded-full border border-(--swatch-border)" style={{ background: track.color }} aria-hidden="true" />
            <span className="truncate font-semibold text-text-1" title={track.name}>
              {track.name}
            </span>
            <span className="text-text-2 tabular-nums">{formatDistance(racer.distanceM)}</span>
            <span className="min-w-[8ch] text-right font-semibold text-text-1 tabular-nums" title={racer.index === 0 ? t('track.boardRef') : undefined}>
              {gapLabel(racer)}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

/** « Plusieurs traces »: how the film plays two tracks or more. */
const MULTI_MODES = ['une', 'suite', 'parallele', 'bilan'] as const
type MultiMode = (typeof MULTI_MODES)[number]
const MULTI_MODE_LABELS: Record<MultiMode, string> = {
  get une() {
    return t('track.mode.une')
  },
  get suite() {
    return t('track.mode.suite')
  },
  get parallele() {
    return t('track.mode.parallele')
  },
  get bilan() {
    return t('track.mode.bilan')
  },
}
const MULTI_MODE_HINTS: Record<MultiMode, string> = {
  get une() {
    return t('track.modeHint.une')
  },
  get suite() {
    return t('track.modeHint.suite')
  },
  get parallele() {
    return t('track.modeHint.parallele')
  },
  get bilan() {
    return t('track.modeHint.bilan')
  },
}

function multiModeOf(race: RaceSettings, count: number): MultiMode {
  if (race.enabled) return 'parallele'
  if (playsBilan(race, count)) return 'bilan'
  return playsInSequence(race, count) ? 'suite' : 'une'
}

/** The race settings for a mode: the ghost race and the sequence never both on. */
function withMultiMode(race: RaceSettings, mode: MultiMode): RaceSettings {
  const { sequence: _sequence, bilan: _bilan, ...rest } = race
  if (mode === 'parallele') return { ...rest, enabled: true }
  if (mode === 'suite') return { ...rest, enabled: false, sequence: true }
  if (mode === 'bilan') return { ...rest, enabled: false, sequence: true, bilan: true }
  return { ...rest, enabled: false }
}

/**
 * « À la suite », in one place: the transition between two stages and the card of each stage common to them all
 * (`film.junctionDefault`, its `cardSettings`), the length of a night (set in Lumière, said here), and how many
 * transitions and cards set their own on the timeline, with a button that brings them back to the common one.
 */
function StageDefaults() {
  const t = useT()
  const touch = useCoarsePointer()
  const film = useAppStore((s) => s.settings.film)
  const sequence = useFilmSequence()
  const { kind, holdS, night, recap, card } = junctionDefaultOf(film)
  const afterIds = (sequence?.stageIds ?? []).slice(0, -1)
  const ownTransitions = afterIds.filter((id) => hasOwnTransition(film, id)).length
  const ownCards = [null, ...afterIds].filter((id) => hasOwnCard(film, id)).length
  const titleShown = useAppStore((s) => cardShown(s.settings.overlay, TITLE_CARD_ID))
  return (
    <>
      <p className="type-hint">{t('track.stages.common')}</p>
      <JunctionTransitionFields
        kind={kind}
        holdS={holdS || DEFAULT_JUNCTION.holdS}
        night={night}
        recap={recap}
        onChange={(patch) => editFilm((f) => ({ film: withDefaultJunction(f, patch) }), { step: patch.holdS === undefined })}
      />
      {night && (
        <p className="type-hint">
          {tRich('track.stages.nightInfo', { pause: formatSecondsShort(nightPauseS(film.nights)), link: <SectionLink title="light.nights.title" /> })}
        </p>
      )}
      {ownTransitions > 0 && (
        <>
          <p className="type-hint">{t('track.stages.ownTransitions', { count: ownTransitions })}</p>
          <Button onClick={() => editFilm((f) => ({ film: withAllJunctionsCommon(f) }))}>{t('track.stages.resetTransitions')}</Button>
        </>
      )}
      <Switch checked={card} onChange={(on) => editFilm((f) => ({ film: withDefaultCard(f, on) }))}>
        {t('track.stageCard')}
      </Switch>
      {card && titleShown && <p className="type-hint">{tRich('track.stages.firstCard', { link: <SectionLink title="overlay.panel.titles" /> })}</p>}
      {card && <StageCardFields card={commonCardOf(film)} onChange={(patch) => editFilm((f) => ({ film: withCardSettings(f, patch) }), { step: false })} />}
      {ownCards > 0 && (
        <>
          <p className="type-hint">{t('track.stages.ownCards', { count: ownCards })}</p>
          <Button onClick={() => editFilm((f) => ({ film: withAllCardsCommon(f) }))}>{t('track.stages.resetCards')}</Button>
        </>
      )}
      <p className="type-hint">{t(touch ? 'track.stageHintTouch' : 'track.stageHint')}</p>
    </>
  )
}

/**
 * « Bilan », in one place: how many regions the outings make, those without a date, the card of each region, and what
 * the film does of its own (the camera, the lines, the counters).
 */
function BilanDefaults({ tracks }: { tracks: readonly Track[] }) {
  const t = useT()
  const sequence = useFilmSequence()
  const card = useAppStore((s) => junctionDefaultOf(s.settings.film).card)
  const regions = sequence?.bilan?.plan.regions.length ?? 0
  const undated = tracks.filter((track) => track.stats.startTime === undefined).length
  return (
    <>
      <p className="type-hint">{t('track.bilan.regions', { count: regions })}</p>
      {undated > 0 && <p className="type-hint">{t('track.bilan.undated', { count: undated })}</p>}
      {regions > 1 && (
        <Switch checked={card} onChange={(on) => editFilm((f) => ({ film: withDefaultCard(f, on) }))}>
          {t('track.bilan.card')}
        </Switch>
      )}
      <p className="type-hint">{t('track.bilan.hint')}</p>
    </>
  )
}

/**
 * « Plusieurs traces » (2+ tracks): the first one alone, « À la suite » (stages, their transition and cards) or
 * « En parallèle » (the ghost race: sync, what the camera follows, leaderboard).
 */
function RacePanel({ tracks }: { tracks: readonly Track[] }) {
  const t = useT()
  const id = useId()
  const settings = useAppStore((s) => s.settings.race)
  const setSetting = useAppStore((s) => s.setSetting)
  const flyTrack = useAppStore((s) => s.flyTrack)
  const busy = useExportStore((s) => isExportBusy(s.phase))
  const race = useRace()
  if (!race) return null
  const mode = multiModeOf(settings, tracks.length)
  const set = (patch: Partial<RaceSettings>) => setSetting('race', { ...settings, ...patch })
  /** a track of the list is followed by making it the first one; the other entries are camera modes */
  const followCamera = (value: string) => {
    if ((RACE_CAMERAS as readonly string[]).includes(value)) set({ camera: value as RaceCamera })
    else {
      set({ camera: 'premiere' })
      flyTrack(value)
    }
  }
  const camera = settings.camera ?? 'premiere'

  return (
    <div className="mt-3 flex flex-col gap-3 border-t border-edge pt-3" role="group" aria-labelledby={`${id}-title`} data-panel-section={t('track.race.title')}>
      <h3 id={`${id}-title`} className="panel-title">
        {t('track.race.title')}
      </h3>
      <RadioGroup
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-mode-hint`}
        value={mode}
        disabled={busy}
        onChange={(m) => setSetting('race', withMultiMode(settings, m))}
      >
        {MULTI_MODES.map((m) => (
          <Radio key={m} value={m}>
            {MULTI_MODE_LABELS[m]}
          </Radio>
        ))}
      </RadioGroup>
      <p id={`${id}-mode-hint`} className="type-hint">
        {MULTI_MODE_HINTS[mode]}
      </p>

      {mode === 'suite' && <StageDefaults />}
      {mode === 'bilan' && <BilanDefaults tracks={tracks} />}

      <div className="field" hidden={mode !== 'parallele'}>
        <label className="type-label" htmlFor={`${id}-sync`}>
          {t('track.race.sync')}
        </label>
        <Select
          id={`${id}-sync`}
          value={race.sync}
          aria-describedby={`${id}-sync-hint`}
          options={RACE_SYNC_MODES.map((mode) => ({ value: mode, label: RACE_SYNC_LABELS[mode], disabled: syncNeedsTime(mode) && !race.timed }))}
          onChange={(sync) => setSetting('race', { ...settings, sync })}
        />
        <p id={`${id}-sync-hint`} className="type-hint">
          {race.timed ? SYNC_HINTS[race.sync] : t('track.race.untimed')}
        </p>
      </div>

      {settings.enabled && (
        <>
          <div className="field">
            <label className="type-label" htmlFor={`${id}-camera`}>
              {t('track.race.cameraOn')}
            </label>
            <Select
              id={`${id}-camera`}
              value={camera}
              disabled={busy}
              options={[
                { value: 'premiere', label: tracks[0].name },
                ...tracks.slice(1).map((other) => ({ value: other.id, label: other.name })),
                ...RACE_CAMERAS.filter((c) => c !== 'premiere').map((c) => ({ value: c, label: RACE_CAMERA_LABELS[c] })),
              ]}
              onChange={followCamera}
            />
            <p className="type-hint">{t('track.race.cameraOnHint')}</p>
          </div>
          {/* the leaderboard of the film is set in Habillage › Compteurs, its one place */}
          <p className="type-hint">{tRich('track.race.boardWhere', { link: <SectionLink title="overlay.panel.counters" /> })}</p>
          <RaceBoard race={race} tracks={tracks} />
          <p className="type-hint">{t('track.race.gap')}</p>
        </>
      )}
    </div>
  )
}

/** « + Ajouter »: a menu to pick more GPX / FIT files or import Strava activities. */
function AddTracksMenu() {
  const t = useT()
  const loading = useAppStore((s) => s.loading)
  const [strava, setStrava] = useState(false)
  const [draw, setDraw] = useState(false)

  return (
    <>
      <Menu
        label={t('track.add.menu')}
        items={[
          { id: 'files', label: t('track.add.files'), icon: <Icon name="upload" size={18} />, onSelect: () => void chooseTracksToImport() },
          { id: 'strava', label: t('track.add.strava'), icon: <Icon name="route" size={18} />, onSelect: () => setStrava(true) },
          { id: 'draw', label: t('track.add.draw'), icon: <Icon name="spline" size={18} />, onSelect: () => setDraw(true) },
        ]}
        trigger={
          <Button size="sm" disabled={loading}>
            <Icon name="plus" size={16} />
            {t('track.add.button')}
          </Button>
        }
      />
      <StravaDialog open={strava} onClose={() => setStrava(false)} />
      <DrawRouteDialog open={draw} onClose={() => setDraw(false)} />
    </>
  )
}

/** « Enchaîner en un seul parcours » (2+ tracks): one continuous film instead of a ghost race. */
function ChainTracks({ tracks }: { tracks: readonly Track[] }) {
  const t = useT()
  const id = useId()
  const loading = useAppStore((s) => s.loading)
  return (
    <div className="field mt-3">
      <Button block onClick={() => chainLoadedTracks(tracks)} disabled={loading} aria-describedby={`${id}-hint`}>
        <Icon name="spline" size={16} />
        {t('track.chain.button')}
      </Button>
      <p id={`${id}-hint`} className="type-hint">
        {t('track.chain.hint')}
      </p>
    </div>
  )
}

/** Replace one track of the list by its new version (same id: estimated times or computed elevation written or cleared). */
function replaceTrack(next: Track): void {
  const { tracks, replaceTracks } = useAppStore.getState()
  replaceTracks(tracks.map((t) => (t.id === next.id ? next : t)))
}

/**
 * The figure of the marker while `id` is flown, stored as the activity of the track (`FIGURE_ACTIVITIES`). The marker
 * becomes a figure that follows the activity of each track; the figure it had for all of them stays on the others.
 */
function chooseTrackFigure(id: string, figure: MarkerFigure): void {
  const { tracks, settings, setSetting } = useAppStore.getState()
  const { marker } = settings
  const shared = marker.kind === 'figurine' && marker.figure !== 'auto' ? marker.figure : null
  useAppStore.setState({
    tracks: tracks.map((track) => {
      const chosen = track.id === id ? figure : shared
      return chosen ? { ...track, activityType: FIGURE_ACTIVITIES[chosen] } : track
    }),
  })
  if (marker.kind !== 'figurine' || marker.figure !== 'auto') setSetting('marker', { ...marker, kind: 'figurine', figure: 'auto' })
}

/** The activity of a track, with its figure: the marker's while the film flies it. */
function TrackActivity({ track, busy }: { track: Track; busy: boolean }) {
  const t = useT()
  const marker = useAppStore((s) => s.settings.marker)
  const figure = marker.kind === 'figurine' && marker.figure !== 'auto' ? marker.figure : figureOfActivity(track.activityType)
  return (
    <div className="col-span-3 col-start-2 mt-2 flex items-center gap-2" data-testid="track-activity">
      <FigureIcon figure={figure} />
      <Select<MarkerFigure>
        className="flex-1"
        aria-label={t('track.list.activityAria', { name: track.name })}
        value={figure}
        disabled={busy}
        options={MARKER_FIGURES.map((f) => ({ value: f, label: MARKER_FIGURE_LABELS[f] }))}
        onChange={(chosen) => chooseTrackFigure(track.id, chosen)}
      />
    </div>
  )
}

/** Departure shown when the form opens: the estimated one, else tomorrow at 8 h. */
function initialDeparture(track: Track): { day: string; time: string } {
  if (track.stats.startTime !== undefined) return localDayAndTime(track.stats.startTime)
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  return { day: localDayAndTime(tomorrow.getTime()).day, time: '08:00' }
}

/**
 * « Prévoir la sortie » (untimed or already estimated track): departure, activity and pace give estimated times on
 * every point, so the sun, the counters and the weather forecast follow the planned outing.
 */
function OutingPlanForm({ track }: { track: Track }) {
  const t = useT()
  const id = useId()
  const [departure, setDeparture] = useState(() => initialDeparture(track))
  const [activity, setActivity] = useState<PlanActivity>(() => planActivityOf(track.activityType))
  const [pace, setPace] = useState(1)
  const departureMs = localDepartureMs(departure.day, departure.time)
  const { startTime, endTime } = track.stats

  function apply(e: FormEvent) {
    e.preventDefault()
    if (departureMs === undefined) return
    replaceTrack(withEstimatedTimes(track, { activity, pace, departureMs, utcOffsetMin: localUtcOffsetMin(departureMs) }))
  }

  return (
    <details className="col-span-2 col-start-2 mt-2 border-t border-edge">
      <summary className="fold-head">
        {t('track.plan.title')}
        <Icon name="chevron-down" size={16} />
      </summary>
      <form className="flex flex-col gap-2 pb-1" onSubmit={apply}>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
          <div className="field">
            <label className="type-label" id={`${id}-day-label`} htmlFor={`${id}-day`}>
              {t('track.plan.date')}
            </label>
            <DateField
              id={`${id}-day`}
              aria-labelledby={`${id}-day-label`}
              required
              value={departure.day}
              onChange={(day) => setDeparture({ ...departure, day })}
            />
          </div>
          <div className="field">
            <label className="type-label" id={`${id}-time-label`} htmlFor={`${id}-time`}>
              {t('track.plan.departure')}
            </label>
            <TimeField
              id={`${id}-time`}
              aria-labelledby={`${id}-time-label`}
              required
              value={departure.time}
              onChange={(time) => setDeparture({ ...departure, time })}
            />
          </div>
        </div>
        <div className="field">
          <label className="type-label" htmlFor={`${id}-activity`}>
            {t('track.plan.activity')}
          </label>
          <Select
            id={`${id}-activity`}
            value={activity}
            options={PLAN_ACTIVITIES.map((a) => ({ value: a, label: PLAN_ACTIVITY_LABELS[a] }))}
            onChange={(a) => setActivity(a)}
          />
        </div>
        <div className="field">
          <span className="type-label">{t('track.plan.pace')}</span>
          <Slider
            aria-label={t('track.plan.pace')}
            aria-describedby={`${id}-pace-hint`}
            min={PACE_RANGE.min}
            max={PACE_RANGE.max}
            step={PACE_RANGE.step}
            value={pace}
            onChange={setPace}
            format={(v) => `×${formatNumber(v, 2)}`}
            wide={false}
          />
          <p id={`${id}-pace-hint`} className="type-hint">
            {t('track.plan.paceHint')}
          </p>
        </div>
        <Button variant="primary" block type="submit" disabled={departureMs === undefined}>
          {t('track.plan.compute')}
        </Button>
        {track.timesEstimated && startTime !== undefined && endTime !== undefined && (
          <>
            <p className="type-hint">{t('track.plan.times', { start: formatClock(startTime), end: formatClock(endTime) })}</p>
            <Button block onClick={() => replaceTrack(withoutTimes(track))}>
              {t('track.plan.clear')}
            </Button>
          </>
        )}
      </form>
    </details>
  )
}

/** The figures « Corriger les chiffres » offers, in the order of the closing card. */
const CORRECTED = STATS_OVERRIDE_KEYS
type Corrected = (typeof CORRECTED)[number]

/** « 12,4 » -> 12.4, NaN when it is not a number. */
function decimalOf(text: string): number {
  return /^\s*-?\d+([.,]\d*)?\s*$/.test(text) ? Number(text.trim().replace(',', '.')) : Number.NaN
}

/** « 5:30 », « 5 h 30 » or « 5 » (hours) -> seconds, NaN when it is not a duration. */
function durationOf(text: string): number {
  const m = /^\s*(\d+)\s*(?:[:h]\s*(\d{1,2})?)?\s*(?:min)?\s*$/i.exec(text)
  return m && (m[2] === undefined || Number(m[2]) < 60) ? (Number(m[1]) * 60 + Number(m[2] ?? 0)) * 60 : Number.NaN
}

/** Text of a figure in its field: km, m, h:mm, km/h. */
function entryOf(key: Corrected, value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return ''
  if (key === 'distanceM') return formatNumber(value / 1000, 1)
  if (key === 'durationS') {
    const minutes = Math.round(value / 60)
    return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`
  }
  return String(Math.round(value))
}

/** The text of every field for these corrections (empty: not corrected). */
function entriesOf(override: StatsOverride | undefined): Record<Corrected, string> {
  return Object.fromEntries(CORRECTED.map((k) => [k, entryOf(k, override?.[k])])) as Record<Corrected, string>
}

/** Value of a figure from its field's text; undefined when empty (the points' value), NaN when it does not read. */
function valueOf(key: Corrected, text: string): number | undefined {
  if (text.trim() === '') return undefined
  if (key === 'durationS') return durationOf(text)
  const n = decimalOf(text)
  if (key !== 'maxEle' && n < 0) return Number.NaN
  return key === 'distanceM' ? n * 1000 : n
}

/**
 * « Corriger les chiffres »: the distance, D+, highest point, time and top speed typed by hand over those of the points
 * (a summit the GPS missed), shown on the opening and closing cards and the poster. An empty field keeps the GPX value.
 */
function TrackCorrections({ track, busy }: { track: Track; busy: boolean }) {
  const t = useT()
  const id = useId()
  const recorded = useMemo(() => {
    const path = buildTrackPath(track)
    const speeds = track.segments.flatMap((s) => Array.from(metricValues(s.points, 'speed')))
    const top = speeds.reduce((max, v) => (Number.isFinite(v) && v > max ? v : max), Number.NEGATIVE_INFINITY)
    return {
      distanceM: path.lengthM,
      ascentM: track.stats.maxEle === undefined ? undefined : track.stats.ascentM,
      maxEle: track.stats.maxEle,
      durationS: track.stats.durationS,
      maxSpeedKmh: Number.isFinite(top) ? top : undefined,
    } satisfies Record<Corrected, number | undefined>
  }, [track])
  const [entries, setEntries] = useState(() => entriesOf(track.statsOverride))
  // an undo, a project opened: the fields follow the corrections stored
  const [stored, setStored] = useState(track.statsOverride)
  if (stored !== track.statsOverride) {
    setStored(track.statsOverride)
    setEntries(entriesOf(track.statsOverride))
  }
  const values = CORRECTED.map((k) => valueOf(k, entries[k]))
  const invalid = values.some((v) => v !== undefined && !Number.isFinite(v))
  const labels: Record<Corrected, string> = {
    distanceM: t('track.fix.distance'),
    ascentM: t('track.fix.ascent'),
    maxEle: t('track.fix.maxEle'),
    durationS: t('track.fix.duration'),
    maxSpeedKmh: t('track.fix.maxSpeed'),
  }

  function apply(e: FormEvent) {
    e.preventDefault()
    if (invalid) return
    const override = statsOverrideOf(Object.fromEntries(CORRECTED.map((k, i) => [k, values[i]])))
    useAppStore.getState().setTrackStatsOverride(track.id, override)
  }

  function clear() {
    useAppStore.getState().setTrackStatsOverride(track.id, undefined)
  }

  return (
    <details className="col-span-2 col-start-2 mt-2 border-t border-edge">
      <summary className="fold-head">
        {t('track.fix.title')}
        <Icon name="chevron-down" size={16} />
      </summary>
      <form className="flex flex-col gap-2 pb-1" onSubmit={apply}>
        <p id={`${id}-hint`} className="type-hint">
          {t('track.fix.hint')}
        </p>
        <div className="grid grid-cols-2 gap-2">
          {CORRECTED.map((k) => (
            <TextField
              key={k}
              label={labels[k]}
              value={entries[k]}
              placeholder={entryOf(k, recorded[k]) || '–'}
              disabled={busy}
              aria-describedby={`${id}-hint`}
              onChange={(text) => setEntries({ ...entries, [k]: text })}
            />
          ))}
        </div>
        {invalid && (
          <p className="type-hint" role="status">
            {t('track.fix.invalid')}
          </p>
        )}
        <Button variant="primary" block type="submit" disabled={busy || invalid}>
          {t('track.fix.apply')}
        </Button>
        {track.statsOverride && (
          <Button block disabled={busy} onClick={clear}>
            {t('track.fix.clear')}
          </Button>
        )}
      </form>
    </details>
  )
}

/**
 * Elevation read from the terrain (src/terrain/elevation.ts): « Calculer l'altitude » on a track with points without
 * one (the import computes it by itself when it costs few tiles), « Effacer l'altitude » on a track whose whole
 * elevation was computed.
 */
function TrackElevation({ track, busy }: { track: Track; busy: boolean }) {
  const t = useT()
  const terrainSourceId = useAppStore((s) => s.settings.terrainSourceId)
  const missing = useMemo(() => hasMissingElevation(track), [track])
  const [computing, setComputing] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  async function compute() {
    setComputing(true)
    setNote(null)
    try {
      const next = await computeTrackElevation(track, getTerrainSource(terrainSourceId))
      if (next === track) setNote(t('track.elevation.none'))
      // the track may have been removed or replaced meanwhile, or an export started
      else if (useAppStore.getState().tracks.includes(track) && !isExportBusy(useExportStore.getState().phase)) replaceTrack(next)
    } catch {
      setNote(t('track.elevation.offline'))
    } finally {
      setComputing(false)
    }
  }

  if (canClearTerrainElevation(track)) {
    return (
      <div className={ELEVATION}>
        <Button size="sm" disabled={busy} onClick={() => replaceTrack(withoutTerrainElevation(track))}>
          {t('track.elevation.clear')}
        </Button>
      </div>
    )
  }
  if (track.elevationEstimated || !missing) return null
  return (
    <div className={ELEVATION}>
      <Tip text={t('track.elevation.tip')}>
        <Button size="sm" disabled={busy || computing} onClick={() => void compute()}>
          {computing ? t('track.elevation.computing') : t('track.elevation.compute')}
        </Button>
      </Tip>
      {note && (
        <p className="type-hint" role="status">
          {note}
        </p>
      )}
    </div>
  )
}

/** « Calculer l'altitude » / « Effacer l'altitude » under a track card. */
const ELEVATION = 'col-span-2 col-start-2 mt-2 flex flex-wrap items-center gap-2'

/**
 * « Corriger les chiffres » and « Outils de la trace… » of a card. With several tracks they are folded behind one row, so
 * that the list stays short enough to read; a track alone shows them directly.
 */
function TrackActions({ track, busy, folded }: { track: Track; busy: boolean; folded: boolean }) {
  const t = useT()
  const rows = (
    <>
      <TrackCorrections track={track} busy={busy} />
      <TrackToolsButton track={track} busy={busy} />
    </>
  )
  if (!folded) return rows
  return (
    <Disclosure
      className="col-span-3 col-start-2 mt-2 border-t border-edge"
      headClassName="group fold-head w-full p-0"
      headTestId="track-actions"
      head={
        <>
          <span>
            {t('track.list.actions')}
            <span className="sr-only"> · {track.name}</span>
          </span>
          <span className="flex flex-none transition-ui group-aria-[expanded=false]:-rotate-90">
            <Icon name="chevron-down" size={16} />
          </span>
        </>
      }
    >
      {rows}
    </Disclosure>
  )
}

/** Touch: the handle is held this long before the card lifts (a shorter touch scrolls the panel). */
const LONG_PRESS_MS = 350
/** Travel of the pointer (px) that starts a drag with a mouse, and that cancels a long press on touch. */
const MOUSE_SLOP_PX = 4
const TOUCH_SLOP_PX = 8
/** The panel scrolls by itself when the pointer is this close to its top or bottom (px). */
const EDGE_SCROLL_PX = 40

/** A drag of a card in progress: `to` is the place it would take (among the others) if released now. */
interface ListDrag {
  id: string
  touch: boolean
  startY: number
  scroll0: number
  y: number
  to: number
  active: boolean
  timer: number
  frame: number
  timeMs: number
}

/** The nearest ancestor that scrolls vertically. */
function scrollParentOf(el: HTMLElement | null): HTMLElement | null {
  for (let node = el?.parentElement ?? null; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node)
    if (overflowY === 'auto' || overflowY === 'scroll') return node
  }
  return null
}

/*
 * A card per track: colour dot, name and facts on the left, the actions on the right (a grid of four columns, the dot and the
 * buttons over both lines). « À la suite »: `data-sortable` makes room for the handle; a lifted card (`data-lifted`) floats
 * above the others, and `data-drop` draws the insertion line in the gap before or after it.
 */
const CARD =
  'group relative grid grid-cols-[12px_minmax(0,1fr)_auto_auto] grid-rows-[auto_auto] items-center gap-x-2 rounded-md border border-edge bg-surface-control px-3 py-2 shadow-card dark:bg-surface-card data-[sortable]:pl-8 ' +
  'data-[lifted]:z-2 data-[lifted]:cursor-grabbing data-[lifted]:shadow-pop ' +
  'data-[drop=after]:after:absolute data-[drop=after]:after:inset-x-0 data-[drop=after]:after:-bottom-1.5 data-[drop=after]:after:h-[3px] data-[drop=after]:after:rounded-[2px] data-[drop=after]:after:bg-brand ' +
  'data-[drop=before]:before:absolute data-[drop=before]:before:inset-x-0 data-[drop=before]:before:-top-1.5 data-[drop=before]:before:h-[3px] data-[drop=before]:before:rounded-[2px] data-[drop=before]:before:bg-brand'
/** The handle: the only part of a card that does not scroll the panel under a finger; above the touch area of the colour dot next to it. */
const HANDLE =
  'absolute inset-y-0 left-0 z-1 grid w-7 cursor-grab touch-none place-items-center rounded-l-md p-0 text-text-2 select-none [-webkit-touch-callout:none] ' +
  'group-data-[lifted]:cursor-grabbing disabled:cursor-not-allowed'
const CARD_BUTTON = 'row-span-2 row-start-1 size-7 min-w-7 text-text-2 enabled:hover:text-text-1 enabled:[--button-bg-hover:var(--line)] touch:size-11'

/**
 * One card per imported track, with a delete button; « À la suite »: the cards are the stages in order, moved by their
 * handle (mouse, or touch after a long press), by Alt + ↑ ↓, or sorted by date. Chaining and « Plusieurs traces » from
 * two tracks.
 */
export function TrackList() {
  const t = useT()
  const tracks = useAppStore((s) => s.tracks)
  const race = useAppStore((s) => s.settings.race)
  const setTrackColor = useAppStore((s) => s.setTrackColor)
  const flyTrack = useAppStore((s) => s.flyTrack)
  // the stages are moved by hand « À la suite »; a « Bilan » has the order of the dates
  const bilan = useAppStore((s) => playsBilan(s.settings.race, s.tracks.length))
  const inSequence = useAppStore((s) => playsInSequence(s.settings.race, s.tracks.length) && !playsBilan(s.settings.race, s.tracks.length))
  const busy = useExportStore((s) => isExportBusy(s.phase))
  // the last track goes with the project: not under a batch or a render queue, which show it between two films
  const batching = useBatchStore((s) => s.phase === 'running')
  /** « Fermer sans enregistrer ? » in place, when removing the last track would lose changes */
  const [question, setQuestion] = useState<{ answer(a: CloseAnswer): void } | null>(null)
  const ask = () =>
    new Promise<CloseAnswer>((resolve) =>
      setQuestion({
        answer(a) {
          setQuestion(null)
          resolve(a)
        },
      }),
    )
  // the question is about the project it was asked for: other tracks, or an export, cancel it
  useEffect(() => {
    if (!question) return
    if (busy || batching) {
      question.answer('cancel')
      return
    }
    return useAppStore.subscribe((state, previous) => {
      if (state.tracks !== previous.tracks) question.answer('cancel')
    })
  }, [question, busy, batching])
  /** the list in the order of the stages « À la suite », the list order otherwise */
  const shown = useMemo(() => orderedTracks(tracks, race), [tracks, race])
  const listRef = useRef<HTMLUListElement>(null)
  const dragRef = useRef<ListDrag | null>(null)
  /** the card lifted, how far the pointer took it, and the place it would take */
  const [drag, setDrag] = useState<{ id: string; dy: number; to: number } | null>(null)
  const [announcement, setAnnouncement] = useState('')
  /** the handle to focus again once the list is drawn in its new order (a moved node loses the focus) */
  const focusRef = useRef<string | null>(null)
  useEffect(() => {
    const id = focusRef.current
    focusRef.current = null
    if (id) [...(listRef.current?.querySelectorAll<HTMLElement>('[data-handle]') ?? [])].find((h) => h.dataset.id === id)?.focus()
  })

  const endDrag = () => {
    const d = dragRef.current
    dragRef.current = null
    if (d) {
      clearTimeout(d.timer)
      cancelAnimationFrame(d.frame)
    }
    setDrag(null)
    return d
  }
  useEffect(() => () => void endDrag(), [])
  const lifted = drag !== null
  useEffect(() => {
    if (!lifted) return
    // Escape puts the lifted card back
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') endDrag()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lifted])

  const move = (track: Track, to: number) => {
    if (!reorderTracks(track.id, to)) return
    focusRef.current = track.id
    setAnnouncement(t('track.list.moved', { name: track.name, position: Math.min(shown.length, Math.max(1, to + 1)), total: shown.length }))
  }

  /** the pointer is at `clientY`: the place it leaves the lifted card, and how far it has taken it (the panel may have scrolled) */
  const follow = (clientY: number) => {
    const d = dragRef.current
    const list = listRef.current
    if (!d?.active || !list) return
    d.y = clientY
    const centres = [...list.children]
      .filter((li) => (li as HTMLElement).dataset.id !== d.id)
      .map((li) => {
        const r = li.getBoundingClientRect()
        return r.top + r.height / 2
      })
    d.to = dropIndexAt(centres, clientY)
    const dy = clientY - d.startY + ((scrollParentOf(list)?.scrollTop ?? 0) - d.scroll0)
    setDrag((was) => (was && was.dy === dy && was.to === d.to ? was : { id: d.id, dy, to: d.to }))
  }
  /** the card is lifted: the pointer moves it, and the panel scrolls by itself while the pointer is at its edge */
  const lift = () => {
    const d = dragRef.current
    if (!d || d.active) return
    d.active = true
    navigator.vibrate?.(15)
    const tick = (now: number) => {
      const current = dragRef.current
      if (!current?.active) return
      const scroller = scrollParentOf(listRef.current)
      const dt = current.timeMs > 0 ? Math.min(0.05, (now - current.timeMs) / 1000) : 0
      current.timeMs = now
      if (scroller) {
        const rect = scroller.getBoundingClientRect()
        const speed = edgeScrollSpeed(current.y, rect.top, rect.bottom, EDGE_SCROLL_PX, 600)
        const before = scroller.scrollTop
        if (speed !== 0) scroller.scrollTop += speed * dt
        if (scroller.scrollTop !== before) follow(current.y)
      }
      current.frame = requestAnimationFrame(tick)
    }
    d.frame = requestAnimationFrame(tick)
    follow(d.y)
  }
  const onHandleDown = (e: ReactPointerEvent<HTMLButtonElement>, track: Track) => {
    if (e.button !== 0 || !e.isPrimary || busy || dragRef.current) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const touch = e.pointerType === 'touch'
    const scroll0 = scrollParentOf(listRef.current)?.scrollTop ?? 0
    const d: ListDrag = {
      id: track.id,
      touch,
      startY: e.clientY,
      scroll0,
      y: e.clientY,
      to: shown.indexOf(track),
      active: false,
      timer: 0,
      frame: 0,
      timeMs: 0,
    }
    dragRef.current = d
    // a finger has to hold: a slide is the scroll of the panel
    if (touch) d.timer = window.setTimeout(lift, LONG_PRESS_MS)
  }
  const onHandleMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current
    if (!d) return
    d.y = e.clientY
    if (d.active) return follow(e.clientY)
    if (Math.abs(e.clientY - d.startY) <= (d.touch ? TOUCH_SLOP_PX : MOUSE_SLOP_PX)) return
    if (d.touch) endDrag()
    else lift()
  }
  const onHandleUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = endDrag()
    if (!d?.active || e.type !== 'pointerup') return
    const track = shown.find((other) => other.id === d.id)
    if (track) move(track, d.to)
  }
  const onKeyDown = (e: ReactKeyboardEvent<HTMLLIElement>, track: Track, index: number) => {
    if (!inSequence || busy || !e.altKey || e.ctrlKey || e.metaKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || isTextEntry(e.target)) return
    e.preventDefault()
    move(track, index + (e.key === 'ArrowUp' ? -1 : 1))
  }

  const others = drag ? shown.filter((other) => other.id !== drag.id) : []
  /** the card the insertion line is drawn against, and on which side */
  const dropMark =
    drag && others.length > 0 && drag.to !== shown.findIndex((other) => other.id === drag.id)
      ? drag.to < others.length
        ? { id: others[drag.to].id, side: 'before' }
        : { id: others[others.length - 1].id, side: 'after' }
      : null
  const sortedByDate = idsByDate(shown).every((id, k) => id === shown[k].id)

  return (
    <section aria-labelledby="tracks-title">
      <div className="panel-head mb-1 justify-between">
        <h2 id="tracks-title" className="panel-title">
          {t('track.list.title')}
        </h2>
        <AddTracksMenu />
      </div>
      {question && (
        <div className="mb-2 flex flex-col gap-2 rounded-md bg-surface-card p-3">
          <p className="type-hint" role="alert">
            <strong>{t('project.library.closeQuestion')}</strong> {unsavedChangesText()}
          </p>
          <Button autoFocus onClick={() => question.answer('save')}>
            {t('common.save')}
          </Button>
          <Button onClick={() => question.answer('close')}>{t('project.library.closeNoSave')}</Button>
          <Button onClick={() => question.answer('cancel')}>{t('common.cancel')}</Button>
        </div>
      )}
      {tracks.length === 0 ? (
        <p className="rounded-md bg-surface-card p-3 text-center text-body text-text-2">{t('track.list.empty')}</p>
      ) : (
        <ul className="flex flex-col gap-2" ref={listRef}>
          {shown.map((track, index) => (
            <li
              key={track.id}
              data-id={track.id}
              data-testid="track-card"
              data-sortable={inSequence ? '' : undefined}
              data-lifted={drag?.id === track.id ? '' : undefined}
              data-drop={dropMark?.id === track.id ? dropMark.side : undefined}
              className={CARD}
              style={drag?.id === track.id ? { transform: `translateY(${drag.dy}px)` } : undefined}
              onKeyDown={(e) => onKeyDown(e, track, index)}
            >
              {inSequence && (
                <Tip text={t('track.list.moveTip')} side="right">
                  <button
                    type="button"
                    className={HANDLE}
                    data-handle=""
                    data-id={track.id}
                    aria-label={t('track.list.moveAria', { name: track.name })}
                    aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                    disabled={busy}
                    onPointerDown={(e) => onHandleDown(e, track)}
                    onPointerMove={onHandleMove}
                    onPointerUp={onHandleUp}
                    onPointerCancel={onHandleUp}
                    onContextMenu={(e) => e.preventDefault()}
                  >
                    <Icon name="grip-vertical" size={16} />
                  </button>
                </Tip>
              )}
              <Tip text={t('track.list.colorTip')}>
                <ColorField
                  dot
                  className="row-span-2"
                  label={t('track.list.colorAria', { name: track.name })}
                  value={track.color}
                  onChange={(color) => setTrackColor(track.id, color)}
                />
              </Tip>
              <span className="col-start-2 truncate text-body font-semibold text-text-1" data-testid="track-name" title={track.name}>
                {track.name}
              </span>
              {index > 0 && inSequence && (
                <Tip text={t('track.list.upTip')} side="left">
                  <Button
                    variant="icon"
                    className={`${CARD_BUTTON} col-start-3`}
                    aria-label={t('track.list.upAria', { name: track.name })}
                    disabled={busy}
                    onClick={() => move(track, index - 1)}
                  >
                    <Icon name="chevron-up" size={16} />
                  </Button>
                </Tip>
              )}
              {index > 0 && !inSequence && !bilan && (
                <Tip text={t('track.list.flyTip')} side="left">
                  <Button
                    variant="icon"
                    className={`${CARD_BUTTON} col-start-3`}
                    aria-label={t('track.list.flyAria', { name: track.name })}
                    disabled={busy}
                    onClick={() => flyTrack(track.id)}
                  >
                    <Icon name="navigation" size={16} />
                  </Button>
                </Tip>
              )}
              <Tip text={t('common.delete')} side="left">
                <Button
                  variant="icon"
                  className={`${CARD_BUTTON} col-start-4`}
                  aria-label={t('track.list.deleteAria', { name: track.name })}
                  disabled={busy || batching}
                  onClick={() => void removeTrackOrCloseProject(track.id, ask)}
                >
                  <Icon name="x" size={16} />
                </Button>
              </Tip>
              <span className="col-start-2 type-hint tabular-nums">
                {formatTrackSummary(correctedStats(track))}
                {track.statsOverride && (
                  <span className="ml-2 font-semibold text-(--text-info)" data-testid="track-badge">
                    {t('track.list.corrected')}
                  </span>
                )}
                {track.timesEstimated && (
                  <span className="ml-2 font-semibold text-(--text-info)" data-testid="track-badge">
                    {t('track.list.timesEstimated')}
                  </span>
                )}
                {track.elevationEstimated && (
                  <span className="ml-2 font-semibold text-(--text-info)" data-testid="track-badge" title={t('track.list.elevationTip')}>
                    {track.elevationEstimated === 'all' ? t('track.list.elevationAll') : t('track.list.elevationSome')}
                  </span>
                )}
              </span>
              {(inSequence || race.enabled) && <TrackActivity track={track} busy={busy} />}
              <TrackElevation track={track} busy={busy} />
              <TrackActions track={track} busy={busy} folded={tracks.length > 1} />
              {(track.timesEstimated || track.stats.startTime === undefined) && <OutingPlanForm track={track} />}
            </li>
          ))}
        </ul>
      )}
      {inSequence && (
        <Tip text={t('track.list.sortTip')}>
          <Button
            size="sm"
            className="mt-2"
            disabled={busy || sortedByDate}
            onClick={() => {
              if (orderTracksByDate()) setAnnouncement(t('track.list.sorted'))
            }}
          >
            {t('track.list.sort')}
          </Button>
        </Tip>
      )}
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
      {tracks.length >= 2 && (
        <>
          <ChainTracks tracks={tracks} />
          <RacePanel tracks={tracks} />
        </>
      )}
    </section>
  )
}
