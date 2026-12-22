/**
 * What the ruler shows under its slider role: the band of the work area and its two ends, the ticks with their times,
 * the notable places of the track at their film time. Apart from Timeline.tsx: a block of the lanes that draws what it
 * is given and has two presses of its own (an end of the work area, a place).
 */
import { formatFilmTime, tickLabelFlips } from '../../film/timeline'
import { clampWorkArea } from '../../film/workArea'
import { formatDistance } from '../format'
import { useT } from '../../i18n'
import type { RefObject } from 'react'
import { TICK, PLACE_CHAR_PX } from './constants'
import type { Gesture, RulerPlace } from './shared'

/** `gestureRef`, `contentRef`: a press on an end of the work area starts the timeline's `range` gesture, captured by the lanes. */
export function RulerMarks({
  workSpan,
  ticks,
  places,
  total,
  pxPerS,
  contentWidth,
  centred,
  xOf,
  seek,
  contentRef,
  gestureRef,
}: {
  workSpan: ReturnType<typeof clampWorkArea>
  ticks: readonly number[]
  places: readonly RulerPlace[]
  total: number
  pxPerS: number
  contentWidth: number
  centred: boolean
  xOf(timeS: number): number
  seek(timeS: number): void
  contentRef: RefObject<HTMLDivElement | null>
  gestureRef: RefObject<Gesture | null>
}) {
  const t = useT()
  return (
    <>
      {workSpan && (
        <>
          {/* the work area: a band over the ruler, an end of it dragged to move that point */}
          <span
            className="pointer-events-none absolute inset-y-0 bg-brand/25"
            style={{ left: xOf(workSpan.inS), width: (workSpan.outS - workSpan.inS) * pxPerS }}
          />
          {(['in', 'out'] as const).map((end) => (
            <span
              key={end}
              data-testid={`work-area-${end}`}
              title={end === 'in' ? t('timeline.workArea.in') : t('timeline.workArea.out')}
              className="absolute inset-y-0 z-1 w-1.5 cursor-ew-resize touch-none bg-brand before:absolute before:-inset-x-2 before:inset-y-0 touch:before:-inset-x-4 before:content-['']"
              style={{ left: xOf(end === 'in' ? workSpan.inS : workSpan.outS) - (end === 'in' ? 0 : 6) }}
              onPointerDown={(e) => {
                e.stopPropagation()
                contentRef.current?.setPointerCapture(e.pointerId)
                gestureRef.current = { kind: 'range', end }
              }}
            />
          ))}
        </>
      )}
      {ticks.map((t) => (
        <span
          key={t}
          className={`${TICK} ${tickLabelFlips(xOf(t), contentWidth) ? '-translate-x-full pr-[3px] after:right-0' : 'pl-[3px] after:left-0'} ${centred ? 'text-[12px]! leading-6' : 'leading-5 touch:leading-7'}`}
          style={{ left: xOf(t) }}
        >
          {formatFilmTime(t)}
        </span>
      ))}
      {/* the passes, summits and records of the track at their film time: a click goes there; the name shows when it fits before the next one */}
      {places.map((p, i) => {
        const roomPx = (places[i + 1] ? places[i + 1].timeS - p.timeS : total - p.timeS) * pxPerS
        return (
          <span
            key={`${p.atM}-${p.label}`}
            data-testid="timeline-place"
            title={t('timeline.place.title', { label: p.label, distance: formatDistance(p.atM) })}
            className="absolute bottom-0 z-1 flex h-4 cursor-pointer items-end gap-0.5 overflow-hidden pr-1 text-caption leading-none whitespace-nowrap text-accent-light"
            style={{ left: xOf(p.timeS) - 3 }}
            onPointerDown={(e) => {
              if (e.button !== 0) return
              e.stopPropagation()
              seek(p.timeS)
            }}
          >
            <span className="size-0 flex-none border-x-[3px] border-t-[5px] border-x-transparent border-t-accent-light" aria-hidden="true" />
            {roomPx > p.label.length * PLACE_CHAR_PX + 12 && <span className="rounded-[2px] bg-chrome px-0.5">{p.label}</span>}
          </span>
        )
      })}
    </>
  )
}
