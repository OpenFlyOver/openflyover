/**
 * The keys of a focused block or key of the timeline (Delete, the arrows that nudge it, Alt + arrows that reorder a
 * stage, Ctrl + Enter that picks a key) and of the ruler. Apart from Timeline.tsx: built at each render from what is
 * listed below.
 */
import type { KeyboardEvent, RefObject } from 'react'
import { dragCard, isCardItem } from '../../film/cards'
import { isDayCardItem } from '../../film/days'
import type { FilmClock } from '../../film/clock'
import { isJunctionItem, isStageCardItem, isStageItem, stageTrackOf } from '../../film/junctions'
import type { Film } from '../../film/model'
import { dragFilm, dragKeys, rippleRemove } from '../../film/timeline'
import type { DragContext, Grip, TimelineItem } from '../../film/timeline'
import type { OverlaySettings } from '../../overlay/settings'
import { editFilm, reorderTracks, useFilmSequence } from '../../scene/usePacing'
import { useAppStore } from '../../state/store'
import type { Translate } from '../../i18n'
import { NUDGE_S, FINE_NUDGE_S, ARROWS } from './constants'

export function keyHandlers({
  t,
  sequence,
  clock,
  overlay,
  group,
  keyIds,
  blockIds,
  focusStageRef,
  seek,
  playheadNow,
  isStop,
  dragContext,
  change,
  remove,
  removeKeys,
  toggleKey,
  setSetting,
  setAnnouncement,
}: {
  t: Translate
  sequence: ReturnType<typeof useFilmSequence>
  clock: FilmClock
  overlay: OverlaySettings
  group: readonly string[]
  keyIds: readonly string[]
  blockIds: readonly string[]
  /** the stage block to focus again once the lane is drawn in its new order */
  focusStageRef: RefObject<string | null>
  seek(timeS: number): void
  playheadNow(): number
  isStop(item: TimelineItem): boolean
  dragContext(item: TimelineItem | readonly TimelineItem[]): DragContext
  change(fn: (f: Film) => Film, stops: boolean): void
  remove(item: TimelineItem): void
  removeKeys(ids: readonly string[]): void
  toggleKey(id: string): void
  setSetting: ReturnType<typeof useAppStore.getState>['setSetting']
  setAnnouncement(text: string): void
}) {
  const onBlockKeyDown = (e: KeyboardEvent<HTMLElement>, item: TimelineItem) => {
    if (isStageItem(item) && e.altKey && !e.ctrlKey && !e.metaKey && ARROWS.includes(e.key)) {
      // Alt + arrows: the stage one place earlier or later
      const k = sequence?.stages.findIndex((stage) => stage.track.id === stageTrackOf(item)) ?? -1
      const to = k + (e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1)
      if (k >= 0 && reorderTracks(stageTrackOf(item), to)) {
        setAnnouncement(t('timeline.announce.stageMoved', { name: sequence!.stages[k].track.name, position: to + 1, total: sequence!.stages.length }))
        focusStageRef.current = item
      }
      e.preventDefault()
      return
    }
    if ((e.ctrlKey || e.metaKey) && (e.key === 'Enter' || e.key === ' ') && keyIds.includes(item)) {
      toggleKey(item)
      e.preventDefault()
      return
    }
    // a key of the group: Delete and the arrows are for the whole group
    const together = group.includes(item) ? group : undefined
    if (e.key === 'Delete' || e.key === 'Backspace') {
      const picked = together ?? [item]
      // Shift: the gap closes (« décalage en chaîne »)
      if (e.shiftKey && picked.every((id) => blockIds.includes(id))) editFilm((f) => ({ film: rippleRemove(f, picked), id: null }))
      else if (together) removeKeys(together)
      else remove(item)
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.altKey) {
      const step = (e.shiftKey ? FINE_NUDGE_S : NUDGE_S) * (e.key === 'ArrowLeft' ? -1 : 1)
      const grip: Grip =
        item === 'closing'
          ? 'start'
          : item === 'opening' || isJunctionItem(item) || isStageCardItem(item) || isDayCardItem(item) || isStageItem(item)
            ? 'end'
            : 'move'
      if (isCardItem(item)) {
        const next = dragCard(overlay, item, grip, step, clock)
        if (next !== overlay) setSetting('overlay', next)
      } else if (together) {
        change((f) => dragKeys(f, together, item, step, { ...dragContext(together), snapS: 0 }), false)
      } else {
        change((f) => dragFilm(f, item, grip, step, { ...dragContext(item), snapS: 0 }), isStop(item))
      }
    } else {
      return
    }
    e.preventDefault()
  }
  const onRulerKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, PageDown: -10, PageUp: 10 }
    if (e.key === 'Home') seek(0)
    else if (e.key === 'End') seek(clock.totalTime())
    else if (e.key in steps) seek(playheadNow() + steps[e.key] * (e.shiftKey ? 5 : 1))
    else return
    e.preventDefault()
  }
  return { onBlockKeyDown, onRulerKeyDown }
}
