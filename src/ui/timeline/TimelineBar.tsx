/**
 * The bar of the timeline: play, stop, the readouts, the tools (sound, playback speed, zoom, work area, magnet) and the
 * film options, or the three named buttons of a phone upright; then the button that folds the lanes. Apart from
 * Timeline.tsx: it draws what the timeline gives it and reads its own preferences.
 */
import type { ReactNode } from 'react'
import { useMusicPreview } from '../../film/audio'
import type { FilmClock, FilmClockFor } from '../../film/clock'
import { clipHasSound } from '../../film/model'
import { PARAM_LANE_LABELS } from '../../film/paramKeys'
import type { Film } from '../../film/model'
import { ZOOM_RANGE, formatFilmTime } from '../../film/timeline'
import { clampWorkArea, markIn, markOut } from '../../film/workArea'
import { openExportDock } from '../shell'
import { buildTrackPath } from '../../flyover/path'
import type { ElevationProfile } from '../../flyover/path'
import { modifiedSettings } from '../../project/apply'
import { getSettingsHistory } from '../../project/history'
import { editFilm, setAutoStops, setAutoStopsPlaces } from '../../scene/usePacing'
import { useAppStore } from '../../state/store'
import type { Playback } from '../../state/store'
import { formatNumber } from '../format'
import { t as translate, useT } from '../../i18n'
import { Icon } from '../icons'
import type { IconName } from '../icons'
import { KeyGroup } from '../KeyControls'
import { resetWithUndo } from '../ModifiedMarker'
import { setPreferences, usePreferences } from '../preferences'
import { withShortcut } from '../shortcuts'
import { showToast } from '../toast'
import { Button, Checkbox, Popover, Select, Slider, Tip } from '../primitives'
import { PILL, PILL_LIGHT, BAR_PLAY, CHECKBOX_ON_DARK, SPEEDS, BUTTON_ZOOM, ZOOM_SLIDER_STEPS, zoomToSlider, sliderToZoom } from './constants'
import { AddSheet } from './AddSheet'
import type { AddStop, AddTile } from './AddSheet'
import { PlayheadReadouts } from './PlayheadParts'

interface BarButtonProps {
  icon: IconName
  /** layout only (hidden on the centred timeline...) */
  className?: string
  /** accessible name, also the tooltip unless `tip` is given (with the shortcut) */
  name: string
  tip?: string
  onClick(): void
  disabled?: boolean
  /** the state the button acts on is on (the diamond is filled); the name already says what a click does */
  on?: boolean
}

/** Icon button of the bar: icon only, its name as tooltip and accessible name. */
function BarButton({ icon, name, tip = name, onClick, disabled, on, className }: BarButtonProps) {
  return (
    <Tip text={tip} side="top">
      <Button
        variant="icon"
        className={['btn-chrome', on && 'text-accent-light [&_svg]:fill-current', className].filter(Boolean).join(' ')}
        onClick={onClick}
        disabled={disabled}
        aria-label={name}
      >
        <Icon name={icon} size={18} />
      </Button>
    </Tip>
  )
}

/**
 * « Options » of the film, in a small panel over the bar: the music lowered under the videos (the whole film),
 * automatic stops, the reset of the whole film once it is modified. `sheet`: a bottom sheet (the centred timeline of a phone).
 */
function FilmOptions({
  autoStops,
  autoStopsPlaces,
  onAutoStops,
  sheet,
  extra,
  zone,
}: {
  autoStops: boolean
  autoStopsPlaces: boolean
  onAutoStops(on: boolean): void
  sheet: boolean
  /** a phone upright: the playback speed, the sound and the snapping, which have no button of their own there */
  extra?: ReactNode
  /** the work area, in every layout: the only way to it without a keyboard or a right click; `close` shuts the panel */
  zone(close: () => void): ReactNode
}) {
  const t = useT()
  const modified = useAppStore((s) => modifiedSettings(s.settings, ['film']).length > 0)
  const duckMusic = useAppStore((s) => s.settings.film.duckMusic)
  // the music goes down under a video with sound (film/audio.ts): both are needed for the setting to act
  const duckActs = useAppStore((s) => s.settings.film.audio.length > 0 && s.settings.film.media.some(clipHasSound))
  return (
    <Popover
      label={t('timeline.options.title')}
      placement="top end"
      width={260}
      sheet={sheet}
      trigger={
        <Tip text={t('timeline.options.title')} side="top" align="end">
          <Button variant="icon" className={sheet ? undefined : 'btn-chrome'} aria-label={t('timeline.options.title')}>
            <Icon name="ellipsis" size={18} />
            {modified && (
              <>
                <span className="absolute top-[3px] right-0.5 size-[7px] rounded-full bg-amber-light" />
                <span className="sr-only">{t('common.modified.srOnly')}</span>
              </>
            )}
          </Button>
        </Tip>
      }
    >
      {(close) => (
        <div className="flex flex-col items-start gap-2 p-3 text-body">
          <p className="font-heading text-body font-semibold">{t('timeline.options.title')}</p>
          {extra}
          {zone(close)}
          {duckActs && (
            <Checkbox className={CHECKBOX_ON_DARK} checked={duckMusic} onChange={(on) => editFilm((f) => ({ film: { ...f, duckMusic: on } }))}>
              {t('inspector.music.duck')}
            </Checkbox>
          )}
          <Checkbox className={CHECKBOX_ON_DARK} checked={autoStops} onChange={onAutoStops}>
            {t('timeline.options.autoStops')}
          </Checkbox>
          <Checkbox className={`${CHECKBOX_ON_DARK} ml-6`} checked={autoStopsPlaces} disabled={!autoStops} onChange={setAutoStopsPlaces}>
            {t('timeline.options.autoStopsPlaces')}
          </Checkbox>
          <p className="text-hint text-glacier">{t('timeline.options.autoStopsHint')}</p>
          {modified && (
            <>
              <span className="h-px w-full bg-white/10" aria-hidden="true" />
              <Tip text={t('timeline.options.resetTip')} side="top">
                <Button size="sm" onClick={() => resetWithUndo(['film'])}>
                  {t('timeline.options.reset')}
                </Button>
              </Tip>
            </>
          )}
        </div>
      )}
    </Popover>
  )
}

/** « Arrêts automatiques »: switched on, the stops made by hand go (one undo step), and the message says so, with « Annuler ». */
function switchAutoStops(on: boolean): void {
  const own = on ? useAppStore.getState().settings.film.stops.length : 0
  setAutoStops(on)
  if (own === 0) return
  const after = useAppStore.getState().settings
  showToast({
    kind: 'info',
    text: translate('timeline.options.autoStopsReplaced', { count: own }),
    // only while nothing else has changed since: it never undoes a later step
    action: {
      label: translate('common.undo'),
      run: () => {
        if (useAppStore.getState().settings === after) getSettingsHistory().undo()
      },
    },
  })
}

/** `seek`, `zoomBy`, `zoomToSelection`, `fitZoom`: the timeline's; `addTiles`, `addStops`: what « Ajouter » lists; `lanesId`: the element the fold button controls. */
export function TimelineBar({
  centred,
  collapsed,
  playing,
  speed,
  frozenPlayback,
  frozenS,
  clock,
  track,
  path,
  profile,
  film,
  workSpan,
  zoom,
  hasTrack,
  addTiles,
  addStops,
  lanesId,
  seek,
  zoomBy,
  zoomToSelection,
  fitZoom,
  onToggleFold,
}: {
  centred: boolean
  collapsed: boolean
  playing: boolean
  speed: Playback['speed']
  frozenPlayback: Playback | null
  frozenS: number | undefined
  clock: FilmClock
  track: NonNullable<FilmClockFor['track']>
  path: ReturnType<typeof buildTrackPath>
  profile: ElevationProfile | undefined
  film: Film
  workSpan: ReturnType<typeof clampWorkArea>
  zoom: number
  hasTrack: boolean
  addTiles: readonly AddTile[]
  addStops: readonly AddStop[]
  lanesId: string
  seek(timeS: number): void
  zoomBy(factor: number): void
  zoomToSelection(): void
  fitZoom(): void
  onToggleFold(): void
}) {
  const t = useT()
  const timelineClock = usePreferences((s) => s.timelineClock)
  const magnet = usePreferences((s) => s.timelineMagnet)
  const frameTimecode = usePreferences((s) => s.timelineFrames)
  const fps = useAppStore((s) => s.settings.video.fps)
  const setPlaying = useAppStore((s) => s.setPlaying)
  const setSpeed = useAppStore((s) => s.setSpeed)
  const muted = useMusicPreview((s) => s.muted)
  const setWorkArea = useAppStore((s) => s.setWorkArea)
  /** the in or the out point of the work area at the playhead, as the keys I and O do */
  const mark = (end: 'in' | 'out') => {
    const { playback } = useAppStore.getState()
    const total = clock.totalTime()
    const playhead = Math.min(playback.timeS ?? clock.timeAtProgress(playback.progress), total)
    setWorkArea((end === 'in' ? markIn : markOut)(workSpan, playhead, total))
  }
  /** « Exporter l'extrait »: the export drawer, its « Étendue » on the work area */
  const exportZone = () => {
    useAppStore.getState().askExportZone()
    openExportDock()
  }
  /**
   * The work area in « Options du film ». Its rows never move (the buttons of a missing area are disabled), and each
   * action closes the panel: on a phone it covers the ruler, where the result shows.
   */
  const zone = (close: () => void) => {
    const then = (act: () => void) => () => {
      act()
      close()
    }
    return (
      <div className="flex w-full flex-col gap-2" role="group" aria-label={t('timeline.workArea.title')}>
        <span>
          {workSpan ? t('timeline.workArea.span', { from: formatFilmTime(workSpan.inS), to: formatFilmTime(workSpan.outS) }) : t('timeline.workArea.none')}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" aria-label={t('timeline.menu.markIn')} onClick={then(() => mark('in'))}>
            {t('timeline.workArea.markIn')}
          </Button>
          <Button size="sm" aria-label={t('timeline.menu.markOut')} onClick={then(() => mark('out'))}>
            {t('timeline.workArea.markOut')}
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={!workSpan} onClick={then(exportZone)}>
            <Icon name="download" size={16} />
            {t('timeline.workArea.export')}
          </Button>
          <Button size="sm" disabled={!workSpan} aria-label={t('timeline.workArea.clear')} onClick={then(() => setWorkArea(null))}>
            {t('timeline.workArea.clearShort')}
          </Button>
        </div>
        <span className="h-px w-full bg-white/10" aria-hidden="true" />
      </div>
    )
  }
  const lengthM = track.stats.distanceM
  return (
    <div
      className={`flex items-center gap-x-2 gap-y-1 px-2 ${centred ? 'h-[var(--phone-transport-h,52px)] flex-nowrap' : 'flex-wrap py-1 phone-landscape:shrink-0 phone-landscape:flex-nowrap phone-landscape:overflow-x-auto phone-landscape:[scrollbar-width:none]'}`}
      data-testid="timeline-bar"
      data-timeline-bar=""
    >
      <Tip text={withShortcut(playing ? t('timeline.bar.pauseTip') : t('timeline.bar.playTip'), 'play')} side="top" align="start">
        <Button
          variant="icon"
          className={`${BAR_PLAY}${centred ? ' rounded-full' : ''}`}
          onClick={() => setPlaying(!playing)}
          aria-label={playing ? t('timeline.bar.pause') : t('timeline.bar.play')}
        >
          <Icon name={playing ? 'pause' : 'play'} size={16} />
        </Button>
      </Tip>
      <BarButton
        icon="square"
        className={centred ? 'hidden' : collapsed ? 'phone-any:hidden' : undefined}
        name={t('timeline.bar.stop')}
        onClick={() => {
          setPlaying(false)
          seek(0)
        }}
      />
      <PlayheadReadouts
        frozen={frozenPlayback}
        clock={clock}
        path={path}
        profile={profile}
        lengthM={lengthM}
        recorded={timelineClock && track.stats.startTime !== undefined}
        frameTimecode={frameTimecode}
        fps={fps}
        centred={centred}
        collapsed={collapsed}
      />
      <span className={centred ? 'hidden' : 'flex-1 basis-0'} />
      {/* a phone upright: three buttons, all in sight (a row that scrolled hid what it held); the keys are an icon, as in video editors */}
      {centred && (
        <div className="flex min-w-0 flex-auto items-center justify-end gap-1.5" data-testid="timeline-tools">
          <Popover
            label={t('timeline.bar.keys')}
            placement="top end"
            sheet
            trigger={
              <Button size="sm" className={PILL} aria-label={t('timeline.bar.keys')}>
                <Icon name="diamond-plus" size={20} />
              </Button>
            }
          >
            <div className="flex flex-col gap-2 p-3 text-body text-white">
              <p className="font-heading text-body font-semibold">{t('timeline.bar.keys')}</p>
              {[
                { label: t('timeline.lane.shots'), target: { kind: 'camera' } as const },
                { label: PARAM_LANE_LABELS.speed, target: { kind: 'param', param: 'speed' } as const },
              ].map(({ label, target }) => (
                // `size-11` follows the scaled rem of a phone (38 px): the buttons are held to 44 px
                <div key={label} className="flex items-center justify-between gap-3 [&_button]:size-[44px]">
                  <span className="font-semibold text-glacier">{label}</span>
                  <KeyGroup target={target} clock={clock} timeS={frozenS} disabled={!hasTrack} look="bar" />
                </div>
              ))}
            </div>
          </Popover>
          <AddSheet
            tiles={addTiles}
            stops={addStops}
            trigger={
              <Button size="sm" className={PILL_LIGHT}>
                <Icon name="plus" size={15} />
                {t('timeline.bar.add')}
              </Button>
            }
          />
          <FilmOptions
            autoStops={film.autoStops}
            autoStopsPlaces={film.autoStopsPlaces === true}
            onAutoStops={switchAutoStops}
            sheet
            zone={zone}
            extra={
              <>
                <div className="flex w-full items-center justify-between gap-3">
                  <span>{t('timeline.bar.speed')}</span>
                  <Select
                    look="bar"
                    aria-label={t('timeline.bar.speed')}
                    value={speed}
                    options={SPEEDS.map((value) => ({ value, label: `×${formatNumber(value, value % 1 === 0 ? 0 : 1)}` }))}
                    onChange={setSpeed}
                  />
                </div>
                {(film.audio.length > 0 || film.media.some(clipHasSound)) && (
                  <Checkbox className={CHECKBOX_ON_DARK} checked={muted} onChange={(on) => useMusicPreview.getState().setMuted(on)}>
                    {t('timeline.bar.mute')}
                  </Checkbox>
                )}
                <Checkbox className={CHECKBOX_ON_DARK} checked={magnet} onChange={(on) => setPreferences({ timelineMagnet: on })}>
                  {t('timeline.magnet.label')}
                </Checkbox>
                <span className="h-px w-full bg-white/10" aria-hidden="true" />
              </>
            }
          />
        </div>
      )}
      {!centred && (
        <div className={`contents${collapsed ? ' phone-any:hidden' : ''}`} data-testid="timeline-tools">
          {(film.audio.length > 0 || film.media.some(clipHasSound)) && (
            <BarButton
              icon={muted ? 'volume-x' : 'volume-2'}
              name={muted ? t('timeline.bar.unmute') : t('timeline.bar.mute')}
              tip={muted ? t('timeline.bar.unmuteTip') : t('timeline.bar.muteTip')}
              onClick={() => useMusicPreview.getState().setMuted(!muted)}
            />
          )}
          <Select
            look="bar"
            aria-label={t('timeline.bar.speed')}
            value={speed}
            options={SPEEDS.map((value) => ({ value, label: `×${formatNumber(value, value % 1 === 0 ? 0 : 1)}` }))}
            onChange={setSpeed}
          />
          <div className={centred ? 'hidden' : 'flex items-center gap-0.5'} role="group" aria-label={t('timeline.zoom.group')}>
            <BarButton
              icon="zoom-out"
              name={t('timeline.zoom.out')}
              tip={withShortcut(t('timeline.zoom.out'), 'zoom')}
              onClick={() => zoomBy(1 / BUTTON_ZOOM)}
              disabled={zoom <= ZOOM_RANGE.min}
            />
            <Slider
              className="mx-0.5 w-22 [--slider-accent:var(--color-accent-light)] @max-[1200px]/film-tl:w-16"
              min={0}
              max={ZOOM_SLIDER_STEPS}
              step={1}
              value={zoomToSlider(zoom)}
              aria-label={t('timeline.zoom.slider')}
              spoken={() => `×${formatNumber(zoom, 1)}`}
              onChange={(v) => zoomBy(sliderToZoom(v) / zoom)}
            />
            <BarButton
              icon="zoom-in"
              name={t('timeline.zoom.in')}
              tip={withShortcut(t('timeline.zoom.in'), 'zoom')}
              onClick={() => zoomBy(BUTTON_ZOOM)}
              disabled={zoom >= ZOOM_RANGE.max}
            />
            <BarButton
              icon="maximize"
              name={t('timeline.zoom.selection')}
              tip={withShortcut(t('timeline.zoom.selectionTip'), 'zoom-selection')}
              onClick={() => zoomToSelection()}
              disabled={!hasTrack}
            />
            <BarButton
              icon="move-horizontal"
              name={t('timeline.zoom.fit')}
              tip={t('timeline.zoom.fitTip')}
              onClick={fitZoom}
              disabled={zoom <= ZOOM_RANGE.min}
            />
          </div>
          {workSpan && (
            <BarButton
              icon="download"
              name={t('timeline.workArea.export')}
              tip={t('timeline.workArea.exportTip')}
              className="phone-landscape:hidden"
              onClick={exportZone}
            />
          )}
          {workSpan && (
            <BarButton
              icon="x"
              name={t('timeline.workArea.clear')}
              tip={t('timeline.workArea.clearTip', { from: formatFilmTime(workSpan.inS), to: formatFilmTime(workSpan.outS) })}
              onClick={() => setWorkArea(null)}
            />
          )}
          <BarButton
            icon="magnet"
            name={magnet ? t('timeline.magnet.off') : t('timeline.magnet.on')}
            tip={magnet ? t('timeline.magnet.onTip') : t('timeline.magnet.offTip')}
            on={magnet}
            onClick={() => setPreferences({ timelineMagnet: !magnet })}
          />
          <FilmOptions autoStops={film.autoStops} autoStopsPlaces={film.autoStopsPlaces === true} onAutoStops={switchAutoStops} sheet={false} zone={zone} />
        </div>
      )}
      <Tip text={collapsed ? t('timeline.fold.unfold') : t('timeline.fold.fold')} side="top" align="end">
        <Button
          variant="icon"
          className={centred ? 'btn-chrome hidden' : 'btn-chrome'}
          onClick={onToggleFold}
          aria-expanded={!collapsed}
          aria-controls={lanesId}
          aria-label={collapsed ? t('timeline.fold.unfold') : t('timeline.fold.fold')}
        >
          <Icon name={collapsed ? 'panel-bottom-open' : 'panel-bottom-close'} size={18} />
        </Button>
      </Tip>
    </div>
  )
}
