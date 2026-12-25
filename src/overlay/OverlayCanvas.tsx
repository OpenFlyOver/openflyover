import { useEffect, useRef } from 'react'
import { deviceBudget } from '../core/deviceBudget'
import { useBatchStore } from '../export/batch'
import { isExportBusy, useExportStore } from '../export/store'
import { useMusicPreview } from '../film/audio'
import { getMediaBitmaps, mediaToLoad } from '../film/media'
import type { FilmMedia } from '../film/model'
import { clipRateAt } from '../film/timeline'
import { getPreviewVideos } from '../film/video'
import { useRegionStore } from '../osm/region'
import { useSkylineStore } from '../osm/skyline'
import { getSettingsHistory } from '../project/history'
import { editFilm } from '../scene/usePacing'
import type { Settings } from '../state/store'
import { useForestStore, useGlacierStore, useLandmarkStore, useWaterStore } from '../osm/store'
import { useFilmClock } from '../scene/usePacing'
import { useAppStore } from '../state/store'
import { usePreferences } from '../ui/preferences'
import { useWeatherStore } from '../weather/store'
import { createCardImages, createLogos, loadOverlayFonts } from './assets'
import { overlayFilmFrameAt } from './data'
import { boxAt, guidesOf, offsetFor, resizedBox, snapBox, type Guides } from './dragPlacement'
import { drawOverlay, type DrawnWidget } from './compose'
import { overlayTime, type FrostRect } from './draw'
import { createOverlayFilmCache, overlayExtras, photoAssets } from './exportOverlay'
import { DRAGGABLE_ID, placementOf, withPlacementPatch, type Placement, type PlacementPatch } from './placements'
import { EDGE_MARGIN, SAFE_MARGIN, type OverlayAnchor } from './settings'
import type { Rect } from './structures'

/** The alignment guides: a thin dashed line in the app's accent. */
const GUIDE_BORDER = '1px dashed var(--color-accent-light)'
const guideLine = (style: Partial<CSSStyleDeclaration>) => {
  const line = document.createElement('div')
  Object.assign(line.style, { position: 'absolute', ...style })
  return line
}

/**
 * Preview of the film overlay: a 2D canvas stacked over the 3D view, redrawn by `drawOverlay` on the next animation
 * frame after any change of what it reads (store subscriptions, no React render per frame). Video clips are video
 * elements playing along during the playback, seeked to the film time when scrubbing (none during an export, which
 * decodes its own frames). Rendered while there is a track.
 * Hidden during an export or a batch (the preview shows its frames: a frozen overlay beside a moving view is
 * confusing, and the export composes its own overlay), drawn again once it ends.
 * While the film is paused, a photo card or a text of the timeline can be dragged with the mouse: it then sits at a free position.
 * With the timeline's magnet on, a moved box snaps to the centre lines, the safe area and the other elements, with guides drawn.
 */
export function OverlayCanvas() {
  // the full credits close every film: there is always something to draw
  const enabled = useAppStore((s) => s.tracks.length > 0)
  return enabled ? <OverlayPreview /> : null
}

/** An export or a batch is running (the same notion as the shell's `exporting`, App.tsx). */
const exporting = () => isExportBusy(useExportStore.getState().phase) || useBatchStore.getState().phase === 'running'

/** Photos decoded this long before they appear (seconds of film time). */
const PHOTO_AHEAD_S = 2

function OverlayPreview() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  /** one element per glass panel, under the canvas: the page blurs the 3D view behind it (`backdrop-filter`), as an export blurs its frame */
  const frostRef = useRef<HTMLDivElement>(null)
  const clock = useFilmClock()
  const clockRef = useRef(clock)
  const scheduleRef = useRef<() => void>(() => {})
  useEffect(() => {
    clockRef.current = clock
    scheduleRef.current()
  }, [clock])

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    let raf = 0
    let disposed = false
    let fontsReady = false
    const film = createOverlayFilmCache()
    const logos = createLogos(() => schedule())
    const bitmaps = getMediaBitmaps()
    const videos = getPreviewVideos()
    const cardImage = createCardImages(() => schedule())

    const frosted: FrostRect[] = []
    /** boxes of the last frame drawn: what the pointer can pick up */
    let boxes: DrawnWidget[] = []
    // placing the cards, texts, logos and widgets with the pointer: moving (a press on a box; the 3D view keeps every
    // other press) and resizing (the handle on the selected one). These are DOM elements over the canvas: no export sees them.
    const stage = canvas.parentElement
    const pointAt = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect()
      // user units are CSS pixels of the canvas, whatever transform the page puts on it
      return { x: (e.clientX - r.left) * (canvas.clientWidth / r.width), y: (e.clientY - r.top) * (canvas.clientHeight / r.height) }
    }
    type Point = { x: number; y: number }
    /** during a gesture nothing is written to the store (the film clock, timeline, inspector and history would all recompute): the preview draws this on top of the settings, and the end of the gesture writes it once */
    let override: { id: string; patch: PlacementPatch } | null = null
    /** the box pressed on the preview; absent, the item selected on the timeline */
    let selectedId: string | null = null
    const selectedBox = () => {
      const { filmSelection } = useAppStore.getState()
      if (selectedId) return boxes.find((b) => b.id === selectedId)
      return filmSelection === null ? undefined : boxes.find((b) => b.id === `media:${filmSelection}` || b.id === `text:${filmSelection}`)
    }
    /** the offset of a box moved or resized, measured from the area the layout placed it in */
    const offsetOf = (anchor: OverlayAnchor, box: DrawnWidget, moved: Rect) => {
      const margin = useAppStore.getState().settings.video.margins === false ? EDGE_MARGIN : SAFE_MARGIN
      const safe = { w: canvas.clientWidth * (1 - 2 * margin), h: canvas.clientHeight * (1 - 2 * margin) }
      return offsetFor(anchor, canvas.clientWidth, box.area, safe, moved)
    }
    // the app's own selection look (the timeline's selected block): a thin ring round the box, a round handle at its corner
    const ring = document.createElement('div')
    Object.assign(ring.style, {
      position: 'absolute',
      display: 'none',
      boxSizing: 'border-box',
      border: '1.5px solid var(--color-accent-light)',
      borderRadius: '4px',
      pointerEvents: 'none',
    })
    // a 24 px hit area for touch round a 10 px dot
    const handle = document.createElement('div')
    Object.assign(handle.style, { position: 'absolute', display: 'none', width: '24px', height: '24px', cursor: 'nwse-resize', touchAction: 'none' })
    const dot = document.createElement('div')
    Object.assign(dot.style, {
      position: 'absolute',
      inset: '7px',
      boxSizing: 'border-box',
      borderRadius: '50%',
      background: '#fff',
      border: '1.5px solid var(--color-accent-light)',
      boxShadow: 'var(--shadow-pop)',
    })
    handle.appendChild(dot)
    ring.setAttribute('aria-hidden', 'true')
    handle.setAttribute('aria-hidden', 'true')
    // alignment guides while a box is moved: thin lines across the preview where it lines up with the centre, the safe
    // area or another element
    const guideLayer = document.createElement('div')
    Object.assign(guideLayer.style, { position: 'absolute', inset: '0', pointerEvents: 'none' })
    guideLayer.setAttribute('aria-hidden', 'true')
    const showGuides = (touched: Guides) => {
      guideLayer.replaceChildren(
        ...touched.x.map((x) => guideLine({ left: `${x}px`, top: '0', bottom: '0', width: '0', borderLeft: GUIDE_BORDER })),
        ...touched.y.map((y) => guideLine({ top: `${y}px`, left: '0', right: '0', height: '0', borderTop: GUIDE_BORDER })),
      )
    }
    stage?.append(guideLayer, ring, handle)
    /** the ring and the handle follow the selected box while the film is paused; no handle for what has no size (the track legend) */
    const syncHandle = () => {
      const box = useAppStore.getState().playback.playing || exporting() ? undefined : selectedBox()
      const resizable = box !== undefined && placementOf(box.id, useAppStore.getState().settings)?.size !== undefined
      ring.style.display = box ? 'block' : 'none'
      handle.style.display = resizable ? 'block' : 'none'
      if (!box) return
      Object.assign(ring.style, { left: `${box.x - 3}px`, top: `${box.y - 3}px`, width: `${box.w + 6}px`, height: `${box.h + 6}px` })
      Object.assign(handle.style, { left: `${box.x + box.w - 12}px`, top: `${box.y + box.h - 12}px` })
    }
    /** The blurred elements follow the panels of the frame just drawn (none: all removed). */
    const syncFrost = (scale: number) => {
      const host = frostRef.current
      if (!host) return
      syncHandle()
      while (host.childElementCount > frosted.length) host.lastElementChild?.remove()
      frosted.forEach((r, i) => {
        const el = (host.children[i] as HTMLElement | undefined) ?? host.appendChild(document.createElement('div'))
        const blur = `blur(${r.blur / 2 / scale}px)`
        Object.assign(el.style, {
          position: 'absolute',
          left: `${r.x / scale}px`,
          top: `${r.y / scale}px`,
          width: `${r.width / scale}px`,
          height: `${r.height / scale}px`,
          borderRadius: `${r.radius / scale}px`,
          opacity: String(r.opacity),
          backdropFilter: blur,
          webkitBackdropFilter: blur,
        })
      })
      frosted.length = 0
    }
    const draw = () => {
      raf = 0
      boxes = []
      const { tracks, playback, settings } = useAppStore.getState()
      const overlay = settings.overlay
      const width = canvas.clientWidth
      const height = canvas.clientHeight
      // the 3D view's ratio at most: an iPhone's 3 would make 4× the pixels of its 3D view (lower while the film plays)
      const budget = deviceBudget()
      const dpr = Math.min(window.devicePixelRatio || 1, playback.playing ? budget.movingPixelRatio : budget.maxPixelRatio)
      const pixelW = Math.max(1, Math.round(width * dpr))
      const pixelH = Math.max(1, Math.round(height * dpr))
      if (canvas.width !== pixelW || canvas.height !== pixelH) {
        canvas.width = pixelW
        canvas.height = pixelH
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      // first frame only once the fonts are there: no flash of fallback faces
      const data = tracks.length > 0 ? film() : null
      if (!fontsReady || !data || width === 0 || height === 0) return syncFrost(1)

      const frame = overlayFilmFrameAt(data, playback.progress)
      logos.sync(overlay.logos.map((logo) => logo.image))
      ctx.setTransform(pixelW / width, 0, 0, pixelH / height, 0, 0)
      const time = overlayTime(clockRef.current, playback.progress, playback.timeS)
      // decode the photos coming up before they fade in
      for (const id of mediaToLoad(settings.film.media, time.timeS, PHOTO_AHEAD_S)) bitmaps.get(id)
      const sound = { ...playback, muted: useMusicPreview.getState().muted }
      const video = (item: FilmMedia, clipS: number) => videos.frame(item, clipS, sound, clipRateAt(item, data.whole.path, clockRef.current, time.timeS))
      // a box being dragged or resized is drawn at its provisional place, over the settings
      const shown = withPlacementPatch(override, overlay, overlayExtras(time, playback.progress))
      boxes = drawOverlay(
        ctx,
        frame,
        shown.overlay,
        { width, height },
        { logos: logos.logos(), ...photoAssets(), video, cardImage },
        { ...shown.extras, frost: (rect) => frosted.push(rect) },
      )
      syncFrost(pixelW / width)
      // clips not drawn by this frame are paused
      videos.settle()
    }
    // hidden during an export, which draws its own overlay frame by frame: the preview is redrawn once it ends
    const schedule = () => {
      if (!raf && !disposed && !exporting()) raf = requestAnimationFrame(draw)
    }
    // an export or a batch starts: the canvas is emptied, and the clips paused as a last draw would have done
    let hidden = exporting()
    const syncHidden = () => {
      const now = exporting()
      if (now === hidden) return
      hidden = now
      if (!now) return schedule()
      cancelAnimationFrame(raf)
      raf = 0
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      boxes = []
      syncFrost(1)
      videos.settle()
    }

    scheduleRef.current = schedule

    const pickable = (e: PointerEvent) => {
      if (useAppStore.getState().playback.playing || exporting()) return undefined
      const at = pointAt(e)
      return boxAt(boxes, at.x, at.y)
    }
    let gesture: {
      kind: 'move' | 'resize'
      pointerId: number
      target: HTMLElement
      from: Point
      box: DrawnWidget
      placement: Placement
      guides: Guides
    } | null = null
    const begin = (e: PointerEvent, kind: 'move' | 'resize', box: DrawnWidget, target: HTMLElement) => {
      const placement = placementOf(box.id, useAppStore.getState().settings)
      if (!placement) return
      e.stopPropagation()
      e.preventDefault()
      target.setPointerCapture(e.pointerId)
      // what the box can snap to: taken once, from the frame under the press
      const margin = useAppStore.getState().settings.video.margins === false ? EDGE_MARGIN : SAFE_MARGIN
      const [width, height] = [canvas.clientWidth, canvas.clientHeight]
      const safe = { x: width * margin, y: height * margin, w: width * (1 - 2 * margin), h: height * (1 - 2 * margin) }
      const others = boxes.filter((b) => b.id !== box.id && DRAGGABLE_ID.test(b.id))
      gesture = { kind, pointerId: e.pointerId, target, from: pointAt(e), box, placement, guides: guidesOf({ width, height }, safe, others) }
    }
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || !stage || e.target === handle || e.target === dot) return
      const box = pickable(e)
      if (!box) {
        if (selectedId) {
          selectedId = null
          syncHandle()
        }
        return
      }
      // media and texts are also selected on the timeline; the subscription below clears the box pressed before
      useAppStore.getState().setFilmSelection(/^(media|text):/.test(box.id) ? box.id.slice(box.id.indexOf(':') + 1) : null)
      selectedId = box.id
      syncHandle()
      begin(e, 'move', box, stage)
    }
    const onHandleDown = (e: PointerEvent) => {
      const box = e.button === 0 ? selectedBox() : undefined
      if (box) begin(e, 'resize', box, handle)
    }
    const onMove = (e: PointerEvent) => {
      if (!stage) return
      if (!gesture) {
        stage.style.cursor = pickable(e) ? 'move' : ''
        return
      }
      if (e.pointerId !== gesture.pointerId) return
      const { kind, box, from, placement, guides } = gesture
      const at = pointAt(e)
      if (kind === 'move') {
        const moved = { ...box, x: box.x + at.x - from.x, y: box.y + at.y - from.y }
        // the timeline's magnet, inverted while Alt is held, as on the timeline
        const snapped = usePreferences.getState().timelineMagnet !== e.altKey ? snapBox(moved, guides) : { ...moved, touched: { x: [], y: [] } }
        showGuides(snapped.touched)
        override = { id: box.id, patch: { free: offsetOf(placement.anchor, box, { ...moved, x: snapped.x, y: snapped.y }) } }
      } else {
        // the corner stays where it is: the box is taken to scale with its size
        const next = placement.size === undefined ? null : resizedBox(placement.size, box, from, at)
        if (next) override = { id: box.id, patch: { size: next.size, free: offsetOf(placement.anchor, box, { x: box.x, y: box.y, w: next.w, h: next.h }) } }
      }
      schedule()
    }
    /** the end of a gesture: the final value written once, one undo step (nothing when cancelled or never moved) */
    const finish = (commit: boolean) => {
      if (!gesture) return
      const { target, pointerId } = gesture
      if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId)
      const done = override
      guideLayer.replaceChildren()
      gesture = null
      override = null
      if (commit && done) {
        const edit = placementOf(done.id, useAppStore.getState().settings)?.edit(done.patch)
        if (edit && 'film' in edit) editFilm((f) => ({ film: edit.film(f) }))
        else if (edit)
          getSettingsHistory().transaction(() =>
            Object.entries(edit.settings).forEach(([key, value]) => useAppStore.getState().setSetting(key as keyof Settings, value as never)),
          )
      }
      schedule()
    }
    const onUp = (e: PointerEvent) => {
      if (e.pointerId === gesture?.pointerId) finish(e.type === 'pointerup')
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && gesture) finish(false)
    }

    stage?.addEventListener('pointerdown', onDown, { capture: true })
    handle.addEventListener('pointerdown', onHandleDown)
    for (const element of [stage, handle]) {
      element?.addEventListener('pointermove', onMove)
      element?.addEventListener('pointerup', onUp)
      element?.addEventListener('pointercancel', onUp)
    }
    window.addEventListener('keydown', onKey)

    const unsubscribe = useAppStore.subscribe((state, prev) => {
      // selecting something on the timeline leaves the box pressed on the preview
      if (state.filmSelection !== prev.filmSelection) selectedId = null
      if (
        state.playback.progress !== prev.playback.progress ||
        state.playback.timeS !== prev.playback.timeS ||
        state.playback.playing !== prev.playback.playing ||
        state.playback.speed !== prev.playback.speed ||
        state.settings !== prev.settings ||
        state.tracks !== prev.tracks ||
        state.filmSelection !== prev.filmSelection
      ) {
        schedule()
      }
    })
    const unsubscribeWeather = useWeatherStore.subscribe((state, prev) => {
      if (state.series !== prev.series || state.status !== prev.status || state.stages !== prev.stages) schedule()
    })
    const unsubscribeLandmarks = useLandmarkStore.subscribe((state, prev) => {
      if (state.landmarks !== prev.landmarks || state.lights !== prev.lights) schedule()
    })
    // the OpenStreetMap credit also follows the water, forest and glacier polygons and the highlighted region
    const unsubscribeWater = useWaterStore.subscribe((state, prev) => {
      if (state.polygons !== prev.polygons) schedule()
    })
    const unsubscribeForest = useForestStore.subscribe((state, prev) => {
      if (state.polygons !== prev.polygons) schedule()
    })
    const unsubscribeGlacier = useGlacierStore.subscribe((state, prev) => {
      if (state.polygons !== prev.polygons) schedule()
    })
    const unsubscribeRegion = useRegionStore.subscribe((state, prev) => {
      if (state.region !== prev.region) schedule()
    })
    const unsubscribeSkyline = useSkylineStore.subscribe(schedule)
    const unsubscribeExport = useExportStore.subscribe(syncHidden)
    // the export store is idle for a moment between two films of a batch: the batch keeps the preview hidden
    const unsubscribeBatch = useBatchStore.subscribe(syncHidden)
    const unsubscribeSound = useMusicPreview.subscribe(schedule)
    const unsubscribePhotos = bitmaps.subscribe(schedule)
    const unsubscribeVideos = videos.subscribe(schedule)
    // size changes, including a devicePixelRatio change (browser zoom, moving to another screen)
    const observer = new ResizeObserver(schedule)
    observer.observe(canvas)
    window.addEventListener('resize', schedule)
    loadOverlayFonts().then(() => {
      fontsReady = true
      schedule()
    })
    schedule()

    return () => {
      logos.dispose()
      disposed = true
      cancelAnimationFrame(raf)
      scheduleRef.current = () => {}
      stage?.removeEventListener('pointerdown', onDown, { capture: true })
      stage?.removeEventListener('pointermove', onMove)
      stage?.removeEventListener('pointerup', onUp)
      stage?.removeEventListener('pointercancel', onUp)
      window.removeEventListener('keydown', onKey)
      finish(false)
      ring.remove()
      guideLayer.remove()
      handle.remove()
      if (stage) stage.style.cursor = ''
      unsubscribe()
      unsubscribeWeather()
      unsubscribeLandmarks()
      unsubscribeWater()
      unsubscribeForest()
      unsubscribeGlacier()
      unsubscribeRegion()
      unsubscribeSkyline()
      unsubscribeExport()
      unsubscribeBatch()
      unsubscribeSound()
      unsubscribePhotos()
      unsubscribeVideos()
      videos.settle()
      observer.disconnect()
      window.removeEventListener('resize', schedule)
    }
  }, [])

  return (
    <>
      <div ref={frostRef} className="pointer-events-none" aria-hidden="true" />
      <canvas ref={canvasRef} className="pointer-events-none size-full" aria-hidden="true" />
    </>
  )
}
