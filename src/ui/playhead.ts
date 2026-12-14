/**
 * The place of the playhead for a panel (race board, weather, landmarks, keyed sliders): `usePlayheadStep`.
 * An export moves the playhead at every frame of the film: a panel that followed it was rendered again for each frame,
 * behind the frozen interface, and took more of the processor than the frame itself. During an export the panels keep
 * the place they had before it (the export puts the playhead back there at the end).
 */
import { useRef } from 'react'
import { isExportBusy, useExportStore } from '../export/store'
import { useAppStore } from '../state/store'

/** `playback.progress × scale`, rounded: the value changes `scale` times over the film at most, and not during an export. */
export function usePlayheadStep(scale: number): number {
  const kept = useRef<number | null>(null)
  return useAppStore((s) => {
    if (kept.current === null || !isExportBusy(useExportStore.getState().phase)) kept.current = Math.round(s.playback.progress * scale)
    return kept.current
  })
}
