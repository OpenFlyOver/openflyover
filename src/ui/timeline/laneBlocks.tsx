/**
 * What the lanes show: the list of lanes, their heights (folded, empty, stacked rows, the room for the flags), and the
 * blocks of each lane, drawn with `block` and measured by `withLabels` so that a name that does not fit hangs on a flag.
 * Apart from Timeline.tsx, which places them in the lanes: built at each render from what is listed below.
 */
import { Fragment } from 'react'
import type { CSSProperties, KeyboardEvent, PointerEvent, ReactNode } from 'react'
import { musicLengthS, waveformPath } from '../../film/audio'
import { beatTicksPath } from '../../film/beats'
import { END_CARD_ID, cardLabel, cardWindow, shownCards } from '../../film/cards'
import { nightItemId } from '../../flyover/nights'
import type { FilmClock } from '../../film/clock'
import { hasOwnTransition, junctionOf, stageItemId } from '../../film/junctions'
import { useMediaStore } from '../../film/media'
import { JUNCTION_KIND_LABELS, STOP_CAMERA_LABELS } from '../../film/model'
import { PARAM_LANE_LABELS, PARAM_SPECS, keysOfParam, paramLanes } from '../../film/paramKeys'
import type { FilmParamKey } from '../../film/paramKeys'
import type { Film, FilmMedia } from '../../film/model'
import { formatFilmTime, formatSpeedFactor, rulerTicks, placeFlags, placeStackedFlags, stackRows } from '../../film/timeline'
import type { FlagPlace, LabelSpan, Grip, TimelineItem } from '../../film/timeline'
import { Filmstrip, filmstripCount } from '../Filmstrip'
import type { OverlaySettings } from '../../overlay/settings'
import { useFilmSequence } from '../../scene/usePacing'
import { useAppStore } from '../../state/store'
import { formatDistance, formatNumber } from '../format'
import { Icon } from '../icons'
import type { IconName } from '../icons'
import type { KeyTarget } from '../KeyControls'
import type { Translate } from '../../i18n'
import type { LaneState } from '../laneState'
import {
  LANE,
  KEYED_HEIGHT,
  FOLDED_HEIGHT,
  STACKED_HEIGHT,
  EMPTY_HEIGHT,
  BLOCK,
  BLOCK_KINDS,
  JUNCTION_KINDS_LOOK,
  GRIP,
  BLOCK_LABEL,
  FLAG,
  STEM,
  KEY_DIAMOND,
  KEY_SQUARE,
  CENTRED_LANE_H,
  BLOCK_CHAR_PX,
  BLOCK_MIN_PX,
  BLOCK_PAD_PX,
  BLOCK_ICON_PX,
  BLOCK_THUMB_PX,
  FLAG_PAD_PX,
  FLAG_CHAR_PX,
  FLAG_ROW_PX,
  FLAG_STEM_PX,
  JUNCTION_MIN_PX,
} from './constants'
import { easeSuffix } from './shared'

export interface LaneBlocksInput {
  t: Translate
  centred: boolean
  exporting: boolean
  laneState: LaneState
  sequence: ReturnType<typeof useFilmSequence>
  tracks: ReturnType<typeof useAppStore.getState>['tracks']
  pictures: ReturnType<typeof useMediaStore.getState>['table']
  /** the film, its clock and the overlay as shown (a gesture in progress previewed) */
  shownClock: FilmClock
  shownFilm: Film
  shownOverlay: OverlaySettings
  stageCardsOf(clk: FilmClock, f: Film, ov: OverlaySettings): { id: string; startS: number; endS: number; label: string }[]
  dayCardsOf(clk: FilmClock, f: Film): { id: string; startS: number; endS: number; label: string }[]
  total: number
  lengthM: number
  pxPerS: number
  xOf(timeS: number): number
  contentWidth: number
  selected: string | null
  group: readonly string[]
  blockIds: readonly string[]
  isPicked(id: string): boolean
  /** the stage block being lifted on the « Étapes » lane */
  stageDrag: { id: string; dx: number; to: number } | null
  startTap(e: PointerEvent<HTMLElement>, item: TimelineItem | null): void
  startEdit(e: PointerEvent<HTMLElement>, item: TimelineItem, grip: Grip): void
  startGrip(e: PointerEvent<HTMLElement>, item: TimelineItem, grip: Grip, grips: readonly Grip[]): void
  onContentPointerDown(e: PointerEvent<HTMLDivElement>): void
  onBlockKeyDown(e: KeyboardEvent<HTMLElement>, item: TimelineItem): void
  focusKey(id: string): void
  setSelected(id: string | null): void
}

export function laneBlocks(input: LaneBlocksInput) {
  const {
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
  } = input
  const liftedItem = stageDrag ? stageItemId(stageDrag.id) : null
  /** a lane: its height is the row of the heads (the camera and speed lanes, with keys, are taller), 50 px on the centred timeline */
  // a lane folded to a strip or locked (per device, `laneState.ts`): its blocks are hidden or untouchable (`inert`: no focus, no pointer, so a press falls through to the scrub); not on the phone's centred timeline
  const isFolded = (id: string) => !centred && laneState.folded.includes(id)
  const isLocked = (id: string) => !centred && laneState.locked.includes(id)
  /** a lane with nothing on it: not drawn on a phone upright (« Ajouter » and the row under the lanes fill it), a thin strip with its « + » elsewhere */
  const emptyLanes = new Set([
    ...(shownClock.speeds.length === 0 && keysOfParam(shownClock.paramKeys, 'speed').length === 0 ? ['param:speed'] : []),
    ...(shownCards(shownOverlay).length +
      stageCardsOf(shownClock, shownFilm, shownOverlay).length +
      dayCardsOf(shownClock, shownFilm).length +
      shownFilm.texts.length ===
    0
      ? ['texts']
      : []),
    ...(shownFilm.media.length === 0 ? ['media'] : []),
    ...(shownFilm.audio.length === 0 ? ['music'] : []),
  ])
  /** the room a lane (and its header) leaves above itself for its rows of flags */
  const railStyle = (id: string): CSSProperties | undefined =>
    rail[id] || (laneRows[id] ?? 1) > 1
      ? {
          ...(rail[id] ? { marginTop: rail[id] * FLAG_ROW_PX + FLAG_STEM_PX } : {}),
          ...((laneRows[id] ?? 1) > 1 ? { ['--lane-rows' as string]: laneRows[id] } : {}),
        }
      : undefined
  /** a lane's height (and its header's): one row, or as many as its stacked blocks need */
  const rowsHeight = (id: string) => ((laneRows[id] ?? 1) > 1 ? STACKED_HEIGHT : 'h-7 touch:h-10')
  const laneProps = (id: string, keyed = false) => ({
    className: `${LANE} ${centred ? CENTRED_LANE_H : isFolded(id) ? FOLDED_HEIGHT : emptyLanes.has(id) ? EMPTY_HEIGHT : keyed ? KEYED_HEIGHT : rowsHeight(id)}${isFolded(id) || (!centred && emptyLanes.has(id)) ? ' [&>*]:invisible' : ''}${isLocked(id) ? ' opacity-60' : ''}${centred && emptyLanes.has(id) ? ' hidden' : ''}`,
    inert: isFolded(id) || isLocked(id),
    style: railStyle(id),
    'data-lane-id': id,
  })
  const block = (
    item: TimelineItem,
    startS: number,
    endS: number,
    label: string,
    description: string,
    className: string,
    grips: Grip[],
    thumb?: string,
    icon?: IconName,
    extra?: ReactNode,
    minPx = 0,
  ) => {
    const left = xOf(startS) - Math.max(0, minPx - (endS - startS) * pxPerS) / 2
    const width = Math.max(minPx, (endS - startS) * pxPerS)
    // `withLabels` draws a lane twice: the first time only to collect the spans, the second with the flags placed
    const lead = (thumb ? BLOCK_THUMB_PX : 0) + (icon ? BLOCK_ICON_PX : 0)
    const shown = Math.max(width, BLOCK_MIN_PX)
    const span: LabelSpan = {
      id: item,
      startPx: left,
      endPx: left + shown,
      needPx: BLOCK_PAD_PX + lead + label.length * BLOCK_CHAR_PX,
      labelPx: FLAG_PAD_PX + label.length * FLAG_CHAR_PX,
    }
    // a block without a visible name (the « aucune » shots, the cut: transparent text) has nothing to show
    const named = label !== '' && !className.includes('text-transparent')
    if (named) pass.collected?.push(span)
    pass.boxes?.push({ id: item, startPx: left, endPx: left + shown })
    const row = pass.rows?.get(item) ?? 0
    const fits = !named || shown >= span.needPx
    const flag = fits ? undefined : pass.placed?.get(item)
    // the thumbnail or the icon stays in the block when it has the room
    const leadShown = fits || width >= BLOCK_PAD_PX + lead
    return (
      <Fragment key={item}>
        <div
          role="button"
          tabIndex={0}
          aria-pressed={selected === item || group.includes(item)}
          aria-label={t('timeline.blockRange', { description, from: formatFilmTime(startS), to: formatFilmTime(endS) })}
          title={label}
          data-item={item}
          data-testid="timeline-block"
          data-lifted={item === liftedItem ? '' : undefined}
          className={`${BLOCK} ${className}${centred ? ' text-[12px]! aria-pressed:touch-none' : ''}`}
          style={{
            left,
            width,
            // a stacked lane: its share of the lane's height (`inset-y-0.5` otherwise)
            ...(pass.rowCount > 1
              ? { top: `calc(${row} * 100% / ${pass.rowCount} + 2px)`, bottom: 'auto', height: `calc(100% / ${pass.rowCount} - 4px)` }
              : {}),
            ...(item === liftedItem && stageDrag ? { transform: `translateX(${stageDrag.dx}px)` } : {}),
          }}
          onPointerDown={(e) => {
            if (centred && selected !== item) return startTap(e, item)
            if (grips.includes('move')) return startEdit(e, item, 'move')
            // a shot: select it and scrub
            e.stopPropagation()
            setSelected(item)
            onContentPointerDown(e)
          }}
          onFocus={() => (blockIds.includes(item) ? focusKey(item) : setSelected(item))}
          onKeyDown={(e) => onBlockKeyDown(e, item)}
        >
          {grips.includes('start') && <span className={`${GRIP} left-0`} onPointerDown={(e) => startGrip(e, item, 'start', grips)} />}
          {extra}
          {thumb && leadShown && (
            <img className="pointer-events-none h-[18px] max-w-8 flex-none rounded-[2px] object-cover" src={thumb} alt="" draggable={false} />
          )}
          {icon && leadShown && (
            <span className="pointer-events-none relative inline-flex flex-none">
              <Icon name={icon} size={12} />
            </span>
          )}
          {fits && <span className={BLOCK_LABEL}>{label}</span>}
          {grips.includes('end') && <span className={`${GRIP} right-0`} onPointerDown={(e) => startGrip(e, item, 'end', grips)} />}
        </div>
        {flag && (
          <span
            aria-hidden="true"
            className={STEM}
            style={{
              left: Math.max(left, flag.leftPx),
              top: -(flag.row * FLAG_ROW_PX + FLAG_STEM_PX),
              // stacked: the stem goes on down to its block's row (`--row-h`)
              height:
                pass.rowCount > 1 ? `calc(${flag.row * FLAG_ROW_PX + FLAG_STEM_PX}px + ${row} * var(--row-h) + 2px)` : flag.row * FLAG_ROW_PX + FLAG_STEM_PX,
            }}
          />
        )}
        {flag && (
          <span
            aria-hidden="true"
            data-testid="timeline-block-label"
            className={FLAG}
            style={{ left: flag.leftPx, bottom: `calc(100% + ${flag.row * FLAG_ROW_PX + FLAG_STEM_PX}px)` }}
          >
            {label}
          </span>
        )}
      </Fragment>
    )
  }
  /**
   * Draws the blocks of lane `id` (`build` calls `block` for each) twice: first to measure them, then with the flags placed by
   * `placeFlags` (none on the phone's centred timeline, whose lanes keep one height, nor on a folded lane). Returns what `build`
   * made and the stretches of the lane its blocks take; the rows of flags of the lane go to `rail`.
   */
  const pass: {
    collected?: LabelSpan[]
    placed?: Map<string, FlagPlace>
    boxes?: { id: string; startPx: number; endPx: number }[]
    rows?: Map<string, number>
    rowCount: number
  } = { rowCount: 1 }
  /** rows of blocks of the stacked lanes (`withLabels` with `stack`) */
  const laneRows: Record<string, number> = {}
  /** rows of flags over each lane, counted by `withLabels` */
  const rail: Record<string, number> = {}
  const withLabels = <T,>(id: string, build: () => T, stack = false): { out: T; taken: [number, number][] } => {
    const spans: LabelSpan[] = []
    const boxes: { id: string; startPx: number; endPx: number }[] = []
    pass.collected = spans
    pass.boxes = stack && !centred ? boxes : undefined
    pass.placed = undefined
    build()
    pass.collected = undefined
    pass.boxes = undefined
    // blocks at the same moment go on rows of their own, the lane taller (not on the phone's centred timeline: one height)
    const stacked = stackRows(boxes)
    laneRows[id] = stacked.count
    pass.rows = stacked.rows
    pass.rowCount = stacked.count
    const placed =
      centred || isFolded(id)
        ? new Map<string, FlagPlace>()
        : stacked.count > 1
          ? placeStackedFlags(spans, stacked.rows, stacked.count, 0, contentWidth)
          : placeFlags(spans, 0, contentWidth)
    rail[id] = Math.max(0, ...[...placed.values()].map((f) => f.row + 1))
    pass.placed = placed
    const out = build()
    pass.placed = undefined
    pass.rows = undefined
    pass.rowCount = 1
    return { out, taken: spans.map((s) => [s.startPx, s.endPx]) }
  }
  const opening = shownFilm.opening
  const closing = shownFilm.closing
  const flightStart = shownClock.openingS
  const flightEnd = flightStart + shownClock.flightS
  const ticks = rulerTicks(total, pxPerS)
  /** the lanes: always « Plans » and « Vitesse », a lane per keyed parameter, « Marqueur » with marker keys, the rest */
  const lanes: { id: string; name: string; keys?: KeyTarget }[] = [
    ...(sequence ? [{ id: 'stages', name: t('timeline.lane.stages') }] : []),
    { id: 'shots', name: t('timeline.lane.shots'), keys: { kind: 'camera' } as KeyTarget },
    ...(shownClock.nights.length > 0 ? [{ id: 'nights', name: t('timeline.lane.nights') }] : []),
    { id: 'param:speed', name: PARAM_LANE_LABELS.speed, keys: { kind: 'param', param: 'speed' } as KeyTarget },
    ...paramLanes(shownClock).map((param) => ({ id: `param:${param}`, name: PARAM_LANE_LABELS[param] })),
    ...(shownClock.markerKeys.length > 0 ? [{ id: 'marker', name: t('timeline.lane.marker') }] : []),
    { id: 'texts', name: t('timeline.lane.texts') },
    { id: 'media', name: t('timeline.lane.media') },
    { id: 'music', name: t('timeline.lane.music') },
  ]
  /** « Étapes »: a block per stage, between them the junction (a cut, a fade held for its hold, a night) */
  const stageBlocks = () =>
    (sequence?.stages ?? []).flatMap((stage, k) => {
      const before = shownClock.junctions[k - 1]
      const after = shownClock.junctions[k]
      const color = tracks.find((t) => t.id === stage.track.id)?.color ?? stage.track.color
      const name = t('timeline.stage.name', { n: k + 1, track: stage.track.name, distance: formatDistance(stage.endM - stage.startM) })
      const blocks = [
        block(
          stageItemId(stage.track.id),
          before ? before.endS : flightStart,
          // « Revoir l'étape finie » belongs to the transition's block, which starts with it
          after ? (after.recap?.startS ?? after.startS) : flightEnd,
          name,
          t('timeline.stage.description', { n: k + 1, track: stage.track.name }),
          BLOCK_KINDS.stage,
          // a « Bilan »: the stages are the outings in date order, with the same time each: nothing to move or stretch
          sequence?.bilan ? [] : ['move', 'end'],
          undefined,
          undefined,
          <span className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px]" style={{ background: color }} />,
        ),
      ]
      if (after) {
        const fade = after.kind === 'fondu-noir' || after.kind === 'fondu-blanc'
        const passage = fade ? `${JUNCTION_KIND_LABELS[after.kind]} · ${formatNumber(after.holdS, 1)} s` : JUNCTION_KIND_LABELS[after.kind]
        // what the clock plays here: the passage (or the night), with the high view of the stage before it
        const label = !sequence?.bilan && junctionOf(shownFilm, after.afterTrackId).recap ? t('timeline.junction.withRecap', { label: passage }) : passage
        const own = sequence?.bilan || hasOwnTransition(shownFilm, after.afterTrackId) ? '' : t('timeline.junction.byDefault')
        blocks.push(
          block(
            after.id,
            after.recap?.startS ?? after.startS,
            after.endS,
            label,
            t('timeline.junction.description', { n: k + 1, label, own }),
            JUNCTION_KINDS_LOOK[after.kind] ?? JUNCTION_KINDS_LOOK['fondu-noir'],
            sequence?.bilan ? [] : fade ? ['move', 'end'] : ['move'],
            undefined,
            undefined,
            undefined,
            JUNCTION_MIN_PX,
          ),
        )
      }
      return blocks
    })
  /** the nights of a multi-day track (no grip: the track places them, « Jours et nuits » sets how long) */
  const nightBlocks = () =>
    shownClock.nights.map((n, k) => {
      const label = t('timeline.night.label', { n: k + 1 })
      return block(nightItemId(n), n.startS, n.endS, label, t('timeline.night.description', { label }), BLOCK_KINDS.night, [], undefined, 'moon')
    })
  /** the stops of the film, on the flight bar of « Plans » */
  const holdBlocks = () => [
    ...shownClock.stops.map((s) => {
      const label = s.label || t('film.snap.hold')
      return block(
        s.id,
        s.startS,
        s.endS,
        label,
        t('timeline.hold.description', { camera: STOP_CAMERA_LABELS[s.camera].toLowerCase(), label, auto: shownFilm.autoStops ? t('timeline.hold.auto') : '' }),
        shownFilm.autoStops ? BLOCK_KINDS.stopAuto : BLOCK_KINDS.stop,
        ['move', 'end'],
      )
    }),
  ]
  /** « Plans »: the opening and closing shots around the flight bar, the stops over it (their names are placed together) */
  const cameraLane = withLabels('shots', () => ({
    open: block(
      'opening',
      0,
      flightStart,
      opening.style === 'aucune' ? '' : t('timeline.shot.opening'),
      opening.style === 'aucune' ? t('timeline.shot.openingNone') : t('timeline.shot.opening'),
      opening.style === 'aucune' ? BLOCK_KINDS.shotNone : BLOCK_KINDS.shot,
      opening.style === 'aucune' ? [] : ['end'],
    ),
    holds: holdBlocks(),
    close: block(
      'closing',
      flightEnd,
      total,
      closing.style === 'aucune' ? '' : t('timeline.shot.closing'),
      closing.style === 'aucune' ? t('timeline.shot.closingNone') : t('timeline.shot.closing'),
      closing.style === 'aucune' ? BLOCK_KINDS.shotNone : BLOCK_KINDS.shot,
      closing.style === 'aucune' ? [] : ['start'],
    ),
  }))
  /** « Nuits »: under « Plans », so that they do not cover its flight bar */
  const nightsLane = shownClock.nights.length > 0 ? withLabels('nights', nightBlocks).out : null
  const flightText = t('timeline.flight.label', { distance: formatDistance(lengthM) })
  const flightFrom = xOf(flightStart) + BLOCK_PAD_PX / 2
  const flightLabel = !cameraLane.taken.some(([from, to]) => from < flightFrom + flightText.length * BLOCK_CHAR_PX && to > flightFrom - BLOCK_PAD_PX / 2)
  /** a parameter key (◆, ■ when held) on its lane: click goes to it, drag moves it, Delete removes it */
  const paramKeyDot = (k: FilmParamKey & { timeS: number }) => {
    const spec = PARAM_SPECS[k.param]
    const type = easeSuffix(k.ease)
    const what = `${spec.label} ${spec.format(k.value)}`
    return (
      <div
        key={k.id}
        role="button"
        tabIndex={0}
        aria-pressed={isPicked(k.id)}
        data-item={k.id}
        aria-label={t('timeline.key.settingAria', { what, distance: formatDistance(k.atM), time: formatFilmTime(k.timeS) }) + type}
        title={t('timeline.key.hint', { what: what + type })}
        data-testid="timeline-key"
        className={`${k.ease === 'fixe' ? KEY_SQUARE : KEY_DIAMOND}${centred ? ' aria-pressed:touch-none' : ''}`}
        style={{ left: xOf(k.timeS) }}
        onPointerDown={(e) => startEdit(e, k.id, 'move')}
        onFocus={() => focusKey(k.id)}
        onKeyDown={(e) => onBlockKeyDown(e, k.id)}
      />
    )
  }
  const mediaLabel = (m: FilmMedia) => m.caption?.trim() || pictures[m.src]?.name || (m.kind === 'video' ? t('film.snap.video') : t('film.snap.photo'))

  // the blocks of each lane, drawn before the lanes themselves: a lane and its header need its rows of flags (`rail`)
  const stagesLane = sequence ? withLabels('stages', stageBlocks).out : null
  const speedLane = withLabels('param:speed', () =>
    shownClock.speeds.map((s) => {
      const label = formatSpeedFactor(s.factor)
      const speedKey = s.factor > 1 ? 'timeline.speed.fast' : s.factor < 1 ? 'timeline.speed.slow' : 'timeline.speed.normal'
      return block(
        s.id,
        s.startS,
        s.endS,
        label,
        t(speedKey, { label, from: formatDistance(s.fromM), to: formatDistance(s.toM) }),
        s.factor < 1 ? BLOCK_KINDS.slow : BLOCK_KINDS.speed,
        ['start', 'move', 'end'],
      )
    }),
  ).out
  const textsLane = withLabels(
    'texts',
    () => (
      <>
        {/* the opening title and the closing card (overlay settings): placed freely, edges and body */}
        {shownCards(shownOverlay).map((card) => {
          const { startS, endS } = cardWindow(shownOverlay, card, shownClock)
          const label = cardLabel(card, shownClock)
          // the profile ending follows the closing shot: no edge to drag
          const fixed = card === END_CARD_ID && shownClock.profileEnding
          return block(card, startS, endS, label, label, BLOCK_KINDS.card, fixed ? [] : ['start', 'move', 'end'], undefined, 'type')
        })}
        {/* the card of each stage « À la suite »: only its end edge moves (its duration) */}
        {stageCardsOf(shownClock, shownFilm, shownOverlay).map((c) =>
          block(c.id, c.startS, c.endS, c.label, t('timeline.card.description', { label: c.label }), BLOCK_KINDS.card, ['move', 'end'], undefined, 'type'),
        )}
        {/* the card of each day of a multi-day track: only its end edge moves (the duration all of them share) */}
        {dayCardsOf(shownClock, shownFilm).map((c) =>
          block(c.id, c.startS, c.endS, c.label, t('timeline.card.description', { label: c.label }), BLOCK_KINDS.card, ['end'], undefined, 'type'),
        )}
        {shownFilm.texts.map((item) =>
          block(
            item.id,
            item.startS,
            item.startS + item.durationS,
            item.text || t('film.snap.text'),
            t('timeline.text.description', { text: item.text }),
            BLOCK_KINDS.text,
            ['start', 'move', 'end'],
          ),
        )}
      </>
    ),
    true,
  ).out
  const mediaLane = withLabels(
    'media',
    () =>
      shownFilm.media.map((m) =>
        block(
          m.id,
          m.startS,
          m.startS + m.durationS,
          mediaLabel(m),
          t(
            m.kind === 'video'
              ? m.layout === 'carte'
                ? 'timeline.media.videoCard'
                : 'timeline.media.videoFull'
              : m.layout === 'carte'
                ? 'timeline.media.photoCard'
                : 'timeline.media.photoFull',
            {
              label: mediaLabel(m),
            },
          ),
          BLOCK_KINDS.media,
          ['start', 'move', 'end'],
          pictures[m.src]?.thumb,
          m.kind === 'video' ? 'video' : undefined,
          m.kind === 'video' && !exporting ? (
            <Filmstrip
              key="filmstrip"
              asset={pictures[m.src]}
              inS={m.inS ?? 0}
              outS={m.outS ?? pictures[m.src]?.durationS ?? 0}
              count={filmstripCount(m.durationS * pxPerS)}
            />
          ) : undefined,
        ),
      ),
    true,
  ).out
  const musicLane = withLabels('music', () =>
    shownFilm.audio.map((a) => {
      const sound = pictures[a.src]
      const lengthS = musicLengthS(a, sound?.durationS)
      const label = sound?.name ?? t('film.snap.music')
      const wave = sound?.peaks && sound.durationS ? waveformPath(sound.peaks, sound.durationS, a.inS, lengthS) : ''
      return block(
        a.id,
        a.startS,
        a.startS + a.durationS,
        label,
        t('timeline.music.description', { label, volume: Math.round(a.volume * 100) }),
        BLOCK_KINDS.music,
        ['start', 'move', 'end'],
        undefined,
        'music',
        wave && (
          <svg className="pointer-events-none absolute inset-0 size-full" viewBox={`0 0 ${a.durationS} 1`} preserveAspectRatio="none" aria-hidden="true">
            <path className="fill-glacier opacity-55" d={wave} />
            {sound?.beats && (
              <path
                className="fill-none stroke-glacier stroke-1 opacity-55 [vector-effect:non-scaling-stroke]"
                d={beatTicksPath(sound.beats, a.inS, lengthS)}
              />
            )}
          </svg>
        ),
      )
    }),
  ).out

  return {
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
  }
}
