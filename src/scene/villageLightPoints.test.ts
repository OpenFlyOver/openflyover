import { describe, expect, it } from 'vitest'
import { planarDistanceM, type OsmFeature } from '../osm/overpass'
import { MAX_LIGHTS_PER_PLACE, lightsOf, onVillageGround, scatterVillageLights } from './villageLightPoints'

const place = (id: string, detail: string, population?: string): OsmFeature => ({ id, kind: 'place', name: id, lon: 6.87, lat: 45.92, detail, population })

describe('scatterVillageLights', () => {
  it('gives the same lights for the same place, others for another, whatever comes with it', () => {
    const [alone] = scatterVillageLights([[place('node/1', 'village')]])
    const [other, again] = scatterVillageLights([[place('node/2', 'village')], [place('node/1', 'village')]])
    expect(again).toEqual(alone)
    expect(other.lights[0]).not.toEqual(alone.lights[0])
  })

  it('lights a place near two tracks once, and only places', () => {
    const peak: OsmFeature = { id: 'node/9', kind: 'peak', name: 'Aiguille', lon: 6.87, lat: 45.92 }
    expect(scatterVillageLights([[place('node/1', 'hamlet'), peak], [place('node/1', 'hamlet')]])).toHaveLength(1)
  })

  it('keeps the lights around the middle of the place, half of them in its inner half', () => {
    const at = place('node/1', 'town', '8 642')
    const { count, radiusM } = lightsOf(8642)
    const [{ lights }] = scatterVillageLights([[at]])
    expect(lights).toHaveLength(count)
    for (const l of lights) {
      expect(l.offsetM).toBeLessThanOrEqual(radiusM)
      expect(Math.abs(planarDistanceM(at, l) - l.offsetM)).toBeLessThan(1)
    }
    expect(lights.filter((l) => l.offsetM < radiusM / 2).length).toBeGreaterThan(count * 0.3)
  })

  it('counts the lights by the population, or by the kind of place without one', () => {
    const countOf = (detail: string, population?: string) => scatterVillageLights([[place('node/1', detail, population)]])[0].lights.length
    expect(countOf('hamlet')).toBeLessThan(countOf('village'))
    expect(countOf('village')).toBeLessThan(countOf('town'))
    expect(countOf('village', '3353')).toBeGreaterThan(countOf('village'))
    expect(countOf('city', '2000000')).toBe(MAX_LIGHTS_PER_PLACE)
  })
})

describe('onVillageGround', () => {
  it('leaves out a light on the cliff above the village, keeps one on a gentle slope', () => {
    expect(onVillageGround(200, 40)).toBe(true)
    expect(onVillageGround(200, 120)).toBe(false)
    expect(onVillageGround(200, -120)).toBe(false)
  })
})
