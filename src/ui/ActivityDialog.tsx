import { useState } from 'react'
import { activityFilmSettings } from '../film/activityFilms'
import { t as translate, useT } from '../i18n'
import { applySettings } from '../project/apply'
import { getSettingsHistory } from '../project/history'
import { MARKER_FIGURES, MARKER_FIGURE_LABELS } from '../scene/markerSettings'
import type { MarkerFigure } from '../scene/markerSettings'
import { followFlightTiming } from '../scene/usePacing'
import { useAppStore } from '../state/store'
import { proposeActivity, useActivityProposal } from './activityProposal'
import { Button, Modal, Select } from './primitives'
import { showToast } from './toast'
import { FigureIcon } from './FigureIcon'

/** Apply the film of `figure` to the open project as one undo step, « Annuler » in the message. */
function applyActivityFilm(figure: MarkerFigure): void {
  const before = useAppStore.getState().settings
  const history = getSettingsHistory()
  history.transaction(() => {
    applySettings(activityFilmSettings(before, figure))
    // the texts and media attached to a stop follow the new duration
    followFlightTiming(before)
  })
  const after = useAppStore.getState().settings
  showToast({
    kind: 'success',
    text: translate('film.activity.applied', { name: MARKER_FIGURE_LABELS[figure] }),
    // only while nothing else has changed since: it never undoes a later step
    action: { label: translate('common.undo'), run: () => { if (useAppStore.getState().settings === after) history.undo() } },
  })
}

/**
 * Asked once, after the first import of a project: the 17 activities of the markers in a dropdown, the one read from the file
 * selected. « Appliquer » sets its film (`activityFilmSettings`), « Passer » (or closing) changes nothing.
 */
export function ActivityDialog() {
  const t = useT()
  const guess = useActivityProposal((s) => s.figure)
  const [figure, setFigure] = useState<MarkerFigure | null>(guess)
  const close = () => proposeActivity(null)
  const chosen = figure ?? guess
  return (
    <Modal open={guess !== null} onClose={close} title={t('film.activity.title')} closeLabel={t('common.close')} closeTip={t('common.closeEsc')} width={420}>
      {/* with a mouse the list opens inside the dialog, which needs room for it (a touch screen uses the browser's own picker) */}
      <div className="flex flex-col min-h-60 pointer-coarse:min-h-0">
        <p className="type-hint mb-3">{t('film.activity.hint')}</p>
        <div className="mb-4 flex items-center gap-3">
          {chosen && <FigureIcon figure={chosen} />}
          <Select
            className="flex-1"
            aria-label={t('film.activity.title')}
            value={chosen ?? MARKER_FIGURES[0]}
            onChange={(next: MarkerFigure) => setFigure(next)}
            options={MARKER_FIGURES.map((f) => ({ value: f, label: MARKER_FIGURE_LABELS[f] }))}
          />
        </div>
        <div className="mt-auto flex gap-2">
          <Button className="flex-1" onClick={close}>
            {t('film.activity.skip')}
          </Button>
          <Button
            variant="primary"
            className="flex-1"
            onClick={() => {
              if (chosen) applyActivityFilm(chosen)
              close()
            }}
          >
            {t('film.activity.apply')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
