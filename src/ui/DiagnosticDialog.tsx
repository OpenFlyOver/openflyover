import { useEffect, useRef, useState } from 'react'
import { errorMessage } from '../core/errors'
import { useBatchStore } from '../export/batch'
import { closeDiagnostic, copyText, noEncodingTest, setNoEncodingTest, showDiagnostic, useDiagnosticStore } from '../export/diagnostic'
import { currentReport } from '../export/guard'
import { isExportBusy, useExportStore } from '../export/store'
import { useT } from '../i18n'
import { useAppStore } from '../state/store'
import { SettingRow } from './PanelSection'
import { Button, Checkbox, Modal } from './primitives'
import { showToast } from './toast'

/** The report: monospace text on a field background, selectable and wrapped (it is read, then copied). */
const REPORT =
  'my-3 max-h-[min(55vh,520px)] overflow-auto rounded-sm border border-edge bg-surface-control p-3 font-mono text-hint leading-normal whitespace-pre-wrap select-text wrap-anywhere'

/** « Diagnostic », last row of the Réglages tab: the report made now, with the last export's (« mode debug »). */
export function DiagnosticRow() {
  const t = useT()
  // debug only: kept in the tab's sessionStorage, never in the project
  const [noEncoding, setNoEncoding] = useState(noEncodingTest)
  // « Mesurer le coût des couches »: the run is loaded when asked for (export/layerCostRun.ts), nothing of it at start-up
  const [cost, setCost] = useState<{ label: string; index: number; total: number } | null>(null)
  const canceled = useRef(false)
  const exportBusy = useExportStore((s) => isExportBusy(s.phase))
  const batchRunning = useBatchStore((s) => s.phase === 'running')
  const exporting = exportBusy || batchRunning
  const hasTrack = useAppStore((s) => s.tracks.length > 0)
  const measure = async () => {
    canceled.current = false
    setCost({ label: '', index: 0, total: 0 })
    try {
      const { runLayerCost } = await import('../export/layerCostRun')
      const run = await runLayerCost(
        () => canceled.current,
        (label, index, total) => setCost({ label, index, total }),
      )
      if (run) showDiagnostic(run.text)
    } catch (error) {
      showToast({ kind: 'error', text: t('settings.diagnostic.layerCostFailed', { error: errorMessage(error) }) })
    } finally {
      setCost(null)
    }
  }
  return (
    <section aria-label={t('settings.diagnostic.title')}>
      <SettingRow label={t('settings.diagnostic.title')} value={t('settings.diagnostic.value')}>
        <p className="type-hint">{t('settings.diagnostic.hint')}</p>
        <Button onClick={() => showDiagnostic(currentReport())}>{t('settings.diagnostic.show')}</Button>
        <Checkbox
          checked={noEncoding}
          onChange={(on) => {
            setNoEncodingTest(on)
            setNoEncoding(on)
          }}
        >
          {t('settings.diagnostic.noEncoding')}
        </Checkbox>
        <p className="type-hint">{t('settings.diagnostic.layerCostHint')}</p>
        {cost ? (
          <>
            <p className="type-hint" role="status">
              {cost.total === 0
                ? t('settings.diagnostic.layerCostStarting')
                : t('settings.diagnostic.layerCostRunning', { index: cost.index, total: cost.total, label: cost.label })}
            </p>
            <Button onClick={() => (canceled.current = true)}>{t('settings.diagnostic.layerCostCancel')}</Button>
          </>
        ) : (
          <Button onClick={() => void measure()} disabled={exporting || !hasTrack}>
            {t('settings.diagnostic.layerCost')}
          </Button>
        )}
        {!cost && !hasTrack && <p className="type-hint">{t('settings.diagnostic.layerCostNoTrack')}</p>}
        {!cost && exporting && <p className="type-hint">{t('settings.diagnostic.layerCostBusy')}</p>}
      </SettingRow>
    </section>
  )
}

/**
 * « Rapport de diagnostic » (modal dialog, Escape closes it), opened by « Détails » of an interrupted export or
 * « Afficher le rapport » (Projet tab). Mounted once in App.
 */
export function DiagnosticDialog() {
  const t = useT()
  const text = useDiagnosticStore((s) => s.text)
  const report = useRef<HTMLPreElement>(null)
  const [copy, setCopy] = useState<'idle' | 'copied' | 'selected'>('idle')

  useEffect(() => {
    if (copy !== 'copied') return undefined
    const timer = setTimeout(() => setCopy('idle'), 2000)
    return () => clearTimeout(timer)
  }, [copy])

  const onCopy = async () => {
    // writeText is called within the click (before any await): Safari needs the gesture
    if (await copyText(text ?? '')) return setCopy('copied')
    // refused: the text is selected for a copy by hand
    const pre = report.current
    if (pre) globalThis.getSelection?.()?.selectAllChildren(pre)
    setCopy('selected')
  }

  return (
    <Modal
      open={text !== null}
      onClose={() => {
        setCopy('idle')
        closeDiagnostic()
      }}
      title={t('settings.diagnostic.dialogTitle')}
      closeLabel={t('common.close')}
      closeTip={t('common.closeEsc')}
      width={720}
    >
      <p className="type-hint">{t('settings.diagnostic.dialogHint')}</p>
      <pre ref={report} className={REPORT} tabIndex={0} aria-label={t('settings.diagnostic.report')}>
        {text}
      </pre>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" onClick={() => void onCopy()}>
          {copy === 'copied' ? t('settings.diagnostic.copied') : t('settings.diagnostic.copy')}
        </Button>
        <p className="type-hint" role="status">
          {copy === 'selected' ? t('settings.diagnostic.copyRefused') : ''}
        </p>
      </div>
    </Modal>
  )
}
