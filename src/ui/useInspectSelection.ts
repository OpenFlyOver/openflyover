/**
 * The inspector follows the selected timeline block: opened once the press that selected it is released, and the block
 * deselected when the inspector goes. Apart from App.tsx; the three effects stay together, in this order (the first
 * keeps the state of the pointer the second reads).
 */
import { useEffect, useRef } from 'react'
import type { Dispatch } from 'react'
import { useBatchStore } from '../export/batch'
import { isExportBusy, useExportStore } from '../export/store'
import { useAppStore } from '../state/store'
import type { ShellEvent } from './shell'
import { isNarrow } from './shellEnv'

/** `inspecting`: the shell shows the inspector (`shell.inspecting`). */
export function useInspectSelection(dispatch: Dispatch<ShellEvent>, inspecting: boolean): void {
  // the block selected: a new one brings the inspector over the export drawer again
  const selection = useAppStore((s) => (s.tracks.length > 0 ? s.filmSelection : null))
  const selected = selection !== null

  /** a pointer button is down */
  const pressed = useRef(false)
  useEffect(() => {
    const down = () => {
      pressed.current = true
    }
    const up = () => {
      pressed.current = false
    }
    // a release outside the window is not seen: the next move tells
    const move = (e: PointerEvent) => {
      pressed.current = e.buttons !== 0
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    window.addEventListener('pointermove', move, true)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
      window.removeEventListener('pointermove', move, true)
    }
  }, [])

  // a timeline block selected: its inspector in the dock, over the export drawer unless an export runs, after the release
  // of a press (the timeline must not change scale under a drag); the dock given back to the panel (narrow window): deselected
  useEffect(() => {
    const show = () => {
      window.removeEventListener('pointerup', show)
      window.removeEventListener('pointercancel', show)
      dispatch({
        type: 'inspect',
        open: selected,
        narrow: isNarrow(),
        exporting: isExportBusy(useExportStore.getState().phase) || useBatchStore.getState().phase === 'running',
      })
    }
    if (!selected || !pressed.current) {
      show()
      return
    }
    window.addEventListener('pointerup', show)
    window.addEventListener('pointercancel', show)
    return () => {
      window.removeEventListener('pointerup', show)
      window.removeEventListener('pointercancel', show)
    }
    // `dispatch` never changes (a reducer's): named for the lint only
  }, [selected, selection, dispatch])
  useEffect(() => {
    // a group of keys has no inspector: it stays selected
    if (!inspecting && useAppStore.getState().filmKeys.length === 0) useAppStore.getState().setFilmSelection(null)
  }, [inspecting])
}
