/**
 * The column of lane names at the left of the lanes: each name, its « + », the keys group of the camera and speed lanes,
 * the buttons that fold and lock the lane. Apart from Timeline.tsx: it draws the lanes the timeline lists, at the heights
 * the timeline gives (the same as the lanes beside it).
 */
import type { CSSProperties, RefObject } from 'react'
import type { FilmClock } from '../../film/clock'
import { useT } from '../../i18n'
import { Icon } from '../icons'
import { KeyGroup } from '../KeyControls'
import type { KeyTarget } from '../KeyControls'
import { Button, Menu, Tip } from '../primitives'
import type { MenuItem } from '../primitives'
import { HEAD, KEYED_HEIGHT, FOLDED_HEIGHT, EMPTY_HEIGHT, LANE_TOOL, LANE_ADD } from './constants'

/** The « + » of a lane's head: adds that kind of item at the playhead, or opens `items` where there is a choice. */
export function LaneAdd({
  name,
  tip = name,
  onAdd,
  items,
  disabled,
}: {
  name: string
  tip?: string
  onAdd?(): void
  items?: readonly MenuItem[]
  disabled?: boolean
}) {
  const button = (
    <Tip text={tip} side="top">
      <Button variant="icon" className={LANE_ADD} onClick={onAdd} disabled={disabled} aria-label={name}>
        <Icon name="plus" size={14} />
      </Button>
    </Tip>
  )
  return items ? <Menu label={name} placement="bottom start" items={items} trigger={button} /> : button
}

export function LaneHeads({
  headsRef,
  centred,
  rulerHeight,
  lanes,
  emptyLanes,
  laneAdds,
  laneRows,
  isFolded,
  isLocked,
  rowsHeight,
  railStyle,
  clock,
  frozenS,
  hasTrack,
  toggleLaneState,
}: {
  headsRef: RefObject<HTMLDivElement | null>
  centred: boolean
  rulerHeight: string
  lanes: readonly { id: string; name: string; keys?: KeyTarget }[]
  emptyLanes: ReadonlySet<string>
  laneAdds: Record<string, Parameters<typeof LaneAdd>[0]>
  laneRows: Record<string, number>
  isFolded(id: string): boolean
  isLocked(id: string): boolean
  rowsHeight(id: string): string
  railStyle(id: string): CSSProperties | undefined
  clock: FilmClock
  frozenS: number | undefined
  hasTrack: boolean
  toggleLaneState(kind: 'folded' | 'locked', id: string): void
}) {
  const t = useT()
  return (
    <div
      ref={headsRef}
      className={`w-32 flex-none overflow-hidden border-r border-white/10 touch:w-36 ${centred ? 'hidden' : ''}`}
      data-testid="timeline-heads"
    >
      <div className={`${HEAD} ${rulerHeight} items-center`} data-testid="timeline-head" />
      {/* the lanes carry the same names; the camera and speed keys have their ◀ ◇ ▶ under theirs */}
      {lanes.map((lane) => {
        const folded = isFolded(lane.id)
        const locked = isLocked(lane.id)
        const empty = emptyLanes.has(lane.id) && !folded
        const thin = folded || empty
        const add = laneAdds[lane.id]
        return (
          <div
            key={lane.id}
            className={`${HEAD} group relative border-b border-white/10 odd:bg-white/3 ${folded ? `${FOLDED_HEIGHT} items-center` : empty ? `${EMPTY_HEIGHT} items-center` : lane.keys ? `${KEYED_HEIGHT} flex-col items-start justify-center gap-px` : `${rowsHeight(lane.id)} ${(laneRows[lane.id] ?? 1) > 1 ? 'items-start pt-1.5' : 'items-center'}`}`}
            data-testid="timeline-head"
            style={railStyle(lane.id)}
          >
            <span className={`flex max-w-full min-w-0 items-center gap-1${empty ? '' : ' pr-11'}`}>
              <span className={`truncate ${thin ? 'text-[10px] leading-none' : ''}`} title={lane.name}>
                {lane.name}
              </span>
              {add && <LaneAdd {...add} />}
              {lane.keys && empty && <KeyGroup target={lane.keys} clock={clock} timeS={frozenS} disabled={!hasTrack} look="thin" />}
            </span>
            {lane.keys && !thin && (
              <span className="lane-keys">
                <KeyGroup target={lane.keys} clock={clock} timeS={frozenS} disabled={!hasTrack} />
              </span>
            )}
            {!empty && (
              <span
                className={`absolute right-1 ${lane.keys && !folded ? 'top-1' : 'top-1/2 -translate-y-1/2'} flex gap-0.5 ${folded || locked ? '' : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 touch:opacity-100'}`}
              >
                <Tip text={t(folded ? 'timeline.lane.unfold' : 'timeline.lane.fold', { name: lane.name })} side="top">
                  <button
                    type="button"
                    className={LANE_TOOL}
                    aria-pressed={folded}
                    aria-label={t(folded ? 'timeline.lane.unfold' : 'timeline.lane.fold', { name: lane.name })}
                    onClick={() => toggleLaneState('folded', lane.id)}
                  >
                    <Icon name={folded ? 'chevron-right' : 'chevron-down'} size={14} />
                  </button>
                </Tip>
                {!folded && (
                  <Tip text={t(locked ? 'timeline.lane.unlock' : 'timeline.lane.lock', { name: lane.name })} side="top">
                    <button
                      type="button"
                      className={LANE_TOOL}
                      aria-pressed={locked}
                      aria-label={t(locked ? 'timeline.lane.unlock' : 'timeline.lane.lock', { name: lane.name })}
                      onClick={() => toggleLaneState('locked', lane.id)}
                    >
                      <Icon name={locked ? 'lock' : 'lock-open'} size={14} />
                    </button>
                  </Tip>
                )}
              </span>
            )}
          </div>
        )
      })}
    </div>
  )
}
