import { Component } from 'react'
import type { ErrorInfo, ReactNode } from 'react'
import { errorMessage } from '../core/errors'
import { t } from '../i18n'
import { isChunkLoadError } from './errorToasts'
import { saveProject } from './projectActions'
import { Toaster } from './Toaster'
import { showToast } from './toast'
import { Button } from './primitives'

interface Props {
  children: ReactNode
  /** a part of the shell (3D view, side panel, inspector, export drawer): a crash shows a line in its place, the rest stays usable */
  zone?: boolean
}

interface State {
  error: unknown
}

function save(): void {
  // the project state may be the very thing that broke: say so instead of failing silently
  saveProject().catch((err: unknown) =>
    showToast({ kind: 'error', text: t('errors.boundary.saveFailed', { error: errorMessage(err) }) }),
  )
}

/**
 * Around the whole app, the last resort: a render exception shows this card instead of a white screen. Around a zone
 * (`zone`), a short message in place: « Réessayer » mounts the zone again, « Recharger » when its code could not be
 * fetched (a lazy chunk keeps its failure: only a reload asks for it again).
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null }

  static getDerivedStateFromError(error: unknown): State {
    return { error: error ?? new Error(t('errors.boundary.unknown')) }
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error(error, info.componentStack)
  }

  override render(): ReactNode {
    if (this.state.error === null) return this.props.children
    if (this.props.zone) {
      const chunk = isChunkLoadError(this.state.error)
      return (
        <div className="m-auto flex h-fit w-fit max-w-80 flex-col items-center gap-3 rounded-md bg-surface-card p-4 text-center text-text-1" role="alert">
          <p className="m-0">{t(chunk ? 'errors.chunk' : 'errors.zone')}</p>
          {chunk ? (
            <Button onClick={() => window.location.reload()}>{t('errors.boundary.reload')}</Button>
          ) : (
            // the subtree was unmounted with the error: clearing it mounts the zone afresh
            <Button onClick={() => this.setState({ error: null })}>{t('common.retry')}</Button>
          )}
        </div>
      )
    }
    return (
      <>
        <div className="home-page" role="alert">
          <div className="home-column">
            <h1 className="home-title">{t('errors.boundary.title')}</h1>
            <details className="type-hint w-full text-left">
              <summary>{t('errors.boundary.details')}</summary>
              <pre className="whitespace-pre-wrap wrap-anywhere">{errorMessage(this.state.error)}</pre>
            </details>
            <div className="home-actions">
              <Button onClick={save}>
                {t('errors.boundary.save')}
              </Button>
              <Button variant="primary" onClick={() => window.location.reload()}>
                {t('errors.boundary.reload')}
              </Button>
            </div>
          </div>
        </div>
        <Toaster />
      </>
    )
  }
}
