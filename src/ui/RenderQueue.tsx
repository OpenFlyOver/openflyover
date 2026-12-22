import { useState } from 'react'
import { useBatchStore } from '../export/batch'
import type { BatchSelection } from '../export/batch'
import {
  MAX_QUEUE_ITEMS,
  QUEUE_FOLDER_KEY,
  addOpenProject,
  askNotificationPermission,
  canMove,
  cancelRenderWindow,
  chooseQueueFolder,
  formatLabel,
  jobCount,
  runRenderQueue,
  snapshotsWritten,
  useQueueStore,
} from '../export/queue'
import { openRenderWindow, showRenderWindow } from '../export/renderWindow'
import type { QueueItem } from '../export/queue'
import type { FilmWindow } from '../export/schedule'
import { formatFilmTime } from '../film/timeline'
import { isExportBusy, useExportStore } from '../export/store'
import type { ExportResult } from '../export/store'
import { t as translate, useT } from '../i18n'
import { getPlatform } from '../platform'
import { canPickFolder } from '../platform/folder'
import { fileNameOf } from '../platform/platform'
import { useAppStore } from '../state/store'
import { Icon } from './icons'
import { confirmClose, flushAutosave, projectCloseLoss, unsavedChangesText } from './library'
import { Button } from './primitives'
import { saveProject } from './projectActions'
import type { CloseAnswer } from './projectActions'
import { showToast } from './toast'

const ACTIONS = 'flex flex-col gap-2 *:min-w-0'

/** Status line of an item; `fraction` is the part of the film being rendered that is done; `elsewhere`: in the « File de rendus » window. */
function statusText(item: QueueItem, fraction: number, elsewhere: boolean): string {
  if (item.status === 'pending') return item.interrupted ? translate('export.queue.interrupted') : translate('export.panel.status.pending')
  if (item.status === 'running') {
    const done = elsewhere ? (item.percent ?? 0) : fraction
    const percent = Math.round(Math.min(1, Math.max(0, done)) * 100)
    const progress = translate('export.queue.progress', { index: item.step ?? 1, total: jobCount(item), percent })
    if (elsewhere) return `${translate('export.queue.inWindow')} ${progress}`
    return `${translate('export.panel.status.running')} ${progress}`
  }
  if (item.status === 'error') return translate('export.panel.status.failed', { error: item.error ?? translate('export.panel.status.unknown') })
  return translate('export.panel.status.savedTracks', { files: (item.files ?? []).join(', ') })
}

/** « 16:9 1080p, image fixe, affiche »: what an item renders. */
function contents(item: QueueItem): string {
  return [
    ...item.formats.map(formatLabel),
    ...(item.extract ? [translate('export.queue.extractLabel', { from: formatFilmTime(item.extract.fromS), to: formatFilmTime(item.extract.toS) })] : []),
    ...(item.still ? [translate('export.queue.stillLabel')] : []),
    ...(item.poster ? [translate('export.queue.posterLabel')] : []),
  ].join(', ')
}

/**
 * « File de rendus »: projects added with the formats ticked above, rendered one after the other (src/export/queue.ts).
 * `selection` is what is ticked in « Plusieurs formats » (films, still image, poster), `extract` its « Étendue » when it
 * is the work area; `save` receives a file when no
 * folder could be asked.
 */
export function RenderQueue({ selection, extract, save }: { selection: BatchSelection; extract?: FilmWindow; save(result: ExportResult): void }) {
  const t = useT()
  const items = useQueueStore((s) => s.items)
  const running = useQueueStore((s) => s.running)
  /** desktop: the « File de rendus » window renders the queue */
  const elsewhere = useQueueStore((s) => !s.running && s.items.some((i) => i.status === 'running'))
  const hasTrack = useAppStore((s) => s.tracks.length > 0)
  const exporting = useExportStore((s) => isExportBusy(s.phase))
  const batching = useBatchStore((s) => s.phase === 'running')
  const busy = exporting || batching
  const cancelRequested = useBatchStore((s) => s.cancelRequested)
  const fraction = useExportStore((s) => (s.phase === 'finalizing' ? 1 : s.frameCount > 0 ? Math.round((s.frame / s.frameCount) * 100) / 100 : 0))
  // read once: the element then keeps its own state
  const [open] = useState(() => items.length > 0)
  /** the question of « Lancer la file » when the open project has changes saved nowhere */
  const [question, setQuestion] = useState<{ answer(a: CloseAnswer): void } | null>(null)
  const capabilities = getPlatform().capabilities
  const toFolder = capabilities.canStreamToDisk && canPickFolder(capabilities)
  const waiting = items.filter((i) => i.status === 'pending')
  const nothingTicked = selection.formats.length === 0 && !selection.still && !selection.poster
  /** desktop: the folder of the last run, kept for the next one */
  const [folderPath, setFolderPath] = useState(() => (capabilities.isDesktop ? getPlatform().storage.get(QUEUE_FOLDER_KEY) : null))

  const add = () => {
    const name = addOpenProject(selection, extract)
    showToast(name ? { kind: 'success', text: t('export.queue.added', { name }) } : { kind: 'error', text: t('export.queue.full', { max: MAX_QUEUE_ITEMS }) })
  }

  const ask = () =>
    new Promise<CloseAnswer>((resolve) =>
      setQuestion({
        answer(a) {
          setQuestion(null)
          resolve(a)
        },
      }),
    )

  const start = () => {
    // asked now: the browser's folder picker needs this click; null = closed (nothing starts), undefined = films downloaded
    askNotificationPermission()
    const folder = toFolder
      ? chooseQueueFolder(capabilities).catch((error: unknown) => {
          console.warn('[file de rendus] dossier impossible, films téléchargés un par un :', error)
          showToast({ kind: 'info', text: t('export.queue.folderFailed') })
          return undefined
        })
      : Promise.resolve(undefined)
    void folder.then(async (picked) => {
      if (picked === null) return
      setFolderPath(getPlatform().storage.get(QUEUE_FOLDER_KEY))
      // desktop: rendered in a window of its own, this one stays free (the projects of the queue never replace the open one)
      if (capabilities.isDesktop && picked) {
        await snapshotsWritten()
        if (await openRenderWindow()) return
        showToast({ kind: 'info', text: t('export.queue.windowFailed') })
      }
      // the open project is replaced by those of the queue (and put back at the end): its changes are asked about first
      const proceed = await confirmClose({ flush: flushAutosave, loss: projectCloseLoss, ask, save: saveProject })
      if (proceed && !(await runRenderQueue({ folder: picked ?? null, save }))) showToast({ kind: 'error', text: t('export.queue.busy') })
    })
  }

  return (
    <details className="group" data-testid="render-queue" open={open}>
      <summary className="panel-bar cursor-pointer list-none [&::-webkit-details-marker]:hidden">
        <h2 className="panel-title flex-1">{t('export.queue.title')}</h2>
        {items.length > 0 && <span className="type-hint">{items.length}</span>}
        <span className="flex text-text-2 transition-ui group-hover:text-text-1 group-[:not([open])]:-rotate-90">
          <Icon name="chevron-down" size={16} />
        </span>
      </summary>
      <div className="flex flex-col gap-3">
        <p className="type-hint">{t('export.queue.hint')}</p>
        <Button block onClick={add} disabled={busy || !hasTrack || nothingTicked}>
          <Icon name="plus" size={18} />
          {t('export.queue.add')}
        </Button>

        {items.length === 0 ? (
          <p className="type-hint">{t('export.queue.empty')}</p>
        ) : (
          <ul className="grid gap-2">
            {items.map((item) => (
              <li key={item.id} className="grid justify-items-start gap-0.5 wrap-anywhere">
                <span className="text-body font-semibold text-text-1">{t('export.queue.formats', { name: item.name, formats: contents(item) })}</span>
                <span className="type-hint">{statusText(item, fraction, elsewhere)}</span>
                {item.status !== 'running' && (
                  <div className="flex gap-2">
                    {item.status === 'pending' && (
                      <>
                        <Button
                          size="sm"
                          disabled={!canMove(items, item.id, -1)}
                          aria-label={t('export.queue.moveUp', { name: item.name })}
                          onClick={() => useQueueStore.getState().move(item.id, -1)}
                        >
                          <Icon name="chevron-up" size={16} />
                        </Button>
                        <Button
                          size="sm"
                          disabled={!canMove(items, item.id, 1)}
                          aria-label={t('export.queue.moveDown', { name: item.name })}
                          onClick={() => useQueueStore.getState().move(item.id, 1)}
                        >
                          <Icon name="chevron-down" size={16} />
                        </Button>
                      </>
                    )}
                    <Button
                      size="sm"
                      disabled={running}
                      aria-label={t('export.queue.removeLabel', { name: item.name })}
                      onClick={() => useQueueStore.getState().remove(item.id)}
                    >
                      {t('export.queue.remove')}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        {question && (
          <>
            <p className="type-hint" role="alert">
              <strong>{translate('project.library.closeQuestion')}</strong> {unsavedChangesText()}
            </p>
            <div className={ACTIONS}>
              <Button autoFocus onClick={() => question.answer('save')}>
                {translate('common.save')}
              </Button>
              <Button onClick={() => question.answer('close')}>{translate('project.library.closeNoSave')}</Button>
              <Button onClick={() => question.answer('cancel')}>{translate('common.cancel')}</Button>
            </div>
          </>
        )}

        {!running && !elsewhere && !question && waiting.length > 0 && (
          <Button variant="primary" block onClick={start} disabled={busy}>
            <Icon name="download" size={18} />
            {waiting.some((i) => i.interrupted) ? t('export.queue.resume') : t('export.queue.start')}
          </Button>
        )}
        {running && (
          <Button block onClick={() => useBatchStore.getState().cancel()} disabled={cancelRequested}>
            {t('export.queue.cancel')}
          </Button>
        )}
        {elsewhere && (
          <div className={ACTIONS}>
            <Button block onClick={() => void showRenderWindow()}>
              {t('export.queue.showWindow')}
            </Button>
            <Button block onClick={cancelRenderWindow}>
              {t('export.queue.cancel')}
            </Button>
          </div>
        )}
        {folderPath && !running && (
          <div className="grid justify-items-start gap-1">
            <p className="type-hint wrap-anywhere">{t('export.queue.folder', { name: fileNameOf(folderPath.replace(/[\\/]+$/, '')) })}</p>
            <Button
              size="sm"
              onClick={() => {
                getPlatform().storage.remove(QUEUE_FOLDER_KEY)
                setFolderPath(null)
              }}
            >
              {t('export.queue.folderChange')}
            </Button>
          </div>
        )}
        <p className="type-hint">{t(capabilities.isDesktop ? 'export.queue.helpDesktop' : 'export.queue.help')}</p>
        {running && <p className="type-hint">{t('export.queue.background')}</p>}
      </div>
    </details>
  )
}
