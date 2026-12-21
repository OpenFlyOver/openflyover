import { describe, expect, it } from 'vitest'
import { splitPatch } from './keyPatch'

describe('splitPatch', () => {
  const patch = { distance: 2, pitchDeg: 40, style: 'top' }

  it('gives the key the settings it holds and the film the others', () => {
    expect(splitPatch(patch, ['distance', 'pitchDeg'])).toEqual({ onKey: { distance: 2, pitchDeg: 40 }, onFilm: { style: 'top' } })
  })

  it('leaves out a part with no setting', () => {
    expect(splitPatch(patch, [])).toEqual({ onKey: undefined, onFilm: patch })
    expect(splitPatch({ distance: 2 }, ['distance'])).toEqual({ onKey: { distance: 2 }, onFilm: undefined })
  })
})
