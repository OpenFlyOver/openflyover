/**
 * Errors nobody caught (a promise rejected without `catch`, an exception thrown outside a render): one short message over
 * the view instead of nothing. The console still gets them (no `preventDefault`). Code that could not be fetched after a
 * release (the page still asks for the chunks of the build it was loaded with) offers « Recharger », never reloads by
 * itself: the project may hold unsaved work.
 */
import { t } from '../i18n'
import { showToast } from './toast'

/** a failing frame loop throws at every frame: one message, not one per error */
const QUIET_MS = 5000
let lastShown = -Infinity

// Chrome, Firefox (« error loading dynamically imported module »), Safari, and Vite's own preload of a chunk's CSS
const CHUNK_ERROR = /dynamically imported module|importing a module script failed|unable to preload css/i

/** A lazily loaded chunk that could not be fetched. */
export function isChunkLoadError(error: unknown): boolean {
  return error instanceof Error && CHUNK_ERROR.test(error.message)
}

function offerReload(): void {
  // the same text replaces the message already shown (`pushToast`)
  showToast({ kind: 'error', text: t('errors.chunk'), action: { label: t('errors.boundary.reload'), run: () => window.location.reload() } })
}

function report(error: unknown): void {
  // a canceled request (tiles, weather, export) is not a failure
  if ((error as { name?: unknown } | null)?.name === 'AbortError') return
  if (isChunkLoadError(error)) return offerReload()
  const now = Date.now()
  if (now - lastShown < QUIET_MS) return
  lastShown = now
  showToast({ kind: 'error', text: t('errors.unhandled') })
}

/** Listens on `window`; returns the way to stop (tests). */
export function installErrorToasts(): () => void {
  const onRejection = (e: PromiseRejectionEvent) => report(e.reason)
  // without an error object it is noise: « Script error. » of another origin, Chrome's « ResizeObserver loop … »
  const onError = (e: ErrorEvent) => {
    if (e.error != null && !e.defaultPrevented) report(e.error)
  }
  // Vite's event for a chunk it could not fetch, even when the caller catches the failure (the language catalogs)
  const onPreloadError = () => offerReload()
  window.addEventListener('unhandledrejection', onRejection)
  window.addEventListener('error', onError)
  window.addEventListener('vite:preloadError', onPreloadError)
  return () => {
    lastShown = -Infinity
    window.removeEventListener('unhandledrejection', onRejection)
    window.removeEventListener('error', onError)
    window.removeEventListener('vite:preloadError', onPreloadError)
  }
}
