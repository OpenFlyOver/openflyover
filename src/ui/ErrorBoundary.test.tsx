// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { t } from '../i18n'
import { ErrorBoundary } from './ErrorBoundary'
import { installErrorToasts } from './errorToasts'
import { useToastStore } from './toast'

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

let root: Root
beforeEach(() => {
  useToastStore.setState({ toasts: [] })
  // React and the boundary log the error they catch: expected here
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => {
  act(() => root?.unmount())
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

async function mount(ui: React.ReactNode) {
  const host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => root.render(ui))
  return host
}
const button = (host: HTMLElement, name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === name)

describe('ErrorBoundary zone', () => {
  let broken = true
  function Panel() {
    if (broken) throw new Error('boom')
    return <p>panneau</p>
  }

  beforeEach(() => {
    broken = true
  })

  it('a zone that throws shows its message in place, the rest of the app stays', async () => {
    const host = await mount(
      <>
        <p>reste</p>
        <ErrorBoundary zone>
          <Panel />
        </ErrorBoundary>
      </>,
    )
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(t('errors.zone'))
    expect(host.textContent).toContain('reste')
  })

  it('« Réessayer » mounts the zone again', async () => {
    const host = await mount(
      <ErrorBoundary zone>
        <Panel />
      </ErrorBoundary>,
    )
    broken = false
    await act(async () => button(host, t('common.retry'))!.click())
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(host.textContent).toBe('panneau')
  })

  it('a chunk that could not be fetched offers « Recharger », not a retry that would fail again', async () => {
    function Lazy(): never {
      throw new TypeError('Failed to fetch dynamically imported module: https://example.org/assets/ExportPanel-abc.js')
    }
    const host = await mount(
      <ErrorBoundary zone>
        <Lazy />
      </ErrorBoundary>,
    )
    expect(host.textContent).toContain(t('errors.chunk'))
    expect(button(host, t('errors.boundary.reload'))).toBeDefined()
    expect(button(host, t('common.retry'))).toBeUndefined()
  })
})

describe('installErrorToasts', () => {
  let stop: () => void
  beforeEach(() => {
    stop = installErrorToasts()
  })
  afterEach(() => stop())

  const reject = (reason: unknown) => window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason }))
  const toasts = () => useToastStore.getState().toasts

  it('an unhandled rejection shows one message, however many follow', () => {
    reject(new Error('one'))
    reject(new Error('two'))
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('three') }))
    expect(toasts()).toHaveLength(1)
    expect(toasts()[0]).toMatchObject({ kind: 'error', text: t('errors.unhandled') })
  })

  it('leaves out a canceled request and an error event without an error (« ResizeObserver loop »)', () => {
    reject(new DOMException('stopped', 'AbortError'))
    window.dispatchEvent(new ErrorEvent('error', { message: 'ResizeObserver loop completed with undelivered notifications.' }))
    expect(toasts()).toEqual([])
  })

  it('a chunk that could not be fetched offers « Recharger », once', () => {
    reject(new TypeError('error loading dynamically imported module: https://example.org/assets/AboutDialog-abc.js'))
    window.dispatchEvent(new Event('vite:preloadError'))
    expect(toasts()).toHaveLength(1)
    expect(toasts()[0]!.text).toBe(t('errors.chunk'))
    expect(toasts()[0]!.action?.label).toBe(t('errors.boundary.reload'))
  })
})
