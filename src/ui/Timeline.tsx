/**
 * Film timeline under the 3D view, in film time (opening and closing included): bar, ruler, and the lanes « Plans »,
 * « Vitesse », a lane per keyed parameter, « Marqueur » (marker keys), « Textes », « Médias », « Musique »
 * (the stops are blocks of « Plans », or of « Arrêts » in Débutant, which has no « Plans »; docs/architecture/film.md "Film and
 * timeline"). The inspector of the selected block (`filmSelection` in the store) is in the right dock (`FilmInspector`).
 *
 * « Textes » also carries the opening title and the closing card while they are on (`film/cards.ts`: blocks of the
 * overlay settings, placed freely: their edges and body set `title.window` / `end.window`; their settings are in the
 * inspector).
 *
 * A gesture is previewed on the timeline only and committed on release as one undo step. Edits are the pure
 * functions of `film/timeline.ts`; editing a stop writes the generated stops out first (`materializeStops`).
 *
 * This file keeps the state of the timeline, the edits and the lanes as a whole; its pieces are in `timeline/`: the bar
 * (`TimelineBar`), the lane names (`LaneHeads`), the ruler marks (`RulerMarks`), what follows the playhead
 * (`PlayheadParts`), the zoom and scroll (`useZoomScroll`), the pointer (`pointerGestures`), the keys (`keyboard`), the
 * right-click menu (`contextMenu`), the blocks of the lanes (`laneBlocks`), the files added (`addFiles`).
 */
import { isExportBusy, useExportStore } from '../export/store'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { CSSProperties, UIEvent } from 'react'
import { materializeStops, stopAt, stopCandidates } from '../film/assemble'
import { isAudioFile, startMusicPreview } from '../film/audio'
import { TITLE_CARD_ID, cardLabel, cardShown, cardWindow, isCardItem, shownCards } from '../film/cards'
import { dayCardId, dayCardIndexOf, dayCardWindow, isDayCardItem } from '../film/days'
import { isNightItem, nightItemId } from '../flyover/nights'
import { buildFilmClock, filmClockInputFor } from '../film/clock'
import type { FilmClock, FilmClockFor } from '../film/clock'
import {
  isJunctionItem,
  isStageCardItem,
  isStageItem,
  junctionCardOf,
  stageCardAfterOf,
  stageCardId,
  stageCardWindow,
  stageTrackOf,
  junctionTrackOf,
} from '../film/junctions'
import { withKey } from '../film/markerKeys'
import { useMediaStore } from '../film/media'
import { DEFAULT_DAY_CARDS } from '../film/model'
import { PARAM_LANE_LABELS, keysOfParam, paramLanes } from '../film/paramKeys'
import type { FilmParam } from '../film/paramKeys'
import { MARKER_FIGURE_LABELS, MARKER_KIND_LABELS } from '../scene/markerSettings'
import type { Film, FilmSpeed, FilmStop } from '../film/model'
import {
  addSpeed,
  addStop,
  addText,
  snapTargetsOn,
  timedBlockIds,
  followStops,
  formatFilmTime,
  hasFilmItem,
  removeFilmItem,
  rulerTicks,
  snapTargets,
  timelineContentWidth,
} from '../film/timeline'
import type { DragContext, SnapBlock, SnapTarget, TimelineItem } from '../film/timeline'
import { clampWorkArea } from '../film/workArea'
import { useLaneState } from './laneState'
import { trackPathOf, elevationProfile } from '../flyover/path'
import { getSettingsHistory } from '../project/history'
import type { OverlaySettings } from '../overlay/settings'
import { addKeyframe, addMarkerKeyHere, addParamKeyHere, disableCard, editFilm, useFilmClock, useFilmSequence, useFilmSource } from '../scene/usePacing'
import { useAppStore } from '../state/store'
import type { Playback } from '../state/store'
import { formatDistance, formatShort } from './format'
import { useT } from '../i18n'
import { Icon } from './icons'
import { usePreferences } from './preferences'
import { pickFiles } from './projectActions'
import { COMPACT_QUERY, matchesQuery } from './shell'
import { spacePlays, withShortcut } from './shortcuts'
import { showToast } from './toast'
import { Menu, isModalOpen } from './primitives'
import type { MenuItem } from './primitives'
import {
  ROOT,
  PHONE_SHEET,
  SIZED_BODY,
  WIDE_MAX,
  WIDE_BODY,
  BLOCK_LABEL,
  KEY_DIAMOND,
  KEY_DOT,
  KEY_SQUARE,
  CENTRE_PLAYHEAD,
  CENTRED_LANE_H,
  laneIcon,
  MEDIA_FILTERS,
  MUSIC_FILTERS,
  PROFILE_SAMPLES,
  PROFILE_HEIGHT,
  SNAP_PX,
  RELEASE_PX,
} from './timeline/constants'
import type { Gesture, EdgeScroll, RulerPlace } from './timeline/shared'
import { clockOfFilm, easeSuffix, playheadOf, createHover, profileAreaPath } from './timeline/shared'
import { Playhead, HoverGuide, FlownClip, RulerSlider } from './timeline/PlayheadParts'
import { TimelineBar } from './timeline/TimelineBar'
import { LaneAdd, LaneHeads } from './timeline/LaneHeads'
import { fileAdders } from './timeline/addFiles'
import { useZoomScroll } from './timeline/useZoomScroll'
import { pointerGestures } from './timeline/pointerGestures'
import { keyHandlers } from './timeline/keyboard'
import type { AddTile } from './timeline/AddSheet'
import { contextMenuOpener } from './timeline/contextMenu'
import { laneBlocks } from './timeline/laneBlocks'
import { RulerMarks } from './timeline/RulerMarks'

/**
 * On a landscape phone (`COMPACT_QUERY`) the timeline starts folded into a strip and unfolds as a sheet: it folds when
 * a panel or the export drawer opens (`sheetOpen`), and `onUnfold` lets them make room. `centred` (portrait phone): the
 * playhead stays in the middle and the lanes scroll under it, the scroll is the film time; a tap selects a block, a
 * selected block drags as usual, two fingers zoom around the playhead.
 */
export function Timeline({ sheetOpen = false, centred = false, onUnfold }: { sheetOpen?: boolean; centred?: boolean; onUnfold?(): void }) {
  const t = useT()
  const { track, film, durationS, pacing, landmarks, cutsM, stageIds, bilan, profileEnding } = useFilmSource()
  const sequence = useFilmSequence()
  const tracks = useAppStore((s) => s.tracks)
  const settingsMarker = useAppStore((s) => s.settings.marker)
  const clock = useFilmClock()
  const workArea = useAppStore((s) => s.workArea)
  const [laneState, toggleLaneState] = useLaneState()
  const setWorkArea = useAppStore((s) => s.setWorkArea)
  // the export moves the playhead at every frame: the timeline keeps the playback it had (it would render with each one)
  const exporting = useExportStore((s) => isExportBusy(s.phase))
  const [frozenPlayback, setFrozenPlayback] = useState<Playback | null>(null)
  if (!exporting && frozenPlayback) setFrozenPlayback(null)
  else if (exporting && !frozenPlayback) setFrozenPlayback(useAppStore.getState().playback)
  // not the playhead: it moves at every frame, and only what shows it follows (`useShownPlayback`)
  const playing = useAppStore((s) => (exporting && frozenPlayback ? frozenPlayback.playing : s.playback.playing))
  const speed = useAppStore((s) => (exporting && frozenPlayback ? frozenPlayback.speed : s.playback.speed))
  /** the film time the keys are given while the export moves the playhead (they follow it themselves otherwise) */
  const frozenS = frozenPlayback ? playheadOf(frozenPlayback, clock) : undefined
  /** where the playhead is now, for what acts on it (the keys, the drops, the zoom) */
  const shownPlayback = () => frozenPlayback ?? useAppStore.getState().playback
  const magnet = usePreferences((s) => s.timelineMagnet)
  const snapOn = usePreferences((s) => s.timelineSnap)
  const setPlaying = useAppStore((s) => s.setPlaying)
  const setProgress = useAppStore((s) => s.setProgress)
  const setSetting = useAppStore((s) => s.setSetting)
  const pictures = useMediaStore((s) => s.table)
  const id = useId()
  const clipId = `profile-played-${id.replace(/[^\w-]/g, '')}`

  const path = useMemo(() => (track ? trackPathOf(track) : null), [track])
  const profile = useMemo(() => (path ? elevationProfile(path, PROFILE_SAMPLES) : undefined), [path])
  const clockSource = useMemo<FilmClockFor>(
    () => ({ track, film, durationS, pacing, landmarks, cutsM, stageIds, bilan, profileEnding }),
    [track, film, durationS, pacing, landmarks, cutsM, stageIds, bilan, profileEnding],
  )
  const input = useMemo(() => filmClockInputFor(clockSource), [clockSource])
  const candidates = useMemo(() => (track ? stopCandidates({ track, landmarks }) : []), [track, landmarks])

  const selected = useAppStore((s) => s.filmSelection)
  const setSelected = useAppStore((s) => s.setFilmSelection)
  const group = useAppStore((s) => s.filmKeys)
  const setKeys = useAppStore((s) => s.setFilmKeys)
  /** the rectangle being drawn and the keys it touches, shown on the timeline only */
  const [marquee, setMarquee] = useState<{ left: number; top: number; width: number; height: number; ids: readonly string[] } | null>(null)
  /** a key just added to or removed from the selection with Ctrl: the focus that follows its press does not select it alone */
  const keepGroupRef = useRef(false)
  /** film being dragged (shown on the timeline only), committed on release */
  const [draft, setDraft] = useState<Film | null>(null)
  /** flight duration while the start of the closing is dragged (a roll edit: the end of the film stays) */
  const [draftFlightS, setDraftFlightS] = useState<number | null>(null)
  const overlay = useAppStore((s) => s.settings.overlay)
  /** overlay being dragged (the edge of a card), shown on the timeline only */
  const [cardDraft, setCardDraft] = useState<OverlaySettings | null>(null)
  /** the targets the gesture in progress has caught, named on the alignment guide */
  const [guides, setGuides] = useState<readonly SnapTarget[]>([])
  /** the stage block being lifted on the « Étapes » lane, how far the pointer took it and the place it would take */
  const [stageDrag, setStageDrag] = useState<{ id: string; dx: number; to: number } | null>(null)
  /** what the screen reader hears when a stage is moved with the keyboard */
  const [announcement, setAnnouncement] = useState('')
  /** the right-click menu: where it opens (in the pixels of the lanes) and what it offers */
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const [strip, setCollapsed] = useState(() => matchesQuery(COMPACT_QUERY) && !centred)
  // the portrait timeline never folds
  const collapsed = strip && !centred
  const [shownSheet, setShownSheet] = useState(sheetOpen)
  if (sheetOpen !== shownSheet) {
    setShownSheet(sheetOpen)
    if (sheetOpen && matchesQuery(COMPACT_QUERY) && !centred) setCollapsed(true)
  }
  // a phone turned on its side starts with the strip too, as one opened that way up
  const [wasCentred, setWasCentred] = useState(centred)
  if (centred !== wasCentred) {
    setWasCentred(centred)
    if (!centred) setCollapsed(matchesQuery(COMPACT_QUERY))
  }
  const [reading, setReading] = useState(false)
  const headsRef = useRef<HTMLDivElement>(null)
  /** the lanes scroll both ways (the sideways bar stays at the bottom of the panel); the column of names follows them up and down, with the room of the bar under it */
  const followHeads = (e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    const heads = headsRef.current
    if (!heads) return
    heads.style.paddingBottom = `${el.offsetHeight - el.clientHeight}px`
    heads.scrollTop = el.scrollTop
  }
  const contentRef = useRef<HTMLDivElement>(null)
  const gestureRef = useRef<Gesture | null>(null)
  /** the stage block to focus again once the lane is drawn in its new order (a moved node loses the focus) */
  const focusStageRef = useRef<string | null>(null)
  useEffect(() => {
    const item = focusStageRef.current
    focusStageRef.current = null
    if (item) [...(contentRef.current?.querySelectorAll<HTMLElement>('[data-item]') ?? [])].find((b) => b.dataset.item === item)?.focus()
  })
  const edgeRef = useRef<EdgeScroll | null>(null)
  /** the film time under the mouse (`HoverGuide`), null hides it */
  const [hover] = useState(createHover)
  /** Shift held while an edge is dragged: the blocks after it follow (« décalage en chaîne ») */
  const rippleRef = useRef(false)

  const shownFilm = draft ?? film
  const shownOverlay = cardDraft ?? overlay
  const shownClock = useMemo(() => {
    if (!draft) return clock
    if (draftFlightS === null) return clockOfFilm(clockSource, input, draft)
    const rolled = { ...clockSource, durationS: draftFlightS }
    return clockOfFilm(rolled, filmClockInputFor(rolled), draft)
  }, [draft, draftFlightS, clockSource, input, clock])
  const flightXs = useMemo(() => {
    const n = profile?.ele.length ?? 0
    return Array.from({ length: n }, (_, i) => shownClock.timeAtProgress(i / Math.max(1, n - 1)) - shownClock.openingS)
  }, [profile, shownClock])
  const area = useMemo(() => (profile ? profileAreaPath(profile, flightXs) : ''), [profile, flightXs])

  const hasTrack = track !== undefined
  // the selected block went away (undo, other track, generated stops moved): nothing selected
  const cardGone = isCardItem(selected) && !cardShown(overlay, selected)
  useEffect(() => {
    if (selected !== null && (!track || (isCardItem(selected) ? cardGone : !hasFilmItem(film, clock.stops, selected, stageIds, clock.nights))))
      setSelected(null)
  }, [selected, track, film, clock, cardGone, stageIds, setSelected])
  // a key of the group went away (undo, deleted elsewhere): the others stay selected
  useEffect(() => {
    if (group.length > 0 && (!track || group.some((id) => !hasFilmItem(film, clock.stops, id))))
      setKeys(track ? group.filter((id) => hasFilmItem(film, clock.stops, id)) : [])
  }, [group, track, film, clock, setKeys])

  const workSpan = clampWorkArea(workArea, clock.totalTime())
  const seek = (t: number) => {
    const end = clock.totalTime()
    const c = Math.min(end, Math.max(0, t))
    setProgress(clock.progressAtTime(c), c < end ? c : null)
  }
  const { zoom, width, scrollerRef, pxPerS, pad, xOf, playheadNow, zoomBy, fitZoom, zoomToSelection, onScroll } = useZoomScroll({
    centred,
    collapsed,
    hasTrack,
    clock,
    total: shownClock.totalTime(),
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
  })

  // the music plays along the preview
  useEffect(() => startMusicPreview(), [])

  // Escape drops a lifted stage block back where it was
  const stageLifted = stageDrag !== null
  useEffect(() => {
    if (!stageLifted) return
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return
      gestureRef.current = null
      setStageDrag(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [stageLifted])

  // no edge auto-scroll left running once the timeline is gone
  useEffect(() => () => cancelAnimationFrame(edgeRef.current?.frame ?? 0), [])

  useEffect(() => {
    // Space plays / pauses, except in a control that uses it (`spacePlays`)
    let played = false
    // whether the focus came to its control by the keyboard (Tab, arrows of a group, a dialog opened by a shortcut) or
    // by a click: `:focus-visible` cannot tell, a browser turns it on for a clicked control as soon as a key is pressed.
    // Noted when the focus moves, from the last input: an arrow that only seeks the film leaves a clicked button clicked
    let lastInputWasKey = false
    let byKeyboard = false
    const onPointerDown = () => void (lastInputWasKey = false)
    const onFocusIn = () => void (byKeyboard = lastInputWasKey)
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      const focusByKeyboard = byKeyboard
      lastInputWasKey = true
      // a dialog keeps its keys: Space presses its focused button
      if (isModalOpen()) return
      if (e.key !== ' ' || e.ctrlKey || e.metaKey || e.altKey || e.repeat || !spacePlays(e.target, () => focusByKeyboard)) return
      const store = useAppStore.getState()
      if (store.tracks.length === 0) return
      e.preventDefault()
      // the control focused by a click sees neither the key nor its release (a tab of the rail would fold the panel)
      e.stopPropagation()
      played = true
      // a button focused by a click would press itself on the key release
      if (e.target instanceof HTMLElement && e.target !== document.body) e.target.blur()
      store.setPlaying(!store.playback.playing)
    }
    const onKeyUp = (e: globalThis.KeyboardEvent) => {
      if (e.key !== ' ' || !played) return
      played = false
      e.stopPropagation()
    }
    // capture: before the control itself
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('focusin', onFocusIn, true)
    return () => {
      window.removeEventListener('focusin', onFocusIn, true)
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
    }
  }, [])

  if (!track || !path) return null

  const lengthM = track.stats.distanceM
  const total = shownClock.totalTime()
  const contentWidth = timelineContentWidth(width, total, pxPerS, pad)
  const places: RulerPlace[] = candidates.map((c) => ({ timeS: shownClock.timeAtProgress(c.atM / lengthM), atM: c.atM, label: c.label }))
  // the places have a row of their own under the times of the ruler, so that their names never cover them
  const rulerHeight = places.length > 0 ? (centred ? 'h-10' : 'h-9 touch:h-11') : centred ? 'h-6' : 'h-5 touch:h-7'

  // --- edits -------------------------------------------------------------------------------------------------
  const isStop = (item: TimelineItem) => clock.stops.some((s) => s.id === item)
  /** the cards of the stages « À la suite » that are shown, with their window (the first one gives way to the opening title) */
  const stageCardsOf = (clk: FilmClock, f: Film, ov: OverlaySettings) =>
    // a « Bilan »: the cards are the regions', set in Trace › Plusieurs traces, not blocks
    !sequence || sequence.bilan
      ? []
      : [null, ...clk.junctions.map((j) => j.afterTrackId)].flatMap((after, k) => {
          const window = stageCardWindow(clk, f, after)
          if (!window || !junctionCardOf(f, after).enabled || (after === null && cardShown(ov, TITLE_CARD_ID))) return []
          return [{ id: stageCardId(after), ...window, label: t('timeline.stage.label', { n: k + 1, track: sequence.stages[k]?.track.name ?? '' }) }]
        })
  /** the cards of the days of a multi-day track (`film.dayCards`), with their window; one duration for all */
  const dayCardsOf = (clk: FilmClock, f: Film) =>
    clk.days.flatMap((_, k) => {
      const window = dayCardWindow(clk.days, k, (f.dayCards ?? DEFAULT_DAY_CARDS).durationS)
      return window ? [{ id: dayCardId(k), ...window, label: t('timeline.dayCard.label', { n: k + 1 }) }] : []
    })
  /** the cards and junctions as blocks, for the targets only the component knows */
  const snapBlocks: SnapBlock[] = [
    ...shownCards(overlay).map((card) => ({ id: card, ...cardWindow(overlay, card, clock), label: cardLabel(card, clock) })),
    ...stageCardsOf(clock, film, overlay),
    ...dayCardsOf(clock, film),
    ...clock.nights.map((n, k) => ({ id: nightItemId(n), startS: n.startS, endS: n.endS, label: t('timeline.night.label', { n: k + 1 }) })),
  ]
  const withOwnStops = (f: Film) => materializeStops(f, { track, landmarks, durationS })
  const clockOf = (f: Film) => clockOfFilm(clockSource, input, f)
  /** one undo step; the texts and media attached to a stop follow it (as in `editFilm`) */
  const commit = (edited: Film) => {
    const next = followStops(film, edited, clockOf)
    if (next !== film) getSettingsHistory().transaction(() => setSetting('film', next))
  }
  /** nudges with the arrows (quick changes of the film are merged into one undo step) */
  const change = (fn: (f: Film) => Film, stops: boolean) => {
    const base = stops ? withOwnStops(film) : film
    const next = followStops(base, fn(base), clockOf)
    if (next !== film) setSetting('film', next)
  }
  const dragContext = (item: TimelineItem | readonly TimelineItem[]): DragContext => ({
    clock,
    clockOf: (stops: readonly FilmStop[]) => buildFilmClock({ ...input, stops }),
    clockOfSpeeds: (speeds: readonly FilmSpeed[]) => buildFilmClock({ ...input, speeds }),
    lengthM,
    targets: snapTargetsOn(
      snapTargets(
        clock,
        film,
        candidates.map((c) => c.atM / lengthM),
        playheadNow(),
        item,
        { ticks: rulerTicks(total, pxPerS), blocks: snapBlocks },
      ),
      snapOn,
    ),
    targetsM: candidates.map((c) => c.atM),
    snapS: SNAP_PX / pxPerS,
    releaseS: RELEASE_PX / pxPerS,
    snapState: { held: [], hits: [] },
    clockOfFilm: clockOf,
    audioFileS: (src) => pictures[src]?.durationS,
  })
  const keyIds = [...clock.cameraKeys, ...clock.paramKeys, ...clock.markerKeys].map((k) => k.id)
  /** the texts, media and music: blocks by film time that can be picked together (Ctrl + click), moved, copied and removed as a group */
  const blockIds = timedBlockIds(film)
  /** the keys selected together, or the key selected on its own */
  const pickedKeys = group.length > 0 ? group : selected !== null && keyIds.includes(selected) ? [selected] : []
  /** a key added to the selection, or left out of it (Ctrl) */
  const toggleKey = (id: string) => setKeys(pickedKeys.includes(id) ? pickedKeys.filter((k) => k !== id) : [...pickedKeys, id])
  /** a block added to the blocks picked together, or left out of them (Ctrl + click); a group is only of blocks, or only of keys */
  const toggleBlock = (id: string) => {
    const picked = group.length > 0 && group.every((g) => blockIds.includes(g)) ? group : selected !== null && blockIds.includes(selected) ? [selected] : []
    setKeys(picked.includes(id) ? picked.filter((k) => k !== id) : [...picked, id])
  }
  /** the keys of the group deleted in one undo step */
  const removeKeys = (ids: readonly string[]) => editFilm((f) => ({ film: ids.reduce(removeFilmItem, f), id: null }))
  const isPicked = (id: string) => selected === id || group.includes(id) || (marquee?.ids.includes(id) ?? false)
  /** a key focused (the keyboard, a press) is selected alone, unless it is in the group or was just added to it */
  const focusKey = (id: string) => {
    if (!keepGroupRef.current && !useAppStore.getState().filmKeys.includes(id)) setSelected(id)
  }
  const remove = (item: TimelineItem) =>
    isCardItem(item) ? disableCard(item) : editFilm((f) => ({ film: removeFilmItem(f, item), id: null }), { stops: isStop(item) })
  /** a key on the lane `lane` (`data-lane`) at film time `timeS`: the playhead goes there first, the key takes what the film shows there */
  const addKeyAt = (lane: string, timeS: number) => {
    seek(timeS)
    if (lane === 'camera') {
      // the 3D view takes the new place on its next frames, the key reads its pose
      requestAnimationFrame(() => requestAnimationFrame(() => void addKeyframe()))
    } else if (lane === 'marker') addMarkerKeyHere()
    else addParamKeyHere(lane.slice('param:'.length) as FilmParam)
  }
  const addStopAt = (atM: number, patch?: Parameters<typeof addStop>[2]) => editFilm((f) => addStop(f, atM, patch), { stops: true })
  /** a portion twice as fast from the marker (one undo step) */
  const addSpeedAt = (atM: number) => {
    const added = addSpeed(film, atM, lengthM)
    if (added) editFilm(() => added)
    else showToast({ kind: 'error', text: t('timeline.noRoom') })
  }
  const { addMediaFiles, addMusicFiles } = fileAdders({ t, path, clock, playheadNow, setReading, commit, setSelected })
  const pickMusic = () => void pickFiles({ filters: MUSIC_FILTERS, multiple: true }).then((files) => (files.length > 0 ? addMusicFiles(files) : undefined))

  // --- pointer -----------------------------------------------------------------------------------------------
  const timeAt = (clientX: number) => (clientX - (contentRef.current?.getBoundingClientRect().left ?? 0) - pad) / pxPerS
  /** where each stage stands on the clock (from the end of the junction before it to the start of the one after it) */
  const stageSpans = (clk: FilmClock) =>
    (sequence?.stages ?? []).map((stage, k) => ({
      id: stage.track.id,
      startS: k === 0 ? clk.openingS : (clk.junctions[k - 1]?.endS ?? clk.openingS),
      endS: clk.junctions[k]?.startS ?? clk.openingS + clk.flightS,
    }))
  /** a keyframe pressed and released without dragging: the playhead jumps to it */
  const jumpToKey = (item: TimelineItem) => {
    const key = clock.cameraKeys.find((k) => k.id === item) ?? clock.paramKeys.find((k) => k.id === item) ?? clock.markerKeys.find((k) => k.id === item)
    if (key) return seek(key.timeS)
    // a stage, a junction or a stage card: its start (the cut for a junction)
    if (isStageItem(item)) {
      const k = sequence?.stages.findIndex((s) => s.track.id === stageTrackOf(item)) ?? -1
      if (k >= 0) seek(k === 0 ? clock.openingS : clock.junctions[k - 1].endS)
    } else if (isJunctionItem(item)) {
      const junction = clock.junctions.find((j) => j.afterTrackId === junctionTrackOf(item))
      if (junction) seek(junction.holdStartS)
    } else if (isStageCardItem(item)) {
      const window = stageCardWindow(clock, film, stageCardAfterOf(item))
      if (window) seek(window.startS)
    } else if (isDayCardItem(item)) {
      const day = clock.days[dayCardIndexOf(item)]
      if (day) seek(day.cardS)
    } else if (isNightItem(item)) {
      const night = clock.nights.find((n) => nightItemId(n) === item)
      if (night) seek(night.startS)
    }
  }
  // oxlint-disable-next-line react/refs -- the handlers it returns read the refs on pointer events, not during this render
  const { startTap, onContentPointerDown, startEdit, startGrip, onPointerMove, endGesture } = pointerGestures({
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
  })

  // oxlint-disable-next-line react/refs -- the handler it returns reads `contentRef` on a right click, not during this render
  const onContentContextMenu = contextMenuOpener({
    t,
    hover,
    contentRef,
    centred,
    clock,
    film,
    lengthM,
    group,
    keyIds,
    blockIds,
    reading,
    workArea,
    timeAt,
    seek,
    zoomToSelection,
    remove,
    removeKeys,
    addKeyAt,
    addStopAt,
    addMediaFiles,
    setSelected,
    setKeys,
    setWorkArea,
    setContextMenu,
  })

  // --- keyboard ----------------------------------------------------------------------------------------------
  // oxlint-disable-next-line react/refs -- the handlers it returns write `focusStageRef` on a key press, not during this render
  const { onBlockKeyDown, onRulerKeyDown } = keyHandlers({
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
  })

  // --- blocks ------------------------------------------------------------------------------------------------
  const {
    isFolded,
    isLocked,
    emptyLanes,
    railStyle,
    rowsHeight,
    laneProps,
    laneRows,
    flightStart,
    flightEnd,
    ticks,
    lanes,
    stagesLane,
    cameraLane,
    nightsLane,
    speedLane,
    textsLane,
    mediaLane,
    musicLane,
    flightText,
    flightLabel,
    paramKeyDot,
    // oxlint-disable-next-line react/refs -- the handlers it gives the blocks read the refs on events, not during this render
  } = laneBlocks({
    t,
    centred,
    exporting,
    laneState,
    sequence,
    tracks,
    pictures,
    shownClock,
    shownFilm,
    shownOverlay,
    stageCardsOf,
    dayCardsOf,
    total,
    lengthM,
    pxPerS,
    xOf,
    contentWidth,
    selected,
    group,
    blockIds,
    isPicked,
    stageDrag,
    startTap,
    startEdit,
    startGrip,
    onContentPointerDown,
    onBlockKeyDown,
    focusKey,
    setSelected,
  })
  /** what the « + » of a lane header adds at the playhead, and what « Ajouter » of a phone upright lists (tiles) */
  const pickMedia = () => void pickFiles({ filters: MEDIA_FILTERS, multiple: true }).then((files) => (files.length > 0 ? addMediaFiles(files) : undefined))
  const addSpeedHere = () => addSpeedAt(Math.round(shownPlayback().progress * lengthM))
  const addTextHere = () => editFilm((f) => addText(f, playheadNow()))
  /** every highlight of the track: the ticked ones already have a stop, which is selected (and the playhead goes to it) */
  const stopChoices = candidates.map((c, i) => {
    const stop = stopAt(shownClock.stops, c.atM)
    return {
      id: `hold-${i}`,
      label: c.label,
      detail: formatDistance(c.atM),
      done: stop !== undefined,
      onSelect: () => {
        if (!stop) return addStopAt(c.atM, { label: c.label, source: c.source })
        setSelected(stop.id)
        seek(stop.startS)
      },
    }
  })
  const addStopHere = () => addStopAt(Math.round(shownPlayback().progress * lengthM))
  /** a stop at the marker, then every highlight */
  const holdItems: MenuItem[] = [
    { id: 'hold', label: t('timeline.bar.addHold'), icon: <Icon name="map-pin" size={16} />, selected: false, onSelect: addStopHere },
    ...stopChoices.map((c) => ({
      id: c.id,
      label: `${t('timeline.bar.holdAt', { label: c.label })} · ${c.detail}`,
      icon: <Icon name="map-pin" size={16} />,
      selected: c.done,
      onSelect: c.onSelect,
    })),
  ]
  const addTiles: AddTile[] = [
    { id: 'hold', label: t('timeline.bar.tile.stop'), icon: 'map-pin', onSelect: addStopHere },
    { id: 'speed', label: t('timeline.bar.tile.speed'), icon: 'gauge', onSelect: addSpeedHere },
    { id: 'text', label: t('timeline.bar.tile.text'), icon: 'type', onSelect: addTextHere },
    { id: 'media', label: t('timeline.bar.tile.media'), icon: 'image', disabled: reading, onSelect: pickMedia },
    { id: 'music', label: t('timeline.bar.tile.music'), icon: 'music', disabled: reading, onSelect: pickMusic },
  ]
  /** the « + » of the lane headers; the one of « Plans » opens the stops menu */
  const holdAdd = { name: t('timeline.bar.addHold'), tip: withShortcut(t('timeline.bar.addHold'), 'add-stop'), items: holdItems }
  const laneAdds: Record<string, Parameters<typeof LaneAdd>[0]> = {
    shots: holdAdd,
    'param:speed': { name: t('timeline.bar.addSpeed'), tip: t('timeline.bar.addSpeedTip'), onAdd: addSpeedHere },
    texts: { name: t('timeline.bar.addText'), tip: withShortcut(t('timeline.bar.addText'), 'add-text'), onAdd: addTextHere },
    media: {
      name: reading ? t('timeline.bar.readingFiles') : t('timeline.bar.addMedia'),
      tip: t('timeline.bar.addMediaTip'),
      onAdd: pickMedia,
      disabled: reading,
    },
    music: { name: t('timeline.options.addMusic'), onAdd: pickMusic, disabled: reading },
  }

  return (
    <div
      data-testid="timeline"
      data-centred={centred || undefined}
      data-timeline=""
      data-folded={collapsed || undefined}
      // the export reads the film live: nothing on the timeline changes while it runs
      inert={exporting}
      className={`${ROOT}${centred ? ' min-h-0 flex-auto' : 'flex-none'}${!collapsed && !centred ? ` ${PHONE_SHEET} ${WIDE_MAX} timeline-sized:h-(--timeline-h)` : ''}`}
      role="group"
      aria-label={t('timeline.aria', { name: track.name })}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files.length === 0) return
        e.preventDefault()
        const files = Array.from(e.dataTransfer.files)
        const sounds = files.filter(isAudioFile)
        const others = files.filter((f) => !isAudioFile(f))
        // one after the other: both read files and show a message
        void (async () => {
          if (sounds.length > 0) await addMusicFiles(sounds)
          if (others.length > 0) await addMediaFiles(others)
        })()
      }}
    >
      <TimelineBar
        centred={centred}
        collapsed={collapsed}
        playing={playing}
        speed={speed}
        frozenPlayback={frozenPlayback}
        frozenS={frozenS}
        clock={clock}
        track={track}
        path={path}
        profile={profile}
        film={film}
        workSpan={workSpan}
        zoom={zoom}
        hasTrack={hasTrack}
        addTiles={addTiles}
        addStops={stopChoices}
        lanesId={`${id}-lanes`}
        seek={seek}
        zoomBy={zoomBy}
        zoomToSelection={zoomToSelection}
        fitZoom={fitZoom}
        onToggleFold={() => {
          if (collapsed) onUnfold?.()
          setCollapsed(!collapsed)
        }}
      />

      {!collapsed && (
        <div
          className={`flex border-t border-white/10 ${SIZED_BODY}${centred ? ` relative min-h-0 flex-auto ${CENTRE_PLAYHEAD}` : ` ${WIDE_BODY}`}`}
          id={`${id}-lanes`}
        >
          <LaneHeads
            headsRef={headsRef}
            centred={centred}
            rulerHeight={rulerHeight}
            lanes={lanes}
            emptyLanes={emptyLanes}
            laneAdds={laneAdds}
            laneRows={laneRows}
            isFolded={isFolded}
            isLocked={isLocked}
            rowsHeight={rowsHeight}
            railStyle={railStyle}
            clock={clock}
            frozenS={frozenS}
            hasTrack={hasTrack}
            toggleLaneState={toggleLaneState}
          />
          <div
            className={`min-w-0 flex-auto ${centred ? 'overflow-auto overscroll-contain' : 'overflow-auto'}`}
            data-testid="timeline-scroller"
            ref={scrollerRef}
            onScroll={centred ? onScroll : followHeads}
            // centred: a touch stops the playback, else the lanes would follow the playhead under the finger
            onPointerDownCapture={centred && playing ? () => setPlaying(false) : undefined}
          >
            <div
              ref={contentRef}
              className={`relative select-none ${centred ? 'touch-pan-x touch-pan-y' : 'touch-none'}`}
              style={{ width: contentWidth }}
              onPointerDown={onContentPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={endGesture}
              onPointerCancel={endGesture}
              onPointerLeave={() => hover.set(null)}
              onContextMenu={onContentContextMenu}
            >
              {/* centred (portrait phone): no column of headers (the lanes take the whole width); the icon of each lane floats over its left end (sticky: it follows both scrolls), its name stays on the lane for a screen reader */}
              {centred && (
                <div className="pointer-events-none sticky left-0 z-5 h-0 w-0" data-testid="timeline-lane-names" aria-hidden="true">
                  <div className={rulerHeight} />
                  {lanes
                    .filter((lane) => !emptyLanes.has(lane.id))
                    .map((lane) => (
                      <div key={lane.id} className={`flex items-center ${CENTRED_LANE_H}`}>
                        <span className="ml-1 flex size-6 items-center justify-center rounded-full bg-chrome/80 text-glacier">
                          <Icon name={laneIcon(lane.id)} size={14} />
                        </span>
                      </div>
                    ))}
                </div>
              )}
              <RulerSlider
                frozen={frozenPlayback}
                clock={clock}
                className={`relative cursor-pointer border-b border-white/10 focus-visible:-outline-offset-2! ${rulerHeight}`}
                onKeyDown={onRulerKeyDown}
              >
                <RulerMarks
                  workSpan={workSpan}
                  ticks={ticks}
                  places={places}
                  total={total}
                  pxPerS={pxPerS}
                  contentWidth={contentWidth}
                  centred={centred}
                  xOf={xOf}
                  seek={seek}
                  contentRef={contentRef}
                  gestureRef={gestureRef}
                />
              </RulerSlider>

              {sequence && (
                <div data-testid="timeline-lane" {...laneProps('stages')} role="group" aria-label={t('timeline.lane.stages')}>
                  {stagesLane}
                </div>
              )}

              <div data-testid="timeline-lane" data-lane="camera" {...laneProps('shots', true)} role="group" aria-label={t('timeline.lane.shots')}>
                {cameraLane.out.open}
                <div
                  className="absolute inset-y-0.5 box-border flex cursor-pointer items-center overflow-hidden rounded-[4px] bg-white/10 px-1.5 text-caption font-semibold text-glacier"
                  style={{ left: xOf(flightStart), width: (flightEnd - flightStart) * pxPerS }}
                  aria-hidden="true"
                >
                  {profile && shownClock.flightS > 0 && (
                    <svg className="absolute inset-0 size-full" viewBox={`0 0 ${shownClock.flightS} ${PROFILE_HEIGHT}`} preserveAspectRatio="none">
                      <FlownClip frozen={frozenPlayback} clock={clock} id={clipId} flightStart={flightStart} />
                      <path className="fill-glacier opacity-35" d={area} />
                      <path className="fill-accent-light opacity-80" d={area} clipPath={`url(#${clipId})`} />
                    </svg>
                  )}
                  {sequence
                    ? // « À la suite »: one segment per stage, from cut to cut
                      sequence.stages.map((stage, k) => {
                        const startS = k === 0 ? flightStart : (shownClock.cuts[k - 1]?.timeS ?? flightStart)
                        const endS = shownClock.cuts[k]?.timeS ?? flightEnd
                        const color = tracks.find((t) => t.id === stage.track.id)?.color ?? stage.track.color
                        return (
                          <span
                            key={stage.track.id}
                            className="pointer-events-none absolute inset-y-0 box-border flex items-center overflow-hidden border-b-[3px] border-b-(color:--stage-color) px-1.5 whitespace-nowrap [&+&]:border-l-2 [&+&]:border-l-white"
                            style={{ left: (startS - flightStart) * pxPerS, width: (endS - startS) * pxPerS, ['--stage-color' as string]: color }}
                          />
                        )
                      })
                    : // decoration: hidden once a stop or a name beside one covers it
                      flightLabel && <span className={BLOCK_LABEL}>{flightText}</span>}
                </div>
                {/* the stops, over the flight bar: where the flyover holds */}
                {cameraLane.out.holds}
                {shownClock.cameraKeys.map((k) => (
                  <div
                    key={k.id}
                    role="button"
                    tabIndex={0}
                    aria-pressed={isPicked(k.id)}
                    data-item={k.id}
                    aria-label={t('timeline.key.shotAria', { distance: formatDistance(k.atM), time: formatFilmTime(k.timeS) }) + easeSuffix(k.ease)}
                    title={t('timeline.key.shotHint') + easeSuffix(k.ease)}
                    data-testid="timeline-key"
                    className={`${k.ease === 'fixe' ? KEY_SQUARE : KEY_DIAMOND}${centred ? ' aria-pressed:touch-none' : ''}`}
                    style={{ left: xOf(k.timeS) }}
                    onPointerDown={(e) => startEdit(e, k.id, 'move')}
                    onFocus={() => focusKey(k.id)}
                    onKeyDown={(e) => onBlockKeyDown(e, k.id)}
                  />
                ))}
                {cameraLane.out.close}
              </div>

              {nightsLane && (
                <div data-testid="timeline-lane" {...laneProps('nights')} role="group" aria-label={t('timeline.lane.nights')}>
                  {nightsLane}
                </div>
              )}

              <div data-testid="timeline-lane" data-lane="param:speed" {...laneProps('param:speed', true)} role="group" aria-label={PARAM_LANE_LABELS.speed}>
                {speedLane}
                {keysOfParam(shownClock.paramKeys, 'speed').map(paramKeyDot)}
              </div>

              {paramLanes(shownClock).map((param) => (
                <div
                  key={param}
                  data-testid="timeline-lane"
                  data-lane={`param:${param}`}
                  {...laneProps(`param:${param}`)}
                  role="group"
                  aria-label={PARAM_LANE_LABELS[param]}
                >
                  {keysOfParam(shownClock.paramKeys, param).map(paramKeyDot)}
                </div>
              ))}

              {shownClock.markerKeys.length > 0 && (
                <div data-testid="timeline-lane" data-lane="marker" {...laneProps('marker')} role="group" aria-label={t('timeline.lane.marker')}>
                  {shownClock.markerKeys.map((k) => {
                    // what the marker looks like from this key on: its own colours and size, else those of the Trace panel
                    const look = withKey(settingsMarker, k, () => '')
                    const dot = (k.kind === 'figurine' ? look.figureColor : look.color) || track?.color
                    const kind = MARKER_KIND_LABELS[k.kind].toLowerCase()
                    const cut = k.cut ? ` · ${t('inspector.markerKey.cut')}` : ''
                    const what = t('timeline.key.marker', {
                      kind: k.kind === 'figurine' ? t('timeline.key.markerFigure', { kind, figure: MARKER_FIGURE_LABELS[k.figure].toLowerCase() }) : kind,
                      color: dot ? t('timeline.key.markerColor', { color: dot }) : t('timeline.key.markerTrackColor'),
                      size: formatShort(look.size),
                    })
                    return (
                      <div
                        key={k.id}
                        role="button"
                        tabIndex={0}
                        aria-pressed={isPicked(k.id)}
                        data-item={k.id}
                        aria-label={t('timeline.key.markerAria', { what, distance: formatDistance(k.atM), time: formatFilmTime(k.timeS) }) + cut}
                        title={t('timeline.key.hint', { what: what + cut })}
                        data-testid="timeline-key"
                        className={`${KEY_DOT}${centred ? ' aria-pressed:touch-none' : ''}`}
                        style={{ left: xOf(k.timeS), ...(dot ? { '--key-color': dot } : {}) } as CSSProperties}
                        onPointerDown={(e) => startEdit(e, k.id, 'move')}
                        onFocus={() => focusKey(k.id)}
                        onKeyDown={(e) => onBlockKeyDown(e, k.id)}
                      />
                    )
                  })}
                </div>
              )}

              <div data-testid="timeline-lane" {...laneProps('texts')} role="group" aria-label={t('timeline.lane.texts')}>
                {textsLane}
              </div>

              <div data-testid="timeline-lane" {...laneProps('media')} role="group" aria-label={t('timeline.lane.media')}>
                {mediaLane}
              </div>

              <div data-testid="timeline-lane" {...laneProps('music')} role="group" aria-label={t('timeline.lane.music')}>
                {shownFilm.audio.length === 0 && (
                  <span
                    className="pointer-events-none absolute inset-y-0 flex items-center pl-1.5 text-caption whitespace-nowrap text-glacier"
                    style={{ left: xOf(0) }}
                  >
                    {t('timeline.music.empty')}
                  </span>
                )}
                {musicLane}
              </div>

              {/* a lifted stage: a line across the lanes where it would land */}
              {stageDrag &&
                sequence &&
                (() => {
                  const others = stageSpans(clock).filter((span) => span.id !== stageDrag.id)
                  const atS = others[stageDrag.to]?.startS ?? others[others.length - 1]?.endS ?? 0
                  return (
                    <div className="pointer-events-none absolute inset-y-0 z-3 w-px bg-accent-light" style={{ left: xOf(atS) }} aria-hidden="true">
                      <span className="absolute top-0.5 left-1 flex flex-col gap-0.5">
                        <span className="rounded-[2px] bg-accent-light px-1 text-caption whitespace-nowrap text-ink" data-testid="timeline-guide-tag">
                          {t('timeline.stage.short', { n: stageDrag.to + 1 })}
                        </span>
                      </span>
                    </div>
                  )
                })()}
              <span className="sr-only" role="status" aria-live="polite">
                {announcement}
              </span>
              {/* what the dragged block is aligned with: a line across the lanes and the names of the targets */}
              {guides.length > 0 && (
                <div className="pointer-events-none absolute inset-y-0 z-3 w-px bg-accent-light" style={{ left: xOf(guides[0].timeS) }} aria-hidden="true">
                  <span className="absolute top-0.5 left-1 flex flex-col gap-0.5">
                    {guides.slice(0, 4).map((g, i) => (
                      <span
                        key={`${g.label}-${i}`}
                        className="rounded-[2px] bg-accent-light px-1 text-caption whitespace-nowrap text-ink"
                        data-testid="timeline-guide-tag"
                      >
                        {g.label}
                      </span>
                    ))}
                  </span>
                </div>
              )}
              <Playhead frozen={frozenPlayback} clock={clock} pad={pad} pxPerS={pxPerS} centred={centred} />
              <HoverGuide
                hover={hover}
                clock={shownClock}
                path={path}
                lengthM={lengthM}
                places={places}
                xOf={xOf}
                pxPerS={pxPerS}
                contentWidth={contentWidth}
              />
              {contextMenu && (
                <Menu
                  label={t('timeline.menu.label')}
                  items={contextMenu.items}
                  point={{ x: contextMenu.x, y: contextMenu.y }}
                  onClose={() => setContextMenu(null)}
                  placement="bottom start"
                  sheet
                />
              )}
              {marquee && (
                <div
                  data-testid="timeline-marquee"
                  className="pointer-events-none absolute z-3 box-border border border-accent-light bg-accent-light/15"
                  style={{ left: marquee.left, top: marquee.top, width: marquee.width, height: marquee.height }}
                  aria-hidden="true"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
