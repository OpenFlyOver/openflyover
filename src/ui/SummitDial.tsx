/**
 * « Tour d'horizon » of a 'sommet' stop: a compass, north up like a map, whose coloured sector is the part of the horizon
 * the camera looks at. The camera turns clockwise from the start (hollow handle) to the end (full handle, with an arrow).
 * Dragging a handle moves that end, dragging the sector turns it whole, a double click brings the full turn back.
 *
 * The dots around the compass are the main summits in sight from this stop: the scene finds them with the rule of the 3D
 * labels once the relief there is loaded (`inSight` in osm/skyline.ts), no dot before. The angles are worked out in
 * film/timeline.ts (`moveSweep`).
 *
 * Drawn in units of one CSS pixel, from the centre of the compass: x to the east, y to the south.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { SUMMIT_TURN_RANGE } from '../film/model'
import type { FilmStop } from '../film/model'
import { bearingOf, moveSweep, sweepOf } from '../film/timeline'
import type { SummitSweep } from '../film/timeline'
import { captureKey } from '../flyover/cameraKeys'
import { keyReferenceAt } from '../flyover/filmCamera'
import { samplePath } from '../flyover/path'
import type { TrackPath } from '../flyover/path'
import { createLocalFrame } from '../geo/ellipsoid'
import { useT } from '../i18n'
import { useSkylineStore } from '../osm/skyline'
import type { Summit } from '../osm/skyline'
import { getSettingsHistory } from '../project/history'
import { formatDegrees } from './format'
import { Button } from './primitives'

/** Half the side of the drawing, radius of the compass and of the ring of the summits (px). */
const HALF = 96
const RIM = 76
const DOTS = 91
/** Half of the 44 px a finger needs on a handle, and how near a dot the pointer names it (px). */
const REACH = 22
const DOT_REACH = 14
/** The pointer has no bearing this close to the centre (px). */
const DEAD_CENTRE = 10
/** Half the angle kept between the two handles when they meet, at a full turn (degrees). */
const APART = 7
/** Summits drawn, the most important ones, and the angle between two dots that touch (degrees): the film has room for one name there. */
const MAX_DOTS = 12
const DOTS_APART = 3
/** Angle « Vue actuelle » gives to a full turn, which has no direction to centre (degrees). */
const VIEW_TURN = 180

type Part = 'start' | 'end' | 'whole'
const DEG = Math.PI / 180
const at = (bearing: number, radius: number) => ({ x: radius * Math.sin(bearing * DEG), y: -radius * Math.cos(bearing * DEG) })
const bearingTo = (x: number, y: number) => Math.atan2(x, -y) / DEG
const near = (p: { x: number; y: number }, bearing: number, radius: number) => Math.hypot(p.x - at(bearing, radius).x, p.y - at(bearing, radius).y)
/** Index of the wind of `bearing` among the eight of `hold.turnFrom` and `hold.turnTo`. */
const windOf = (bearing: number) => Math.round(bearing / 45) % 8

/** Bearings of the two handles: those of the sweep, kept apart when they meet. */
function handlesOf({ fromDeg, turnDeg }: SummitSweep) {
  const apart = Math.max(0, APART - (360 - turnDeg) / 2)
  return { start: fromDeg + apart, end: fromDeg + turnDeg - apart }
}

/** What a press at `p` takes: the nearest handle in reach, else the sector under it. */
function partAt(p: { x: number; y: number }, sweep: SummitSweep): Part | null {
  const { start, end } = handlesOf(sweep)
  const [toStart, toEnd] = [near(p, start, RIM), near(p, end, RIM)]
  if (Math.min(toStart, toEnd) <= REACH) return toStart < toEnd ? 'start' : 'end'
  const inside = Math.hypot(p.x, p.y) <= RIM && bearingOf(bearingTo(p.x, p.y) - sweep.fromDeg) <= sweep.turnDeg
  return inside ? 'whole' : null
}

function arcPath({ fromDeg, turnDeg }: SummitSweep): string {
  const [a, m, b] = [0, turnDeg / 2, turnDeg].map((turn) => at(fromDeg + turn, RIM))
  return `M${a.x} ${a.y}A${RIM} ${RIM} 0 0 1 ${m.x} ${m.y}A${RIM} ${RIM} 0 0 1 ${b.x} ${b.y}`
}

const NONE: readonly Summit[] = []

export function SummitDial({ stop, path, onChange }: { stop: FilmStop; path: TrackPath; onChange(patch: Partial<SummitSweep>): void }) {
  const t = useT()
  const id = useId()
  const summits = useSkylineStore((s) => s.inSight[stop.id]) ?? NONE
  const [dragged, setDragged] = useState(false)
  const [named, setNamed] = useState<string | null>(null)
  // the drag under way: what it took, the sweep it began with, the bearing of the pointer, how far it went round
  const drag = useRef<{ part: Part; from: SummitSweep; bearing: number; turned: number; endStep(): void } | null>(null)

  const { travelDeg, dots } = useMemo(() => {
    const here = samplePath(path, stop.atM)
    const frame = createLocalFrame(here.lon, here.lat)
    const travel = keyReferenceAt(path, stop.atM, frame)
    const shown: { id: string; name: string; bearing: number }[] = []
    for (const { id, name, lon, lat } of summits) {
      const { x, z } = frame.toLocal(lon, lat, 0)
      const bearing = bearingTo(x, z)
      if (!shown.some((dot) => Math.abs(bearingOf(bearing - dot.bearing + 180) - 180) < DOTS_APART)) shown.push({ id, name, bearing })
    }
    return { travelDeg: bearingTo(travel.x, travel.z), dots: shown.slice(0, MAX_DOTS) }
  }, [path, stop.atM, summits])
  const sweep = sweepOf(stop, travelDeg)
  const full = sweep.turnDeg === SUMMIT_TURN_RANGE.max
  const handles = handlesOf(sweep)
  const sees = (bearing: number) => bearingOf(bearing - sweep.fromDeg) <= sweep.turnDeg

  const endDrag = () => {
    drag.current?.endStep()
    drag.current = null
    setDragged(false)
  }
  // the panel may close during a drag: the undo step ends with it
  useEffect(() => () => drag.current?.endStep(), [])

  const pointer = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - box.left - box.width / 2, y: e.clientY - box.top - box.height / 2 }
  }
  const nameAt = (p: { x: number; y: number }) => {
    const [nearest] = dots.map((dot) => ({ dot, away: near(p, dot.bearing, DOTS) })).sort((a, b) => a.away - b.away)
    setNamed(nearest && nearest.away <= DOT_REACH ? nearest.dot.name : null)
  }
  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 || !e.isPrimary) return
    const p = pointer(e)
    nameAt(p)
    const part = partAt(p, sweep)
    if (!part) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    drag.current?.endStep()
    drag.current = { part, from: sweep, bearing: bearingTo(p.x, p.y), turned: 0, endStep: getSettingsHistory().beginGesture() }
  }
  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const p = pointer(e)
    const d = drag.current
    if (!d) return nameAt(p)
    // over the centre the slightest move is half a turn
    if (Math.hypot(p.x, p.y) < DEAD_CENTRE) return
    const bearing = bearingTo(p.x, p.y)
    // the short way from the last place, so the pointer may go round more than once
    d.turned += bearingOf(bearing - d.bearing + 180) - 180
    d.bearing = bearing
    const next = moveSweep(d.from, d.part, d.turned)
    if (!dragged && Math.abs(d.turned) < 1) return
    setDragged(true)
    setNamed(null)
    if (next.fromDeg !== sweep.fromDeg || next.turnDeg !== sweep.turnDeg) onChange(next)
  }
  const onKeyDown = (e: KeyboardEvent, part: Part) => {
    const way = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0
    if (way === 0) return
    e.preventDefault()
    e.stopPropagation()
    onChange(moveSweep(sweep, part, way * (e.shiftKey ? 1 : 5)))
  }

  const fullTurn = () => onChange({ fromDeg: undefined, turnDeg: undefined })
  const centreOnView = () => {
    const view = captureKey()
    if (!view) return
    const turnDeg = full ? VIEW_TURN : sweep.turnDeg
    onChange({ fromDeg: bearingOf(Math.round(view.bearingDeg - turnDeg / 2)), turnDeg })
  }

  const from = t('inspector.hold.turnFrom').split(', ')
  const to = t('inspector.hold.turnTo').split(', ')
  const [first, last] = [windOf(sweep.fromDeg), windOf(bearingOf(sweep.fromDeg + sweep.turnDeg))]
  const where = full ? '' : first === last ? ` · ${to[last]}` : ` · ${from[first]} ${to[last]}`

  const handle = (part: 'start' | 'end') => {
    const bearing = bearingOf(part === 'start' ? sweep.fromDeg : sweep.fromDeg + sweep.turnDeg)
    const { x, y } = at(handles[part], RIM)
    return (
      <g
        transform={`translate(${x} ${y}) rotate(${handles[part]})`}
        className="group cursor-grab outline-none"
        tabIndex={0}
        role="slider"
        aria-label={t(part === 'start' ? 'inspector.hold.turnStart' : 'inspector.hold.turnEnd')}
        aria-valuemin={0}
        aria-valuemax={359}
        aria-valuenow={Math.round(bearing) % 360}
        aria-valuetext={`${formatDegrees(bearing)} · ${to[windOf(bearing)]}`}
        onKeyDown={(e) => onKeyDown(e, part)}
      >
        <circle r={REACH} fill="transparent" />
        <circle r={13} strokeWidth={2} className="fill-none stroke-brand opacity-0 group-focus-visible:opacity-100" />
        <circle r={9} strokeWidth={3} className={part === 'start' ? 'fill-surface-panel stroke-brand' : 'fill-brand stroke-brand'} />
        {part === 'end' && (
          <path d="M-2.5 -4.5 2.5 0 -2.5 4.5" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" className="fill-none stroke-surface-panel" />
        )}
      </g>
    )
  }

  return (
    <div className="flex flex-col gap-2" role="group" aria-labelledby={`${id}-label`}>
      <span id={`${id}-label`} className="type-label">
        {t('inspector.hold.turn')}
      </span>
      <div className="relative mx-auto">
        <svg
          width={2 * HALF}
          height={2 * HALF}
          viewBox={`${-HALF} ${-HALF} ${2 * HALF} ${2 * HALF}`}
          className={`block touch-none select-none ${dragged ? 'cursor-grabbing' : ''}`}
          data-testid="summit-dial"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          // a finger leaves as it is lifted: the name it asked for stays
          onPointerLeave={(e) => e.pointerType === 'mouse' && setNamed(null)}
          onDoubleClick={fullTurn}
        >
          <circle r={RIM} className="fill-surface-control stroke-edge-strong" />
          <g className="cursor-grab fill-brand/20">{full ? <circle r={RIM} /> : <path d={`${arcPath(sweep)}L0 0Z`} />}</g>
          <path d={arcPath(sweep)} strokeWidth={5} className="fill-none stroke-brand" />
          {[90, 180, 270].map((bearing) => (
            <line key={bearing} y1={-RIM + 6} y2={-RIM + 12} transform={`rotate(${bearing})`} className="stroke-text-2" />
          ))}
          <text y={-RIM + 21} textAnchor="middle" className="pointer-events-none fill-text-1 text-hint font-semibold">
            N
          </text>
          {dots.map((dot) => {
            const { x, y } = at(dot.bearing, DOTS)
            return <circle key={dot.id} cx={x} cy={y} r={dot.name === named ? 4 : 2.5} className={sees(dot.bearing) ? 'fill-brand' : 'fill-edge-strong'} />
          })}
          {handle('start')}
          {handle('end')}
        </svg>
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-12 flex items-center justify-center text-center text-text-1 ${named ? 'type-hint' : 'text-title font-semibold tabular-nums'}`}
        >
          {named ?? (dragged ? formatDegrees(sweep.turnDeg) : '')}
        </span>
      </div>
      <p className="type-hint text-center tabular-nums">{`${formatDegrees(sweep.turnDeg)}${where}`}</p>
      <div className="grid grid-cols-2 gap-2">
        <Button size="sm" onClick={fullTurn}>
          {t('inspector.hold.turnFull')}
        </Button>
        <Button size="sm" onClick={centreOnView}>
          {t('inspector.hold.turnView')}
        </Button>
      </div>
    </div>
  )
}
