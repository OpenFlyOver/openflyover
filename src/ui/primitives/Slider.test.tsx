// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, useAppStore } from '../../state/store'
import { RangeField, SettingRow } from '../PanelSection'
import { Slider } from './Slider'

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

const track = (host: Element) => host.querySelector('.slider__track')!
const dblclick = (el: Element) => act(async () => void el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))

describe('Slider: an origin makes the fill start in the middle', () => {
  const signed = (v: number) => `${v > 0 ? '+' : ''}${v}`
  const mount = async (value: number, origin?: number) => {
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () =>
      root.render(<Slider aria-label="Contraste" min={-1} max={1} step={0.01} value={value} origin={origin} format={signed} onChange={() => {}} />),
    )
    return { host, unmount: () => act(() => root.unmount()) }
  }

  it('fills from the origin to the thumb on the right, with a tick on the origin', async () => {
    const { host, unmount } = await mount(0.5, 0)
    const fill = host.querySelector<HTMLElement>('.slider__fill--origin')!
    expect([fill.style.left, fill.style.width]).toEqual(['50%', '25%'])
    expect(host.querySelector<HTMLElement>('.slider__origin')!.style.left).toBe('50%')
    unmount()
  })

  it('fills from the thumb to the origin on the left of it', async () => {
    const { host, unmount } = await mount(-0.5, 0)
    const fill = host.querySelector<HTMLElement>('.slider__fill--origin')!
    expect([fill.style.left, fill.style.width]).toEqual(['25%', '25%'])
    unmount()
  })

  it('a double click on the thumb puts the origin back', async () => {
    const seen: number[] = []
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () =>
      root.render(<Slider aria-label="Contraste" min={-1} max={1} step={0.01} value={0.5} origin={0} resetTo={0} onChange={(v) => seen.push(v)} />),
    )
    await dblclick(host.querySelector('.slider__thumb')!)
    expect(seen).toEqual([0])
    act(() => root.unmount())
  })

  it('reads the signed value, and keeps the library fill without an origin', async () => {
    const { host, unmount } = await mount(-0.25, 0)
    expect(host.querySelector('input')!.getAttribute('aria-valuetext')).toBe('-0.25')
    unmount()
    const plain = await mount(0.5)
    expect(plain.host.querySelector('.slider__fill--origin')).toBeNull()
    expect(plain.host.querySelector('.slider__origin')).toBeNull()
    expect(plain.host.querySelector('.slider__fill')).not.toBeNull()
    plain.unmount()
  })
})

describe('Slider: a double click puts the default back', () => {
  it('gives `resetTo` (kept in the range), and does nothing without it', async () => {
    const seen: number[] = []
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<Slider aria-label="Taille" min={0} max={10} step={1} value={7} resetTo={3} onChange={(v) => seen.push(v)} />))
    await dblclick(track(host))
    expect(seen).toEqual([3])
    await act(async () => root.render(<Slider aria-label="Taille" min={0} max={10} step={1} value={7} onChange={(v) => seen.push(v)} />))
    await dblclick(track(host))
    expect(seen).toEqual([3])
    act(() => root.unmount())
  })

  it('in a row of one setting, a slider takes the default of that setting', async () => {
    useAppStore.setState({ settings: { ...DEFAULT_SETTINGS, exposureEv: 1.5 } })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const set = (v: number) => useAppStore.getState().setSetting('exposureEv', v)
    await act(async () =>
      root.render(
        <SettingRow label="Exposition" value="" paths={['exposureEv']}>
          <RangeField label="Exposition" min={-3} max={3} step={0.1} value={useAppStore.getState().settings.exposureEv} format={String} onChange={set} />
        </SettingRow>,
      ),
    )
    // the row is folded: its slider is in the page all the same
    await dblclick(track(host))
    expect(useAppStore.getState().settings.exposureEv).toBe(DEFAULT_SETTINGS.exposureEv)
    act(() => root.unmount())
  })
})

describe('Slider: a finger on the rail, beside the thumb', () => {
  /** What the browser sends for a press short enough to be a tap to it: the mouse event comes last, where the finger landed. */
  const press = async (to: number) => {
    const seen: number[] = []
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<Slider aria-label="Contraste" min={0} max={100} step={1} value={23} onChange={(v) => seen.push(v)} />))
    const rail = track(host)
    rail.getBoundingClientRect = () => new DOMRect(0, 0, 100, 44)
    const touch = { bubbles: true, pointerId: 1, pointerType: 'touch' }
    await act(async () => {
      rail.dispatchEvent(new PointerEvent('pointerdown', { ...touch, clientX: 35 }))
      rail.dispatchEvent(new PointerEvent('pointerup', { ...touch, clientX: to }))
      rail.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 35 }))
      rail.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 35 }))
    })
    act(() => root.unmount())
    return seen
  }

  it('a tap puts the thumb there, a short drag leaves the value shown', async () => {
    expect(await press(37)).toEqual([35])
    expect(await press(45)).toEqual([])
  })
})

describe('Slider: the written value is clicked to type one', () => {
  const mount = async (props: { min: number; max: number; step: number; value: number; format: (v: number) => string }) => {
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const changes: number[] = []
    await act(async () => root.render(<Slider aria-label="Réglage" {...props} onChange={(v) => changes.push(v)} />))
    const type = async (text: string) => {
      await act(async () => host.querySelector('output')!.click())
      const input = host.querySelector<HTMLInputElement>('input:not([type=range])')
      if (!input) return false
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
      return true
    }
    return { changes, type, unmount: () => act(() => root.unmount()) }
  }

  it('takes a typed number, on a step and inside the range', async () => {
    const { changes, type, unmount } = await mount({ min: 1, max: 12, step: 0.5, value: 4, format: (v) => `${v} px` })
    await type('7,3')
    await type('99')
    expect(changes).toEqual([7.5, 12])
    await unmount()
  })

  it('reads a share written in %', async () => {
    const { changes, type, unmount } = await mount({ min: 0, max: 1, step: 0.01, value: 0.3, format: (v) => `${Math.round(v * 100)} %` })
    await type('45')
    expect(changes).toEqual([0.45])
    await unmount()
  })

  it('leaves a text that is not the value as it is (« ×2 »)', async () => {
    const { type, unmount } = await mount({ min: -2, max: 2, step: 0.01, value: 1, format: (v) => `×${2 ** v}` })
    expect(await type('3')).toBe(false)
    await unmount()
  })
})
