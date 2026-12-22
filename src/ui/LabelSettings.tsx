import { t, useT } from '../i18n'
import { tRich } from '../i18n/rich'
import { playsBilan } from '../flyover/sequence'
import { VIDEO_ASPECTS } from '../export/schedule'
import { KM_MARKER_STEPS, LABEL_RANGE_KM, LABEL_SIZE_RANGE, portraitLabelBoost } from '../scene/labelModel'
import { useAppStore } from '../state/store'
import { formatNumber, formatShort } from './format'
import { PanelKeys } from './KeyControls'
import { LabelColors } from './OverlayPanel'
import { PanelSection, RangeField, SectionLink, SettingRow } from './PanelSection'
import { Checkbox, Select } from './primitives'

/** 0 -> "Aucune", 1 -> "Tous les kilomètres", 5 -> "Tous les 5 km" */
const kmStepLabel = (step: number) =>
  step === 0 ? t('track.labels.kmStepNone') : step === 1 ? t('track.labels.kmStepOne') : t('track.labels.kmStepMany', { step })

/**
 * How much larger a tall film draws its labels (`portraitLabelBoost`: ×1.5 in 9:16, ×1 in a landscape film). The size
 * shown to the person includes it, so the figure is the size on screen; `labels.size` is stored without it.
 */
function useLabelBoost(): number {
  return useAppStore((s) => {
    const shape = VIDEO_ASPECTS.find((v) => v.id === s.settings.video.aspect)
    return shape ? portraitLabelBoost(shape.x, shape.y) : 1
  })
}

/** The size on screen as shown: the stored size as it is in a landscape film, with the boost and one decimal in a tall one (×2,4). */
const shownSize = (size: number, boost: number) => (boost === 1 ? formatShort(size) : formatNumber(size * boost, 1))

/** Which 3D labels are shown in the view, the kilometre markers, size and range. */
export function LabelSettings() {
  const tr = useT()
  const labels = useAppStore((s) => s.settings.labels)
  const setSetting = useAppStore((s) => s.setSetting)
  // what has nothing to label is not offered: no named point in the files, no photo or video on the timeline; a Bilan shows no kilometre nor end
  const hasWaypoints = useAppStore((s) => s.tracks.some((track) => (track.waypoints?.length ?? 0) > 0))
  const hasMedia = useAppStore((s) => s.settings.film.media.length > 0)
  const bilan = useAppStore((s) => playsBilan(s.settings.race, s.tracks.length))
  const boost = useLabelBoost()

  return (
    <>
      <fieldset className="field min-w-0">
        <legend className="type-label mb-1">{tr('track.labels.legend')}</legend>
        {hasWaypoints && (
          <Checkbox checked={labels.waypoints} onChange={(on) => setSetting('labels', { ...labels, waypoints: on })}>
            {tr('track.labels.waypoints')}
          </Checkbox>
        )}
        {!bilan && (
          <Checkbox checked={labels.endpoints} onChange={(on) => setSetting('labels', { ...labels, endpoints: on })}>
            {tr('track.labels.endpoints')}
          </Checkbox>
        )}
        {hasMedia && (
          <>
            <Checkbox checked={labels.photos} onChange={(on) => setSetting('labels', { ...labels, photos: on })}>
              {tr('track.labels.photos')}
            </Checkbox>
            <Checkbox checked={labels.photoPins} onChange={(on) => setSetting('labels', { ...labels, photoPins: on })}>
              {tr('track.labels.photoPins')}
            </Checkbox>
            <p className="type-hint">{tr('track.labels.photoPinsHint')}</p>
          </>
        )}
      </fieldset>
      {!bilan && (
        <SettingRow label={tr('track.labels.kmMarkers')} value={kmStepLabel(labels.kmStep)} paths={['labels.kmStep']}>
          <div className="field">
            <span className="type-label">{tr('track.labels.kmMarkers')}</span>
            <Select
              aria-label={tr('track.labels.kmMarkers')}
              value={labels.kmStep}
              options={KM_MARKER_STEPS.map((step) => ({ value: step, label: kmStepLabel(step) }))}
              onChange={(kmStep) => setSetting('labels', { ...labels, kmStep })}
            />
          </div>
        </SettingRow>
      )}
      <SettingRow label={tr('track.labels.size')} value={`×${shownSize(labels.size, boost)}`} paths={['labels.size']}>
        <RangeField
          label={tr('track.labels.sizeShort')}
          {...LABEL_SIZE_RANGE}
          value={labels.size}
          format={(v) => `×${shownSize(v, boost)}`}
          onChange={(size) => setSetting('labels', { ...labels, size })}
        />
      </SettingRow>
      <SettingRow label={tr('track.labels.range')} value={`${formatNumber(labels.rangeKm)} km`} paths={['labels.rangeKm']}>
        <RangeField
          label={tr('track.labels.rangeShort')}
          tip={tr('track.labels.rangeTip')}
          {...LABEL_RANGE_KM}
          value={labels.rangeKm}
          format={(v) => `${formatNumber(v)} km`}
          onChange={(rangeKm) => setSetting('labels', { ...labels, rangeKm })}
        />
      </SettingRow>
    </>
  )
}

/** « Étiquettes 3D » section of the Carte tab, every setting of the 3D labels in one place: what shows, size and range, colours, keys along the way. */
export function LabelSection() {
  const t = useT()
  const labels = useAppStore((s) => s.settings.labels)
  const overlay = useAppStore((s) => s.settings.overlay)
  const setSetting = useAppStore((s) => s.setSetting)
  const boost = useLabelBoost()
  return (
    <PanelSection
      title={t('overlay.panel.labels3d')}
      summary={`${t('track.labels.sizeShort')} ×${shownSize(labels.size, boost)} · ${t('track.labels.rangeShort')} ${formatNumber(labels.rangeKm)} km`}
      keys={['labels']}
    >
      <LabelSettings />
      <LabelColors overlay={overlay} onChange={(next) => setSetting('overlay', next)} />
      <p className="type-hint">{t('overlay.panel.labels3dHint')}</p>
      <p className="type-hint">{tRich('overlay.panel.labels3dWhich', { link: <SectionLink title="landmarks.title" /> })}</p>
      <PanelKeys target={{ kind: 'param', param: 'labels' }} />
    </PanelSection>
  )
}
