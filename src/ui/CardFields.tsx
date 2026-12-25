import { useId, useState } from 'react'
import { TITLE_CARD_ID } from '../film/cards'
import { useT } from '../i18n'
import type { CardId } from '../film/cards'
import { hasProfile } from '../film/clock'
import { PROFILE_CLOSING_MIN_S } from '../flyover/profileEnding'
import { playsBilan } from '../flyover/sequence'
import { fileToLogoDataUrl } from '../overlay/assets'
import { cardFigureLabel, cardFigures, creditLines } from '../overlay/draw'
import { CARD_FIGURES, CARD_LINE_MAX, END_CREDITS_MAX } from '../overlay/settings'
import type { CardExtras, EndCardSettings, FilmEnding, TitleCardSettings } from '../overlay/settings'
import { getPlatform } from '../platform'
import { useFilmClock, useFilmTrack } from '../scene/usePacing'
import { useAppStore } from '../state/store'
import { useWeatherStore } from '../weather/store'
import { SizeField, WidgetPosition, WidgetStyleOverrides } from './OverlayPanel'
import { Button, Checkbox, Chip, Radio, RadioGroup, TextField } from './primitives'

/**
 * Settings of the opening title or of the closing card, in the inspector of its block on the timeline: what it says,
 * where it sits, its size and its own colours and fonts. When it shows is where its block is on the timeline: drag the
 * block, or an edge of it.
 * They are the settings of the overlay (`overlay.title`, `overlay.end`): the switch is the panel's.
 */
export function CardFields({ card }: { card: CardId }) {
  const t = useT()
  const id = useId()
  const overlay = useAppStore((s) => s.settings.overlay)
  const trackName = useAppStore((s) => s.tracks[0]?.name)
  const hasTime = useAppStore((s) => s.tracks[0]?.stats.startTime !== undefined)
  const hasWeather = useWeatherStore((s) => s.series !== null)
  const onProfile = useFilmClock().profileEnding !== null
  const setTitle = (patch: Partial<TitleCardSettings>) => useAppStore.getState().setSetting('overlay', { ...overlay, title: { ...overlay.title, ...patch } })
  const setEnd = (patch: Partial<EndCardSettings>) => useAppStore.getState().setSetting('overlay', { ...overlay, end: { ...overlay.end, ...patch } })
  const cardTitle = (settings: TitleCardSettings | EndCardSettings, set: (patch: { title?: string; hideTitle?: boolean }) => void) => (
    <>
      <TextField
        label={t('inspector.card.title')}
        value={settings.title}
        placeholder={trackName ?? t('inspector.card.trackName')}
        disabled={settings.hideTitle}
        onChange={(title) => set({ title })}
      />
      <Checkbox checked={!settings.hideTitle} onChange={(on) => set({ hideTitle: !on || undefined })}>
        {t('inspector.card.showTitle')}
      </Checkbox>
    </>
  )

  if (card === TITLE_CARD_ID) {
    const { title } = overlay
    return (
      <>
        {cardTitle(title, setTitle)}
        <TextField
          label={t('inspector.card.subtitle')}
          value={title.subtitle}
          placeholder={t('inspector.card.subtitlePlaceholder')}
          onChange={(subtitle) => setTitle({ subtitle })}
        />
        <Checkbox checked={title.showDate && hasTime} disabled={!hasTime} onChange={(on) => setTitle({ showDate: on })}>
          {t('inspector.card.showDate')}
        </Checkbox>
        {!hasTime && <p className="type-hint">{t('inspector.card.dateNeedsTime')}</p>}
        <CardExtrasFields card="title" />
        <WidgetPosition widget="title" />
        <SizeField value={title.size} onChange={(size) => setTitle({ size })} />
        <WidgetStyleOverrides widget="title" />
      </>
    )
  }

  const { end } = overlay
  if (onProfile)
    return (
      <>
        {cardTitle(end, setEnd)}
        <CardExtrasFields card="end" textOnly />
      </>
    )
  return (
    <>
      {cardTitle(end, setEnd)}
      <CardExtrasFields card="end" />
      <Checkbox checked={end.showWeather && hasWeather} disabled={!hasWeather} onChange={(on) => setEnd({ showWeather: on })}>
        {t('inspector.card.showWeather')}
      </Checkbox>
      {!hasWeather && <p className="type-hint">{t('overlay.panel.weatherWaiting')}</p>}
      <div className="field">
        <label className="type-label" htmlFor={`${id}-credits`}>
          {t('inspector.card.credits')}
        </label>
        <textarea
          id={`${id}-credits`}
          className="input resize-y px-3 py-2 leading-[1.4]"
          rows={4}
          maxLength={END_CREDITS_MAX}
          placeholder={t('inspector.card.creditsPlaceholder')}
          value={end.credits ?? ''}
          onChange={(e) => setEnd({ credits: e.currentTarget.value || undefined })}
        />
        <p className="type-hint">{t('inspector.card.creditsHint')}</p>
      </div>
      {/* the roll centres the card: its position only counts without credits */}
      <fieldset className="min-w-0" disabled={creditLines(end.credits).length > 0}>
        <WidgetPosition widget="end" />
      </fieldset>
      <SizeField value={end.size} onChange={(size) => setEnd({ size })} />
      <WidgetStyleOverrides widget="end" />
    </>
  )
}

/**
 * « Fin du film »: the closing card, or the line of the track that becomes the elevation profile. A film that cannot end on
 * the profile ends on the card, whatever is chosen: « Profil » is then off, with the reason.
 */
export function EndingChoice() {
  const t = useT()
  const id = useId()
  const clock = useFilmClock()
  const track = useFilmTrack()
  const onProfile = clock.profileEnding !== null
  const missing =
    !track || !hasProfile(track) ? t('inspector.ending.noElevation') : clock.closingS < PROFILE_CLOSING_MIN_S ? t('inspector.ending.shortShot') : null
  const choose = (ending: FilmEnding) => {
    const { overlay } = useAppStore.getState().settings
    useAppStore.getState().setSetting('overlay', { ...overlay, end: { ...overlay.end, ending } })
  }
  return (
    <div className="field">
      <RadioGroup<FilmEnding> value={onProfile ? 'profil' : 'carte'} onChange={choose} aria-label={t('film.snap.filmEnd')} aria-describedby={`${id}-hint`}>
        <Radio value="carte">{t('inspector.ending.card')}</Radio>
        <Radio value="profil" disabled={missing !== null}>
          {t('inspector.ending.profile')}
        </Radio>
      </RadioGroup>
      {(missing || onProfile) && (
        <p id={`${id}-hint`} className="type-hint">
          {missing ?? t('inspector.ending.profileHint')}
        </p>
      )}
    </div>
  )
}

/**
 * What a card shows besides its title (`CardExtras`): a free line, its figures, the profile and mini-map of the whole
 * track, a logo or picture above the title. `textOnly`: the line and the figures.
 */
function CardExtrasFields({ card, textOnly }: { card: 'title' | 'end'; textOnly?: boolean }) {
  const t = useT()
  const extras = useAppStore((s) => s.settings.overlay[card])
  const titleDated = useAppStore((s) => s.settings.overlay.title.showDate)
  const [imageError, setImageError] = useState<string | null>(null)
  // the settings as they are now (another change or an undo may have happened during a decoding)
  const set = (patch: CardExtras) => {
    const now = useAppStore.getState().settings.overlay
    useAppStore.getState().setSetting('overlay', { ...now, [card]: { ...now[card], ...patch } })
  }
  // « Sorties » is a figure of a « Bilan » only
  const bilan = useAppStore((s) => playsBilan(s.settings.race, s.tracks.length))
  const figures = cardFigures(card, extras, bilan)

  const chooseImage = async () => {
    try {
      const [file] = await getPlatform().openFiles({ filters: [{ name: t('marker.image.filter'), extensions: ['png', 'jpg', 'jpeg', 'webp', 'svg'] }] })
      if (!file) return
      setImageError(null)
      set({ image: await fileToLogoDataUrl(file) })
    } catch {
      setImageError(t('marker.image.error'))
    }
  }

  const text = (
    <>
      <TextField
        label={t('inspector.card.line')}
        value={extras.line ?? ''}
        placeholder={t('inspector.card.linePlaceholder')}
        maxLength={CARD_LINE_MAX}
        onChange={(line) => set({ line: line || undefined })}
      />
      <fieldset className="field min-w-0">
        <legend className="type-label mb-1">{t('inspector.card.figures')}</legend>
        <div className="chips">
          {/* the opening card that writes the date under its title does not offer it again as a figure */}
          {CARD_FIGURES.filter((figure) => (bilan || figure !== 'outings') && !(figure === 'date' && card === 'title' && titleDated)).map((figure) => (
            <Chip
              key={figure}
              checked={figures.includes(figure)}
              onChange={(on) => set({ figures: CARD_FIGURES.filter((f) => (f === figure ? on : figures.includes(f))) })}
            >
              {cardFigureLabel(figure)}
            </Chip>
          ))}
        </div>
        <p className="type-hint">{t('inspector.card.figuresHint')}</p>
      </fieldset>
    </>
  )
  if (textOnly) return text

  return (
    <>
      {text}
      <Checkbox checked={extras.showProfile ?? false} onChange={(on) => set({ showProfile: on || undefined })}>
        {t('inspector.card.showProfile')}
      </Checkbox>
      <Checkbox checked={extras.showMinimap ?? false} onChange={(on) => set({ showMinimap: on || undefined })}>
        {t('inspector.card.showMinimap')}
      </Checkbox>
      <div className="field">
        <span className="type-label">{t('inspector.card.image')}</span>
        <div className="flex gap-2 *:min-w-0 *:flex-1">
          <Button onClick={() => void chooseImage()}>{extras.image ? t('marker.image.change') : t('marker.image.choose')}</Button>
          {extras.image && <Button onClick={() => set({ image: undefined })}>{t('marker.image.remove')}</Button>}
        </div>
        {imageError && (
          <p className="type-hint" role="alert">
            {imageError}
          </p>
        )}
        <p className="type-hint">{t('inspector.card.graphicsHint')}</p>
      </div>
    </>
  )
}
