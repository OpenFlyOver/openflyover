/**
 * Export state (zustand), separate from the app store: the panel requests an export, the controller mounted in the 3D
 * scene runs it and reports its progress here. phase: idle > starting > rendering > finalizing > done | error | canceled.
 *
 * Also shared with the scene during an export: the render scale (pixel-sized elements grow with the video) and the
 * drape-flush registry (the track and the labels re-drape synchronously instead of after their debounce).
 * A film goes straight to disk when the platform can stream (`chooseVideoDestination`, asked from the click that starts
 * the export), else it is kept in memory and downloaded at the end.
 */
import { create } from 'zustand'
import { DESKTOP_BUDGET, deviceBudget } from '../core/deviceBudget'
import type { TrackPath } from '../flyover/path'
import type { Platform, WritableFile } from '../platform'
import type { WritableFolder } from '../platform/folder'
import { showToast } from '../ui/toast'
import type { LoopLight } from './dayLoop'
import type { LoopLimits } from './dayView'
import type { HandoverMethod } from './handover'
import type { VideoEncoding, VideoQuality } from './schedule'
import { t } from '../i18n'

export type ExportPhase = 'idle' | 'starting' | 'rendering' | 'finalizing' | 'done' | 'error' | 'canceled'

export type StillType = 'image/png' | 'image/jpeg'

export interface ExportRequest {
  /** increasing id: the controller runs each request once */
  id: number
  width: number
  height: number
  fps: number
  quality: VideoQuality
  /** film duration of the flyover (progress 0 → 1), seconds */
  durationS: number
  /** progress at film time (variable pacing of the flyover); linear when absent */
  progressAt?: (tS: number) => number
  holdStartS: number
  holdEndS: number
  /** file name without extension */
  baseName: string
  /** encoding settings of « Vidéo » (bitrate by hand, codec, key frames, sound); none: from the quality, automatic */
  encoding?: VideoEncoding
  /** a still image of this progress instead of the film (the timing fields are then unused) */
  still?: {
    progress: number
    type: StillType
    /** the whole track from the south (overview shot framing) instead of the view at `progress`, no marker */
    overview?: boolean
    /** the camera as it is now (placed by hand, or by the film), instead of the view at `progress`, no marker */
    camera?: boolean
    /** with `camera`: the progress marker stays in the picture, as the preview shows it (« Capturer cette image ») */
    marker?: boolean
    /** what the overview frames (default: the first track) */
    framing?: TrackPath
    /** « Journée entière »: the view rendered at each of these solar hours, mixed from left to right; the overview is then seen from the north */
    hours?: readonly number[]
    /**
     * the view drawn without the scene (flat map poster), in place of a 3D render: `progress` follows its tiles; it
     * resolves with the tiles that never came (grey there)
     */
    drawView?: (signal: AbortSignal, progress: (done: number, total: number) => void) => Promise<{ view: OffscreenCanvas; missingTiles: number }>
    /** draws the rendered image into the final picture (the poster), in place of the film overlay */
    compose?: (view: OffscreenCanvas) => Promise<OffscreenCanvas>
  }
  /** « Boucle »: one turn of the camera around the outing in this light (`dayLoop.ts`), without the marker, the sound or the texts of the film */
  loop?: (u: number) => LoopLight
  /** film written to this file while encoding (removed if the export does not finish) */
  destination?: WritableFile
  /** the overlay alone over a transparent background, same frames as the film, no 3D render and no sound (WebM / VP9) */
  overlayOnly?: boolean
  /** an image sequence (one PNG per frame, no sound) written in this folder instead of a video (`sequenceEncoder.ts`) */
  sequence?: { folder: WritableFolder }
  /** continue the export stored on this device (`export/resume`) when it is this project's, else start over */
  resumeStored?: boolean
  /**
   * only the frames of this part of the film (film seconds, `ScheduleOptions.window`): « Seulement la zone de lecture »
   * of the export drawer, and the measure of the cost of the layers
   */
  window?: { fromS: number; toS: number }
  /**
   * a measure, not a film (`layerCost.ts`): no tiles fetched ahead, no soundtrack, nothing in the history of renders.
   * The caller also sets « Export de test sans encodage » so that nothing is encoded.
   */
  probe?: boolean
  /** « Brouillon rapide » (`draftRequest`): clouds at their cheapest even when chosen by hand, one render per frame, nothing kept to resume, nothing in the history of renders */
  draft?: boolean
}

export interface ExportResult {
  /** object URL of the video or image blob (revoked by `reset` or the next export); null when written to disk */
  url: string | null
  fileName: string
  /** desktop: the full path of the file written (« Ouvrir le dossier ») */
  path?: string
  /** web: the file written to disk, read back for « Partager » */
  file?: () => Promise<File>
  mimeType: string
  sizeBytes: number
  /** e.g. 'mp4/avc', 'png' */
  codec: string
  /** encoded on the GPU's video encoder (WebCodecs `prefer-hardware` taken) */
  hardware?: boolean
  /** frames captured before their terrain had finished loading (per-frame timeout) */
  incompleteFrames: number
  /** tiles of a flat map poster that never came (grey there) */
  missingTiles?: number
  /** about the soundtrack, shown with the result ('avec le son (AAC)', 'sans le son : …') */
  note?: string
}

/** Where the export time goes, accumulated over the frames rendered so far (milliseconds). */
export interface ExportTimings {
  /** distinct images rendered (held frames reuse the previous one) */
  rendered: number
  /** renders drawn (`advance(true)`): one per image, or per sub-frame of the open shutter; more when the tiles that came changed the view */
  renders: number
  /** time of the `advance` calls on the main thread: the GPU works on after them (`gpuMs`) */
  renderMs: number
  /** GPU time of the renders measured (`gpuRenders` of them) by timer queries; 0 / 0 where the browser has none */
  gpuMs: number
  gpuRenders: number
  /** waiting for tiles between renders */
  waitMs: number
  /** composing and encoding: `gpuWaitMs` + `composeMs` + `frameMs` + `encodeWaitMs` */
  encodeMs: number
  /** waiting for the GPU to finish the last render of each image, before composing (`waitForGpu`); 0 on a computer, which does not wait (`GPU_WAIT_KEY`) */
  gpuWaitMs: number
  /** sky, WebGL image and overlay drawn into the encoder canvas */
  composeMs: number
  /** the video frame taken from that canvas (`VideoFrame`, or its pixels read back for ffmpeg) */
  frameMs: number
  /** waiting for the encoder to take the previous frame (back-pressure) */
  encodeWaitMs: number
  /** frames whose tiles were still loading at the per-frame timeout (the export then fails) */
  timeouts: number
  /** frames with tiles given up on after every attempt (the export then fails) */
  givenUp: number
  /** shadow pass, summed over the renders: tiles and triangles drawn into the shadow map, and the off-screen share */
  shadowTiles: number
  shadowTriangles: number
  shadowOffscreenTiles: number
  shadowOffscreenTriangles: number
  /** the way the frames reach the WebCodecs encoder, once measured (`handover.ts`) */
  handover?: HandoverMethod
  /** the tiles of the film fetched before the first frame (`tilePreload.ts`); absent when there was none */
  preloadMs?: number
}

export const EMPTY_TIMINGS: ExportTimings = {
  rendered: 0,
  renders: 0,
  renderMs: 0,
  gpuMs: 0,
  gpuRenders: 0,
  waitMs: 0,
  encodeMs: 0,
  gpuWaitMs: 0,
  composeMs: 0,
  frameMs: 0,
  encodeWaitMs: 0,
  timeouts: 0,
  givenUp: 0,
  shadowTiles: 0,
  shadowTriangles: 0,
  shadowOffscreenTiles: 0,
  shadowOffscreenTriangles: 0,
}

/** The progress reaches the store (and the panels that draw it) at most this often during an export. */
export const REPORT_INTERVAL_MS = 250

/**
 * Short side of the frame at which pixel-sized scene elements (labels, track width) keep their preview size;
 * a 4K film (short side 2160) draws them twice as large, so they cover the same share of the image.
 */
export const RENDER_SCALE_REFERENCE_PX = 1080

export function exportRenderScale(width: number, height: number): number {
  return Math.min(width, height) / RENDER_SCALE_REFERENCE_PX
}

export interface ExportState {
  phase: ExportPhase
  request: ExportRequest | null
  cancelRequested: boolean
  /** frames encoded so far / total */
  frame: number
  frameCount: number
  /** frames of the film a resumed export does not render again (0 for a new one) */
  skipped: number
  /** performance.now() of the last report; before the first one, when the film was prepared (soundtrack, encoder, tiles) */
  reportedAt: number
  /** pace of the remaining time, ms per frame that is not a held one, null until the first frame */
  msPerFrame: number | null
  /** estimated remaining time in seconds, null until the first frame */
  etaS: number | null
  result: ExportResult | null
  error: string | null
  /** after a failure: the frame a « Reprendre » would continue from (frames kept on the device), null when none */
  resumeFrom: number | null
  timings: ExportTimings
  /** seconds per frame and per megapixel of the last film exported (time hint of a batch), kept by `start` and `reset` */
  secondsPerMegapixel: number | null
  /** « Reprendre l'export » was chosen (ResumeOffer): the export panel starts the film again from where it stopped */
  resumeRequested?: boolean
  /** the preview shows the first frame of a « Boucle » (`LoopPreview`) */
  previewsLoop?: boolean
  /** tiles of a still's view loaded / to load (flat map: requests; 3D: the most pending seen so far), null otherwise */
  tiles: { done: number; total: number } | null

  start(request: Omit<ExportRequest, 'id'>): void
  cancel(): void
  /** forget the last result (revokes its URL) or error */
  reset(): void
  /** hand the last result over without revoking its URL (a batch keeps every file of its run) */
  takeResult(): ExportResult | null

  // reported by the controller
  begin(id: number, frameCount: number, now: number): boolean
  reportFrame(frame: number, now: number, timings?: ExportTimings): void
  reportTiles(done: number, total: number): void
  finalizing(): void
  complete(result: ExportResult): void
  fail(message: string, resumeFrom?: number | null): void
  canceled(): void
}

export const BUSY_PHASES: readonly ExportPhase[] = ['starting', 'rendering', 'finalizing']

export function isExportBusy(phase: ExportPhase): boolean {
  return BUSY_PHASES.includes(phase)
}

/** A poster or a « Boucle » is being rendered, or a « Boucle » framed in the preview: it shows the whole track, wherever the playback stands (« Trace qui se dessine »). */
export function showsWholeTrack({ phase, request, previewsLoop }: Pick<ExportState, 'phase' | 'request' | 'previewsLoop'>): boolean {
  return isExportBusy(phase) ? request?.still?.compose !== undefined || request?.loop !== undefined : previewsLoop === true
}

/**
 * Pace (ms per frame) once `frames` more frames took `spentMs`, `done` in all: an average where a frame weighs its rank, so
 * that slow first frames (shaders, cold tiles) fade out of the remaining time while one slow frame barely moves it.
 */
export function framePace(paceMs: number | null, spentMs: number, frames: number, done: number): number {
  const latest = spentMs / frames
  return paceMs === null ? latest : paceMs + Math.min(1, (2 * frames) / done) * (latest - paceMs)
}

/** `<name><extension>` without the characters file systems reject; 'openflyover' when nothing is left. */
export function videoFileName(name: string, extension: string): string {
  const safe = name
    .replace(/\s+/g, ' ')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/^[\s.-]+|[\s.]+$/g, '')
  return `${safe || 'openflyover'}${extension}`
}

/** Base name of a still image: `<name> <progress in %>`, e.g. 'Tour 42 %'. */
export function stillBaseName(name: string, progress: number): string {
  return `${name} ${Math.round(progress * 100)} %`
}

/** Base name of an extract of the film (« Seulement la zone de lecture »): `<name> extrait`. */
export function extractBaseName(name: string): string {
  return `${name} extrait`
}

/** Base name of a « Boucle »: `<name> boucle`. */
export function loopBaseName(name: string): string {
  return `${name} boucle`
}

/** Base name of the overlay alone: `<name> habillage`. */
export function overlayBaseName(name: string): string {
  return `${name} habillage`
}

/** Short side and frame rate of a « Brouillon rapide ». */
export const DRAFT_SHORT_SIDE = 360
export const DRAFT_FPS = 15

/**
 * « Brouillon rapide »: the same film (duration, pacing, overlay and texts, aspect) made cheap, to check the framing,
 * the pacing and the texts before the final render. Only the request changes: the user's settings are not touched.
 */
export function draftRequest(request: Omit<ExportRequest, 'id'>): Omit<ExportRequest, 'id'> {
  const scale = Math.min(1, DRAFT_SHORT_SIDE / Math.min(request.width, request.height))
  // even sizes: the video encoders refuse odd ones
  const even = (n: number) => Math.max(2, 2 * Math.round((n * scale) / 2))
  return {
    ...request,
    // 360 on the short side, about 1/9 of the pixels of a 1080p film; same aspect, so the overlay keeps its layout
    width: even(request.width),
    height: even(request.height),
    // half the frames of 30 i/s or fewer: the pacing still reads
    fps: Math.min(request.fps, DRAFT_FPS),
    // the lowest tier: the lowest clouds and bitrate (the clouds chosen by hand and the sub-frames: `draft`)
    quality: 'standard',
    // a bitrate set by hand for the final film would be far too large for this size
    ...(request.encoding && { encoding: { ...request.encoding, bitrateMbps: null } }),
    // a draft is not continued after a failure: it is quick to start again
    resumeStored: false,
    baseName: `${request.baseName} brouillon`,
    draft: true,
  }
}

let nextId = 1

const IDLE = {
  phase: 'idle' as ExportPhase,
  request: null,
  cancelRequested: false,
  frame: 0,
  frameCount: 0,
  skipped: 0,
  reportedAt: 0,
  msPerFrame: null,
  etaS: null,
  result: null,
  error: null,
  resumeFrom: null,
  timings: EMPTY_TIMINGS,
  tiles: null,
}

function revoke(result: ExportResult | null): void {
  if (result?.url) URL.revokeObjectURL(result.url)
}

/** A request that will not run: its destination file is removed. */
function drop(request: Pick<ExportRequest, 'destination'> | null): void {
  void request?.destination?.discard().catch(() => undefined)
}

/** Above this estimate, a film kept in memory (about twice its size at the end) may exhaust the tab (computers). */
export const MEMORY_WARN_BYTES = DESKTOP_BUDGET.memoryWarnBytes

/** The size estimate warns: a large film that cannot be written straight to disk (phones and tablets: from 250 MB). */
export function warnsInMemory(estimatedBytes: number, streamsToDisk: boolean, limit = deviceBudget().memoryWarnBytes): boolean {
  return !streamsToDisk && estimatedBytes > limit
}

/**
 * Where a film goes: `start: false` when the user closed the save dialog; `destination` when it is written while
 * encoding; neither in memory (no streaming here, or the dialog failed). Call it from the click that starts the
 * export: the browser's picker needs that gesture.
 */
export async function chooseVideoDestination(
  platform: Pick<Platform, 'capabilities' | 'createWritableFile'>,
  fileName: string,
): Promise<{ start: boolean; destination?: WritableFile }> {
  if (!platform.capabilities.canStreamToDisk) return { start: true }
  try {
    const destination = await platform.createWritableFile({ fileName })
    return destination ? { start: true, destination } : { start: false }
  } catch (error) {
    console.warn('[export] écriture directe impossible, film gardé en mémoire :', error)
    showToast({ kind: 'info', text: t('export.store.directFailed') })
    return { start: true }
  }
}

/** Seconds per frame and per megapixel of a finished film, null when nothing was measured. */
export function filmRate(timings: ExportTimings, frameCount: number, width: number, height: number): number | null {
  const spentMs = timings.renderMs + timings.waitMs + timings.encodeMs
  const megapixels = (width * height) / 1e6
  return frameCount > 0 && spentMs > 0 && megapixels > 0 ? spentMs / 1000 / frameCount / megapixels : null
}

export const useExportStore = create<ExportState>()((set, get) => ({
  ...IDLE,
  secondsPerMegapixel: null,

  start(request) {
    if (isExportBusy(get().phase)) return drop(request)
    revoke(get().result)
    set({ ...IDLE, phase: 'starting', request: { ...request, id: nextId++ } })
  },

  cancel() {
    const { phase, request } = get()
    // not picked up by a controller yet: nothing to stop
    if (phase === 'starting') {
      drop(request)
      set({ phase: 'canceled', request: null })
    } else if (phase === 'rendering' || phase === 'finalizing') set({ cancelRequested: true })
  },

  reset() {
    if (isExportBusy(get().phase)) return
    revoke(get().result)
    set({ ...IDLE })
  },

  takeResult() {
    const { result } = get()
    if (result) set({ result: null })
    return result
  },

  begin(id, frameCount, now) {
    const { phase, request } = get()
    if (phase !== 'starting' || request?.id !== id) return false
    set({ phase: 'rendering', frame: 0, frameCount, skipped: 0, reportedAt: now, msPerFrame: null, etaS: null, timings: EMPTY_TIMINGS, tiles: null })
    return true
  },

  reportFrame(frame, now, timings) {
    const { request, reportedAt, frameCount, skipped, frame: before, msPerFrame } = get()
    // the frames held on the first and last images repeat one image, for next to nothing: out of the pace and of what is left
    const held = (seconds = 0) => (request?.overlayOnly ? 0 : Math.round(seconds * (request?.fps ?? 0)))
    const opening = Math.max(0, held(request?.holdStartS) - skipped)
    const total = Math.max(1, frameCount - opening - held(request?.holdEndS))
    const counted = (f: number) => Math.min(f, total, Math.max(1, f - opening))
    const done = counted(frame)
    const frames = done - counted(before)
    const pace = frames > 0 ? framePace(msPerFrame, now - reportedAt, frames, done) : msPerFrame
    set({
      frame,
      reportedAt: now,
      msPerFrame: pace,
      etaS: pace === null ? null : (pace * (total - done)) / 1000,
      ...(timings && { timings: { ...timings } }),
    })
  },

  reportTiles(done, total) {
    const { tiles } = get()
    if (tiles?.done !== done || tiles.total !== total) set({ tiles: { done, total } })
  },

  finalizing() {
    set({ phase: 'finalizing', etaS: null })
  },

  complete(result) {
    const { request, timings, frameCount, secondsPerMegapixel } = get()
    // a draft's speed says nothing of the final film's
    const rate = request && !request.still && !request.draft ? filmRate(timings, frameCount, request.width, request.height) : null
    set({ phase: 'done', request: null, cancelRequested: false, etaS: null, result, secondsPerMegapixel: rate ?? secondsPerMegapixel })
  },

  fail(message, resumeFrom = null) {
    set({ phase: 'error', request: null, cancelRequested: false, etaS: null, error: message, resumeFrom })
  },

  canceled() {
    set({ phase: 'canceled', request: null, cancelRequested: false, etaS: null })
  },
}))

/**
 * `reportFrame` at most every `interval` ms: each store update re-renders the panels that show the progress, which the
 * export's main thread pays for. `force`: the last frame, or before the export ends (the history reads the timings).
 */
export function throttledReporter(interval = REPORT_INTERVAL_MS) {
  let last = -Infinity
  return (frame: number, now: number, timings?: ExportTimings, force = false): void => {
    if (!force && now - last < interval) return
    last = now
    useExportStore.getState().reportFrame(frame, now, timings)
  }
}

/** Back to the initial state (tests). */
export function resetExportStore(): void {
  revoke(useExportStore.getState().result)
  useExportStore.setState({ ...IDLE, secondsPerMegapixel: null })
}

// ---------------------------------------------------------------------------
// Drape flushes
// ---------------------------------------------------------------------------

/** Runs a pending debounced re-drape now; returns true when there was one. */
export type DrapeFlush = () => boolean

const drapeFlushes = new Set<DrapeFlush>()

/** Scene components with a debounced re-drape register it here (returns the unregister function). */
export function registerDrapeFlush(flush: DrapeFlush): () => void {
  drapeFlushes.add(flush)
  return () => {
    drapeFlushes.delete(flush)
  }
}

/**
 * A full day is being rendered: under a clear sky, whatever the weather. The clouds of one hour would show through those
 * of the next, over the track and its labels, and an overcast day has no light to show.
 */
export function showsFullDay({ request }: Pick<ExportState, 'request'>): boolean {
  return request?.still?.hours !== undefined || request?.loop !== undefined
}

let sunHour: number | null = null
/** Solar hour the scene is lit at for one render of a full day, in place of the sun of the film; null: the film's. */
export function setExportSunHour(hour: number | null): void {
  sunHour = hour
}
export const exportSunHour = (): number | null => sunHour

let loopTimeS: number | null = null
/** Seconds into the turn of a « Boucle », which the playback time does not follow: the labels fade by it. Null: no loop. */
export function setExportLoopTime(timeS: number | null): void {
  loopTimeS = timeS
}
export const exportLoopTime = (): number | null => loopTimeS

/** « Boucle » in the preview: its first frame, as `settings.loop` frames it. */
export interface LoopPreview {
  /** null while the relief it is chosen on loads, or without a track; undefined once another call took over */
  show(aspect: number): Promise<LoopLimits | null | undefined>
  hide(): void
}
let loopPreview: LoopPreview | null = null
/** The scene (ExportController) says how to show it, for the export panel outside the canvas; returns the unregistration. */
export function registerLoopPreview(preview: LoopPreview): () => void {
  loopPreview = preview
  return () => {
    if (loopPreview === preview) loopPreview = null
  }
}
export const currentLoopPreview = (): LoopPreview | null => loopPreview

let drapesOnHold = false
/** A video export holds the timed re-drapes (`DebounceOptions.hold`): they run once per frame, at `flushDrapes`. */
export function holdDrapes(on: boolean): void {
  drapesOnHold = on
}
export const drapesHeld = (): boolean => drapesOnHold

/** Run every pending re-drape now; true when at least one ran (the scene must be rendered again). */
export function flushDrapes(): boolean {
  let flushed = false
  for (const flush of drapeFlushes) flushed = flush() || flushed
  return flushed
}
