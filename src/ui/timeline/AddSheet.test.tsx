// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { Button } from '../primitives'
import { AddSheet } from './AddSheet'

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('AddSheet', () => {
  it('lists a tile per kind of item, then the suggested stops; a pick runs its action and closes the sheet', async () => {
    const onStop = vi.fn()
    const onSuggested = vi.fn()
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () =>
      root.render(
        <AddSheet
          tiles={[
            { id: 'hold', label: 'Arrêt', icon: 'map-pin', onSelect: onStop },
            { id: 'music', label: 'Musique', icon: 'music', disabled: true, onSelect: vi.fn() },
          ]}
          stops={[{ id: 'hold-0', label: 'Point le plus haut', detail: '6,7 km', done: false, onSelect: onSuggested }]}
          trigger={<Button>Ajouter</Button>}
        />,
      ),
    )
    await act(async () => host.querySelector<HTMLButtonElement>('button')!.click())
    const dialog = document.querySelector('[role="dialog"]')!
    const buttons = Array.from(dialog.querySelectorAll('button'))
    expect(buttons.map((b) => b.textContent)).toEqual(['Arrêt', 'Musique', 'Point le plus haut6,7 km'])
    expect(buttons[1].disabled).toBe(true)
    await act(async () => buttons[2].click())
    expect(onSuggested).toHaveBeenCalledOnce()
    expect(onStop).not.toHaveBeenCalled()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    await act(async () => root.unmount())
  })
})
