import { describe, expect, it } from 'vitest'
import { buildFilmClock } from '../film/clock'
import { DEFAULT_FILM } from '../film/model'
import { DEFAULT_PACING } from '../flyover/pacing'
import {
  DEFAULT_VIDEO_SETTINGS,
  defaultAspect,
  NAME_TEMPLATE_MAX,
  PLATFORM_PRESETS,
  VIDEO_ASPECTS,
  VIDEO_RESOLUTIONS,
  fitsDevice,
  buildFrameSchedule,
  buildFrameTimes,
  expandNameTemplate,
  isValidVideoSettings,
  platformPresetOf,
  videoEncoding,
  videoSize,
  withPlatformPreset,
  withVideoDefaults,
  type VideoSettings,
  filmExtent,
  EXPORT_HOLD_START_S,
  EXPORT_HOLD_END_S,
} from './schedule'

describe('video formats', () => {
  it('starts a new project in 9:16 on a phone held upright, in 16:9 anywhere else', () => {
    expect(defaultAspect(true, true)).toBe('9:16')
    expect(defaultAspect(true, false)).toBe('16:9')
    expect(defaultAspect(false, true)).toBe('16:9')
  })

  it('sizes every aspect × resolution from the short side', () => {
    const sizes = VIDEO_ASPECTS.map((a) =>
      VIDEO_RESOLUTIONS.map((r) => {
        const { width, height } = videoSize(a.id, r.id)
        return `${width}x${height}`
      }).join(' '),
    )
    expect(sizes).toEqual([
      '1280x720 1920x1080 2560x1440 3840x2160',
      '720x1280 1080x1920 1440x2560 2160x3840',
      '720x720 1080x1080 1440x1440 2160x2160',
      '720x900 1080x1350 1440x1800 2160x2700',
      '1680x720 2520x1080 3360x1440 5040x2160',
    ])
  })

  it('keeps even sizes with the exact aspect and short side', () => {
    for (const a of VIDEO_ASPECTS) {
      for (const r of VIDEO_RESOLUTIONS) {
        const { width, height } = videoSize(a.id, r.id)
        expect(width % 2).toBe(0)
        expect(height % 2).toBe(0)
        expect(Math.min(width, height)).toBe(r.shortSide)
        expect(width / height).toBeCloseTo(a.x / a.y, 2)
      }
    }
  })

  it('validates video settings', () => {
    expect(isValidVideoSettings(DEFAULT_VIDEO_SETTINGS)).toBe(true)
    expect(isValidVideoSettings({ ...DEFAULT_VIDEO_SETTINGS, aspect: '3:2' as never })).toBe(false)
    expect(isValidVideoSettings({ ...DEFAULT_VIDEO_SETTINGS, resolution: '8k' as never })).toBe(false)
    expect(isValidVideoSettings({ ...DEFAULT_VIDEO_SETTINGS, fps: 25 as never })).toBe(false)
    expect(isValidVideoSettings({ ...DEFAULT_VIDEO_SETTINGS, quality: 'ultra' as never })).toBe(false)
    expect(isValidVideoSettings({ ...DEFAULT_VIDEO_SETTINGS, manualBitrate: true, bitrateMbps: 35.5 })).toBe(true)
    expect(isValidVideoSettings({ ...DEFAULT_VIDEO_SETTINGS, bitrateMbps: 0.5 })).toBe(false)
    expect(isValidVideoSettings({ ...DEFAULT_VIDEO_SETTINGS, bitrateMbps: 120 })).toBe(false)
    expect(isValidVideoSettings({ ...DEFAULT_VIDEO_SETTINGS, codec: 'av1' })).toBe(true)
    expect(isValidVideoSettings({ ...DEFAULT_VIDEO_SETTINGS, codec: 'prores' as never })).toBe(false)
    expect(isValidVideoSettings({ ...DEFAULT_VIDEO_SETTINGS, keyframeIntervalS: 3 })).toBe(false)
    expect(isValidVideoSettings({ ...DEFAULT_VIDEO_SETTINGS, audioKbps: 64 })).toBe(false)
    expect(isValidVideoSettings({ ...DEFAULT_VIDEO_SETTINGS, nameTemplate: '{track} – {format}' })).toBe(true)
    expect(isValidVideoSettings({ ...DEFAULT_VIDEO_SETTINGS, nameTemplate: 'x'.repeat(NAME_TEMPLATE_MAX + 1) })).toBe(false)
    expect(isValidVideoSettings({ ...DEFAULT_VIDEO_SETTINGS, nameTemplate: 3 as never })).toBe(false)
    expect(isValidVideoSettings({ ...DEFAULT_VIDEO_SETTINGS, normalizeLoudness: true, loudnessLufs: -23 })).toBe(true)
    expect(isValidVideoSettings({ ...DEFAULT_VIDEO_SETTINGS, loudnessLufs: -20 })).toBe(false)
    expect(isValidVideoSettings({ ...DEFAULT_VIDEO_SETTINGS, normalizeLoudness: 'oui' as never })).toBe(false)
  })

  it('an older project has no name template: the name of the track, as before', () => {
    const upgraded = withVideoDefaults({ aspect: '16:9', resolution: '1080p', fps: 30, quality: 'high' }) as VideoSettings
    expect(upgraded.nameTemplate).toBe('')
    expect(isValidVideoSettings(upgraded)).toBe(true)
  })

  it('file name template: its variables, an unknown one left as typed, the fallback when nothing is left', () => {
    const vars = { project: 'Tour', track: 'Jour 1', format: '16x9', resolution: '4k', fps: '30', date: '2026-07-02' }
    expect(expandNameTemplate('{project} – {track} – {format}-{resolution}@{fps}', vars, 'x')).toBe('Tour – Jour 1 – 16x9-4k@30')
    expect(expandNameTemplate('{date} {track}', vars, 'x')).toBe('2026-07-02 Jour 1')
    expect(expandNameTemplate('{nope} {track}', vars, 'x')).toBe('{nope} Jour 1')
    expect(expandNameTemplate('', vars, 'Jour 1')).toBe('Jour 1')
    expect(expandNameTemplate('   ', vars, 'Jour 1')).toBe('Jour 1')
    expect(expandNameTemplate('{track}', { ...vars, track: '' }, 'repli')).toBe('repli')
  })

  it('platform presets: their format and H.264, the bitrate still following the quality; the quality and the rest stay', () => {
    const base: VideoSettings = { ...DEFAULT_VIDEO_SETTINGS, quality: 'max', keyframeIntervalS: 5, audioKbps: 256, nameTemplate: '{track}' }
    for (const preset of PLATFORM_PRESETS) {
      const next = withPlatformPreset(base, preset.id)
      expect(next).toMatchObject(preset.video)
      expect(next).toMatchObject({ quality: 'max', keyframeIntervalS: 5, audioKbps: 256, nameTemplate: '{track}' })
      expect(isValidVideoSettings(next), preset.id).toBe(true)
      expect(next.codec).toBe('avc')
      // a manual bitrate would make the quality choice change nothing to the size of the file
      expect(next.manualBitrate).toBe(false)
    }
    expect(withPlatformPreset(base, 'vertical')).toMatchObject({ aspect: '9:16', resolution: '1080p' })
    expect(withPlatformPreset(base, 'youtube-4k')).toMatchObject({ aspect: '16:9', resolution: '4k', fps: 30 })
    expect(new Set(PLATFORM_PRESETS.map((p) => p.id)).size).toBe(PLATFORM_PRESETS.length)
  })

  it('the preset a setting has exactly is the one lit; a changed field lights none', () => {
    const base: VideoSettings = { ...DEFAULT_VIDEO_SETTINGS }
    expect(platformPresetOf(base)).toBeNull()
    const feed = withPlatformPreset(base, 'feed')
    expect(platformPresetOf(feed)).toBe('feed')
    expect(platformPresetOf({ ...feed, manualBitrate: true })).toBeNull()
    expect(platformPresetOf({ ...feed, fps: 60 })).toBeNull()
    for (const preset of PLATFORM_PRESETS) expect(platformPresetOf(withPlatformPreset(base, preset.id))).toBe(preset.id)
  })

  it('offers the resolutions a device exports as they are: a phone up to 1080p, a tablet up to 1440p, a computer all', () => {
    expect(VIDEO_RESOLUTIONS.filter((r) => fitsDevice(r.id, 1080)).map((r) => r.id)).toEqual(['720p', '1080p'])
    expect(VIDEO_RESOLUTIONS.filter((r) => fitsDevice(r.id, 1440)).map((r) => r.id)).toEqual(['720p', '1080p', '1440p'])
    expect(VIDEO_RESOLUTIONS.every((r) => fitsDevice(r.id, 2160))).toBe(true)
    // the platform presets of a phone: no 4K one
    expect(PLATFORM_PRESETS.filter((p) => fitsDevice(p.video.resolution, 1080)).map((p) => p.id)).not.toContain('youtube-4k')
  })

  it('loudness: off by default (as mixed), the encoder gets the target only when it is on; an older project is off', () => {
    expect(DEFAULT_VIDEO_SETTINGS.normalizeLoudness).toBe(false)
    expect(videoEncoding(DEFAULT_VIDEO_SETTINGS).loudnessLufs).toBeNull()
    expect(videoEncoding({ ...DEFAULT_VIDEO_SETTINGS, normalizeLoudness: true, loudnessLufs: -16 }).loudnessLufs).toBe(-16)
    const upgraded = withVideoDefaults({ aspect: '16:9', resolution: '1080p', fps: 30, quality: 'high' }) as VideoSettings
    expect(upgraded).toMatchObject({ normalizeLoudness: false, loudnessLufs: -14 })
    expect(isValidVideoSettings(upgraded)).toBe(true)
  })

  it('hands the encoder the bitrate by hand only when it is chosen', () => {
    expect(videoEncoding(DEFAULT_VIDEO_SETTINGS)).toEqual({ bitrateMbps: null, codec: 'auto', keyframeIntervalS: 2, audioKbps: 192, loudnessLufs: null })
    expect(videoEncoding({ ...DEFAULT_VIDEO_SETTINGS, manualBitrate: true, bitrateMbps: 25, codec: 'hevc' })).toMatchObject({ bitrateMbps: 25, codec: 'hevc' })
  })

  it('upgrades the former fixed formats', () => {
    expect(withVideoDefaults({ format: '1080x1920', fps: 60, quality: 'max' })).toEqual({
      ...DEFAULT_VIDEO_SETTINGS,
      aspect: '9:16',
      resolution: '1080p',
      fps: 60,
      quality: 'max',
    })
    expect(withVideoDefaults({ format: '3840x2160', fps: 30, quality: 'high' })).toMatchObject({ aspect: '16:9', resolution: '4k' })
    expect(withVideoDefaults({ format: '1080x1350', fps: 30, quality: 'high' })).toMatchObject({ aspect: '4:5', resolution: '1080p' })
    expect(withVideoDefaults({ format: '640x480', fps: 24, quality: 'standard' })).toMatchObject({
      aspect: '16:9',
      resolution: '1080p',
      fps: 24,
      quality: 'standard',
    })
    // current shape and unrelated values are left alone
    expect(withVideoDefaults(DEFAULT_VIDEO_SETTINGS)).toEqual(DEFAULT_VIDEO_SETTINGS)
    expect(withVideoDefaults(null)).toBeNull()
  })

  it('keeps the margins of a project made for a platform before they could be turned off, not of the others', () => {
    const { margins: _margins, ...before } = withPlatformPreset(DEFAULT_VIDEO_SETTINGS, 'vertical')
    expect(withVideoDefaults(before)).toMatchObject({ margins: true })
    const { margins: _off, ...other } = DEFAULT_VIDEO_SETTINGS
    expect(withVideoDefaults(other)).toMatchObject({ margins: false })
    // a choice already made stays
    expect(withVideoDefaults({ ...before, margins: false })).toMatchObject({ margins: false })
  })

  it('gives a project saved before the encoding settings the encoding it had', () => {
    const old = { aspect: '1:1', resolution: '720p', fps: 24, quality: 'max' }
    const upgraded = withVideoDefaults(old) as VideoSettings
    expect(upgraded).toEqual({ ...DEFAULT_VIDEO_SETTINGS, ...old })
    expect(isValidVideoSettings(upgraded)).toBe(true)
    expect(videoEncoding(upgraded).bitrateMbps).toBeNull()
    // a value saved by hand is kept
    expect(withVideoDefaults({ ...old, manualBitrate: true, bitrateMbps: 30 })).toMatchObject({ manualBitrate: true, bitrateMbps: 30 })
  })
})

describe('filmExtent: the whole film or an extract', () => {
  it('the whole film holds its ends; an extract is its window alone, without holds', () => {
    expect(filmExtent()).toEqual({ holdStartS: EXPORT_HOLD_START_S, holdEndS: EXPORT_HOLD_END_S })
    const extract = { fromS: 4, toS: 5.5 }
    expect(filmExtent(extract)).toEqual({ holdStartS: 0, holdEndS: 0, window: extract })
    const times = buildFrameTimes({ durationS: 10, fps: 2, ...filmExtent(extract) })
    expect(times.length).toBeGreaterThanOrEqual(2)
    expect(times.every((t) => t >= 4 && t <= 5.5)).toBe(true)
  })
})

describe('a window of the film (the measure of the cost of the layers)', () => {
  it('keeps the frames whose film time is inside, holds included only when the window reaches them', () => {
    const options = { durationS: 10, fps: 2, holdStartS: 1, holdEndS: 1 }
    const all = buildFrameTimes(options)
    const inside = buildFrameTimes({ ...options, window: { fromS: 4, toS: 5.5 } })
    expect(inside).toEqual(all.filter((t) => t >= 4 && t <= 5.5))
    expect(inside.length).toBeGreaterThanOrEqual(2)
    // the window starting at 0 takes the frames held at the start, the one ending at the duration those at the end
    expect(buildFrameTimes({ ...options, window: { fromS: 0, toS: 0 } }).length).toBeGreaterThanOrEqual(2)
    // the schedule follows: one progress per frame of the window
    expect(buildFrameSchedule({ ...options, window: { fromS: 4, toS: 5.5 } })).toHaveLength(inside.length)
    // fewer than two frames inside: the whole film, never a film of one image
    expect(buildFrameTimes({ ...options, window: { fromS: 4.1, toS: 4.2 } })).toEqual(all)
  })
})

describe('buildFrameSchedule', () => {
  it('ramps from 0 to 1 over duration × fps frames', () => {
    const frames = buildFrameSchedule({ durationS: 2, fps: 10 })
    expect(frames).toHaveLength(20)
    expect(frames[0]).toBe(0)
    expect(frames[19]).toBe(1)
    for (let i = 1; i < frames.length; i++) expect(frames[i] - frames[i - 1]).toBeCloseTo(1 / 19, 12)
  })

  it('adds hold frames on the first and last images', () => {
    const frames = buildFrameSchedule({ durationS: 1, fps: 4, holdStartS: 0.5, holdEndS: 1 })
    expect(frames).toEqual([0, 0, 0, 1 / 3, 2 / 3, 1, 1, 1, 1, 1])
  })

  it('follows a non-linear pacing, ends exactly on 0 and 1', () => {
    // half the film paused at the middle of the track, then a linear end
    const progressAt = (t: number) => (t < 2 ? t / 4 : t < 4 ? 0.5 : 0.5 + (t - 4) / 8)
    const frames = buildFrameSchedule({ durationS: 8, fps: 1, progressAt, holdEndS: 1 })
    expect(frames).toHaveLength(8 + 1)
    expect(frames[0]).toBe(0)
    expect(frames[7]).toBe(1)
    expect(frames[8]).toBe(1)
    // frame k shows film time k × 8 / 7
    expect(frames[1]).toBeCloseTo(8 / 7 / 4, 12)
    expect(frames[2]).toBe(0.5)
    expect(frames[3]).toBe(0.5)
    for (let i = 1; i < frames.length; i++) expect(frames[i]).toBeGreaterThanOrEqual(frames[i - 1])
  })

  it('film times: held on 0 and the duration, the ramp in between (the pauses keep moving the time)', () => {
    const options = { durationS: 8, fps: 1, progressAt: (t: number) => (t < 2 ? t / 4 : t < 4 ? 0.5 : 0.5 + (t - 4) / 8) }
    const times = buildFrameTimes({ ...options, holdStartS: 1, holdEndS: 2 })
    expect(times).toEqual([0, ...Array.from({ length: 8 }, (_, k) => expect.closeTo((k * 8) / 7, 12)), 8, 8])
    expect(times[8]).toBe(8)
    // same frames as the progress schedule
    expect(buildFrameSchedule({ ...options, holdStartS: 1, holdEndS: 2 })).toHaveLength(times.length)
  })

  it('a linear progressAt gives the default ramp', () => {
    const linear = buildFrameSchedule({ durationS: 3, fps: 10 })
    expect(buildFrameSchedule({ durationS: 3, fps: 10, progressAt: (t) => t / 3 })).toEqual(linear.map((p) => expect.closeTo(p, 12)))
  })

  it('60 s at 30 fps with the default holds', () => {
    expect(buildFrameSchedule({ durationS: 60, fps: 30, holdStartS: 1, holdEndS: 2 })).toHaveLength(1890)
  })

  it('keeps at least two frames for very short films', () => {
    expect(buildFrameSchedule({ durationS: 0.01, fps: 24 })).toEqual([0, 1])
  })

  it('rejects invalid durations and frame rates', () => {
    expect(() => buildFrameSchedule({ durationS: 0, fps: 30 })).toThrow(RangeError)
    expect(() => buildFrameSchedule({ durationS: Number.NaN, fps: 30 })).toThrow(RangeError)
    expect(() => buildFrameSchedule({ durationS: 10, fps: 0 })).toThrow(RangeError)
    expect(() => buildFrameSchedule({ durationS: 10, fps: Number.POSITIVE_INFINITY })).toThrow(RangeError)
  })

  // the view is a pure function of (progress, film time), the same for the preview and the export (filmViewAt)
  it('playing the film reaches the progress of every exported frame', () => {
    const clock = buildFilmClock({
      opening: DEFAULT_FILM.opening,
      closing: DEFAULT_FILM.closing,
      stops: [{ id: 'summit', atM: 4000, durationS: 4, camera: 'orbite' }],
      speeds: [{ id: 'fast', fromM: 6000, toM: 8000, factor: 2 }],
      lengthM: 10_000,
      durationS: 60,
      pacing: { ...DEFAULT_PACING, keepDuration: false },
    })
    const options = { durationS: clock.totalTime(), progressAt: clock.progressAtTime, fps: 30, holdStartS: 1, holdEndS: 2 }
    const schedule = buildFrameSchedule(options)
    let played = clock.positionAt(0)
    buildFrameTimes(options).forEach((t, i) => {
      played = clock.advance(played, t - played.timeS, 1)
      expect(played.timeS).toBeCloseTo(t, 6)
      expect(played.progress).toBeCloseTo(schedule[i], 9)
    })
  })
})
