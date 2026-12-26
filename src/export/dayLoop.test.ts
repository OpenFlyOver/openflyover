import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { PLAIN_DAY, solarDay } from '../flyover/sun'
import { LOOP_S, loopLight, loopView } from './dayLoop'
import { buildFrameTimes } from './schedule'

const FPS = 30
const times = buildFrameTimes({ durationS: LOOP_S, fps: FPS, loop: true })

describe('« Boucle »', () => {
  it('stops one frame before its first one', () => {
    expect(times).toHaveLength(LOOP_S * FPS)
    expect(times[0]).toBe(0)
    expect(times.at(-1)).toBeCloseTo(LOOP_S - 1 / FPS)
  })

  it('goes from the last frame to the first by the same step as between any two frames', () => {
    const orbit = { centre: new Vector3(100, 1500, -200), radiusM: 3000, heightM: 1200, aimM: 100 }
    const at = times.map((t) => loopView(orbit, t / LOOP_S).position)
    const step = at[0].distanceTo(at[1])
    expect(at.at(-1)!.distanceTo(at[0])).toBeCloseTo(step, 6)
    expect(loopView(orbit, 1).position.distanceTo(at[0])).toBeCloseTo(0, 6)
  })

  it.each([
    ['a summer day', solarDay(42.7, 1.4, Date.UTC(2026, 7, 2))],
    ['a winter day', solarDay(45.9, 6.8, Date.UTC(2026, 11, 21))],
    ['no place yet', PLAIN_DAY],
    ['a midnight sun', solarDay(69.6, 18.9, Date.UTC(2026, 5, 21))],
  ])('keeps the light even over the join, by day only: %s', (_, day) => {
    const light = loopLight(day)!
    /** the light as drawn: the mean of its two hours */
    const drawn = (u: number) => {
      const { hour, over } = light(u)
      return over ? hour * (1 - over.weight) + over.hour * over.weight : hour
    }
    const hours = times.map((t) => drawn(t / LOOP_S))
    const steps = hours.map((h, i) => Math.abs(hours[(i + 1) % hours.length] - h))
    // no step stands out, the one over the join included
    expect(steps.at(-1)!).toBeLessThan(2 * steps[0])
    expect(Math.max(...steps)).toBeLessThan(1.2)
    for (const t of times) {
      const { hour, over } = light(t / LOOP_S)
      for (const h of [hour, ...(over ? [over.hour] : [])]) {
        expect(h).toBeGreaterThan(day.sunrise ?? -Infinity)
        expect(h).toBeLessThan(day.sunset ?? Infinity)
      }
    }
  })

  it('has no light to show in the polar night', () => {
    expect(loopLight(solarDay(78.2, 15.6, Date.UTC(2026, 11, 21)))).toBeNull()
  })
})
