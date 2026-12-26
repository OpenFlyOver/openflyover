import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { budgetFor } from '../core/deviceBudget'
import {
  EMPTY_TIMINGS,
  MEMORY_WARN_BYTES,
  chooseVideoDestination,
  draftRequest,
  warnsInMemory,
  exportRenderScale,
  filmRate,
  flushDrapes,
  isExportBusy,
  registerDrapeFlush,
  resetExportStore,
  showsWholeTrack,
  overlayBaseName,
  stillBaseName,
  throttledReporter,
  useExportStore,
  videoFileName,
  type ExportRequest,
} from './store'

const REQUEST: Omit<ExportRequest, 'id'> = {
  width: 320,
  height: 180,
  fps: 10,
  quality: 'standard',
  durationS: 2,
  holdStartS: 0,
  holdEndS: 0,
  baseName: 'Tour',
}

const RESULT = {
  url: 'blob:video',
  fileName: 'Tour.mp4',
  mimeType: 'video/mp4',
  sizeBytes: 10,
  codec: 'mp4/avc',
  incompleteFrames: 0,
}

beforeEach(() => {
  URL.revokeObjectURL = vi.fn()
  resetExportStore()
})
afterEach(() => vi.restoreAllMocks())

describe('helpers', () => {
  it('builds safe file names', () => {
    expect(videoFileName('Tour du Mont-Blanc J1', '.mp4')).toBe('Tour du Mont-Blanc J1.mp4')
    expect(videoFileName('a/b:c*?', '.webm')).toBe('a-b-c-.webm')
    expect(videoFileName('  ..\n', '.mp4')).toBe('openflyover.mp4')
    expect(videoFileName('ligne\tun\ndeux', '.mp4')).toBe('ligne un deux.mp4')
  })

  it('names a still image after the progress it shows', () => {
    expect(videoFileName(stillBaseName('Tour', 0.4239), '.png')).toBe('Tour 42 %.png')
    expect(stillBaseName('Tour', 0)).toBe('Tour 0 %')
    expect(stillBaseName('Tour', 1)).toBe('Tour 100 %')
  })

  it('names the overlay alone after the track', () => {
    expect(videoFileName(overlayBaseName('Tour du Mont-Blanc'), '.webm')).toBe('Tour du Mont-Blanc habillage.webm')
  })

  it('« Brouillon rapide »: the same film, aspect and overlay, at a lower size, frame rate and quality', () => {
    const encoding = { bitrateMbps: 40, codec: 'avc' as const, keyframeIntervalS: 2, audioKbps: 192 }
    const progressAt = (t: number) => t / 30
    const film = {
      ...REQUEST,
      width: 1920,
      height: 1080,
      fps: 30,
      quality: 'max' as const,
      durationS: 30,
      progressAt,
      holdStartS: 1,
      holdEndS: 2,
      encoding,
      overlayOnly: false,
      resumeStored: true,
    }
    const before = structuredClone({ ...film, progressAt: undefined })
    const draft = draftRequest(film)
    expect(draft).toMatchObject({ width: 640, height: 360, fps: 15, quality: 'standard', draft: true, resumeStored: false })
    expect(draft.encoding).toEqual({ ...encoding, bitrateMbps: null })
    // the film itself: duration, pacing, holds, overlay
    expect(draft).toMatchObject({ durationS: 30, progressAt, holdStartS: 1, holdEndS: 2, overlayOnly: false })
    expect(videoFileName(draft.baseName, '.mp4')).toBe('Tour brouillon.mp4')
    // the request it came from (and so the settings it was built from) is untouched
    expect({ ...film, progressAt: undefined }).toEqual(before)
    // portrait and 4:5 keep their aspect, even sizes; a film already small is not enlarged
    expect(draftRequest({ ...REQUEST, width: 1080, height: 1920 })).toMatchObject({ width: 360, height: 640 })
    expect(draftRequest({ ...REQUEST, width: 1080, height: 1350 })).toMatchObject({ width: 360, height: 450 })
    expect(draftRequest(REQUEST)).toMatchObject({ width: 320, height: 180, fps: 10 })
  })

  it('a draft leaves no speed for the estimate of the next film', () => {
    const store = useExportStore.getState()
    store.start(draftRequest(REQUEST))
    const { id } = useExportStore.getState().request!
    store.begin(id, 10, 0)
    store.reportFrame(10, 1000, { ...EMPTY_TIMINGS, renderMs: 1000 })
    store.complete(RESULT)
    expect(useExportStore.getState().secondsPerMegapixel).toBeNull()
  })

  it('knows the busy phases', () => {
    expect(['idle', 'starting', 'rendering', 'finalizing', 'done', 'error', 'canceled'].map((p) => isExportBusy(p as never))).toEqual([
      false,
      true,
      true,
      true,
      false,
      false,
      false,
    ])
  })
})

describe('useExportStore', () => {
  it('runs a request through its phases', () => {
    const store = useExportStore.getState
    store().start(REQUEST)
    const { request } = store()
    expect(store().phase).toBe('starting')
    expect(request).toMatchObject(REQUEST)

    expect(store().begin(request!.id + 1, 20, 0)).toBe(false)
    expect(store().begin(request!.id, 20, 100)).toBe(true)
    expect(store()).toMatchObject({ phase: 'rendering', frame: 0, frameCount: 20, etaS: null })

    store().reportFrame(5, 1100)
    expect(store().frame).toBe(5)
    expect(store().etaS).toBeCloseTo(3)

    store().finalizing()
    expect(store().phase).toBe('finalizing')
    store().complete(RESULT)
    expect(store()).toMatchObject({ phase: 'done', request: null, result: RESULT })
  })

  it('carries a still image request like a film', () => {
    const store = useExportStore.getState
    store().start({ ...REQUEST, still: { progress: 0.25, type: 'image/jpeg' } })
    expect(store().request).toMatchObject({ still: { progress: 0.25, type: 'image/jpeg' } })
    expect(store().begin(store().request!.id, 1, 0)).toBe(true)
    store().complete({ ...RESULT, url: 'blob:image', fileName: 'Tour 25 %.jpg', mimeType: 'image/jpeg', codec: 'jpeg' })
    expect(store()).toMatchObject({ phase: 'done', request: null })
    store().start(REQUEST)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:image')
  })

  it('ignores a second start while busy and revokes the previous result on a new export', () => {
    const store = useExportStore.getState
    store().start(REQUEST)
    const id = store().request!.id
    store().start({ ...REQUEST, baseName: 'autre' })
    expect(store().request!.id).toBe(id)

    store().begin(id, 1, 0)
    store().complete(RESULT)
    store().start(REQUEST)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:video')
    expect(store().result).toBeNull()
  })

  it('cancels a request not picked up yet immediately, a running one through the controller', () => {
    const store = useExportStore.getState
    store().start(REQUEST)
    store().cancel()
    expect(store()).toMatchObject({ phase: 'canceled', request: null })

    store().start(REQUEST)
    store().begin(store().request!.id, 10, 0)
    store().cancel()
    expect(store()).toMatchObject({ phase: 'rendering', cancelRequested: true })
    store().canceled()
    expect(store()).toMatchObject({ phase: 'canceled', cancelRequested: false, request: null })
  })

  it('records failures and resets', () => {
    const store = useExportStore.getState
    store().start(REQUEST)
    store().begin(store().request!.id, 10, 0)
    store().fail('boom')
    expect(store()).toMatchObject({ phase: 'error', error: 'boom', request: null })
    store().reset()
    expect(store()).toMatchObject({ phase: 'idle', error: null })
  })
})

describe('showsWholeTrack', () => {
  it('draws the whole track on a poster and a « Boucle » only, and only while they render', () => {
    const shown = (still?: ExportRequest['still'], loop?: ExportRequest['loop']) => {
      resetExportStore()
      useExportStore.getState().start({ ...REQUEST, still, loop })
      return showsWholeTrack(useExportStore.getState())
    }
    const still = { progress: 0, type: 'image/png' } as const
    expect(shown({ ...still, overview: true, compose: async (view) => view })).toBe(true)
    expect(shown({ ...still, camera: true, compose: async (view) => view })).toBe(true)
    useExportStore.getState().complete(RESULT)
    expect(showsWholeTrack(useExportStore.getState())).toBe(false)
    // the preview of a « Boucle », not the film exported meanwhile
    expect(showsWholeTrack({ phase: 'idle', request: null, previewsLoop: true })).toBe(true)
    expect(showsWholeTrack({ phase: 'rendering', request: {} as never, previewsLoop: true })).toBe(false)
    // « Image fixe » and the film show it as far as the marker
    expect(shown(still)).toBe(false)
    expect(shown()).toBe(false)
    expect(shown(undefined, () => ({ hour: 12, over: null }))).toBe(true)
  })
})

describe('straight to disk', () => {
  const file = () => ({ fileName: 'Mon film.mp4', write: vi.fn(), close: vi.fn(), discard: vi.fn(async () => undefined) })
  const platform = (canStreamToDisk: boolean, createWritableFile: () => Promise<unknown>) => ({
    capabilities: { isDesktop: false, videoEncoder: 'webcodecs' as const, canStreamToDisk },
    createWritableFile: vi.fn(createWritableFile) as never,
  })

  it('warns about the size only for a large film kept in memory', () => {
    expect(warnsInMemory(MEMORY_WARN_BYTES + 1, false)).toBe(true)
    expect(warnsInMemory(MEMORY_WARN_BYTES, false)).toBe(false)
    expect(warnsInMemory(10 * MEMORY_WARN_BYTES, true)).toBe(false)
  })

  it('warns sooner on a phone or tablet, as the computers always did otherwise', () => {
    const phone = budgetFor({ coarsePointer: true, shortSidePx: 393 }).memoryWarnBytes
    expect(phone).toBe(250e6)
    expect(warnsInMemory(300e6, false, phone)).toBe(true)
    expect(warnsInMemory(300e6, false)).toBe(false) // this test runs as a computer
    expect(warnsInMemory(300e6, true, phone)).toBe(false)
    expect(MEMORY_WARN_BYTES).toBe(1.5e9)
  })

  it('chooses the destination: a file, memory, or nothing when the dialog is closed', async () => {
    const destination = file()
    const streaming = platform(true, async () => destination)
    expect(await chooseVideoDestination(streaming, 'Tour.mp4')).toEqual({ start: true, destination })
    expect(streaming.createWritableFile).toHaveBeenCalledWith({ fileName: 'Tour.mp4' })
    expect(
      await chooseVideoDestination(
        platform(true, async () => null),
        'Tour.mp4',
      ),
    ).toEqual({ start: false })
    const memory = platform(false, async () => destination)
    expect(await chooseVideoDestination(memory, 'Tour.mp4')).toEqual({ start: true })
    expect(memory.createWritableFile).not.toHaveBeenCalled()
  })

  it('falls back to memory when the dialog fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const failing = platform(true, async () => {
      throw new DOMException('no gesture', 'SecurityError')
    })
    expect(await chooseVideoDestination(failing, 'Tour.mp4')).toEqual({ start: true })
  })

  it('removes the file of a request that will not run', () => {
    const running = file()
    useExportStore.getState().start({ ...REQUEST, destination: running })
    const refused = file()
    useExportStore.getState().start({ ...REQUEST, destination: refused })
    expect(refused.discard).toHaveBeenCalled()
    useExportStore.getState().cancel()
    expect(running.discard).toHaveBeenCalled()
    expect(useExportStore.getState().phase).toBe('canceled')
  })

  it('has no URL to revoke for a film already on disk', () => {
    useExportStore.getState().start(REQUEST)
    const { request } = useExportStore.getState()
    useExportStore.getState().begin(request!.id, 1, 0)
    useExportStore.getState().complete({ ...RESULT, url: null })
    useExportStore.getState().reset()
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
  })
})

describe('render scale and timings', () => {
  it("scales pixel-sized elements by the short side of the image: the video's, and the preview's the same way", () => {
    expect(exportRenderScale(1920, 1080)).toBe(1)
    expect(exportRenderScale(2160, 3840)).toBe(2)
    expect(exportRenderScale(1280, 720)).toBeCloseTo(2 / 3)
    // a phone's 9:16 preview, 125 CSS pixels wide: what the 1080 × 1920 video shows at that size
    expect(exportRenderScale(125, 222)).toBeCloseTo(125 / 1080)
  })

  it('reports a copy of the timings with the frames and clears them on begin', () => {
    const store = useExportStore.getState
    store().start(REQUEST)
    store().begin(store().request!.id, 10, 0)
    const timings = { ...EMPTY_TIMINGS, rendered: 2, renderMs: 30 }
    store().reportFrame(2, 100, timings)
    timings.rendered = 3
    expect(store().timings).toMatchObject({ rendered: 2, renderMs: 30 })
    store().canceled()
    store().start(REQUEST)
    store().begin(store().request!.id, 10, 0)
    expect(store().timings).toEqual(EMPTY_TIMINGS)
  })

  it('keeps the speed of the last film (per frame and megapixel) across exports, not from a still', () => {
    expect(filmRate(EMPTY_TIMINGS, 10, 1000, 1000)).toBeNull()
    expect(filmRate({ ...EMPTY_TIMINGS, renderMs: 3000, waitMs: 1000, encodeMs: 1000 }, 10, 1000, 500)).toBeCloseTo(1)
    const store = useExportStore.getState
    expect(store().secondsPerMegapixel).toBeNull()
    store().start(REQUEST) // 320 × 180
    store().begin(store().request!.id, 10, 0)
    store().reportFrame(10, 100, { ...EMPTY_TIMINGS, rendered: 10, renderMs: 576 })
    store().complete(RESULT)
    expect(store().secondsPerMegapixel).toBeCloseTo(1)
    store().start({ ...REQUEST, still: { progress: 0, type: 'image/png' } })
    store().begin(store().request!.id, 1, 0)
    store().reportFrame(1, 100, { ...EMPTY_TIMINGS, rendered: 1, renderMs: 5000 })
    store().complete(RESULT)
    store().reset()
    expect(store().secondsPerMegapixel).toBeCloseTo(1)
  })

  it('reaches the store a few times a second during an export, the last frame always', () => {
    const store = useExportStore.getState
    store().start(REQUEST)
    store().begin(store().request!.id, 100, 0)
    const report = throttledReporter(250)
    for (let frame = 1; frame <= 100; frame++) report(frame, frame * 10, { ...EMPTY_TIMINGS, rendered: frame }, frame === 100)
    // 1 s of frames 10 ms apart: frames 1, 26, 51, 76, then the last one
    expect(store().frame).toBe(100)
    expect(store().timings.rendered).toBe(100)
    const reportFrame = vi.spyOn(store(), 'reportFrame')
    const again = throttledReporter(250)
    for (let frame = 1; frame <= 100; frame++) again(frame, frame * 10, undefined, frame === 100)
    expect(reportFrame.mock.calls.map(([frame]) => frame)).toEqual([1, 26, 51, 76, 100])
  })

  describe('the remaining time', () => {
    const FPS = 30
    /** Exports frames of `costMs(i)` ms (i from 0) and gives, at each report, the estimate and the time really left (s). */
    const run = (total: number, costMs: (i: number) => number, options: Partial<ExportRequest> = {}, skipped = 0) => {
      resetExportStore()
      const store = useExportStore.getState
      store().start({ ...REQUEST, fps: FPS, holdStartS: 1, holdEndS: 2, ...options })
      store().begin(store().request!.id, total, 0)
      useExportStore.setState({ frameCount: total - skipped, skipped })
      const report = throttledReporter()
      const seen: { frame: number; etaS: number; now: number }[] = []
      let now = 0
      for (let i = skipped; i < total; i++) {
        now += costMs(i)
        report(i + 1 - skipped, now, undefined, i === total - 1)
        if (store().frame === i + 1 - skipped) seen.push({ frame: i + 1, etaS: store().etaS!, now })
      }
      return seen.map(({ frame, etaS, now: at }) => ({ frame, etaS, leftS: (now - at) / 1000 }))
    }
    // 1 s held on the first image, 60 s of film, 2 s held on the last one: the held frames are not rendered
    const TOTAL = 63 * FPS
    const held = (i: number) => (i > 0 && i <= FPS) || i >= 61 * FPS
    /** in seconds, from the share `from` of the film on */
    const worstError = (seen: ReturnType<typeof run>, from: number) =>
      Math.max(...seen.filter((s) => s.frame >= from * TOTAL).map((s) => Math.abs(s.etaS - s.leftS)))

    it('leaves the held frames out', () => {
      const seen = run(TOTAL, (i) => (held(i) ? 2 : 140))
      // the plain average over all the frames is 4 s too high halfway, 8 s at the end
      expect(worstError(seen, 0.25)).toBeLessThan(0.5)
    })

    it('forgets slow first frames, without jumping on uneven ones', () => {
      // cold tiles and shaders for 5 s of film, then frames at 140 ms ± 40 %
      const seen = run(TOTAL, (i) => (i === 0 ? 6000 : held(i) ? 2 : i < 180 ? 600 : 140 * (1 + 0.4 * Math.sin(i * 7.3))))
      // the plain average is 79 s too high halfway, 32 s at three quarters
      expect(worstError(seen, 0.5)).toBeLessThan(12)
      expect(worstError(seen, 0.75)).toBeLessThan(3)
      const half = seen.filter((s) => s.frame >= TOTAL / 2)
      for (let k = 1; k < half.length; k++) expect(half[k].etaS).toBeLessThan(half[k - 1].etaS + 0.2)
    })

    it('counts every frame of the overlay alone, and only the frames a resumed film renders', () => {
      const overlay = run(TOTAL, () => 20, { overlayOnly: true })
      expect(worstError(overlay, 0)).toBeLessThan(0.5)
      const resumed = run(TOTAL, (i) => (held(i) ? 2 : 140), {}, 600)
      expect(worstError(resumed, 0)).toBeLessThan(0.5)
    })
  })

  it('follows the tiles of a still, and forgets them on the next export', () => {
    const store = useExportStore.getState
    store().start(REQUEST)
    store().begin(store().request!.id, 1, 0)
    store().reportTiles(3, 10)
    expect(store().tiles).toEqual({ done: 3, total: 10 })
    const same = store().tiles
    store().reportTiles(3, 10)
    expect(store().tiles).toBe(same)
    store().canceled()
    store().start(REQUEST)
    store().begin(store().request!.id, 1, 0)
    expect(store().tiles).toBeNull()
  })

  it('hands its result over without revoking it', () => {
    const store = useExportStore.getState
    store().start(REQUEST)
    store().begin(store().request!.id, 1, 0)
    store().complete(RESULT)
    expect(store().takeResult()).toEqual(RESULT)
    expect(store()).toMatchObject({ phase: 'done', result: null })
    expect(store().takeResult()).toBeNull()
    store().start(REQUEST)
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
  })
})

describe('drape flushes', () => {
  it('runs every registered flush and tells whether one had work', () => {
    let pending = true
    const a = vi.fn(() => {
      const ran = pending
      pending = false
      return ran
    })
    const b = vi.fn(() => false)
    const offA = registerDrapeFlush(a)
    const offB = registerDrapeFlush(b)
    expect(flushDrapes()).toBe(true)
    expect(flushDrapes()).toBe(false)
    expect(b).toHaveBeenCalledTimes(2)
    offA()
    offB()
    expect(flushDrapes()).toBe(false)
    expect(a).toHaveBeenCalledTimes(2)
  })
})
