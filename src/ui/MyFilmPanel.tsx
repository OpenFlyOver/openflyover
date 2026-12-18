/**
 * « Mon film », the tab of the film in « Débutant »: the length, the format, the style and the activity of the film made at the
 * import, then « Personnaliser » for the whole editor (« Confirmé »). It sets settings the editor has; none is its own.
 */
import { withPlatformPreset } from '../export/schedule'
import type { PlatformPresetId } from '../export/schedule'
import { AUTO_FILM_IDS, AUTO_FILM_LABELS, autoFilmOf } from '../film/autoFilm'
import type { AutoFilmId } from '../film/autoFilm'
import { filmTrackOf } from '../flyover/sequence'
import { useT } from '../i18n'
import type { MessageKey } from '../i18n'
import { OVERLAY_STYLES, OVERLAY_STYLE_LABELS, withStyleLayout } from '../overlay/settings'
import { getSettingsHistory } from '../project/history'
import { MARKER_FIGURES, MARKER_FIGURE_LABELS, figureOfActivity } from '../scene/markerSettings'
import type { MarkerFigure } from '../scene/markerSettings'
import { useAppStore } from '../state/store'
import { applyAutoFilm } from './autoFilm'
import { FigureIcon } from './FigureIcon'
import { PanelSection } from './PanelSection'
import { setPreferences } from './preferences'
import { Button, Radio, RadioGroup, Select } from './primitives'

/** The two formats of the panel: the platform presets of the gabarits (`AUTO_FILM_TEMPLATES`). */
const FORMATS = [
  { id: 'youtube', aspect: '16:9', label: 'film.express.landscape' },
  { id: 'vertical', aspect: '9:16', label: 'film.express.vertical' },
] as const satisfies readonly { id: PlatformPresetId; aspect: string; label: MessageKey }[]
type FormatId = (typeof FORMATS)[number]['id']

export function MyFilmPanel() {
  const t = useT()
  const length = useAppStore((s) => autoFilmOf(s.settings))
  const video = useAppStore((s) => s.settings.video)
  const overlay = useAppStore((s) => s.settings.overlay)
  const marker = useAppStore((s) => s.settings.marker)
  const activity = useAppStore((s) => filmTrackOf(s.tracks, s.settings.race)?.activityType)
  const setSetting = useAppStore((s) => s.setSetting)
  const format = FORMATS.find((f) => f.aspect === video.aspect)?.id
  // « auto » and the ball show the activity read from the file: choosing one makes it the marker
  const figure = marker.kind === 'figurine' && marker.figure !== 'auto' ? marker.figure : figureOfActivity(activity)

  const setFormat = (id: FormatId) => {
    getSettingsHistory().transaction(() => setSetting('video', withPlatformPreset(video, id)))
    useAppStore.getState().setFreeFraming(false)
  }

  return (
    <PanelSection title={t('shell.tab.film')}>
      <fieldset className="field min-w-0">
        <legend className="type-label mb-1">{t('film.express.length')}</legend>
        <RadioGroup<AutoFilmId | ''>
          wrap
          aria-label={t('film.express.length')}
          value={length ?? ''}
          onChange={(id) => id && applyAutoFilm(id, { express: true })}
        >
          {AUTO_FILM_IDS.map((id) => (
            <Radio key={id} value={id}>
              {AUTO_FILM_LABELS[id]}
            </Radio>
          ))}
        </RadioGroup>
      </fieldset>
      <fieldset className="field min-w-0">
        <legend className="type-label mb-1">{t('film.express.format')}</legend>
        <RadioGroup<FormatId | ''> wrap aria-label={t('film.express.format')} value={format ?? ''} onChange={(id) => id && setFormat(id)}>
          {FORMATS.map((f) => (
            <Radio key={f.id} value={f.id}>
              {t(f.label)}
            </Radio>
          ))}
        </RadioGroup>
      </fieldset>
      <fieldset className="field min-w-0">
        <legend className="type-label mb-1">{t('overlay.panel.style')}</legend>
        <RadioGroup
          wrap
          aria-label={t('overlay.panel.style')}
          value={overlay.style}
          onChange={(style) => setSetting('overlay', withStyleLayout(overlay, style))}
        >
          {OVERLAY_STYLES.map((style) => (
            <Radio key={style} value={style}>
              {OVERLAY_STYLE_LABELS[style]}
            </Radio>
          ))}
        </RadioGroup>
      </fieldset>
      <div className="field min-w-0">
        <span className="type-label mb-1">{t('film.express.activity')}</span>
        <div className="flex items-center gap-3">
          <FigureIcon figure={figure} />
          <Select<MarkerFigure>
            className="flex-1"
            aria-label={t('film.express.activity')}
            value={figure}
            onChange={(next) => setSetting('marker', { ...marker, kind: 'figurine', figure: next })}
            options={MARKER_FIGURES.map((f) => ({ value: f, label: MARKER_FIGURE_LABELS[f] }))}
          />
        </div>
      </div>
      <Button className="mt-2 w-full" onClick={() => setPreferences({ uiMode: 'confirme' })}>
        {t('film.express.customize')}
      </Button>
      <p className="type-hint">{t('film.express.customizeHint')}</p>
    </PanelSection>
  )
}
