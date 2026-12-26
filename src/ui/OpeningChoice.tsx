import { useEffect, useId } from 'react'
import { shotDurationS } from '../film/model'
import { updateShot } from '../film/timeline'
import { OPENING_STYLE_S } from '../flyover/openingStyle'
import { useT } from '../i18n'
import { VIDEO_ASPECTS } from '../export/schedule'
import { withWidgetOverrides, type FilmOpening } from '../overlay/settings'
import { getSettingsHistory } from '../project/history'
import { chosenOpening, useOpeningStore } from '../scene/openingStore'
import { editFilm, useFilmTrack } from '../scene/usePacing'
import { useAppStore } from '../state/store'
import { FontField } from './OverlayPanel'
import { Radio, RadioGroup, TextField } from './primitives'

const setTitleCard = (patch: { opening?: FilmOpening; title?: string }) => {
  const { overlay } = useAppStore.getState().settings
  useAppStore.getState().setSetting('overlay', { ...overlay, title: { ...overlay.title, ...patch } })
}

/** The style is chosen with an opening long enough to play it, in one undo step. */
function choose(opening: FilmOpening): void {
  getSettingsHistory().transaction(() => {
    setTitleCard({ opening: opening === 'carte' ? undefined : opening })
    if (opening === 'carte') return
    // the block of the card leaves the timeline: the panel stays open on the opening shot
    useAppStore.getState().setFilmSelection('opening')
    editFilm(
      (film) => {
        const style = film.opening.style === 'aucune' ? 'descente' : film.opening.style
        const durationS = Math.max(shotDurationS(film.opening), OPENING_STYLE_S)
        // 'relief' starts on a map, which no sun lights: the relief comes up under the sun of the flight, and « Soleil » is not offered
        return { film: updateShot(film, 'opening', opening === 'relief' ? { style, durationS, sun: 'survol', moveSun: undefined } : { style, durationS }) }
      },
      { step: false },
    )
  })
}

/**
 * « Début du film »: the title card, the title behind the mountains, or the map that becomes the relief. What cannot be
 * played here is off, with the reason; a film that had it starts with its card.
 */
export function OpeningChoice() {
  const t = useT()
  const id = useId()
  const asked = useAppStore(chosenOpening)
  const track = useFilmTrack()
  const aspect = useAppStore((s) => s.settings.video.aspect)
  const flat = useOpeningStore((s) => s.horizon.obstacle)
  const abroad = useOpeningStore((s) => s.relief.obstacle)
  useEffect(() => {
    const { x, y } = VIDEO_ASPECTS.find((a) => a.id === aspect) ?? VIDEO_ASPECTS[0]
    // without the network nothing is known yet: both stay offered, and say so once chosen
    import('../scene/openingPlan').then((m) => m.checkOpenings(x / y)).catch(() => undefined)
  }, [track, aspect])
  // like « Fin du film »: what cannot be played here is not shown as chosen
  const chosen = (asked === 'horizon' && flat === 'flat') || (asked === 'relief' && abroad === 'abroad') ? 'carte' : asked
  const reasons = [
    flat === 'flat' && t('inspector.opening.flat'),
    abroad === 'abroad' && t('inspector.opening.abroad'),
    chosen !== 'carte' && (chosen === 'horizon' ? flat : abroad) === 'failed' && t('inspector.opening.failed'),
  ].filter((reason) => reason !== false)
  const hint = { carte: null, horizon: flat ? null : t('inspector.opening.horizonHint'), relief: abroad ? null : t('inspector.opening.reliefHint') }[chosen]
  return (
    <div className="field">
      <RadioGroup<FilmOpening> value={chosen} onChange={choose} aria-label={t('film.snap.filmStart')} aria-describedby={`${id}-hint`}>
        <Radio value="carte">{t('inspector.opening.card')}</Radio>
        <Radio value="horizon" disabled={flat === 'flat'}>
          {t('inspector.opening.horizon')}
        </Radio>
        <Radio value="relief" disabled={abroad === 'abroad'}>
          {t('inspector.opening.relief')}
        </Radio>
      </RadioGroup>
      <div id={`${id}-hint`}>
        {[...(hint ? [hint] : []), ...reasons].map((line) => (
          <p key={line} className="type-hint">
            {line}
          </p>
        ))}
      </div>
    </div>
  )
}

/** The title that rises behind the mountains: the one of the card, the name of the track until one is typed. */
export function OpeningTitleField() {
  const t = useT()
  const overlay = useAppStore((s) => s.settings.overlay)
  const title = overlay.title.title
  const trackName = useAppStore((s) => s.tracks[0]?.name)
  return (
    <>
      <TextField
        label={t('inspector.card.title')}
        value={title}
        placeholder={trackName ?? t('inspector.card.trackName')}
        onChange={(text) => setTitleCard({ title: text })}
      />
      {/* the font of the title card (« Apparence »), which « Horizon » hides with the rest of the card */}
      <FontField
        label={t('overlay.font')}
        value={overlay.title.overrides?.titleFont}
        onChange={(titleFont) => useAppStore.getState().setSetting('overlay', withWidgetOverrides(overlay, 'title', { titleFont }))}
      />
    </>
  )
}
