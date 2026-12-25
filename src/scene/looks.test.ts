import { describe, expect, it } from 'vitest'
import { PLAIN_DAY, solarDay } from '../flyover/sun'
import { DEFAULT_SETTINGS } from '../state/store'
import { isValidClouds } from '../weather/sceneClouds'
import { isValidSnow } from '../weather/snowLine'
import { isValidGrading } from './grading'
import { isValidLens } from './lens'
import { LOOK_IDS, LOOK_SETTINGS, matchingLook, withLook } from './looks'

describe('« Ambiances »', () => {
  it('a new project is on « Naturel », which writes nothing to it', () => {
    expect(withLook(DEFAULT_SETTINGS, 'naturel', PLAIN_DAY)).toEqual(DEFAULT_SETTINGS)
    expect(matchingLook(DEFAULT_SETTINGS, PLAIN_DAY)).toBe('naturel')
  })

  it('every look is valid, recognised once applied, and leaves nothing behind when another replaces it', () => {
    for (const id of LOOK_IDS) {
      const settings = withLook(DEFAULT_SETTINGS, id, PLAIN_DAY)
      expect(isValidClouds(settings.clouds) && isValidSnow(settings.snow) && isValidGrading(settings.grading) && isValidLens(settings.lens), id).toBe(true)
      expect(matchingLook(settings, PLAIN_DAY)).toBe(id)
      expect(withLook(settings, 'naturel', PLAIN_DAY)).toEqual(DEFAULT_SETTINGS)
    }
  })

  it('writes to the settings it covers only, and leaves the wind, the depth of field and the motion blur as they are', () => {
    const own = {
      ...DEFAULT_SETTINGS,
      exaggeration: 1.5,
      clouds: { ...DEFAULT_SETTINGS.clouds, windKmh: 40, quality: 'high' as const },
      lens: { ...DEFAULT_SETTINGS.lens, depthOfField: 0.3, shutter: 0.5 },
    }
    for (const id of LOOK_IDS) {
      const settings = withLook(own, id, PLAIN_DAY)
      expect(settings.clouds).toMatchObject({ windKmh: 40, quality: 'high' })
      expect(settings.lens).toMatchObject({ depthOfField: 0.3, shutter: 0.5 })
      const covered = Object.fromEntries(LOOK_SETTINGS.map((key) => [key, own[key]]))
      expect({ ...settings, ...covered }).toEqual(own)
    }
  })

  it('is none (« Personnalisé ») once a covered value moved, and found again when it comes back', () => {
    const settings = withLook(DEFAULT_SETTINGS, 'hiver', PLAIN_DAY)
    expect(matchingLook({ ...settings, snow: { ...settings.snow, lineM: 1200 } }, PLAIN_DAY)).toBeNull()
    expect(matchingLook({ ...settings, clouds: { ...settings.clouds, windKmh: 80 } }, PLAIN_DAY)).toBe('hiver')
  })

  it('the light follows the place and the season, and is that of noon when the moment does not exist', () => {
    const goldenHour = (dayMs: number) => withLook(DEFAULT_SETTINGS, 'heure-doree', solarDay(45.9, 6.9, dayMs)).sunHour
    expect(goldenHour(Date.UTC(2024, 5, 21))).toBeGreaterThan(goldenHour(Date.UTC(2024, 11, 21)) + 3)
    const polarNight = solarDay(78, 15, Date.UTC(2024, 11, 21))
    expect(withLook(DEFAULT_SETTINGS, 'heure-doree', polarNight).sunHour).toBeCloseTo(polarNight.noon, 0)
  })
})
