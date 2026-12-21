import { Slider as HeroSlider } from '@heroui/react/slider'
import { useLayoutEffect, useRef } from 'react'
import type { PointerEvent, ReactNode, SyntheticEvent } from 'react'

export interface SliderProps {
  value: number
  /** Called with the new value on every move of the thumb, by pointer or keys (the screens decide what one undo step is). */
  onChange(value: number): void
  min: number
  max: number
  step: number
  /** The value written out next to the track (an `<output>`); without it there is none. */
  format?(value: number): string
  /** The value read by screen readers, when it differs from the written one (defaults to `format`). */
  spoken?(value: number): string
  /** Room for a value with a unit (`format` only). */
  wide?: boolean
  disabled?: boolean
  /** Layout of the screen around it (width, margin) and the accent colour of the track through `--slider-accent`. */
  className?: string
  /** The name of the slider (the screen's visible label, as text: the library names the thumb through the group, which a label element would not reach). */
  'aria-label'?: string
  'aria-describedby'?: string
  /** Under the track, lined up with it (a day / night bar, say). */
  below?: ReactNode
  /** A double click (or double tap) on the track puts this value back (the default of the setting); none without it. */
  resetTo?: number
  /**
   * A value of the range drawn as the middle of the track (0 for a signed setting): the fill goes from it to the thumb,
   * on either side, and a small tick marks it. Without it the fill starts at the left end.
   */
  origin?: number
}

/**
 * A finger on the rail (not on the thumb) does not move the value at once, as the library would: it may start a swipe
 * that scrolls the panel, and the native range input does not jump on it either. A tap still puts the thumb there (the
 * mouse event the browser sends after a tap); a drag takes the thumb.
 */
function keepScroll(e: SyntheticEvent) {
  const touch = e.type === 'touchstart' || (e as PointerEvent<Element>).pointerType === 'touch'
  if (touch && !(e.target as Element).closest('.slider__thumb')) e.stopPropagation()
}

/** A finger that moved further than this (px) on the rail was not tapping: the browser itself allows a tap about 15 px. */
const TAP_SLOP_PX = 6

/**
 * A slider with its value written out: the arrows, Page Up / Down, Home and End move the thumb (a range input is inside,
 * so the keyboard and screen readers behave as before); on a touch screen the thumb is dragged and a vertical swipe
 * from the rail still scrolls the panel.
 */
export function Slider({
  value,
  onChange,
  min,
  max,
  step,
  format,
  spoken = format,
  wide = true,
  disabled,
  className,
  below,
  resetTo,
  origin,
  ...rest
}: SliderProps) {
  const input = useRef<HTMLInputElement>(null)
  // the library may report the same value again (a pointer move inside one step): a native range input does not, and an
  // update with no change would cut the undo step of a drag in two
  const last = useRef(value)
  // where the last press on the track began, and whether it moved before its release
  const press = useRef({ x: 0, y: 0, moved: false })
  const percent = (v: number) => Math.min(100, Math.max(0, ((v - min) / (max - min)) * 100))
  const from = percent(origin ?? min)
  const to = percent(value)
  // React Aria words the value as a number of the locale: what a screen reader gets is the screen's own text
  useLayoutEffect(() => {
    last.current = value
    if (spoken) input.current?.setAttribute('aria-valuetext', spoken(value))
  })
  return (
    <HeroSlider
      {...rest}
      className={['slider--field', className].filter(Boolean).join(' ')}
      data-slider=""
      value={value}
      minValue={min}
      maxValue={max}
      step={step}
      isDisabled={disabled}
      onChange={(v) => {
        if (v === last.current) return
        last.current = v as number
        onChange(v as number)
      }}
    >
      <HeroSlider.Track
        style={{ touchAction: 'pan-y' }}
        onPointerDownCapture={(e) => {
          press.current = { x: e.clientX, y: e.clientY, moved: false }
          keepScroll(e)
        }}
        onPointerUpCapture={(e) => {
          press.current.moved = Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > TAP_SLOP_PX
        }}
        onTouchStartCapture={keepScroll}
        // a short drag beside the thumb still ends with the mouse event of a tap: the value would jump on release
        onMouseDownCapture={(e) => {
          if (press.current.moved) e.stopPropagation()
        }}
        onDoubleClick={
          resetTo === undefined || disabled
            ? undefined
            : () => {
                const next = Math.min(max, Math.max(min, resetTo))
                if (next === last.current) return
                last.current = next
                onChange(next)
              }
        }
      >
        {origin === undefined ? (
          <HeroSlider.Fill />
        ) : (
          <>
            {/* the library's fill always starts at the left end: with an origin the fill is drawn here, from the origin to the thumb */}
            <span className="slider__fill slider__fill--origin" style={{ left: `${Math.min(from, to)}%`, width: `${Math.abs(to - from)}%` }} />
            <span className="slider__origin" style={{ left: `${from}%` }} />
          </>
        )}
        <HeroSlider.Thumb inputRef={input} />
      </HeroSlider.Track>
      {format && <HeroSlider.Output className={wide ? 'range-value-wide' : 'range-value'}>{() => format(value)}</HeroSlider.Output>}
      {below && <div className="slider__below">{below}</div>}
    </HeroSlider>
  )
}
