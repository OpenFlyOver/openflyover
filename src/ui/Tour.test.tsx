// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Track, TrackPoint } from '../core/types'
import { buildTrack } from '../import/stats'
import { resetAppStore, useAppStore } from '../state/store'
import { Tour } from './Tour'
import { startTour, stopTour, useTour } from './tourSteps'

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

function walk(): Track {
  const points: TrackPoint[] = Array.from({ length: 10 }, (_, i) => ({ lon: 6, lat: 45 + i * 0.0001, ele: 1000 + i }))
  return buildTrack({ name: 'Sortie', source: 'gpx', segments: [{ points }] })
}

describe('Tour: first launch', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    try {
      localStorage.clear()
    } catch {
      // no storage: the tour is never seen
    }
  })
  afterEach(() => {
    vi.useRealTimers()
    stopTour()
    resetAppStore()
    document.body.innerHTML = ''
  })

  it('does not start on the home screen, and starts once a track is open', async () => {
    const root = createRoot(document.body.appendChild(document.createElement('div')))
    await act(async () => root.render(<Tour />))
    await act(async () => vi.advanceTimersByTime(5000))
    expect(useTour.getState().open).toBe(false)

    await act(async () => useAppStore.getState().replaceTracks([walk()]))
    await act(async () => vi.advanceTimersByTime(5000))
    expect(useTour.getState().open).toBe(true)
    await act(async () => root.unmount())
  })

  it('waits for the film to stop', async () => {
    const root = createRoot(document.body.appendChild(document.createElement('div')))
    await act(async () => root.render(<Tour />))
    await act(async () => {
      useAppStore.getState().replaceTracks([walk()])
      useAppStore.getState().setPlaying(true)
    })
    await act(async () => vi.advanceTimersByTime(5000))
    expect(useTour.getState().open).toBe(false)

    await act(async () => useAppStore.getState().setPlaying(false))
    await act(async () => vi.advanceTimersByTime(5000))
    expect(useTour.getState().open).toBe(true)
    await act(async () => root.unmount())
  })

  it('names the bubble by its step, and gives the focus back when it stops', async () => {
    const before = document.body.appendChild(document.createElement('button'))
    before.focus()
    const root = createRoot(document.body.appendChild(document.createElement('div')))
    await act(async () => root.render(<Tour />))
    await act(async () => startTour())
    const bubble = document.querySelector<HTMLElement>('[data-testid="tour"]')!
    const title = document.getElementById(bubble.getAttribute('aria-labelledby')!)!
    expect(title.tagName).toBe('H2')
    expect(document.getElementById(bubble.getAttribute('aria-describedby')!)).not.toBeNull()
    expect(title.closest('[aria-live="polite"]')).not.toBeNull()
    expect(bubble.contains(document.activeElement)).toBe(true)
    await act(async () => stopTour())
    expect(document.activeElement).toBe(before)
    await act(async () => root.unmount())
  })
})
