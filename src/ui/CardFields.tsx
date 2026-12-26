import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { TITLE_CARD_ID } from '../film/cards'
import { DAY_CARD_FIELD_LABELS } from '../film/model'
import { hasProfile } from '../film/clock'
import { PROFILE_CLOSING_MIN_S } from '../flyover/profileEnding'
import { useT } from '../i18n'
import type { CardId } from '../film/cards'
import { fileToLogoDataUrl } from '../overlay/assets'
import { cardFigureLabel, cardFigures, creditLines } from '../overlay/draw'
import { CARD_FIGURES, CARD_LINE_MAX, END_CREDITS_MAX } from '../overlay/settings'
import type { CardFigure, EndCardSettings, FilmEnding, TitleCardSettings } from '../overlay/settings'
import { getPlatform } from '../platform'
import { useFilmClock, useFilmSource, useFilmTrack } from '../scene/usePacing'
import { useAppStore } from '../state/store'
import { useWeatherStore } from '../weather/store'
import { AppearanceRow, SizeField, WidgetPosition, WidgetStyleOverrides } from './OverlayPanel'
import { SettingRow } from './PanelSection'
import { Button, Chip, Radio, RadioGroup, TextField } from './primitives'

/** The figures a track gives only with its elevations, and only with its times. */
const ELEVATION_FIGURES: readonly CardFigure[] = ['ascent', 'descent', 'maxAltitude', 'minAltitude']
const TIME_FIGURES: readonly CardFigure[] = ['time', 'maxSpeed', 'avgSpeed', 'avgPace']

/**
 * Settings of the opening title or of the closing card, in the inspector of its block on the timeline: its texts, what
 * it shows (chips), when it shows (`children`: the start and length of its block), then folded rows for its credits and
 * its look. They are the settings of the overlay (`overlay.title`, `overlay.end`): the switch is the panel's. A film that
 * ends on the profile takes from its card the texts, the figures, the colours and the fonts: the rest is not shown.
 */
export function CardFields({ card: cardId, children }: { card: CardId; children?: ReactNode }) {
  const t = useT()
  const card = cardId === TITLE_CARD_ID ? 'title' : 'end'
  const title = useAppStore((s) => s.settings.overlay.title)
  const end = useAppStore((s) => s.settings.overlay.end)
  const own = card === 'title' ? title : end
  const trackName = useAppStore((s) => s.tracks[0]?.name)
  const { track, bilan } = useFilmSource()
  const onProfile = useFilmClock().profileEnding !== null && card === 'end'
  const hasTime = track?.stats.startTime !== undefined
  const hasDuration = (track?.statsOverride?.durationS ?? track?.stats.durationS) !== undefined
  const hasElevation = (track?.statsOverride?.ascentM ?? track?.statsOverride?.maxEle ?? track?.stats.maxEle) !== undefined
  const hasWeather = useWeatherStore((s) => s.series !== null)
  // the opening card has a subtitle: its second line is offered to the projects that already use it
  const [secondLine] = useState(card === 'title' && title.line !== undefined)
  // the settings as they are now (another change or an undo may have happened while a picture was decoded)
  const set = (patch: Partial<TitleCardSettings & EndCardSettings>) => {
    const now = useAppStore.getState().settings.overlay
    useAppStore.getState().setSetting('overlay', { ...now, [card]: { ...now[card], ...patch } })
  }

  const figures = cardFigures(card, own, bilan !== undefined)
  const withFigure = (figure: CardFigure, on: boolean) => CARD_FIGURES.filter((f) => (f === figure ? on : figures.includes(f)))
  // a figure the track does not record is not drawn: not offered. « Sorties » is a figure of a « Bilan » only
  const offered = CARD_FIGURES.filter(
    (f) => f !== 'date' && (f !== 'outings' || bilan) && (hasElevation || !ELEVATION_FIGURES.includes(f)) && (hasDuration || !TIME_FIGURES.includes(f)),
  )
  // one « Date » for both cards: the opening card writes it in its subtitle line, the closing one among its figures
  const dated = figures.includes('date') || (card === 'title' && title.showDate)
  const setDate = (on: boolean) =>
    card === 'end'
      ? set({ figures: withFigure('date', on) })
      : set({ showDate: on, ...(!on && figures.includes('date') && { figures: withFigure('date', false) }) })
  const line = (label: string) => (
    <TextField
      label={label}
      value={own.line ?? ''}
      placeholder={t('inspector.card.subtitlePlaceholder')}
      maxLength={CARD_LINE_MAX}
      onChange={(text) => set({ line: text || undefined })}
    />
  )
  // the roll centres the card: no position with credits
  const credits = creditLines(end.credits)
  const centred = card === 'end' && credits.length > 0

  return (
    <>
      {(onProfile || !own.hideTitle) && (
        <TextField
          label={t('inspector.card.title')}
          value={own.title}
          placeholder={trackName ?? t('inspector.card.trackName')}
          onChange={(text) => set({ title: text })}
        />
      )}
      {card === 'end' ? (
        line(t('inspector.card.subtitle'))
      ) : (
        <TextField
          label={t('inspector.card.subtitle')}
          value={title.subtitle}
          placeholder={t('inspector.card.subtitlePlaceholder')}
          onChange={(subtitle) => set({ subtitle })}
        />
      )}
      {secondLine && line(t('inspector.card.line'))}
      <fieldset className="field min-w-0">
        <legend className="type-label mb-1">{t('light.days.fields')}</legend>
        <div className="chips">
          {hasTime && (
            <Chip checked={dated} onChange={setDate}>
              {cardFigureLabel('date')}
            </Chip>
          )}
          {offered.map((figure) => (
            <Chip key={figure} checked={figures.includes(figure)} onChange={(on) => set({ figures: withFigure(figure, on) })}>
              {cardFigureLabel(figure)}
            </Chip>
          ))}
          {card === 'end' && hasWeather && !onProfile && (
            <Chip checked={end.showWeather} onChange={(on) => set({ showWeather: on })}>
              {DAY_CARD_FIELD_LABELS.weather}
            </Chip>
          )}
        </div>
        {!hasTime && <p className="type-hint">{t('inspector.card.dateNeedsTime')}</p>}
      </fieldset>
      {onProfile ? (
        <WidgetStyleOverrides widget={card} />
      ) : (
        <>
          <fieldset className="field min-w-0">
            <legend className="type-label mb-1">{t('inspector.card.elements')}</legend>
            <div className="chips">
              <Chip checked={!own.hideTitle} onChange={(on) => set({ hideTitle: !on || undefined })}>
                {t('inspector.card.title')}
              </Chip>
              <Chip checked={own.showProfile ?? false} onChange={(on) => set({ showProfile: on || undefined })}>
                {t('inspector.card.showProfile')}
              </Chip>
              <Chip checked={own.showMinimap ?? false} onChange={(on) => set({ showMinimap: on || undefined })}>
                {t('inspector.card.showMinimap')}
              </Chip>
            </div>
          </fieldset>
          {children}
          {card === 'end' && (
            <SettingRow label={t('inspector.card.credits')} value={credits[0] ?? t('common.off')}>
              <div className="field">
                <textarea
                  className="input resize-y px-3 py-2 leading-[1.4]"
                  aria-label={t('inspector.card.credits')}
                  rows={4}
                  maxLength={END_CREDITS_MAX}
                  placeholder={t('inspector.card.creditsPlaceholder')}
                  value={end.credits ?? ''}
                  onChange={(e) => set({ credits: e.currentTarget.value || undefined })}
                />
                <p className="type-hint">{t('inspector.card.creditsHint')}</p>
              </div>
            </SettingRow>
          )}
          <AppearanceRow anchor={centred ? 'center' : own.anchor} free={centred ? undefined : own.free}>
            {!centred && <WidgetPosition widget={card} />}
            <SizeField value={own.size} onChange={(size) => set({ size })} />
            <CardImageField image={own.image} onChange={(image) => set({ image })} />
            <WidgetStyleOverrides widget={card} />
          </AppearanceRow>
        </>
      )}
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

/** The logo or picture above the title of a card. */
function CardImageField({ image, onChange }: { image: string | undefined; onChange(image: string | undefined): void }) {
  const t = useT()
  const id = useId()
  const [failed, setFailed] = useState(false)
  const choose = async () => {
    try {
      const [file] = await getPlatform().openFiles({ filters: [{ name: t('marker.image.filter'), extensions: ['png', 'jpg', 'jpeg', 'webp', 'svg'] }] })
      if (!file) return
      setFailed(false)
      onChange(await fileToLogoDataUrl(file))
    } catch {
      setFailed(true)
    }
  }
  return (
    <div className="field" role="group" aria-labelledby={id}>
      <span id={id} className="type-label">
        {t('inspector.card.image')}
      </span>
      <div className="flex gap-2 *:min-w-0 *:flex-1">
        <Button onClick={() => void choose()}>{image ? t('marker.image.change') : t('marker.image.choose')}</Button>
        {image && <Button onClick={() => onChange(undefined)}>{t('marker.image.remove')}</Button>}
      </div>
      {failed && (
        <p className="type-hint" role="alert">
          {t('marker.image.error')}
        </p>
      )}
    </div>
  )
}
