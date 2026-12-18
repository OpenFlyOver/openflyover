/**
 * The zoom and the sideways scroll of the lanes: the scale (`pxPerS`), Ctrl+wheel and two fingers, the scroll that
 * follows the playhead, Z and the zoom buttons. Apart from Timeline.tsx; its effects stay in one hook, in their order
 * (the layout effect of the zoom sets the scroll before the one that follows the playhead reads it).
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { UIEvent, RefObject } from 'react'
import type { FilmClock } from '../../film/clock'
import type { Film } from '../../film/model'
import { ZOOM_RANGE, centredScrollLeft, centredTime, fitPxPerS, followScroll, zoomToSpan, zoomAt } from '../../film/timeline'
import type { TimelineItem } from '../../film/timeline'
import { clampWorkArea } from '../../film/workArea'
import type { OverlaySettings } from '../../overlay/settings'
import { useAppStore } from '../../state/store'
import type { Playback } from '../../state/store'
import { keyFocus } from '../shortcuts'
import { PAD_PX, CENTRED_ZOOM, WHEEL_ZOOM } from './constants'
import type { Gesture, EdgeScroll } from './shared'
import { playheadOf } from './shared'

/**
 * `clock`: the committed film's (the scale does not change while an edge is dragged); `total`: the length of the film
 * shown. `gestureRef`, `edgeRef`, `setDraft`, `setCardDraft`: the gesture in progress, which two fingers drop.
 */
export function useZoomScroll({
  centred,
  collapsed,
  hasTrack,
  clock,
  total,
  playing,
  shownPlayback,
  selected,
  workSpan,
  seek,
  contentRef,
  gestureRef,
  edgeRef,
  setDraft,
  setCardDraft,
}: {
  centred: boolean
  collapsed: boolean
  hasTrack: boolean
  clock: FilmClock
  total: number
  playing: boolean
  shownPlayback(): Playback
  selected: string | null
  workSpan: ReturnType<typeof clampWorkArea>
  seek(timeS: number): void
  contentRef: RefObject<HTMLDivElement | null>
  gestureRef: RefObject<Gesture | null>
  edgeRef: RefObject<EdgeScroll | null>
  setDraft(film: Film | null): void
  setCardDraft(overlay: OverlaySettings | null): void
}) {
  const [zoom, setZoom] = useState<number>(centred ? CENTRED_ZOOM : ZOOM_RANGE.min)
  const [width, setWidth] = useState(0)
  const scrollerRef = useRef<HTMLDivElement>(null)
  /** zoom for the wheel listener */
  const zoomRef = useRef(zoom)
  /** scroll to apply once the zoomed content is laid out */
  const pendingScrollRef = useRef<number | null>(null)
  /** centred timeline: the scroll last set to follow the playhead (its scroll event is not a seek) */
  const syncedScrollRef = useRef<number | null>(null)

  useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    const observer = new ResizeObserver(() => setWidth(el.clientWidth))
    observer.observe(el)
    setWidth(el.clientWidth)
    // Ctrl+wheel zooms around the pointer (a passive React listener could not prevent the page zoom)
    const onWheel = (e: WheelEvent) => {
      // a plain mouse wheel scrolls a zoomed timeline sideways (the lanes do not scroll up and down); a trackpad's own sideways swipe is left alone
      if (!e.ctrlKey) {
        if (centred || e.deltaY === 0 || Math.abs(e.deltaX) > Math.abs(e.deltaY) || el.scrollWidth <= el.clientWidth) return
        e.preventDefault()
        el.scrollLeft += e.deltaY
        return
      }
      if (e.deltaY === 0) return
      e.preventDefault()
      const next = zoomAt(zoomRef.current, e.deltaY < 0 ? WHEEL_ZOOM : 1 / WHEEL_ZOOM, e.clientX - el.getBoundingClientRect().left, el.scrollLeft)
      pendingScrollRef.current = next.scrollLeft
      setZoom(next.zoom)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    // two fingers: pinching zooms around their middle, sliding them scrolls; the first finger's press is dropped
    let pinch: { span: number; mid: number } | null = null
    const measure = (t: TouchList) => ({ span: Math.max(10, Math.abs(t[0].clientX - t[1].clientX)), mid: (t[0].clientX + t[1].clientX) / 2 })
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return
      pinch = measure(e.touches)
      gestureRef.current = null
      cancelAnimationFrame(edgeRef.current?.frame ?? 0)
      edgeRef.current = null
      setDraft(null)
      setCardDraft(null)
    }
    const onTouchMove = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return
      e.preventDefault()
      const now = measure(e.touches)
      const scroll = (pendingScrollRef.current ?? el.scrollLeft) + pinch.mid - now.mid
      const next = zoomAt(zoomRef.current, now.span / pinch.span, now.mid - el.getBoundingClientRect().left, scroll)
      // centred: around the playhead, which the scroll follows
      if (!centred) pendingScrollRef.current = next.scrollLeft
      zoomRef.current = next.zoom
      setZoom(next.zoom)
      pinch = now
    }
    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) pinch = null
    }
    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchmove', onTouchMove, { passive: false })
    el.addEventListener('touchend', onTouchEnd)
    el.addEventListener('touchcancel', onTouchEnd)
    return () => {
      observer.disconnect()
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchmove', onTouchMove)
      el.removeEventListener('touchend', onTouchEnd)
      el.removeEventListener('touchcancel', onTouchEnd)
    }
    // the refs and the setters never change: named for the lint only
  }, [collapsed, hasTrack, centred, gestureRef, edgeRef, setDraft, setCardDraft])

  useLayoutEffect(() => {
    zoomRef.current = zoom
    if (pendingScrollRef.current !== null && scrollerRef.current) scrollerRef.current.scrollLeft = pendingScrollRef.current
    pendingScrollRef.current = null
  }, [zoom])

  // the scale follows the committed film: it does not change while an edge is dragged
  const pxPerS = fitPxPerS(Math.max(0, width - 2 * PAD_PX), clock.totalTime()) * zoom
  const playheadNow = () => playheadOf(shownPlayback(), clock)
  // centred: the lanes scroll so that the playhead time sits in the middle; zoomed in, they follow the playhead while the
  // film plays (it never leaves the view). After every render (zoom, width) and at every frame, with no render of the timeline
  const followRef = useRef(() => {})
  useLayoutEffect(() => {
    followRef.current = () => {
      const el = scrollerRef.current
      if (!el) return
      const playheadS = playheadNow()
      if (centred) {
        const target = centredScrollLeft(playheadS, pxPerS)
        if (Math.abs(el.scrollLeft - target) > 0.5) el.scrollLeft = target
        syncedScrollRef.current = el.scrollLeft
      } else if (playing && !gestureRef.current) {
        const next = followScroll(PAD_PX + playheadS * pxPerS, el.scrollLeft, el.clientWidth, el.scrollWidth)
        if (next !== el.scrollLeft) el.scrollLeft = next
      }
    }
    followRef.current()
  })
  useEffect(
    () =>
      useAppStore.subscribe((state, prev) => {
        if (state.playback.progress !== prev.playback.progress || state.playback.timeS !== prev.playback.timeS) followRef.current()
      }),
    [],
  )

  // Z zooms the timeline to the selected block (or the work area, or the whole film)
  const zoomSelectionRef = useRef<() => void>(() => {})
  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'z' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.repeat || e.defaultPrevented) return
      if (keyFocus(e.target) === 'text') return
      e.preventDefault()
      zoomSelectionRef.current()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // centred: half a width of blank at both ends, so that the start and the end reach the middle
  const pad = centred ? width / 2 : PAD_PX
  const xOf = (t: number) => pad + t * pxPerS
  /** centred: a scroll by the finger (or the wheel) moves the film time; the one that follows the playhead does not */
  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    const left = e.currentTarget.scrollLeft
    if (syncedScrollRef.current !== null && Math.abs(left - syncedScrollRef.current) < 1) return
    syncedScrollRef.current = left
    seek(centredTime(left, pxPerS, clock.totalTime()))
  }
  const zoomBy = (factor: number) => {
    const el = scrollerRef.current
    // keep the playhead in place
    const next = zoomAt(zoom, factor, el ? xOf(playheadNow()) - el.scrollLeft : 0, el?.scrollLeft ?? 0)
    pendingScrollRef.current = next.scrollLeft
    setZoom(next.zoom)
  }
  /** the whole film in the width of the timeline */
  const fitZoom = () => {
    pendingScrollRef.current = 0
    setZoom(ZOOM_RANGE.min)
  }
  /** The stretch of the block or key `id` on the timeline, in film time (read from where it is drawn). */
  const spanOfItem = (id: string): { startS: number; endS: number } | null => {
    const el = contentRef.current ? [...contentRef.current.querySelectorAll<HTMLElement>('[data-item]')].find((b) => b.dataset.item === id) : undefined
    const left = parseFloat(el?.style.left ?? '')
    if (!el || !Number.isFinite(left)) return null
    const width = parseFloat(el.style.width) || 0
    return { startS: (left - pad) / pxPerS, endS: (left + width - pad) / pxPerS }
  }
  /** « Zoom sur la sélection »: the selected block, or `item` (or the work area, else the whole film) fills the view. */
  const zoomToSelection = (item: TimelineItem | null = selected) => {
    const el = scrollerRef.current
    if (!el || centred) return
    const span = (item !== null ? spanOfItem(item) : null) ?? (workSpan ? { startS: workSpan.inS, endS: workSpan.outS } : null)
    if (!span) return fitZoom()
    const next = zoomToSpan(span.startS, span.endS, el.clientWidth, total, PAD_PX)
    pendingScrollRef.current = next.scrollLeft
    zoomRef.current = next.zoom
    // the scroll is applied once the zoom has changed; with the same zoom it is applied now
    if (Math.abs(next.zoom - zoom) < 1e-9) el.scrollLeft = next.scrollLeft
    setZoom(next.zoom)
  }
  zoomSelectionRef.current = () => zoomToSelection()

  return { zoom, width, scrollerRef, pxPerS, pad, xOf, playheadNow, zoomBy, fitZoom, zoomToSelection, onScroll }
}
