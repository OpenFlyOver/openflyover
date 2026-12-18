/**
 * The pointer on the lanes: a press that scrubs, taps, draws the marquee, or drags a block, an edge, a card, a stage; the
 * moves that preview it (with the edge auto-scroll) and the release that commits it as one undo step. Apart from
 * Timeline.tsx, which keeps the state the gesture previews: built at each render from what is listed below.
 */
import type { PointerEvent, RefObject, Dispatch, SetStateAction } from 'react'
import { dragCard, isCardItem } from '../../film/cards'
import type { FilmClock } from '../../film/clock'
import { isStageItem, stageTrackOf } from '../../film/junctions'
import { dropIndexAt } from '../../film/reorder'
import type { Film } from '../../film/model'
import { dragFilm, dragKeys, rollClosing, edgeScrollSpeed, dragBlocks, followStops, pressedGrip, rippleDrag, snapper } from '../../film/timeline'
import type { DragContext, Grip, SnapTarget, TimelineItem } from '../../film/timeline'
import { clampWorkArea, dragWorkArea } from '../../film/workArea'
import { getSettingsHistory } from '../../project/history'
import type { OverlaySettings } from '../../overlay/settings'
import { reorderTracks } from '../../scene/usePacing'
import { useAppStore } from '../../state/store'
import { DRAG_THRESHOLD_PX, TAP_SLOP_PX } from './constants'
import type { Gesture, EdgeScroll, Hover } from './shared'

export interface PointerGesturesInput {
  /** the gesture in progress and its edge auto-scroll; a key just added to the group; Shift held (ripple) */
  gestureRef: RefObject<Gesture | null>
  edgeRef: RefObject<EdgeScroll | null>
  keepGroupRef: RefObject<boolean>
  rippleRef: RefObject<boolean>
  contentRef: RefObject<HTMLDivElement | null>
  scrollerRef: RefObject<HTMLDivElement | null>
  hover: Hover
  centred: boolean
  magnet: boolean
  pxPerS: number
  durationS: number
  /** the committed film, its clock and the overlay: a gesture starts from them */
  clock: FilmClock
  film: Film
  overlay: OverlaySettings
  selected: string | null
  group: readonly string[]
  keyIds: readonly string[]
  blockIds: readonly string[]
  seek(timeS: number): void
  timeAt(clientX: number): number
  jumpToKey(item: TimelineItem): void
  stageSpans(clk: FilmClock): { id: string; startS: number; endS: number }[]
  isStop(item: TimelineItem): boolean
  withOwnStops(f: Film): Film
  clockOf(f: Film): FilmClock
  dragContext(item: TimelineItem | readonly TimelineItem[]): DragContext
  commit(edited: Film): void
  toggleKey(id: string): void
  toggleBlock(id: string): void
  setSelected(id: string | null): void
  setKeys(ids: readonly string[]): void
  setSetting: ReturnType<typeof useAppStore.getState>['setSetting']
  setWorkArea(area: ReturnType<typeof clampWorkArea>): void
  /** what the gesture previews on the timeline (the state of Timeline.tsx) */
  setDraft(film: Film | null): void
  setDraftFlightS(flightS: number | null): void
  setCardDraft(overlay: OverlaySettings | null): void
  setGuides: Dispatch<SetStateAction<readonly SnapTarget[]>>
  setStageDrag: Dispatch<SetStateAction<{ id: string; dx: number; to: number } | null>>
  setMarquee(marquee: { left: number; top: number; width: number; height: number; ids: readonly string[] } | null): void
}

export function pointerGestures(input: PointerGesturesInput) {
  const {
    gestureRef,
    edgeRef,
    keepGroupRef,
    rippleRef,
    contentRef,
    scrollerRef,
    hover,
    centred,
    magnet,
    pxPerS,
    durationS,
    clock,
    film,
    overlay,
    selected,
    group,
    keyIds,
    blockIds,
    seek,
    timeAt,
    jumpToKey,
    stageSpans,
    isStop,
    withOwnStops,
    clockOf,
    dragContext,
    commit,
    toggleKey,
    toggleBlock,
    setSelected,
    setKeys,
    setSetting,
    setWorkArea,
    setDraft,
    setDraftFlightS,
    setCardDraft,
    setGuides,
    setStageDrag,
    setMarquee,
  } = input
  /** centred: a press that becomes a tap on release (no capture: a slide scrolls the lanes, the browser cancels it) */
  const startTap = (e: PointerEvent<HTMLElement>, item: TimelineItem | null) => {
    if (e.button !== 0 || !e.isPrimary) return
    e.stopPropagation()
    gestureRef.current = { kind: 'tap', item, x0: e.clientX }
  }
  const onContentPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (centred) return startTap(e, null)
    // a second finger is a pinch (touch listeners above)
    if (e.button !== 0 || !e.isPrimary) return
    e.currentTarget.setPointerCapture(e.pointerId)
    if (e.ctrlKey || e.metaKey) {
      // Ctrl: a rectangle that selects the keys it touches, instead of moving the playhead
      const box = e.currentTarget.getBoundingClientRect()
      const [x, y] = [e.clientX - box.left, e.clientY - box.top]
      gestureRef.current = { kind: 'marquee', x0: x, y0: y, x, y, ids: [] }
      return
    }
    gestureRef.current = { kind: 'scrub' }
    seek(timeAt(e.clientX))
  }
  const startEdit = (e: PointerEvent<HTMLElement>, item: TimelineItem, grip: Grip) => {
    // centred: a block is selected by a tap first, a slide over it scrolls the lanes (a stage is never dragged there: the list reorders)
    if (centred && (selected !== item || isStageItem(item))) return startTap(e, item)
    if (e.button !== 0 || !e.isPrimary) return
    e.stopPropagation()
    if ((e.ctrlKey || e.metaKey) && keyIds.includes(item)) {
      keepGroupRef.current = true
      return toggleKey(item)
    }
    if ((e.ctrlKey || e.metaKey) && blockIds.includes(item)) {
      keepGroupRef.current = true
      return toggleBlock(item)
    }
    // pressed in the group, a key drags it whole; released without moving, it is selected alone
    const together = group.includes(item) ? group : undefined
    if (!together) setSelected(item)
    contentRef.current?.setPointerCapture(e.pointerId)
    const scroll0 = scrollerRef.current?.scrollLeft ?? 0
    if (isStageItem(item) && grip === 'move') {
      gestureRef.current = { kind: 'reorder', item, x0: e.clientX, scroll0, to: -1, moved: false }
      return
    }
    if (isCardItem(item)) {
      gestureRef.current = { kind: 'card', item, grip, x0: e.clientX, scroll0, start: overlay, ctx: dragContext(item), result: null }
      return
    }
    const start = isStop(item) ? withOwnStops(film) : film
    gestureRef.current = { kind: 'edit', item, grip, x0: e.clientX, scroll0, start, ctx: dragContext(together ?? item), result: null, group: together }
  }
  /** a press on an edge grip, or past it on a narrow block (`pressedGrip`) */
  const startGrip = (e: PointerEvent<HTMLElement>, item: TimelineItem, grip: Grip, grips: readonly Grip[]) => {
    const rect = e.currentTarget.parentElement?.getBoundingClientRect()
    startEdit(e, item, rect ? pressedGrip(grip, e.clientX - rect.left, rect.width, grips) : grip)
  }
  /** the gesture at pointer `clientX` (the content may have scrolled under the pointer since the press) */
  const applyPointer = (clientX: number, altKey: boolean) => {
    const g = gestureRef.current
    if (!g) return
    if (g.kind === 'scrub') return seek(timeAt(clientX))
    if (g.kind === 'range') {
      const current = clampWorkArea(useAppStore.getState().workArea, clock.totalTime())
      if (current) setWorkArea(dragWorkArea(current, g.end, timeAt(clientX), clock.totalTime()))
      return
    }
    if (g.kind === 'tap') {
      if (Math.abs(clientX - g.x0) > TAP_SLOP_PX) gestureRef.current = null
      return
    }
    if (g.kind === 'marquee') {
      const box = contentRef.current?.getBoundingClientRect()
      if (!box) return
      g.x = clientX - box.left
      const [left, top, width, height] = [Math.min(g.x0, g.x), Math.min(g.y0, g.y), Math.abs(g.x - g.x0), Math.abs(g.y - g.y0)]
      if (g.ids.length === 0 && width < DRAG_THRESHOLD_PX && height < DRAG_THRESHOLD_PX) return
      // the keys it touches, in the coordinates of the content (it scrolls under the pointer)
      g.ids = [...(contentRef.current?.querySelectorAll<HTMLElement>('[data-testid="timeline-key"]') ?? [])].flatMap((el) => {
        const r = el.getBoundingClientRect()
        const inside = r.left - box.left < left + width && r.right - box.left > left && r.top - box.top < top + height && r.bottom - box.top > top
        return inside && el.dataset.item ? [el.dataset.item] : []
      })
      setMarquee({ left, top, width, height, ids: g.ids })
      return
    }
    const dx = clientX - g.x0 + (scrollerRef.current?.scrollLeft ?? 0) - g.scroll0
    if (g.kind === 'reorder') {
      if (!g.moved && Math.abs(dx) < DRAG_THRESHOLD_PX) return
      g.moved = true
      // the place among the other stages: how many of them the pointer has passed
      const spans = stageSpans(clock).filter((span) => span.id !== stageTrackOf(g.item))
      g.to = dropIndexAt(
        spans.map((span) => (span.startS + span.endS) / 2),
        timeAt(clientX),
      )
      setStageDrag((was) => (was && was.dx === dx && was.to === g.to ? was : { id: stageTrackOf(g.item), dx, to: g.to }))
      return
    }
    if (!g.result && Math.abs(dx) < DRAG_THRESHOLD_PX) return
    // the magnet, inverted while Alt is held; what the last move caught is held a little longer, this one's is shown
    const ctx = magnet !== altKey ? g.ctx : { ...g.ctx, snapS: 0 }
    const state = g.ctx.snapState
    if (state) {
      state.held = state.hits
      state.hits = []
    }
    if (g.kind === 'card') {
      g.result = dragCard(g.start, g.item, g.grip, dx / pxPerS, clock, snapper(ctx))
      setCardDraft(g.result)
    } else {
      let dragged = g.group
        ? g.group.every((id) => blockIds.includes(id))
          ? dragBlocks(g.start, g.group, g.item, dx / pxPerS, ctx)
          : dragKeys(g.start, g.group, g.item, dx / pxPerS, ctx)
        : dragFilm(g.start, g.item, g.grip, dx / pxPerS, ctx)
      // Shift on the end of a text, a photo or a clip: what comes after it follows
      if (!g.group && g.grip === 'end' && rippleRef.current) dragged = rippleDrag(g.start, dragged, g.item)
      if (g.item === 'closing' && g.grip === 'start') {
        const rolled = rollClosing(g.start, dragged, durationS)
        dragged = rolled.film
        g.flightS = rolled.flightS
        setDraftFlightS(rolled.flightS)
      }
      g.result = followStops(g.start, dragged, clockOf)
      setDraft(g.result)
    }
    const hits = state?.hits ?? []
    setGuides((was) => (was.length === hits.length && was.every((t, i) => t === hits[i]) ? was : hits))
  }
  /**
   * Keeps the pointer of the gesture for the edge auto-scroll: near an edge of the zoomed timeline it scrolls (faster
   * closer to the edge, `edgeScrollSpeed`) and replays the gesture at the same pointer, until the release.
   */
  const followEdge = (clientX: number, altKey: boolean) => {
    const edge = edgeRef.current
    if (edge) {
      Object.assign(edge, { clientX, altKey, apply: applyPointer })
      return
    }
    const tick = (now: number) => {
      const current = edgeRef.current
      const el = scrollerRef.current
      if (!current || !el || !gestureRef.current) {
        edgeRef.current = null
        return
      }
      // first frame: no time elapsed yet
      const dt = current.timeMs > 0 ? Math.min(0.05, Math.max(0, now - current.timeMs) / 1000) : 0
      current.timeMs = now
      const rect = el.getBoundingClientRect()
      const speed = edgeScrollSpeed(current.clientX, rect.left, rect.right)
      if (speed !== 0 && el.scrollWidth > el.clientWidth) {
        const before = el.scrollLeft
        const target = before + speed * dt + current.carry
        el.scrollLeft = target
        current.carry = Math.max(-1, Math.min(1, target - el.scrollLeft))
        if (el.scrollLeft !== before) current.apply(current.clientX, current.altKey)
      } else {
        current.carry = 0
      }
      current.frame = requestAnimationFrame(tick)
    }
    edgeRef.current = { clientX, altKey, apply: applyPointer, timeMs: 0, carry: 0, frame: requestAnimationFrame(tick) }
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current
    // a mouse that only passes over: the guide follows it (none on a touch screen, nor during a gesture)
    hover.set(!g && e.pointerType === 'mouse' && !centred ? timeAt(e.clientX) : null)
    if (!g) return
    if (g.kind === 'marquee') g.y = e.clientY - (contentRef.current?.getBoundingClientRect().top ?? 0)
    rippleRef.current = e.shiftKey
    applyPointer(e.clientX, e.altKey)
    // a press that only selects a block (not dragged yet) does not scroll
    if (g.kind === 'scrub' || g.kind === 'marquee' || ((g.kind === 'edit' || g.kind === 'card') && g.result) || (g.kind === 'reorder' && g.moved))
      followEdge(e.clientX, e.altKey)
  }
  const endGesture = (e: PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current
    gestureRef.current = null
    keepGroupRef.current = false
    cancelAnimationFrame(edgeRef.current?.frame ?? 0)
    edgeRef.current = null
    if (g?.kind === 'marquee' && e.type === 'pointerup') {
      // the keys it touched are selected, the first one takes the focus (Delete, the arrows and Ctrl+Enter work from there)
      setKeys(g.ids)
      if (g.ids.length > 0)
        [...(contentRef.current?.querySelectorAll<HTMLElement>('[data-item]') ?? [])].find((b) => b.dataset.item === g.ids[0])?.focus({ preventScroll: true })
    }
    if (g?.kind === 'edit' && e.type === 'pointerup') {
      const flightS = g.flightS
      if (g.result && flightS !== undefined && flightS !== durationS) {
        const result = g.result
        // one undo step for the flight and the film
        getSettingsHistory().transaction(() => {
          setSetting('flyoverDurationS', flightS)
          setSetting('film', followStops(film, result, clockOf))
        })
      } else if (g.result) commit(g.result)
      else {
        if (g.group) setSelected(g.item)
        jumpToKey(g.item)
      }
    }
    if (g?.kind === 'reorder' && e.type === 'pointerup') {
      if (!g.moved) jumpToKey(g.item)
      else if (reorderTracks(stageTrackOf(g.item), g.to)) setSelected(g.item)
    }
    setDraftFlightS(null)
    if (g?.kind === 'card' && e.type === 'pointerup' && g.result && g.result !== g.start) {
      const result = g.result
      getSettingsHistory().transaction(() => setSetting('overlay', result))
    }
    if (g?.kind === 'tap' && e.type === 'pointerup') {
      if (g.item === null) seek(timeAt(e.clientX))
      else {
        setSelected(g.item)
        jumpToKey(g.item)
      }
    }
    setDraft(null)
    setCardDraft(null)
    setGuides([])
    setStageDrag(null)
    setMarquee(null)
  }
  return { startTap, onContentPointerDown, startEdit, startGrip, onPointerMove, endGesture }
}
