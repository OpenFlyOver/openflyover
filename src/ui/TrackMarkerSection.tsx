import { useId, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { KEY_SETTINGS, junctionsM, withKey } from '../film/markerKeys'
import { useMediaStore } from '../film/media'
import { updateMarkerKey } from '../film/timeline'
import { splitPatch } from './keyPatch'
import { t as translate, useT } from '../i18n'
import { TRACK_COLOR_MODES, TRACK_METRICS, hasMetric } from '../flyover/trackColor'
import type { TrackMetric } from '../flyover/trackColor'
import { playsBilan } from '../flyover/sequence'
import { OVERLAY_ANCHOR_LABELS } from '../overlay/settings'
import { getPlatform } from '../platform'
import { fileToAvatarDataUrl } from '../scene/markerBadge'
import { MARKER_VALUE_IDS } from '../scene/markerValue'
import { FigureIcon } from './FigureIcon'
import {
  DEFAULT_MARKER,
  figureOfActivity,
  MARKER_BALL_STYLE_LABELS,
  MARKER_MODEL_COLOR_LABELS,
  MARKER_MODEL_COLORS,
  MARKER_BALL_STYLES,
  MARKER_FIGURE_CHOICES,
  MARKER_FIGURE_LABELS,
  MARKER_KIND_LABELS,
  MARKER_KINDS,
  MARKER_LABEL_MAX_CHARS,
  MARKER_LABEL_MODE_LABELS,
  MARKER_LABEL_MODES,
  MARKER_SHAPE_LABELS,
  MARKER_SHAPES,
  MARKER_SIZE_RANGE,
  TRACK_DASH_LABELS,
  TRACK_DASHES,
  TRACK_GLOW_INTENSITY_RANGE,
  TRACK_GLOW_WIDTH_RANGE,
  TRACK_SMOOTHING_RANGE,
  TRACK_CURTAIN_RANGE,
  TRACK_COMET_INTENSITY_RANGE,
  TRACK_RIBBON_HEIGHT_RANGE,
  TRACK_COMET_LENGTH_RANGE,
  TRACK_TAIL_LENGTH_RANGE,
  TRACK_WIDTH_RANGE,
} from '../scene/markerSettings'
import type {
  MarkerBallStyle,
  MarkerFigure,
  MarkerKind,
  MarkerSettings,
  TrackDash,
  TrackRibbonSettings,
  TrackStyle,
  TrackTailSettings,
} from '../scene/markerSettings'
import type { SettingPath } from '../project/apply'
import { addJunctionMarkerKeys, editFilm, useFilmClock, useFilmSequence, useFilmTrack, useKeyHere } from '../scene/usePacing'
import { useAppStore } from '../state/store'
import { appliedSmoothingM } from '../flyover/smooth'
import { formatDistance, formatPercent, formatShort } from './format'
import { AnchorPicker } from './AnchorPicker'
import { FreePosition } from './OverlayPanel'
import { Icon } from './icons'
import { PanelKeys } from './KeyControls'
import { InfoTip, ModeGate, PanelSection, RangeField, SettingRow } from './PanelSection'
import { showToast } from './toast'
import { Button, Checkbox, ColorField, Radio, RadioGroup, Select, Switch, TextField } from './primitives'

/** 0 -> "Aucun", else the distance */
/** 0 is « Auto »: the row shows the distance the film applies then (`appliedSmoothingM`). */
const formatSmoothing = (metres: number, autoM?: number) =>
  metres > 0 ? formatDistance(metres) : autoM ? translate('camera.slider.autoDistance', { distance: formatDistance(autoM) }) : translate('camera.slider.auto')
const formatCurtain = (metres: number) => (metres >= TRACK_CURTAIN_RANGE.max ? translate('marker.track.flightCurtainGround') : formatDistance(metres))

/** A choice drawn as a small picture, 28 × 16: lines in the text colour, the marker in the accent, so both themes read it. */
function ChoicePicture({ children }: { children: ReactNode }) {
  return (
    <svg width={28} height={16} viewBox="0 0 28 16" fill="none" stroke="currentColor" strokeWidth={2.5} aria-hidden="true" focusable="false">
      {children}
    </svg>
  )
}

/** The ball in its three styles: a plain disc, a soft halo around it, rings spreading out of it. */
function BallStylePicture({ ballStyle }: { ballStyle: MarkerBallStyle }) {
  return (
    <ChoicePicture>
      {ballStyle === 'halo' && <circle cx={14} cy={8} r={7.5} className="fill-brand opacity-40" stroke="none" />}
      {ballStyle === 'pulsation' && (
        <>
          <circle cx={14} cy={8} r={5.5} className="stroke-brand opacity-70" strokeWidth={1.5} />
          <circle cx={14} cy={8} r={7.5} className="stroke-brand opacity-35" strokeWidth={1.5} />
        </>
      )}
      <circle cx={14} cy={8} r={ballStyle === 'plat' ? 5 : 3.5} className="fill-brand" stroke="none" />
    </ChoicePicture>
  )
}

/** The kind of marker: the ball, the figure of the activity, a picture frame. */
function MarkerKindPicture({ kind, figure }: { kind: MarkerKind; figure: MarkerFigure }) {
  if (kind === 'figurine') return <FigureIcon figure={figure} />
  if (kind === 'image') return <Icon name="image" size={16} />
  return (
    <ChoicePicture>
      <circle cx={14} cy={8} r={5} className="fill-brand" stroke="none" />
    </ChoicePicture>
  )
}

/** The line of the track: a stretch drawn solid, dashed or dotted. */
function DashPicture({ dash }: { dash: TrackDash }) {
  return (
    <ChoicePicture>
      <path d="M2 8h24" strokeLinecap="round" strokeDasharray={dash === 'tirets' ? '5 4' : dash === 'points' ? '0 5' : undefined} />
    </ChoicePicture>
  )
}

/**
 * One choice among `options`, as a rail of tiles (radio buttons), the picture of each above its word; a long list wraps into a grid,
 * a short one onto a second row sooner than it cuts a word (« Silhouette » in a narrow panel).
 */
function SegmentedChoice<T extends string>({
  label,
  options,
  value,
  labels,
  icon,
  onChange,
}: {
  label: string
  options: readonly T[]
  value: T
  labels: Record<T, string>
  icon?: (option: T) => ReactNode
  onChange(value: T): void
}) {
  return (
    <fieldset className="field m-0 min-w-0 border-0 p-0">
      <legend className="type-label mb-1 p-0">{label}</legend>
      <RadioGroup
        aria-label={label}
        wrap={options.length <= 4}
        className={options.length > 4 ? 'segmented--grid' : undefined}
        value={value}
        onChange={onChange}
      >
        {options.map((option) => (
          <Radio key={option} value={option}>
            <span className="flex flex-col items-center gap-1">
              {icon?.(option)}
              {labels[option]}
            </span>
          </Radio>
        ))}
      </RadioGroup>
    </fieldset>
  )
}

/** « Choisir une image » for a picture marker, through the platform file picker. */
function MarkerImageField({ marker, update }: { marker: MarkerSettings; update(patch: Partial<MarkerSettings>): void }) {
  const t = useT()
  const [error, setError] = useState<string | null>(null)
  const choose = async () => {
    try {
      const [file] = await getPlatform().openFiles({ filters: [{ name: t('marker.image.filter'), extensions: ['png', 'jpg', 'jpeg', 'webp'] }] })
      if (!file) return
      setError(null)
      const image = await fileToAvatarDataUrl(file)
      // the marker as it is now (another change or an undo may have happened during the decoding)
      useAppStore.getState().setSetting('marker', { ...useAppStore.getState().settings.marker, image })
    } catch {
      setError(t('marker.image.error'))
    }
  }
  return (
    <div className="field">
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => void choose()}>{marker.image ? t('marker.image.change') : t('marker.image.choose')}</Button>
        {marker.image && <Button onClick={() => update({ image: '' })}>{t('marker.image.remove')}</Button>}
      </div>
      {error ? (
        <p className="type-hint" role="alert">
          {error}
        </p>
      ) : (
        <p className="type-hint">{t('marker.image.hint')}</p>
      )}
    </div>
  )
}

/**
 * « Trace » section of the Trace tab: the draw-on and the glow first; colouring, smoothing, line width and dashes as
 * rows (name and value, control on demand).
 */

/** Heading of a part of a section (« Ligne », « Halo », « Vol »). */
const GROUP = 'panel-subtitle border-t border-edge pt-2 first:border-t-0 first:pt-0'

export function TrackStyleSection({ hidden }: { hidden: boolean }) {
  const t = useT()
  const style = useAppStore((s) => s.settings.trackStyle)
  const setSetting = useAppStore((s) => s.setSetting)
  const id = useId()
  const updateStyle = (patch: Partial<TrackStyle>) => setSetting('trackStyle', { ...style, ...patch })
  const tail = useAppStore((s) => s.settings.trackTail)
  const updateTail = (patch: Partial<TrackTailSettings>) => setSetting('trackTail', { ...tail, ...patch })
  const ribbon = useAppStore((s) => s.settings.trackRibbon)
  const updateRibbon = (patch: Partial<TrackRibbonSettings>) => setSetting('trackRibbon', { ...ribbon, ...patch })
  const trackColorBy = useAppStore((s) => s.settings.trackColorBy)
  const legendAnchor = useAppStore((s) => s.settings.trackLegendAnchor)
  const legendShown = useAppStore((s) => s.settings.trackLegendShown)
  const legendFree = useAppStore((s) => s.settings.trackLegendFree)
  const firstTrack = useAppStore((s) => s.tracks[0])
  const autoM = useAppStore((s) => appliedSmoothingM({ tracks: s.tracks, settings: { ...s.settings, trackStyle: { smoothingM: 0 } } }))
  // the colouring and the ribbon apply to every track: a measure is offered when one of them has it
  const tracks = useAppStore((s) => s.tracks)
  // the flight settings only matter when a loaded track has a flight
  const hasFlights = useAppStore((s) => s.tracks.some((track) => !!track.flights?.length))
  // a « Bilan » draws its outings one after the other whatever this says, without a tail
  const bilan = useAppStore((s) => playsBilan(s.settings.race, s.tracks.length))
  const colorModes = useMemo(
    () =>
      TRACK_COLOR_MODES.map((mode) =>
        mode === 'none'
          ? { mode, label: t('marker.track.solid'), available: true }
          : { mode, label: TRACK_METRICS[mode].label, available: tracks.some((track) => hasMetric(track, mode)) },
      ),
    [tracks, t],
  )
  /** the measure chosen, which no track has: the line is drawn grey (`MISSING_COLOR`) */
  const colorMissing = trackColorBy !== 'none' && colorModes.find((m) => m.mode === trackColorBy)?.available === false
  /** no measure at all: the ribbon would show nothing */
  const ribbonPossible = colorModes.some((m) => m.mode !== 'none' && m.available)

  return (
    <PanelSection
      title={t('marker.track.title')}
      summary={[
        trackColorBy === 'none' ? t('marker.track.solid') : TRACK_METRICS[trackColorBy].label,
        `${formatShort(style.width)} px`,
        TRACK_DASH_LABELS[style.dash],
      ].join(' · ')}
      keys={['trackColorBy', 'trackLegendAnchor', 'trackLegendShown', 'trackLegendFree', 'trackStyle', 'trackTail', 'trackRibbon']}
      hidden={hidden}
    >
      <h3 className={GROUP}>{t('marker.track.animationGroup')}</h3>
      <div className="flex items-center gap-1">
        <Switch checked={style.drawOn || bilan} disabled={bilan} onChange={(on) => updateStyle({ drawOn: on })}>
          {t('marker.track.drawOn')}
        </Switch>
        <InfoTip text={t('marker.track.drawOnTip')} />
      </div>
      {bilan && <p className="type-hint">{t('marker.track.drawOnBilan')}</p>}
      {style.drawOn && !bilan && (
        <>
          <div className="flex items-center gap-1">
            <Switch checked={tail.enabled} onChange={(enabled) => updateTail({ enabled })}>
              {t('marker.track.tail')}
            </Switch>
            <InfoTip text={t('marker.track.tailTip')} />
          </div>
          {tail.enabled && (
            <SettingRow label={t('marker.track.tailLength')} value={formatDistance(tail.lengthM)} paths={['trackTail.lengthM']}>
              <RangeField
                label={t('marker.track.tailLength')}
                {...TRACK_TAIL_LENGTH_RANGE}
                value={tail.lengthM}
                format={formatDistance}
                onChange={(lengthM) => updateTail({ lengthM })}
              />
            </SettingRow>
          )}
          <div className="flex items-center gap-1">
            <Switch checked={style.comet} onChange={(comet) => updateStyle({ comet })}>
              {t('marker.track.comet')}
            </Switch>
            <InfoTip text={t('marker.track.cometTip')} />
          </div>
          {style.comet && (
            <>
              <SettingRow label={t('marker.track.cometLength')} value={formatDistance(style.cometLengthM)} paths={['trackStyle.cometLengthM']}>
                <RangeField
                  label={t('marker.track.cometLength')}
                  {...TRACK_COMET_LENGTH_RANGE}
                  value={style.cometLengthM}
                  format={formatDistance}
                  onChange={(cometLengthM) => updateStyle({ cometLengthM })}
                />
              </SettingRow>
              <SettingRow label={t('marker.track.cometIntensity')} value={formatPercent(style.cometIntensity)} paths={['trackStyle.cometIntensity']}>
                <RangeField
                  label={t('marker.track.cometIntensity')}
                  {...TRACK_COMET_INTENSITY_RANGE}
                  value={style.cometIntensity}
                  format={formatPercent}
                  onChange={(cometIntensity) => updateStyle({ cometIntensity })}
                />
              </SettingRow>
            </>
          )}
        </>
      )}
      <h3 className={GROUP}>{t('marker.track.lineGroup')}</h3>
      <SettingRow label={t('marker.track.colorBy')} value={colorModes.find((m) => m.mode === trackColorBy)?.label} paths={['trackColorBy']}>
        <div className="field">
          <label className="type-label" htmlFor={`${id}-color`}>
            {t('marker.track.colorBy')}
          </label>
          <Select
            id={`${id}-color`}
            value={trackColorBy}
            options={colorModes.map(({ mode, label, available }) => ({ value: mode, label, disabled: !available }))}
            onChange={(mode) => setSetting('trackColorBy', mode)}
          />
          {colorMissing && <p className="type-hint">{t('marker.track.colorByMissing')}</p>}
          {trackColorBy !== 'none' && !colorMissing && <p className="type-hint">{t('marker.track.colorByHint')}</p>}
          {trackColorBy === 'verticalSpeed' && <p className="type-hint">{t('marker.track.verticalSpeedHint')}</p>}
        </div>
      </SettingRow>
      <div className="flex items-center gap-1">
        {/* (switched on, it stays free to switch off) */}
        <Switch checked={ribbon.enabled} disabled={!ribbonPossible && !ribbon.enabled} onChange={(enabled) => updateRibbon({ enabled })}>
          {t('marker.track.ribbon')}
        </Switch>
        <InfoTip text={t('marker.track.ribbonTip')} />
      </div>
      {!ribbonPossible && <p className="type-hint">{t('marker.track.ribbonNone')}</p>}
      {ribbon.enabled && (
        <>
          <SettingRow label={t('marker.track.ribbonMetric')} value={colorModes.find((m) => m.mode === ribbon.metric)?.label} paths={['trackRibbon.metric']}>
            <div className="field">
              <label className="type-label" htmlFor={`${id}-ribbon`}>
                {t('marker.track.ribbonMetric')}
              </label>
              <Select
                id={`${id}-ribbon`}
                value={ribbon.metric}
                options={colorModes
                  .filter(({ mode }) => mode !== 'none')
                  .map(({ mode, label, available }) => ({ value: mode as TrackMetric, label, disabled: !available }))}
                onChange={(metric) => updateRibbon({ metric })}
              />
            </div>
          </SettingRow>
          <SettingRow label={t('marker.track.ribbonHeight')} value={formatDistance(ribbon.heightM)} paths={['trackRibbon.heightM']}>
            <RangeField
              label={t('marker.track.ribbonHeight')}
              {...TRACK_RIBBON_HEIGHT_RANGE}
              value={ribbon.heightM}
              format={formatDistance}
              onChange={(heightM) => updateRibbon({ heightM })}
            />
          </SettingRow>
        </>
      )}
      {/* one legend block for the colouring and the ribbon, under both */}
      {(trackColorBy !== 'none' || ribbon.enabled) && (
        <>
          <div className="flex items-center gap-1">
            <Switch checked={legendShown} onChange={(on) => setSetting('trackLegendShown', on)}>
              {t('marker.track.legendShown')}
            </Switch>
            <InfoTip text={t('marker.track.legendShownTip')} />
          </div>
          {legendShown && (
            <SettingRow label={t('marker.track.legendAnchor')} value={OVERLAY_ANCHOR_LABELS[legendAnchor]} paths={['trackLegendAnchor', 'trackLegendFree']}>
              <AnchorPicker label={t('marker.track.legendAnchor')} value={legendAnchor} onChange={(anchor) => setSetting('trackLegendAnchor', anchor)} />
              <FreePosition anchor={legendAnchor} free={legendFree ?? undefined} onChange={(free) => setSetting('trackLegendFree', free)} />
            </SettingRow>
          )}
        </>
      )}
      <SettingRow label={t('marker.track.smoothing')} value={formatSmoothing(style.smoothingM, autoM)} paths={['trackStyle.smoothingM']}>
        <RangeField
          label={t('marker.track.smoothing')}
          tip={t('marker.track.smoothingTip')}
          {...TRACK_SMOOTHING_RANGE}
          value={style.smoothingM}
          format={(metres) => formatSmoothing(metres, autoM)}
          onChange={(smoothingM) => updateStyle({ smoothingM })}
        />
      </SettingRow>
      <SettingRow label={t('marker.track.width')} value={`${formatShort(style.width)} px`} paths={['trackStyle.width']}>
        <RangeField
          label={t('marker.track.width')}
          {...TRACK_WIDTH_RANGE}
          value={style.width}
          format={(v) => `${formatShort(v)} px`}
          onChange={(width) => updateStyle({ width })}
        />
      </SettingRow>
      <SettingRow label={t('marker.track.dash')} value={TRACK_DASH_LABELS[style.dash]} paths={['trackStyle.dash']}>
        <SegmentedChoice
          label={t('marker.track.dash')}
          options={TRACK_DASHES}
          value={style.dash}
          labels={TRACK_DASH_LABELS}
          icon={(dash) => <DashPicture dash={dash} />}
          onChange={(dash) => updateStyle({ dash })}
        />
      </SettingRow>
      <h3 className={GROUP}>{t('marker.track.haloGroup')}</h3>
      <Switch checked={style.glow} onChange={(on) => updateStyle({ glow: on })}>
        {t('marker.track.glow')}
      </Switch>
      {style.glow && (
        <>
          <SettingRow label={t('marker.track.glowIntensity')} value={formatPercent(style.glowIntensity)} paths={['trackStyle.glowIntensity']}>
            <RangeField
              label={t('marker.track.glowIntensity')}
              {...TRACK_GLOW_INTENSITY_RANGE}
              value={style.glowIntensity}
              format={formatPercent}
              onChange={(glowIntensity) => updateStyle({ glowIntensity })}
            />
          </SettingRow>
          <SettingRow label={t('marker.track.glowWidth')} value={`${formatShort(style.glowWidth)} px`} paths={['trackStyle.glowWidth']}>
            <RangeField
              label={t('marker.track.glowWidth')}
              {...TRACK_GLOW_WIDTH_RANGE}
              value={style.glowWidth}
              format={(v) => `${formatShort(v)} px`}
              onChange={(glowWidth) => updateStyle({ glowWidth })}
            />
            {/* the glow fades out from the edge of the line (trackLineStyle.ts): no wider than the line, it is not drawn at all */}
            {style.glowWidth <= style.width && <p className="type-hint">{t('marker.track.glowTooNarrow', { width: `${formatShort(style.width)} px` })}</p>}
          </SettingRow>
          <SettingRow
            label={t('marker.track.glowColor')}
            value={style.glowColor ? t('marker.track.custom') : trackColorBy !== 'none' ? t('marker.track.sameAsMeasure') : t('marker.track.sameAsTrack')}
            paths={['trackStyle.glowColor']}
          >
            <div className="field">
              <label className="type-label" htmlFor={`${id}-glow-color`}>
                {t('marker.track.glowColor')}
              </label>
              <ColorField
                id={`${id}-glow-color`}
                label={t('marker.track.glowColor')}
                value={style.glowColor || firstTrack?.color || '#ffffff'}
                onChange={(color) => updateStyle({ glowColor: color })}
              >
                <Button disabled={!style.glowColor} onClick={() => updateStyle({ glowColor: '' })}>
                  {t('marker.track.sameAsTrack')}
                </Button>
              </ColorField>
            </div>
          </SettingRow>
        </>
      )}
      {hasFlights && (
        <>
          <h3 className={GROUP}>{t('marker.track.flightGroup')}</h3>
          <div className="flex items-center gap-1">
            <Switch checked={style.flightCurtain} onChange={(on) => updateStyle({ flightCurtain: on })}>
              {t('marker.track.flightCurtain')}
            </Switch>
            <InfoTip text={t('marker.track.flightCurtainTip')} />
          </div>
          {style.flightCurtain && (
            <SettingRow label={t('marker.track.flightCurtainLength')} value={formatCurtain(style.flightCurtainM)} paths={['trackStyle.flightCurtainM']}>
              <RangeField
                label={t('marker.track.flightCurtainLength')}
                tip={t('marker.track.flightCurtainLengthTip')}
                {...TRACK_CURTAIN_RANGE}
                value={style.flightCurtainM}
                format={formatCurtain}
                onChange={(flightCurtainM) => updateStyle({ flightCurtainM })}
              />
            </SettingRow>
          )}
          <div className="flex items-center gap-1">
            <Switch checked={style.flightShadow} onChange={(on) => updateStyle({ flightShadow: on })}>
              {t('marker.track.flightShadow')}
            </Switch>
            <InfoTip text={t('marker.track.flightShadowTip')} />
          </div>
        </>
      )}
    </PanelSection>
  )
}

/** A colour of the marker, '' = the colour of the track (« Celle de la trace »), as a row. */
function MarkerColorRow({
  label,
  path,
  value,
  trackColor,
  onChange,
}: {
  label: string
  path: SettingPath
  value: string
  trackColor: string
  onChange(color: string): void
}) {
  const t = useT()
  const id = useId()
  return (
    <SettingRow label={label} value={value ? t('marker.track.custom') : t('marker.track.sameAsTrack')} paths={[path]}>
      <div className="field">
        <label className="type-label" htmlFor={id}>
          {label}
        </label>
        <ColorField id={id} label={label} value={value || trackColor} onChange={onChange}>
          <Button disabled={!value} onClick={() => onChange('')}>
            {t('marker.track.sameAsTrack')}
          </Button>
        </ColorField>
      </div>
    </SettingRow>
  )
}

/** The accent colour of a 3D model that has one, as a row. */
function AccentColorRow({ value, onChange }: { value: string; onChange(color: string): void }) {
  const t = useT()
  const id = useId()
  const label = t('marker.section.accentColor')
  return (
    <SettingRow label={label} value={value.toUpperCase()} paths={['marker.accentColor']}>
      <div className="field">
        <label className="type-label" htmlFor={id}>
          {label}
        </label>
        <ColorField id={id} label={label} value={value} onChange={onChange}>
          <Button disabled={value.toUpperCase() === DEFAULT_MARKER.accentColor} onClick={() => onChange(DEFAULT_MARKER.accentColor)}>
            {t('marker.section.accentColorReset')}
          </Button>
        </ColorField>
      </div>
    </SettingRow>
  )
}

/**
 * « Marqueur » section of the Trace tab: ball (and its style), figurine or picture, its colours (fill, then edge or
 * outline), the shape of its badge and its size; the label and the value folded under « Plus d'options ».
 */
export function MarkerSection({ hidden }: { hidden: boolean }) {
  const t = useT()
  const settings = useAppStore((s) => s.settings.marker)
  const media = useMediaStore((s) => s.table)
  const clock = useFilmClock()
  // on a marker key, the section shows the look of that key and changes it
  const keyHere = useKeyHere(clock, clock.markerKeys)
  const marker = keyHere ? withKey(settings, keyHere, (imageId) => media[imageId]?.data ?? '') : settings
  const markerValue = useAppStore((s) => s.settings.markerValue)
  const id = useId()
  const setSetting = useAppStore((s) => s.setSetting)
  const firstTrack = useAppStore((s) => s.tracks[0])
  const racing = useAppStore((s) => s.tracks.length > 1 && s.settings.race.enabled)
  const markerKeys = useAppStore((s) => s.settings.film.markerKeys)
  const markerKeyCount = markerKeys.length
  const filmTrack = useFilmTrack()
  const sequence = useFilmSequence()
  const junctions = useMemo(() => junctionsM(filmTrack, sequence?.cutsM).length, [filmTrack, sequence])
  const updateMarker = (patch: Partial<MarkerSettings>) => {
    const { onKey, onFilm } = splitPatch(patch, keyHere ? KEY_SETTINGS : [])
    if (keyHere && onKey) editFilm((f) => ({ film: updateMarkerKey(f, keyHere.id, onKey) }), { step: false })
    if (onFilm) setSetting('marker', { ...settings, ...onFilm })
  }
  const trackColor = firstTrack?.color ?? '#ffffff'
  const activityFigure = figureOfActivity(firstTrack?.activityType)
  const figurine = marker.kind === 'figurine'
  const alone = figurine && marker.shape === 'contour'
  // a 3D model at every point of the film: it has no badge, no label, no stick and no ring (the sprite is hidden), so those controls are not offered; their values are kept
  const model3dAlways = figurine && marker.model3d && markerKeys.every((key) => key.kind === 'figurine')

  return (
    <PanelSection title={t('marker.section.title')} summary={MARKER_KIND_LABELS[marker.kind]} keys={['marker', 'markerValue']} hidden={hidden}>
      {/* from the first marker key on, the keys give the marker its look */}
      <ModeGate min="expert" paths={['film.markerKeys']}>
        {markerKeyCount > 0 && <p className="type-hint">{t('marker.section.keyed', { count: markerKeyCount })}</p>}
      </ModeGate>
      <SegmentedChoice
        label={t('marker.section.shape')}
        options={MARKER_KINDS}
        value={marker.kind}
        labels={MARKER_KIND_LABELS}
        icon={(kind) => <MarkerKindPicture kind={kind} figure={activityFigure} />}
        onChange={(kind) => updateMarker({ kind })}
      />
      {marker.kind === 'boule' && (
        <SegmentedChoice
          label={t('marker.section.style')}
          options={MARKER_BALL_STYLES}
          value={marker.ballStyle}
          labels={MARKER_BALL_STYLE_LABELS}
          icon={(ballStyle) => <BallStylePicture ballStyle={ballStyle} />}
          onChange={(ballStyle) => updateMarker({ ballStyle })}
        />
      )}
      {figurine && (
        <SegmentedChoice
          label={t('marker.section.figurine')}
          options={MARKER_FIGURE_CHOICES}
          value={marker.figure}
          labels={MARKER_FIGURE_LABELS}
          icon={(figure) => <FigureIcon figure={figure === 'auto' ? activityFigure : figure} />}
          onChange={(figure) => updateMarker({ figure })}
        />
      )}
      {figurine && (
        <Checkbox checked={marker.animated} onChange={(on) => updateMarker({ animated: on })}>
          {t('marker.section.animate')}
        </Checkbox>
      )}
      {/* every figure has a 3D model: it faces along the track and moves with the film, and is animated from the start */}
      {figurine && (
        <Checkbox checked={marker.model3d} onChange={(on) => updateMarker(on ? { model3d: true, animated: true } : { model3d: false })}>
          {t('marker.section.model3d')}
        </Checkbox>
      )}
      {figurine && marker.model3d && (
        <SegmentedChoice
          label={t('marker.section.modelColors')}
          options={MARKER_MODEL_COLORS}
          value={marker.modelColors}
          labels={MARKER_MODEL_COLOR_LABELS}
          onChange={(modelColors) => updateMarker({ modelColors })}
        />
      )}
      {marker.kind === 'image' && <MarkerImageField marker={marker} update={updateMarker} />}
      {marker.kind === 'boule' && (
        <MarkerColorRow
          label={t('marker.section.color')}
          path="marker.color"
          value={marker.color}
          trackColor={trackColor}
          onChange={(color) => updateMarker({ color })}
        />
      )}
      {figurine && !model3dAlways && (
        <ModeGate min="expert" paths={['marker.shape']}>
          <SegmentedChoice
            label={t('marker.section.badge')}
            options={MARKER_SHAPES}
            value={marker.shape}
            labels={MARKER_SHAPE_LABELS}
            onChange={(shape) => updateMarker({ shape })}
          />
        </ModeGate>
      )}
      {/* "Naturelles" ignores it: the colour of a model only counts when it takes the colour of the track */}
      {figurine && !(model3dAlways && marker.modelColors === 'natural') && (
        <MarkerColorRow
          label={model3dAlways ? t('marker.section.modelColor') : alone ? t('marker.section.figureColor') : t('marker.section.discColor')}
          path="marker.figureColor"
          value={marker.figureColor}
          trackColor={trackColor}
          onChange={(figureColor) => updateMarker({ figureColor })}
        />
      )}
      {/* the paraglider's wing has an accent (its tips), whatever the colour mode */}
      {model3dAlways && (marker.figure === 'auto' ? activityFigure : marker.figure) === 'parapente' && (
        <AccentColorRow value={marker.accentColor} onChange={(accentColor) => updateMarker({ accentColor })} />
      )}
      {marker.kind !== 'boule' && !model3dAlways && (
        <MarkerColorRow
          label={alone ? t('marker.section.outlineColor') : t('marker.section.edgeColor')}
          path="marker.color"
          value={marker.color}
          trackColor={trackColor}
          onChange={(color) => updateMarker({ color })}
        />
      )}
      {racing && marker.kind !== 'image' && <p className="type-hint">{t(figurine ? 'marker.section.racingFigurine' : 'marker.section.racing')}</p>}
      <SettingRow label={t('marker.section.size')} value={`×${formatShort(marker.size)}`} paths={['marker.size']}>
        <RangeField
          label={t('marker.section.size')}
          {...MARKER_SIZE_RANGE}
          value={marker.size}
          format={(v) => `×${formatShort(v)}`}
          onChange={(size) => updateMarker({ size })}
        />
      </SettingRow>
      {!model3dAlways && (
        <div className="flex items-center gap-1">
          <Switch checked={marker.stick} onChange={(on) => updateMarker({ stick: on })}>
            {t('marker.section.stick')}
          </Switch>
          <InfoTip text={t('marker.section.stickTip')} />
        </div>
      )}
      <ModeGate min="expert" paths={['film.markerKeys']}>
        <div className="field">
          <div className="flex items-center gap-1">
            <span className="type-label">{t('marker.section.changes')}</span>
            <InfoTip text={t('marker.section.changesTip')} />
          </div>
          <PanelKeys target={{ kind: 'marker' }} />
        </div>
        {junctions > 0 && (
          <div className="field">
            <Button
              onClick={() => {
                const added = addJunctionMarkerKeys()
                showToast({ kind: 'success', text: added > 0 ? t('marker.section.added', { count: added }) : t('marker.section.allKeyed') })
              }}
            >
              {t(sequence ? 'marker.section.perStage' : 'marker.section.perDay', { count: junctions })}
            </Button>
            <p className="type-hint">{t('marker.section.junctionHint')}</p>
          </div>
        )}
      </ModeGate>
      <ModeGate min="expert" paths={['markerValue', 'marker.label', 'marker.labelText']}>
        <details>
          <summary className="fold-head">
            {t('marker.section.more')}
            <Icon name="chevron-down" size={16} />
          </summary>
          <div className="mt-1 flex flex-col gap-3">
            {!model3dAlways && (
              <>
                <SegmentedChoice
                  label={t('marker.section.label')}
                  options={MARKER_LABEL_MODES}
                  value={marker.label}
                  labels={MARKER_LABEL_MODE_LABELS}
                  onChange={(label) => updateMarker({ label })}
                />
                {marker.label === 'texte' && (
                  <TextField
                    label={t('marker.section.labelText')}
                    value={marker.labelText}
                    placeholder={firstTrack?.name}
                    onChange={(labelText) => updateMarker({ labelText: labelText.slice(0, MARKER_LABEL_MAX_CHARS) })}
                  />
                )}
                {marker.label !== 'aucune' && racing && <p className="type-hint">{t('marker.section.otherLabels')}</p>}
              </>
            )}
            <div className="field">
              <label className="type-label" htmlFor={`${id}-value`}>
                {t('marker.section.value')}
              </label>
              <Select
                id={`${id}-value`}
                value={markerValue}
                options={[
                  { value: 'aucune', label: t('marker.section.valueNone') },
                  ...MARKER_VALUE_IDS.map((value) => ({ value, label: t(`overlay.counter.${value}`) })),
                ]}
                onChange={(value) => setSetting('markerValue', value)}
              />
              <p className="type-hint">{t('marker.section.valueTip')}</p>
            </div>
          </div>
        </details>
      </ModeGate>
    </PanelSection>
  )
}
