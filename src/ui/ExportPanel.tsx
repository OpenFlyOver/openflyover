import { deviceBudget } from '../core/deviceBudget'
import { errorMessage } from '../core/errors'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  batchProgressLabel,
  batchSummary,
  buildBatchJobs,
  estimateBatch,
  formatKey,
  trackFiles,
  trackFraction,
  trackProgressLabel,
  useBatchStore,
  type BatchContext,
  type BatchJobState,
  type TrackRunState,
} from '../export/batch'
import { currentReport } from '../export/guard'
import { useQueueStore } from '../export/queue'
import { copyText, showDiagnostic } from '../export/diagnostic'
import { deviceBitrateCap, soundCodecFor, targetBitrate, type CodecCandidate } from '../export/encoder'
import { containerFor, encodableCodecs, exportCodec } from '../export/nativeEncoder'
import { estimateRenderSeconds, lastFilm, layersRatio, rateFromHistory } from '../export/history'
import { useExportHistory } from '../export/historyStore'
import { LOOP_MIN_FPS, LOOP_S, loopLight } from '../export/dayLoop'
import type { LoopLimits } from '../export/dayView'
import { CAMERA_RANGES } from '../flyover/cameraSettings'
import { exceedsTarget, speedUps, targetMinutesPerFilmMinute } from '../export/renderTarget'
import { getSettingsHistory } from '../project/history'
import { CLOUD_QUALITY_NAMES, QUALITY_NAMES, effectiveRender, isCustomised } from '../export/qualityTier'
import { t, t as translate, useT } from '../i18n'
import type { MessageKey } from '../i18n'
import { localDate } from '../film/days'
import { MIX_CHANNELS, MIX_SAMPLE_RATE } from '../film/audio'
import { LOUDNESS_TARGETS_LUFS } from '../film/loudness'
import { clipHasSound } from '../film/model'
import {
  AUDIO_BITRATES_KBPS,
  BITRATE_RANGE_MBPS,
  filmExtent,
  type FilmWindow,
  KEYFRAME_INTERVALS_S,
  NAME_TEMPLATE_MAX,
  PLATFORM_PRESETS,
  VIDEO_ASPECTS,
  VIDEO_CODEC_CHOICES,
  VIDEO_FPS,
  VIDEO_RESOLUTIONS,
  buildFrameSchedule,
  exportDeviceNote,
  exportResolutionNote,
  expandNameTemplate,
  fitsDevice,
  platformPresetOf,
  videoEncoding,
  videoSize,
  withPlatformPreset,
  type PlatformPresetId,
  type VideoCodecChoice,
  type VideoQuality,
  type VideoSettings,
  DEFAULT_LOOP,
} from '../export/schedule'
import {
  chooseVideoDestination,
  draftRequest,
  isExportBusy,
  extractBaseName,
  loopBaseName,
  overlayBaseName,
  useExportStore,
  videoFileName,
  warnsInMemory,
  type ExportRequest,
  type ExportResult,
  currentLoopPreview,
} from '../export/store'
import { getPlatform, videoEncoderMissingHint } from '../platform'
import { shareSaveLabel } from '../platform/platform'
import { canPickFolder, pickFolder, pickReadableFolder, type ReadableFolder, type WritableFolder } from '../platform/folder'
import { creditsDescription } from '../overlay/data'
import { currentCreditSources } from '../overlay/exportOverlay'
import { posterDay, startPoster } from '../poster/export'
import { PosterPanel } from '../poster/PosterPanel'
import { formatFilmTime } from '../film/timeline'
import { clampWorkArea } from '../film/workArea'
import { useFilmClock } from '../scene/usePacing'
import { useAppStore } from '../state/store'
import type { Settings } from '../state/store'
import { ExportHistory } from './ExportHistory'
import { RenderQueue } from './RenderQueue'
import { ModifiedMarker } from './ModifiedMarker'
import { InfoTip, ModeGate, ModeHint, RangeField, SettingRow } from './PanelSection'
import { useModeShows } from './uiMode'
import type { SettingPath } from '../project/apply'
import { formatBytes, formatDegrees, formatNumber, formatShort } from './format'
import { saveExportedFile } from './projectActions'
import { effectiveProjectName } from './shell'
import { AspectIcon, Icon } from './icons'
import { withShortcut } from './shortcuts'
import { showToast } from './toast'
import { Button, Checkbox, Chip, Modal, Radio, RadioGroup, Select, TextField, Tip } from './primitives'
import { useCoarsePointer } from './primitives/coarse'

const QUALITIES: { value: VideoQuality; label: string }[] = [
  {
    value: 'standard',
    get label() {
      return QUALITY_NAMES.standard
    },
  },
  {
    value: 'high',
    get label() {
      return QUALITY_NAMES.high
    },
  },
  {
    value: 'max',
    get label() {
      return QUALITY_NAMES.max
    },
  },
]

const CODEC_LABELS: Record<string, string> = {
  'mp4/avc': 'MP4 (H.264)',
  'mp4/hevc': 'MP4 (HEVC)',
  'mp4/av1': 'MP4 (AV1)',
  'webm/vp9': 'WebM (VP9)',
  'webm/vp8': 'WebM (VP8)',
  'png/png': 'PNG',
  png: 'PNG',
  jpeg: 'JPEG',
}

/** 75 -> "1 min 15 s", 42 -> "42 s" */
function formatClock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return `${s} s`
  return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`
}

/** 1510 -> "25 min" (at least 1) */
function formatMinutes(seconds: number): string {
  return `${Math.max(1, Math.round(seconds / 60))} min`
}

/** bytes -> "12,3 Mo" ("12.3 MB") */
function formatMegabytes(bytes: number): string {
  return t('format.megabytes', { value: formatNumber(bytes / 1e6, 1) })
}

/** bytes -> "1,5 Go" or "250 Mo" (limit of the in-memory warning) */
const formatLimit = formatBytes

/** Phones without a save picker hand the file to the share sheet, which needs a tap: no automatic download there. */
function sharesFiles(): boolean {
  const { isDesktop, sharesFiles } = getPlatform().capabilities
  return !isDesktop && !!sharesFiles
}

/** The film or image just exported, handed to the share sheet: read back from the disk where it was written there, else from memory. */
async function shareResult(result: ExportResult): Promise<void> {
  try {
    const file = result.file ? await result.file() : new File([await (await fetch(result.url!)).blob()], result.fileName, { type: result.mimeType })
    await getPlatform().shareFile?.(file)
  } catch {
    showToast({ kind: 'error', text: translate('export.panel.shareFailed') })
  }
}

/** Start a download of an object URL (the share sheet on phones, from a tap). */
function download(url: string, fileName: string): void {
  if (getPlatform().capabilities.isDesktop) return void saveExportedFile(url, fileName)
  if (sharesFiles())
    return void getPlatform()
      .saveUrl(url, { fileName })
      .catch(() => showToast({ kind: 'error', text: translate('export.panel.shareFailed') }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.append(link)
  link.click()
  link.remove()
}

/** Codec the browser would use for a size / rate / quality / encoding (`key`), null when it can encode none. */
interface CodecProbe {
  key: string
  codec: CodecCandidate | null
}

const CODEC_CHOICE_LABELS: Record<VideoCodecChoice, string> = {
  get auto() {
    return t('export.panel.codec.auto')
  },
  avc: 'H.264 (MP4)',
  hevc: 'HEVC (MP4)',
  vp9: 'VP9 (WebM)',
  av1: 'AV1 (MP4)',
}

/** « 0,5 s », « 2 s » */
const seconds = (s: number) => `${formatNumber(s, s % 1 === 0 ? 0 : 1)} s`

/** The panel of a mode in the dock: its fields in a column under a sticky header (the dock scrolls). */
const PANEL = 'flex flex-col gap-3 px-4 pb-4 *:shrink-0'
/**
 * What the « Encodage » group sets: shown from « Expert » on, or while one of them is not at its default. The codec is judged
 * apart (`codecMatters`): the platform presets, and so the automatic film, set H.264, which is no choice made by hand.
 */
const ENCODING_PATHS: SettingPath[] = [
  'video.manualBitrate',
  'video.bitrateMbps',
  'video.keyframeIntervalS',
  'video.audioKbps',
  'video.normalizeLoudness',
  'video.loudnessLufs',
]

/** « Image », « Encodage », « Rendu »: a small caps heading over a hairline, the fields of the group under it. */
const GROUP = 'panel-subtitle mt-3 border-t border-edge pt-2'
/** Duration, images, codec and size on one tinted line. */
const SUMMARY = 'rounded-sm bg-surface-card px-3 py-2 text-body font-semibold text-text-1 tabular-nums'
/** The export stopped (encoder, tiles): kept in view with its report, not only in a toast. */
const ERROR = 'rounded-sm border-l-[3px] border-brand bg-accent-tint px-3 py-2'
/** A format of the picture: a framed icon over its ratio, tinted when chosen. */
const TILE = 'group block min-w-0 data-[disabled=true]:opacity-45 in-[fieldset:disabled]:opacity-45'
const TILE_LABEL =
  'relative flex min-w-0 flex-1 cursor-pointer flex-col items-center justify-start gap-0.5 rounded-sm border border-edge bg-surface-control px-1 pt-2 pb-1.5 text-text-1 transition-ui ' +
  'hover:border-text-1 data-[selected=true]:border-brand data-[selected=true]:bg-accent-tint data-[selected=true]:shadow-[inset_0_0_0_1px_var(--accent)] ' +
  'data-[focus-visible=true]:outline-2 data-[focus-visible=true]:outline-offset-2 data-[focus-visible=true]:outline-brand ' +
  'group-data-[disabled=true]:cursor-not-allowed in-[fieldset:disabled]:cursor-not-allowed'

/**
 * Header of a mode panel (title, « modifié » marker of `modified` if given, close): the one bar of the drawer that stays
 * in sight. On a portrait phone the sheet handle has the title and « Terminé »: the bar shows only the marker, when there is one.
 */
function DockHead({ id, modified, busy, onClose }: { id: string; modified?: (keyof Settings)[]; busy: boolean; onClose?: () => void }) {
  const t = useT()
  return (
    <div className="panel-head phone:min-h-0 phone:justify-end phone:py-0">
      <h2 id={id} className="panel-title flex-1 phone:sr-only">
        {t('export.panel.title')}
      </h2>
      {modified && <ModifiedMarker keys={modified} label={t('export.panel.title')} disabled={busy} />}
      {onClose && (
        <Tip text={withShortcut(t('common.close'), 'export')} align="end">
          <Button variant="icon" className="-mr-1.5 phone:hidden" onClick={onClose} aria-label={t('export.panel.close')}>
            <Icon name="x" size={18} />
          </Button>
        </Tip>
      )}
    </div>
  )
}

/**
 * The bar and the line of a film being exported (tiles fetched, frames, pace, time left). It reads the frame counter
 * itself: the counter moves four times a second, and the panel around it (every setting of the export) stays as it is.
 */
function ExportProgress() {
  const t = useT()
  const { phase, frame, frameCount, etaS, msPerFrame, tiles } = useExportStore(
    useShallow((s) => ({ phase: s.phase, frame: s.frame, frameCount: s.frameCount, etaS: s.etaS, msPerFrame: s.msPerFrame, tiles: s.tiles })),
  )
  // the tiles of the film fetched before its first frame (`export/tilePreload.ts`)
  const preloading = phase === 'rendering' && frame === 0 && tiles !== null && tiles.total > 0
  // the pace of the remaining time: the two figures of the line agree
  const secondsPerImage = etaS !== null && msPerFrame !== null && frameCount > frame ? msPerFrame / 1000 : null
  // time since « Exporter » (this line is mounted with the export), one tick a second
  const [since] = useState(() => performance.now())
  const [now, setNow] = useState(since)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(performance.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const elapsed = t('export.panel.elapsed', { time: formatClock((now - since) / 1000) })
  return (
    <>
      <progress
        className="progress-bar"
        aria-label={t('export.panel.progressAria')}
        {...(preloading ? { max: tiles.total, value: tiles.done } : { max: Math.max(1, frameCount), value: phase === 'finalizing' ? frameCount : frame })}
      />
      <div className="flex items-start gap-1">
        <p className="type-hint flex-1 tabular-nums" data-testid="export-progress-line">
          {[
            elapsed,
            phase === 'finalizing'
              ? t('export.panel.announceFinalizing')
              : phase === 'starting'
                ? t('export.panel.preparing')
                : preloading
                  ? t('export.panel.preloading', { done: formatNumber(tiles.done), total: formatNumber(tiles.total) })
                  : [
                      t('export.panel.progress', { frame: formatNumber(frame), total: formatNumber(frameCount) }),
                      secondsPerImage !== null && t('export.panel.speedPerImage', { value: formatNumber(secondsPerImage, 1) }),
                      etaS !== null && t('export.panel.eta', { time: formatClock(etaS) }),
                    ]
                      .filter(Boolean)
                      .join(' · '),
          ].join(' · ')}
        </p>
        <InfoTip text={`${t('export.panel.frozen')} ${t('export.queue.background')}`} />
      </div>
    </>
  )
}

/**
 * "Exporter" drawer, « Vidéo » mode, in sections: « Format » (platforms, safety margins, aspect tiles, resolution, frame rate), « Encodage »
 * (bitrate of the quality or chosen by hand, codec and container, key frames, sound), « Rendu » (the quality's render
 * tier), then the overlay alone, the estimate, start / cancel, progress, error and download. The still image is in the
 * « Affiche » mode.
 */
function VideoExportPanel({ onClose, modes, hidden, extent, extract }: ModePanelProps) {
  const t = useT()
  const video = useAppStore((s) => s.settings.video)
  const clouds = useAppStore((s) => s.settings.clouds)
  const atmosphere = useAppStore((s) => s.settings.atmosphere)
  const lens = useAppStore((s) => s.settings.lens)
  const snow = useAppStore((s) => s.settings.snow.mode)
  const forest = useAppStore((s) => s.settings.forest)
  const customised = useAppStore((s) => isCustomised(s.settings))
  // film length and progress at each film time, with the slow-downs and pauses of the preview
  const pacing = useFilmClock()
  const durationS = pacing.totalTime()
  const trackName = useAppStore((s) => s.tracks[0]?.name)
  const projectName = useAppStore((s) => s.projectName)
  const startTime = useAppStore((s) => s.tracks[0]?.stats.startTime)
  const utcOffsetMin = useAppStore((s) => s.tracks[0]?.utcOffsetMin)
  const setSetting = useAppStore((s) => s.setSetting)
  // only what the panel draws: `cancelRequested`, `request`… changing does not redraw it
  // (the frame counter is not among them: `ExportProgress` reads it, so the whole panel is not drawn again at each report)
  const { phase, result, error, resumeFrom } = useExportStore(
    // the failure of a « Boucle » is told, and tried again, in its own mode
    useShallow((s) => ({ phase: s.phase, result: s.result, error: s.request?.loop ? null : s.error, resumeFrom: s.resumeFrom })),
  )
  const id = useId()
  /** « Habillage seul »: the overlay alone, transparent WebM to lay over one's own footage */
  const [overlayOnly, setOverlayOnly] = useState(false)
  /** « Séquence d'images PNG »: one PNG per frame in a folder, no sound, instead of a video */
  const [sequence, setSequence] = useState(false)
  // what the output ignores: a PNG sequence is not encoded, neither it nor the overlay alone has sound
  const pngSequence = sequence && !overlayOnly
  const silent = overlayOnly || pngSequence
  // the film has music or a clip with sound: without them « Son » and « Volume » change nothing
  const hasSound = useAppStore((s) => s.settings.film.audio.length > 0 || s.settings.film.media.some(clipHasSound))
  const downloadedRef = useRef<ExportResult | null>(null)
  const streams = getPlatform().capabilities.canStreamToDisk
  // no video encoder here (neither WebCodecs nor the desktop's ffmpeg): « Encodage » sets nothing, the alert below says why
  const videoEncoder = getPlatform().capabilities.videoEncoder
  const encodes = videoEncoder === 'webcodecs' || videoEncoder === 'native'

  const busy = isExportBusy(phase)
  const { width, height } = videoSize(video.aspect, video.resolution)
  const resolutionNote = exportResolutionNote(video.resolution)
  // the overlay alone has no terrain, forest or shadow to save
  const deviceNote = overlayOnly ? null : exportDeviceNote()
  const encoding = videoEncoding(video)
  const totalFrames = buildFrameSchedule({
    durationS,
    fps: video.fps,
    ...filmExtent(extract),
    // a PNG sequence holds no frame at the ends (`start`)
    ...(pngSequence && { holdStartS: 0, holdEndS: 0 }),
  }).length
  // the time of the film at the speed of the last one rendered (this session's, else the history's): known before the first film of a session
  const measuredRate = useExportStore((s) => s.secondsPerMegapixel)
  const history = useExportHistory((s) => s.entries)
  const rate = measuredRate ?? rateFromHistory(history)
  // that film's forests and snow against the ones to render (every film of a session is in the history; an older film may have no record of them: no correction)
  const layers = layersRatio(lastFilm(history)?.settings ?? {}, { snow, forest: { enabled: forest.enabled, density: forest.density } })
  const renderS = rate === null || overlayOnly ? null : estimateRenderSeconds(rate, totalFrames, width, height, layers)
  // above the target for this device (10 min of rendering per minute of film on a phone, 30 on a computer): say so and offer what is faster
  const filmS = totalFrames / video.fps
  const deviceKind = deviceBudget().kind
  const overTarget = exceedsTarget(renderS, deviceKind, filmS)
  const faster = overTarget ? speedUps({ atmosphere, clouds, lens, video }, deviceBudget().maxExportShortSide) : []

  // Ask the browser which codec it can use at this size (H.264 may refuse large or tall frames).
  const probeKey = `${width}x${height}@${video.fps}/${video.quality}/${encoding.codec}/${encoding.bitrateMbps ?? ''}${overlayOnly ? '/alpha' : ''}`
  const [probe, setProbe] = useState<CodecProbe | null>(null)
  useEffect(() => {
    let alive = true
    const options = { width, height, fps: video.fps, quality: video.quality, encoding: videoEncoding(video), transparent: overlayOnly }
    void exportCodec(options).then((codec) => {
      if (alive) setProbe({ key: probeKey, codec })
    })
    return () => {
      alive = false
    }
  }, [probeKey, width, height, video, overlayOnly])
  const codec = probe?.key === probeKey ? probe.codec : undefined
  // a film with sound in a browser that cannot encode it: said before the render, not in the result
  const soundContainer = codec && hasSound && !silent ? codec.container : null
  const soundKey = soundContainer && `${soundContainer}/${video.audioKbps}`
  const [soundless, setSoundless] = useState<string | null>(null)
  useEffect(() => {
    if (!soundContainer) return undefined
    let alive = true
    const mix = { sampleRate: MIX_SAMPLE_RATE, channels: MIX_CHANNELS }
    void soundCodecFor(soundContainer, mix, videoEncoding(video)).then((found) => alive && setSoundless(found ? null : soundKey))
    return () => {
      alive = false
    }
  }, [soundContainer, soundKey, video])
  // the codec brings « Encodage » into the lower modes when it was chosen, or when the device cannot encode it (the alert then sends to it)
  const codecMatters = video.codec !== 'auto' && (video.codec !== 'avc' || (codec === null && !overlayOnly))
  // the codecs « Encodage » offers: those this device encodes at this size
  const codecsKey = `${width}x${height}@${video.fps}/${video.quality}/${encoding.bitrateMbps ?? ''}`
  const [codecs, setCodecs] = useState<{ key: string; list: VideoCodecChoice[] } | null>(null)
  useEffect(() => {
    let alive = true
    void encodableCodecs({ width, height, fps: video.fps, quality: video.quality, encoding: videoEncoding(video) }).then((list) => {
      if (alive) setCodecs({ key: codecsKey, list })
    })
    return () => {
      alive = false
    }
  }, [codecsKey, width, height, video])
  const offered = codecs?.key === codecsKey ? codecs.list : (['auto'] as VideoCodecChoice[])
  const encodeOptions = { width, height, fps: video.fps, quality: video.quality, encoding }
  // no size estimate for the overlay alone: mostly empty frames come out far below the bitrate
  const estimatedBytes = codec && !overlayOnly ? (targetBitrate(encodeOptions, codec.codec) * totalFrames) / video.fps / 8 : 0
  // target video bitrate (H.264 until the codec is known), shown in « Encodage »
  const bitrate = targetBitrate(encodeOptions, codec?.codec ?? 'avc')
  const presetBitrate = targetBitrate({ ...encodeOptions, encoding: { ...encoding, bitrateMbps: null } }, codec?.codec ?? 'avc')
  // phones and tablets keep the film in memory: its bitrate has a ceiling (the line shows the real one)
  const bitrateCapped = bitrate < targetBitrate(encodeOptions, codec?.codec ?? 'avc', Infinity)

  // Download the film automatically once it is ready (the link stays available), and say so.
  useEffect(() => {
    if (!result || downloadedRef.current === result) return
    downloadedRef.current = result
    // a batch saves its files itself
    if (useBatchStore.getState().phase === 'running') return
    const { url, fileName } = result
    // written straight to disk: already saved
    if (url === null) return void showToast({ kind: 'success', text: translate('export.panel.readyDisk', { fileName }) })
    const share = sharesFiles()
    if (!share) download(url, fileName)
    const image = result.mimeType.startsWith('image/')
    const label = share ? shareSaveLabel() : getPlatform().capabilities.isDesktop ? translate('export.panel.save') : translate('export.panel.downloadAgain')
    const action = { label, run: () => download(url, fileName) }
    if (image && !share) showToast({ kind: 'success', text: translate('export.panel.imageReady') })
    else showToast({ kind: 'success', text: image ? translate('export.panel.imageReady') : translate('export.panel.videoReady'), action })
  }, [result])

  useEffect(() => {
    if (useBatchStore.getState().phase === 'running') return
    // an error is told once, in the panel (`role="alert"`, with its « Reprendre » and report buttons), not again as a toast
    if (phase === 'canceled') showToast({ kind: 'info', text: translate('export.panel.canceled') })
  }, [phase])

  const update = (patch: Partial<VideoSettings>) => setSetting('video', { ...video, ...patch })
  // one click on a platform: its format as one undo step
  const applyPlatform = (id: PlatformPresetId) => {
    const next = withPlatformPreset(video, id)
    getSettingsHistory().transaction(() => setSetting('video', next))
    if (next.aspect !== video.aspect) useAppStore.getState().setFreeFraming(false)
  }
  // what the quality makes the export use (the clouds chosen by hand win over it)
  const tier = effectiveRender(video.quality, clouds)
  // the clouds chosen by hand: nothing to the overlay alone, which has no sky
  const custom = customised && !overlayOnly

  const lastDraft = useRef(false)
  const start = (options?: { resume?: boolean; draft?: boolean }) => {
    const asSequence = sequence && !overlayOnly
    if (!trackName || (!codec && !asSequence)) return
    const named = expandNameTemplate(
      video.nameTemplate,
      {
        project: effectiveProjectName(projectName, trackName),
        track: trackName,
        format: video.aspect.replace(':', 'x'),
        resolution: video.resolution,
        fps: String(video.fps),
        // the date of the outing where it was recorded, not in UTC (a morning start at 01:00 local is still that day)
        date: localDate(startTime ?? Date.now(), startTime === undefined ? undefined : utcOffsetMin),
      },
      trackName,
    )
    const whole = overlayOnly ? overlayBaseName(named) : named
    const baseName = extract ? extractBaseName(whole) : whole
    if (asSequence) {
      // the folder is asked now (the browser's picker needs this click); the frames go straight into it, without the holds
      void pickFolder(getPlatform().capabilities).then((folder) => {
        if (!folder) return
        useExportStore.getState().start({
          width,
          height,
          fps: video.fps,
          quality: video.quality,
          encoding,
          durationS,
          progressAt: pacing.progressAtTime,
          ...filmExtent(extract),
          holdStartS: 0,
          holdEndS: 0,
          baseName: extract ? extractBaseName(named) : named,
          sequence: { folder },
        })
      })
      return
    }
    const film: Omit<ExportRequest, 'id'> = {
      width,
      height,
      fps: video.fps,
      quality: video.quality,
      encoding,
      durationS,
      progressAt: pacing.progressAtTime,
      ...filmExtent(extract),
      baseName,
      overlayOnly,
      // an extract keeps no frame to resume, and never takes up the stored frames of the whole film
      resumeStored: options?.resume === true && !extract,
    }
    // « Réessayer » after a failed draft makes a draft again
    lastDraft.current = options?.draft === true
    const request = options?.draft ? draftRequest(film) : film
    // asked now: the browser's save picker needs this click
    const fileName = videoFileName(request.baseName, `.${codec!.container}`)
    void chooseVideoDestination(getPlatform(), fileName).then(({ start: go, destination }) => {
      if (!go) return
      useExportStore.getState().start({ ...request, destination })
    })
  }

  // « Reprendre l'export » (ResumeOffer): the film starts again, from the last frame kept on this device
  const resumeRequested = useExportStore((s) => s.resumeRequested)
  useEffect(() => {
    // the film of the project: the overlay or the images alone are not kept
    if (!resumeRequested || busy || overlayOnly || sequence || !trackName || !codec) return
    useExportStore.setState({ resumeRequested: false })
    start({ resume: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `start` reads the panel's current state
  }, [resumeRequested, busy, overlayOnly, sequence, trackName, codec])

  const announcement =
    phase === 'starting' || phase === 'rendering' ? t('export.panel.announceRunning') : phase === 'finalizing' ? t('export.panel.announceFinalizing') : ''

  return (
    <section className={PANEL} aria-labelledby={`${id}-title`} aria-busy={busy} hidden={hidden}>
      <DockHead id={`${id}-title`} modified={['video']} busy={busy} onClose={onClose} />
      {modes}
      {extent}

      {/* a PNG sequence or the overlay alone, once chosen, stays in sight; above the groups it changes */}
      <ModeGate min="expert" also={sequence || overlayOnly}>
        <fieldset className="field min-w-0" disabled={busy}>
          <legend className="type-label">{t('export.history.row.output')}</legend>
          <RadioGroup
            wrap
            aria-label={t('export.history.row.output')}
            value={overlayOnly ? 'overlay' : pngSequence ? 'sequence' : 'video'}
            onChange={(output) => {
              setSequence(output === 'sequence')
              setOverlayOnly(output === 'overlay')
            }}
          >
            <Radio value="video">{t('export.panel.modeVideo')}</Radio>
            <Radio value="sequence" disabled={!canPickFolder(getPlatform().capabilities)}>
              {t('export.panel.sequence')}
            </Radio>
            <Radio value="overlay">{t('export.panel.overlayOnly')}</Radio>
          </RadioGroup>
          {!canPickFolder(getPlatform().capabilities) && <p className="type-hint">{t('export.panel.sequenceNeedsFolder')}</p>}
          {pngSequence && <p className="type-hint">{t('export.panel.sequenceHint')}</p>}
          {overlayOnly && <p className="type-hint">{t('export.panel.overlayOnlyHint')}</p>}
        </fieldset>
      </ModeGate>

      <h3 className={GROUP}>{t('export.panel.formatGroup')}</h3>
      <fieldset className="field min-w-0" disabled={busy}>
        <legend className="type-label flex items-center gap-1">
          {t('export.panel.platforms')}
          <InfoTip text={t('export.panel.platformsHint')} />
        </legend>
        <div className="chips">
          {PLATFORM_PRESETS.filter((preset) => fitsDevice(preset.video.resolution) || platformPresetOf(video) === preset.id).map((preset) => (
            <Chip key={preset.id} checked={platformPresetOf(video) === preset.id} disabled={busy} onChange={() => applyPlatform(preset.id)}>
              {preset.label}
            </Chip>
          ))}
        </div>
      </fieldset>
      <div className="flex items-center gap-1">
        <Checkbox checked={video.margins} disabled={busy} onChange={(margins) => update({ margins })}>
          {t('export.panel.margins')}
        </Checkbox>
        <InfoTip text={t('export.panel.marginsHint')} />
      </div>
      <ModeGate min="confirme" paths={['video.aspect', 'video.resolution', 'video.fps']}>
        <fieldset className="field min-w-0" disabled={busy}>
          <legend id={`${id}-proportions`} className="type-label">
            {t('export.panel.proportions')}
          </legend>
          <RadioGroup
            look="plain"
            className="grid grid-cols-3 gap-2"
            aria-labelledby={`${id}-proportions`}
            value={video.aspect}
            disabled={busy}
            onChange={(aspect) => {
              update({ aspect })
              useAppStore.getState().setFreeFraming(false)
            }}
          >
            {VIDEO_ASPECTS.map((a) => (
              <Radio key={a.id} value={a.id} className={TILE} labelClassName={TILE_LABEL} title={a.label}>
                <AspectIcon x={a.x} y={a.y} size={28} />
                <span className="text-hint font-semibold tabular-nums">{a.id}</span>
              </Radio>
            ))}
          </RadioGroup>
        </fieldset>

        <div className="field">
          <div className="flex items-center gap-1">
            <label className="type-label" htmlFor={`${id}-resolution`}>
              {t('export.panel.resolution')}
            </label>
          </div>
          <Select
            id={`${id}-resolution`}
            value={video.resolution}
            disabled={busy}
            aria-describedby={`${id}-size`}
            options={VIDEO_RESOLUTIONS.filter((r) => fitsDevice(r.id) || r.id === video.resolution).map((r) => ({ value: r.id, label: r.label }))}
            onChange={(resolution) => update({ resolution })}
          />
          <p id={`${id}-size`} className="type-hint">
            {[t('export.panel.size', { width: formatNumber(width), height: formatNumber(height) }), resolutionNote, deviceNote].filter(Boolean).join(' · ')}
          </p>
        </div>

        <fieldset className="field min-w-0" disabled={busy}>
          <legend className="type-label">{t('export.panel.fps')}</legend>
          <RadioGroup aria-label={t('export.panel.fps')} value={video.fps} onChange={(fps) => update({ fps })}>
            {VIDEO_FPS.map((fps) => (
              <Radio key={fps} value={fps}>
                {fps}
              </Radio>
            ))}
          </RadioGroup>
        </fieldset>
      </ModeGate>

      {(encodes || pngSequence) && (
        <ModeGate min="expert" paths={ENCODING_PATHS} also={pngSequence || codecMatters}>
          <h3 className={GROUP}>{t('export.panel.encodingGroup')}</h3>
          {pngSequence && <p className="type-hint">{t('export.panel.sequenceNoEncoding')}</p>}
          {!pngSequence && (
            <fieldset className="field min-w-0" disabled={busy}>
              <legend className="type-label">{t('export.panel.bitrate')}</legend>
              <RadioGroup
                aria-label={t('export.panel.bitrate')}
                value={video.manualBitrate ? 'manual' : 'quality'}
                // the manual one starts from the quality's bitrate, on the slider's steps
                onChange={(by) => update(by === 'manual' ? { manualBitrate: true, bitrateMbps: snapBitrate(presetBitrate / 1e6) } : { manualBitrate: false })}
              >
                <Radio value="quality">{t('export.panel.byQuality')}</Radio>
                <Radio value="manual">{t('export.panel.manual')}</Radio>
              </RadioGroup>
            </fieldset>
          )}
          {video.manualBitrate && !pngSequence && (
            <RangeField
              label={t('export.panel.manualBitrate')}
              min={BITRATE_RANGE_MBPS.min}
              // not above what this device keeps in memory (a computer that writes to disk has no ceiling)
              max={Math.max(BITRATE_RANGE_MBPS.min, Math.min(BITRATE_RANGE_MBPS.max, Math.floor(deviceBitrateCap() / 1e6)))}
              step={BITRATE_RANGE_MBPS.step}
              value={video.bitrateMbps}
              disabled={busy}
              format={(v) => `${formatNumber(v, 1)} Mbit/s`}
              onChange={(bitrateMbps) => update({ bitrateMbps })}
            />
          )}
          {!pngSequence && (
            <p className="type-hint">
              {[
                video.manualBitrate
                  ? t('export.panel.bitrateSuggest', { value: formatNumber(presetBitrate / 1e6, 1) })
                  : t('export.panel.bitrateFromQuality', { value: formatNumber(bitrate / 1e6, 1) }),
                bitrateCapped && t('export.panel.bitrateCapped', { value: formatNumber(bitrate / 1e6, 1) }),
              ]
                .filter(Boolean)
                .join(' ')}
            </p>
          )}

          {/* the overlay alone is always VP9 (WebM), whatever the codec chosen */}
          {!pngSequence && !overlayOnly && (
            <SettingRow label={t('export.panel.codec')} value={CODEC_CHOICE_LABELS[video.codec]} paths={['video.codec']}>
              <div className="field">
                <label className="type-label" htmlFor={`${id}-codec`}>
                  {t('export.panel.codecContainer')}
                </label>
                <Select
                  id={`${id}-codec`}
                  value={video.codec}
                  disabled={busy}
                  options={VIDEO_CODEC_CHOICES.filter((c) => offered.includes(c) || c === video.codec).map((c) => ({
                    value: c,
                    label: CODEC_CHOICE_LABELS[c],
                  }))}
                  onChange={(codec) => update({ codec })}
                />
                <p className="type-hint">{t('export.panel.codecHint')}</p>
              </div>
            </SettingRow>
          )}
          {!pngSequence && (
            <SettingRow
              label={t('export.panel.keyframes')}
              value={t('export.panel.keyframesValue', { value: seconds(video.keyframeIntervalS) })}
              paths={['video.keyframeIntervalS']}
            >
              <div className="field">
                <label className="type-label" htmlFor={`${id}-keyframes`}>
                  {t('export.panel.keyframesLabel')}
                </label>
                <Select
                  id={`${id}-keyframes`}
                  value={video.keyframeIntervalS}
                  disabled={busy}
                  options={KEYFRAME_INTERVALS_S.map((s) => ({ value: s, label: seconds(s) }))}
                  onChange={(keyframeIntervalS) => update({ keyframeIntervalS })}
                />
                <p className="type-hint">{t('export.panel.keyframesHint')}</p>
              </div>
            </SettingRow>
          )}
          {/* a silent output (a PNG sequence, the overlay alone) or a film without music nor sound clip has no sound to set */}
          {silent && hasSound && <p className="type-hint">{t(overlayOnly ? 'export.panel.overlayNoSound' : 'export.panel.sequenceNoSound')}</p>}
          {!silent && hasSound && (
            <>
              <SettingRow label={t('export.panel.sound')} value={`${video.audioKbps} kbit/s`} paths={['video.audioKbps']}>
                <div className="field">
                  <label className="type-label" htmlFor={`${id}-audio`}>
                    {t('export.panel.audioBitrate')}
                  </label>
                  <Select
                    id={`${id}-audio`}
                    value={video.audioKbps}
                    disabled={busy}
                    options={AUDIO_BITRATES_KBPS.map((k) => ({ value: k, label: `${k} kbit/s` }))}
                    onChange={(audioKbps) => update({ audioKbps })}
                  />
                  <p className="type-hint">{t('export.panel.audioHint')}</p>
                </div>
              </SettingRow>
              <SettingRow
                label={t('export.panel.loudness')}
                value={video.normalizeLoudness ? `${video.loudnessLufs} LUFS` : t('export.panel.loudnessOff')}
                paths={['video.normalizeLoudness', 'video.loudnessLufs']}
              >
                <div className="field">
                  <Checkbox checked={video.normalizeLoudness} disabled={busy} onChange={(normalizeLoudness) => update({ normalizeLoudness })}>
                    {t('export.panel.loudnessNormalize')}
                  </Checkbox>
                  {video.normalizeLoudness && (
                    <>
                      <label className="type-label" htmlFor={`${id}-loudness`}>
                        {t('export.panel.loudnessTarget')}
                      </label>
                      <Select
                        id={`${id}-loudness`}
                        value={video.loudnessLufs}
                        disabled={busy}
                        options={LOUDNESS_TARGETS_LUFS.map((lufs) => ({
                          value: lufs,
                          label: t(`export.panel.loudnessTarget${-lufs}` as MessageKey, { lufs }),
                        }))}
                        onChange={(loudnessLufs) => update({ loudnessLufs })}
                      />
                    </>
                  )}
                  <p className="type-hint">{t('export.panel.loudnessHint')}</p>
                </div>
              </SettingRow>
            </>
          )}
        </ModeGate>
      )}

      <ModeGate min="confirme" paths={['video.quality', 'clouds.quality']} also={overlayOnly}>
        <h3 className={GROUP}>{t('export.panel.renderGroup')}</h3>
        {/* the overlay alone renders no 3D view: the quality only sets its bitrate, and nothing once that is set by hand */}
        {overlayOnly && video.manualBitrate && <p className="type-hint">{t('export.panel.overlayNoScene')}</p>}
        {!(overlayOnly && video.manualBitrate) && (
          <fieldset className="field min-w-0" disabled={busy}>
            <legend className="type-label flex items-center gap-1">
              {custom ? t('export.panel.renderQualityCustom') : t('export.panel.renderQuality')}
              <InfoTip
                text={
                  overlayOnly
                    ? t('export.panel.overlayQualityBitrate')
                    : t(video.manualBitrate || pngSequence ? 'export.panel.tierHint' : 'export.panel.tierHintBitrate', {
                        clouds: CLOUD_QUALITY_NAMES[tier.cloudsQuality].toLowerCase(),
                        n: tier.maxSubFrames,
                      })
                }
              />
            </legend>
            <RadioGroup
              aria-label={custom ? t('export.panel.renderQualityCustom') : t('export.panel.renderQuality')}
              value={video.quality}
              onChange={(quality) => update({ quality })}
            >
              {QUALITIES.map((q) => (
                <Radio key={q.value} value={q.value}>
                  {q.label}
                </Radio>
              ))}
            </RadioGroup>
            {custom && <Button onClick={() => setSetting('clouds', { ...clouds, quality: 'auto' })}>{t('light.clouds.backToPreset')}</Button>}
          </fieldset>
        )}
      </ModeGate>

      <SettingRow
        min="expert"
        label={t('export.panel.nameTemplate')}
        value={video.nameTemplate === '' ? t('export.panel.nameTemplatePlaceholder') : video.nameTemplate}
        paths={['video.nameTemplate']}
      >
        <TextField
          label={t('export.panel.nameTemplate')}
          value={video.nameTemplate}
          placeholder={t('export.panel.nameTemplatePlaceholder')}
          maxLength={NAME_TEMPLATE_MAX}
          disabled={busy}
          onChange={(nameTemplate) => update({ nameTemplate })}
        />
        <p className="type-hint">{t('export.panel.nameTemplateHint')}</p>
      </SettingRow>

      <p className={SUMMARY} title={renderS === null ? t('export.panel.summaryTip') : `${t('export.panel.summaryTip')} ${t('export.panel.renderTimeTip')}`}>
        {[
          t('export.panel.summary', { duration: formatClock(totalFrames / video.fps), frames: formatNumber(totalFrames) }),
          sequence && !overlayOnly ? 'PNG' : codec && CODEC_LABELS[`${codec.container}/${codec.codec}`],
          estimatedBytes > 0 && !(sequence && !overlayOnly) && `≈ ${formatMegabytes(estimatedBytes)}`,
          renderS !== null && t('export.panel.renderTime', { time: formatClock(renderS) }),
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      {overTarget && renderS !== null && (
        <div className="field" role="status">
          <p className="type-hint">
            {t('export.panel.overTarget', {
              device: t(
                deviceKind === 'desktop'
                  ? 'export.panel.overTargetComputer'
                  : deviceKind === 'tablet'
                    ? 'export.panel.overTargetTablet'
                    : 'export.panel.overTargetPhone',
              ),
              time: formatMinutes(renderS),
              film: formatClock(filmS),
              target: formatMinutes(targetMinutesPerFilmMinute(deviceKind) * filmS),
            })}
          </p>
          {faster.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {faster.map((a) => (
                <Button
                  key={a.kind}
                  disabled={busy}
                  onClick={() =>
                    a.kind === 'quality'
                      ? update({ quality: a.quality })
                      : a.kind === 'size'
                        ? update({ resolution: a.resolution })
                        : setSetting('clouds', { ...clouds, quality: a.quality })
                  }
                >
                  {a.kind === 'quality'
                    ? `${t('export.panel.renderQuality')} (${QUALITY_NAMES[a.quality]})`
                    : a.kind === 'size'
                      ? `${t('export.panel.resolution')} (${VIDEO_RESOLUTIONS.find((r) => r.id === a.resolution)?.label ?? a.resolution})`
                      : `${t('export.history.detail.clouds')} (${CLOUD_QUALITY_NAMES[a.quality]})`}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}
      {!result && <CopyCreditsButton />}
      <ModeGate min="expert">{codec && streams && !silent && <p className="type-hint">{t('export.panel.direct')}</p>}</ModeGate>
      {codec && !pngSequence && warnsInMemory(estimatedBytes, streams) && (
        <p className="type-hint">
          {t(deviceBudget().kind === 'desktop' ? 'export.panel.memoryDesktop' : 'export.panel.memoryOther', {
            limit: formatLimit(deviceBudget().memoryWarnBytes),
          })}
        </p>
      )}
      {codec === null && overlayOnly && (
        <p className="type-hint" role="alert">
          {t('export.panel.noWebm', {
            width: formatNumber(width),
            height: formatNumber(height),
            hint: videoEncoderMissingHint() ?? t('export.panel.noWebmHint'),
          })}
        </p>
      )}
      {codec === null && !overlayOnly && !pngSequence && (
        <p className="type-hint" role="alert">
          {video.codec === 'auto'
            ? t('export.panel.noCodecAuto', {
                width: formatNumber(width),
                height: formatNumber(height),
                hint: videoEncoderMissingHint() ?? t('export.panel.noCodecAutoHint'),
              })
            : t('export.panel.noCodecChosen', { codec: CODEC_CHOICE_LABELS[video.codec], width: formatNumber(width), height: formatNumber(height) })}
        </p>
      )}

      {soundKey !== null && soundless === soundKey && (
        <p className="type-hint" role="alert">
          {t('export.panel.noSoundCodec')}
        </p>
      )}

      {!busy && (
        <div className="start-actions">
          <Button variant="primary" onClick={() => start()} disabled={!trackName || (!codec && !(sequence && !overlayOnly))}>
            <Icon name="download" size={18} />
            {overlayOnly
              ? t(extract ? 'export.panel.exportOverlayExtract' : 'export.panel.exportOverlay')
              : pngSequence
                ? t(extract ? 'export.panel.exportImagesExtract' : 'export.panel.exportImages')
                : t(extract ? 'export.panel.exportExtract' : 'export.panel.exportVideo')}
          </Button>
          {/* the video only: a draft of the images or of the overlay alone checks nothing more than the video's */}
          {!overlayOnly && !sequence && (
            <Button onClick={() => start({ draft: true })} disabled={!trackName || !codec}>
              {t('export.panel.draft')}
            </Button>
          )}
        </div>
      )}
      {!busy && !overlayOnly && !sequence && <p className="type-hint">{t(extract ? 'export.panel.draftHintExtract' : 'export.panel.draftHint')}</p>}

      {busy && (
        <div className="field">
          <ExportProgress />
          <Button block onClick={() => useExportStore.getState().cancel()} disabled={phase === 'finalizing'}>
            {t('export.panel.cancel')}
          </Button>
        </div>
      )}

      {phase === 'error' && error && (
        <div className={`field ${ERROR}`} role="alert">
          <p className="mb-2 text-hint text-text-1">{t('export.panel.failed', { error })}</p>
          <div className="flex flex-wrap gap-2">
            {/* the frames already encoded are kept on the device: the film goes on from there, not from the start */}
            {resumeFrom !== null && (
              <Button size="sm" variant="primary" onClick={() => start({ resume: true })}>
                {t('export.panel.resume', { frame: resumeFrom + 1 })}
              </Button>
            )}
            {resumeFrom === null && (
              <Button size="sm" variant="primary" onClick={() => start({ draft: lastDraft.current && !overlayOnly && !sequence })}>
                {t('common.retry')}
              </Button>
            )}
            <Button size="sm" onClick={() => showDiagnostic(currentReport())}>
              {t('export.panel.diagnostic')}
            </Button>
          </div>
        </div>
      )}

      {phase === 'done' && result && (
        <p className="type-hint">
          {result.url === null ? (
            t('export.panel.savedTo', { fileName: result.fileName })
          ) : getPlatform().capabilities.isDesktop || sharesFiles() ? (
            <Button size="sm" onClick={() => result.url && download(result.url, result.fileName)}>
              {sharesFiles()
                ? t('export.panel.shareFile', { label: shareSaveLabel(), fileName: result.fileName })
                : t('export.panel.saveFile', { fileName: result.fileName })}
            </Button>
          ) : (
            <a href={result.url} download={result.fileName}>
              {t('export.panel.downloadFile', { fileName: result.fileName })}
            </a>
          )}{' '}
          {t('export.panel.resultInfo', {
            parts: [
              formatMegabytes(result.sizeBytes),
              CODEC_LABELS[result.codec] ?? result.codec,
              result.hardware && t('export.panel.hardwareEncoder'),
              result.note,
            ]
              .filter(Boolean)
              .join(', '),
          })}
          {result.path && getPlatform().revealFile && (
            <>
              {' '}
              <Button
                size="sm"
                onClick={() =>
                  void getPlatform()
                    .revealFile?.(result.path!)
                    .catch(() => showToast({ kind: 'error', text: t('export.panel.openFolderFailed') }))
                }
              >
                {t('export.panel.openFolder')}
              </Button>
            </>
          )}{' '}
          {(result.file || result.url) && getPlatform().canShareFile?.(result.fileName, result.mimeType) && (
            <>
              <Button size="sm" onClick={() => void shareResult(result)}>
                {t('export.panel.share')}
              </Button>{' '}
            </>
          )}
          <CopyCreditsButton />
        </p>
      )}

      <ModeHint panel="export" />

      <ExportHistory />

      <p className="sr-only" role="status">
        {announcement}
      </p>
    </section>
  )
}

/** « Boucle » mode: one turn around the outing in the light of a day, in the format of « Vidéo ». The project keeps the framing alone (`settings.loop`). */
function LoopExportPanel({ onClose, modes, hidden }: Pick<ModePanelProps, 'onClose' | 'modes' | 'hidden'>) {
  const t = useT()
  const id = useId()
  const video = useAppStore((s) => s.settings.video)
  const atmosphere = useAppStore((s) => s.settings.atmosphere)
  const trackName = useAppStore((s) => s.tracks[0]?.name)
  const projectName = useAppStore((s) => s.projectName)
  const tracks = useAppStore((s) => s.tracks)
  const polar = useAppStore((s) => posterDay(s)?.polar)
  const { phase, result, error, resumeFrom } = useExportStore(
    useShallow((s) => ({ phase: s.phase, result: s.request?.loop ? s.result : null, error: s.request?.loop ? s.error : null, resumeFrom: s.resumeFrom })),
  )
  const busy = isExportBusy(phase)
  const { width, height } = videoSize(video.aspect, video.resolution)
  const fps = Math.max(LOOP_MIN_FPS, video.fps)
  // asked before the click: the save dialog needs the extension within that gesture
  const [codec, setCodec] = useState<CodecCandidate | null>()
  useEffect(() => {
    let alive = true
    if (!hidden) void exportCodec({ width, height, fps, quality: video.quality, encoding: videoEncoding(video) }).then((found) => alive && setCodec(found))
    return () => {
      alive = false
    }
  }, [hidden, width, height, fps, video])
  const framing = useAppStore((s) => s.settings.loop)
  const setSetting = useAppStore((s) => s.setSetting)
  // the preview shows the first frame of the loop while this mode is open, the film again as it plays and after
  const playing = useAppStore((s) => s.playback.playing)
  const shown = !hidden && !playing && trackName !== undefined
  const [limits, setLimits] = useState<LoopLimits | null>(null)
  useEffect(() => {
    if (!shown) return undefined
    return () => currentLoopPreview()?.hide()
  }, [shown])
  useEffect(() => {
    if (!shown || busy) return
    void currentLoopPreview()
      ?.show(width / height)
      .then((found) => found !== undefined && setLimits(found))
  }, [shown, busy, width, height, framing, tracks])
  // until the turn is known: the middle of the tilts it may choose
  const autoPitchDeg = limits?.pitchDeg ?? 24
  const minPitchDeg = limits?.minPitchDeg ?? CAMERA_RANGES.pitchDeg.min
  const unavailable = !atmosphere ? t('poster.panel.fullDayNoSky') : polar === 'night' ? t('poster.panel.fullDayNight') : null

  const start = (resumeStored = false) => {
    const day = posterDay(useAppStore.getState())
    const loop = day && loopLight(day)
    if (!loop || !codec || !trackName) return
    const baseName = loopBaseName(effectiveProjectName(projectName, trackName))
    const film = { width, height, fps, quality: video.quality, encoding: videoEncoding(video), durationS: LOOP_S, holdStartS: 0, holdEndS: 0 }
    void chooseVideoDestination(getPlatform(), videoFileName(baseName, `.${codec.container}`)).then(({ start: go, destination }) => {
      if (go) useExportStore.getState().start({ ...film, baseName, loop, resumeStored, destination })
    })
  }

  return (
    <section className={PANEL} aria-labelledby={`${id}-title`} aria-busy={busy} hidden={hidden}>
      <DockHead id={`${id}-title`} modified={['loop']} busy={busy} onClose={onClose} />
      {modes}
      <p className="type-hint">{unavailable ?? t('export.panel.loopHint')}</p>
      <RangeField
        label={t('camera.slider.distance')}
        {...CAMERA_RANGES.distance}
        max={limits?.maxDistance ?? 2}
        value={Math.min(framing.distance, limits?.maxDistance ?? Infinity)}
        defaultValue={DEFAULT_LOOP.distance}
        format={(v) => `×${formatShort(v)}`}
        disabled={busy}
        onChange={(distance) => setSetting('loop', { ...framing, distance })}
      />
      <RangeField
        label={t('camera.slider.pitch')}
        {...CAMERA_RANGES.pitchDeg}
        min={minPitchDeg}
        value={framing.pitchDeg === 0 ? autoPitchDeg : Math.max(framing.pitchDeg, minPitchDeg)}
        defaultValue={autoPitchDeg}
        format={(v) => (framing.pitchDeg === 0 && v === autoPitchDeg ? `${t('camera.slider.auto')} · ${formatDegrees(v)}` : formatDegrees(v))}
        disabled={busy}
        onChange={(v) => setSetting('loop', { ...framing, pitchDeg: v === autoPitchDeg ? DEFAULT_LOOP.pitchDeg : v })}
      />
      <p className={SUMMARY}>{`${LOOP_S} s · ${t('export.panel.size', { width: formatNumber(width), height: formatNumber(height) })}`}</p>
      <p className="type-hint">{t('export.panel.loopFormat')}</p>
      {codec === null && (
        <p className="type-hint" role="alert">
          {t('export.panel.noCodecAuto', {
            width: formatNumber(width),
            height: formatNumber(height),
            hint: videoEncoderMissingHint() ?? t('export.panel.noCodecAutoHint'),
          })}
        </p>
      )}
      {busy ? (
        <div className="field">
          <ExportProgress />
          <Button block onClick={() => useExportStore.getState().cancel()} disabled={phase === 'finalizing'}>
            {t('export.panel.cancel')}
          </Button>
        </div>
      ) : (
        <div className="start-actions">
          <Button variant="primary" onClick={() => start()} disabled={!trackName || !codec || unavailable !== null}>
            <Icon name="download" size={18} />
            {t('export.panel.exportLoop')}
          </Button>
        </div>
      )}
      {phase === 'error' && error && (
        <div className={`field ${ERROR}`} role="alert">
          <p className="mb-2 text-hint text-text-1">{t('export.panel.failed', { error })}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" onClick={() => start(resumeFrom !== null)}>
              {resumeFrom === null ? t('common.retry') : t('export.panel.resume', { frame: resumeFrom + 1 })}
            </Button>
            <Button size="sm" onClick={() => showDiagnostic(currentReport())}>
              {t('export.panel.diagnostic')}
            </Button>
          </div>
        </div>
      )}
      {/* downloaded by the « Vidéo » mode, which is always mounted; here to save it again, or to share it on a phone */}
      {phase === 'done' && result?.url && (
        <Button size="sm" onClick={() => download(result.url!, result.fileName)}>
          {sharesFiles()
            ? t('export.panel.shareFile', { label: shareSaveLabel(), fileName: result.fileName })
            : t('export.panel.saveFile', { fileName: result.fileName })}
        </Button>
      )}
    </section>
  )
}

/**
 * « Copier les crédits »: the sources with their links, to paste in the description of the video. When the browser
 * refuses the clipboard (plain http, some Firefox settings), the text is shown to select and copy by hand.
 */
function CopyCreditsButton() {
  const [manual, setManual] = useState<string | null>(null)
  const copy = async () => {
    const text = creditsDescription(currentCreditSources())
    if (await copyText(text)) showToast({ kind: 'success', text: t('export.panel.creditsCopied') })
    else setManual(text)
  }
  return (
    <>
      <Tip text={t('export.panel.creditsCopyTip')}>
        <Button size="sm" onClick={() => void copy()}>
          {t('export.panel.creditsCopy')}
        </Button>
      </Tip>
      <Modal
        open={manual !== null}
        onClose={() => setManual(null)}
        title={t('export.panel.creditsCopy')}
        closeLabel={t('common.close')}
        closeTip={t('common.closeEsc')}
      >
        <p className="type-hint mb-2">{t('export.panel.creditsManual')}</p>
        <textarea
          readOnly
          rows={10}
          className="input w-full"
          aria-label={t('export.panel.creditsCopy')}
          value={manual ?? ''}
          onFocus={(e) => e.currentTarget.select()}
        />
      </Modal>
    </>
  )
}

/** A bitrate on the steps of the manual slider, within its range. */
function snapBitrate(mbps: number): number {
  const { min, max, step } = BITRATE_RANGE_MBPS
  return Math.min(max, Math.max(min, Math.round(mbps / step) * step))
}

/** Line of a job in the result list of a batch. */
function jobStatusText(state: BatchJobState): string {
  const { status, result, error } = state
  if (status === 'pending') return t('export.panel.status.pending')
  if (status === 'running') return t('export.panel.status.running')
  if (status === 'canceled') return t('export.panel.status.canceled')
  if (status === 'error') return t('export.panel.status.failed', { error: error ?? t('export.panel.status.unknown') })
  if (!result) return t('export.panel.status.done')
  return t(result.url === null ? 'export.panel.status.savedFile' : 'export.panel.status.file', {
    fileName: result.fileName,
    size: formatMegabytes(result.sizeBytes),
  })
}

/** Message at the end of a batch. */
function announceBatch(states: readonly BatchJobState[], folderName: string | null): void {
  const { done, failed, canceled } = batchSummary(states)
  if (failed > 0) {
    showToast({
      kind: 'error',
      text: t('export.panel.batchFailed', {
        files: t('export.panel.filesCount', { count: done }),
        total: states.length,
        failed: t('export.panel.failureCount', { count: failed }),
      }),
    })
  } else if (canceled > 0) showToast({ kind: 'info', text: t('export.panel.batchCanceled', { ready: t('export.panel.readyCount', { count: done }) }) })
  else {
    const exported = t('export.panel.batchDone', { count: done })
    showToast({ kind: 'success', text: folderName ? t('export.panel.batchDoneIn', { done: exported, folder: folderName }) : exported })
  }
}

/** Line of a track in the result list of « Un film par trace ». */
function trackStatusText({ status, error, jobs }: TrackRunState): string {
  if (status === 'pending') return t('export.panel.status.pending')
  if (status === 'running') return t('export.panel.status.running')
  if (status === 'canceled') return t('export.panel.status.canceled')
  if (status === 'error') return t('export.panel.status.failed', { error: error ?? t('export.panel.status.unknown') })
  return t('export.panel.status.savedTracks', { files: jobs.map((j) => j.result?.fileName).join(', ') })
}

/** Message at the end of « Un film par trace ». */
function announceTrackFilms(tracks: readonly TrackRunState[], folderName: string): void {
  const { done, failed, canceled } = batchSummary(tracks)
  if (failed > 0) {
    showToast({
      kind: 'error',
      text: t('export.panel.tracksFailed', {
        tracks: t('export.panel.tracksCount', { count: done }),
        total: tracks.length,
        failed: t('export.panel.failureCount', { count: failed }),
      }),
    })
  } else if (canceled > 0) showToast({ kind: 'info', text: t('export.panel.tracksCanceled', { done: t('export.panel.madeCount', { count: done }) }) })
  else showToast({ kind: 'success', text: t('export.panel.tracksDone', { count: done, folder: folderName }) })
}

/** « 3 traces dans « Saison » : a.gpx, b.fit, c.gpx… » */
function trackFolderText(folder: ReadableFolder, files: readonly { name: string }[]): string {
  if (files.length === 0) return t('export.panel.folderEmpty', { folder: folder.name })
  const names = files
    .slice(0, 3)
    .map((f) => f.name)
    .join(', ')
  return t('export.panel.folderTracks', { count: files.length, folder: folder.name, names: `${names}${files.length > 3 ? '…' : ''}` })
}

/**
 * « Plusieurs formats »: films ticked as aspect × resolution, plus a still image and the poster, with the total
 * estimate and one « Tout exporter » (src/export/batch.ts). Frame rate and quality are those of the « Vidéo » mode.
 * Source « Un film par trace »: the films ticked for each GPX / FIT file of a folder, into an output folder.
 */
function BatchExportPanel({ onClose, modes, hidden, extent, extract }: ModePanelProps) {
  const t = useT()
  const video = useAppStore((s) => s.settings.video)
  const pacing = useFilmClock()
  const durationS = pacing.totalTime()
  const track = useAppStore((s) => s.tracks[0])
  const projectName = useAppStore((s) => s.projectName)
  const exportBusy = useExportStore((s) => isExportBusy(s.phase))
  // only a batch shows it: a film exported alone does not draw this panel again at each report
  const fraction = useExportStore((s) =>
    useBatchStore.getState().phase !== 'running' ? 0 : s.phase === 'finalizing' ? 1 : s.frameCount > 0 ? s.frame / s.frameCount : 0,
  )
  const rate = useExportStore((s) => s.secondsPerMegapixel)
  const { phase, selection, jobs: states, tracks: trackRuns, folderName, cancelRequested, select } = useBatchStore()
  const id = useId()
  // the render queue holds the store « running » too, and shows its own progress
  const queueRunning = useQueueStore((s) => s.running)
  const running = phase === 'running' && !queueRunning
  const busy = phase === 'running' || exportBusy
  const capabilities = getPlatform().capabilities
  const toFolder = capabilities.canStreamToDisk && canPickFolder(capabilities)
  // « Un film par trace »: the track files of the folder picked, the films written into an output folder
  const [perTrack, setPerTrack] = useState(false)
  const [trackFolder, setTrackFolder] = useState<ReadableFolder | null>(null)
  const sources = useMemo(() => (trackFolder ? trackFiles(trackFolder.files) : []), [trackFolder])
  const runningTrack = trackRuns.find((t) => t.status === 'running')
  const tracksFinished = trackRuns.filter((t) => t.status !== 'pending' && t.status !== 'running').length

  const jobs = useMemo(() => buildBatchJobs(selection, video), [selection, video])
  const films = useMemo(() => jobs.flatMap((j) => (j.kind === 'video' ? [j] : [])), [jobs])
  const frames = buildFrameSchedule({ durationS, fps: video.fps, ...filmExtent(perTrack ? undefined : extract) }).length

  // codec of each ticked film, for its size (H.264 may refuse large or tall frames)
  const probeKey = `${films.map((j) => j.key).join()}@${video.fps}/${video.quality}/${video.codec}/${video.manualBitrate ? video.bitrateMbps : ''}`
  const [probe, setProbe] = useState<{ key: string; codecs: Record<string, CodecCandidate | null> } | null>(null)
  useEffect(() => {
    let alive = true
    void Promise.all(
      films.map(
        async (j) =>
          [j.key, await exportCodec({ width: j.width, height: j.height, fps: video.fps, quality: video.quality, encoding: videoEncoding(video) })] as const,
      ),
    ).then((entries) => {
      if (alive) setProbe({ key: probeKey, codecs: Object.fromEntries(entries) })
    })
    return () => {
      alive = false
    }
  }, [probeKey, films, video])
  const codecs = probe?.key === probeKey ? probe.codecs : null
  const estimate = estimateBatch(
    jobs,
    frames,
    (j) => {
      const codec = codecs?.[j.key]
      const options = { width: j.width, height: j.height, fps: video.fps, quality: video.quality, encoding: videoEncoding(video) }
      return codec ? (targetBitrate(options, codec.codec) * frames) / video.fps / 8 : null
    },
    rate,
  )
  const unencodable = codecs ? films.filter((j) => codecs[j.key] === null) : []
  const finished = states.filter((s) => s.status !== 'pending' && s.status !== 'running').length
  const stillLabel = `${video.aspect} ${VIDEO_RESOLUTIONS.find((r) => r.id === video.resolution)?.label ?? ''}`
  const filesCount = (count: number) => t('export.panel.filesCount', { count })

  const toggle = (key: string, on: boolean) => select({ formats: on ? [...selection.formats, key] : selection.formats.filter((k) => k !== key) })

  /** What both sources share (the folder aside). */
  const shared = (): Pick<BatchContext, 'still' | 'containerOf' | 'startPoster' | 'save'> => ({
    still: { progress: useAppStore.getState().playback.progress, type: 'image/png' },
    containerOf: containerFor({ ...video, encoding: videoEncoding(video) }),
    startPoster,
    save: (r) => r.url && download(r.url, r.fileName),
  })

  const start = () => {
    if (!track || jobs.length === 0) return
    // asked now: the browser's folder picker needs this click; null = closed (no export), undefined = in memory
    const folder: Promise<WritableFolder | null | undefined> = toFolder
      ? pickFolder(capabilities).catch((error: unknown) => {
          console.warn('[export] dossier impossible, fichiers enregistrés un par un :', error)
          return undefined
        })
      : Promise.resolve(undefined)
    void folder.then(async (picked) => {
      if (picked === null) return
      const states = await useBatchStore.getState().run(jobs, {
        projectName: effectiveProjectName(projectName, track.name),
        film: {
          fps: video.fps,
          quality: video.quality,
          encoding: videoEncoding(video),
          durationS,
          progressAt: pacing.progressAtTime,
          ...filmExtent(extract),
        },
        ...shared(),
        folder: picked ?? null,
      })
      announceBatch(states, picked?.name ?? null)
    })
  }

  const chooseTrackFolder = () => {
    // called from the click: the browser's folder picker needs it
    void pickReadableFolder(capabilities).then(
      (folder) => folder && setTrackFolder(folder),
      (error: unknown) => showToast({ kind: 'error', text: t('export.panel.folderReadFailed', { error: errorMessage(error) }) }),
    )
  }

  const startPerTrack = () => {
    if (sources.length === 0 || jobs.length === 0) return
    // asked now: the browser's folder picker needs this click; null = closed (no export)
    void pickFolder(capabilities).then(
      async (folder) => {
        if (!folder) return
        const tracks = await useBatchStore.getState().runTracks(sources, jobs, { ...shared(), folder })
        announceTrackFilms(tracks, folder.name)
      },
      (error: unknown) => showToast({ kind: 'error', text: t('export.panel.folderWriteFailed', { error: errorMessage(error) }) }),
    )
  }

  return (
    <section className={PANEL} aria-labelledby={`${id}-title`} aria-busy={busy} hidden={hidden}>
      <DockHead id={`${id}-title`} busy={busy} onClose={onClose} />
      {modes}

      <fieldset className="field min-w-0" disabled={busy}>
        <legend className="type-label">{t('export.panel.source')}</legend>
        <RadioGroup aria-label={t('export.panel.source')} value={perTrack ? 'tracks' : 'film'} onChange={(source) => setPerTrack(source === 'tracks')}>
          <Radio value="film">{t('export.panel.thisFilm')}</Radio>
          <Radio value="tracks" disabled={!toFolder}>
            {t('export.panel.perTrack')}
          </Radio>
        </RadioGroup>
        {!toFolder && <p className="type-hint">{t('export.panel.perTrackNeedsFolder')}</p>}
      </fieldset>
      {/* which part of « Ce film »; « Un film par trace »: every track has its own length, so always its whole film */}
      {!perTrack && extent}
      {perTrack && (
        <div className="field">
          <Button block onClick={chooseTrackFolder} disabled={busy}>
            <Icon name="folder-open" size={18} />
            {trackFolder ? t('export.panel.changeFolder') : t('export.panel.chooseFolder')}
          </Button>
          <p className="type-hint">{trackFolder ? trackFolderText(trackFolder, sources) : t('export.panel.perTrackHint')}</p>
        </div>
      )}

      <fieldset className="field min-w-0" disabled={busy}>
        <legend className="type-label">{t('export.panel.formats')}</legend>
        <div className="grid gap-2">
          {VIDEO_ASPECTS.map((a) => (
            <div key={a.id} className="grid grid-cols-[56px_minmax(0,1fr)] items-center gap-2" role="group" aria-label={a.label}>
              <span className="inline-flex items-center gap-1 text-hint font-semibold" title={a.label}>
                <AspectIcon x={a.x} y={a.y} size={20} />
                {a.id}
              </span>
              <div className="chips">
                {VIDEO_RESOLUTIONS.filter((r) => fitsDevice(r.id) || selection.formats.includes(formatKey(a.id, r.id))).map((r) => {
                  const key = formatKey(a.id, r.id)
                  return (
                    <Chip key={r.id} checked={selection.formats.includes(key)} onChange={(on) => toggle(key, on)}>
                      {r.label}
                    </Chip>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      </fieldset>

      <fieldset className="field min-w-0" disabled={busy}>
        <legend className="type-label">{t('export.panel.also')}</legend>
        <Checkbox checked={selection.still} onChange={(on) => select({ still: on })}>
          {t('export.panel.still', { label: stillLabel })}
        </Checkbox>
        <Checkbox checked={selection.poster} onChange={(on) => select({ poster: on })}>
          {t('export.panel.poster')}
        </Checkbox>
      </fieldset>

      {perTrack ? (
        <p className={SUMMARY}>
          {t('export.panel.perTrackSummary', {
            tracks: t('export.panel.tracksCount', { count: sources.length }),
            files: filesCount(jobs.length),
            total: filesCount(sources.length * jobs.length),
          })}
        </p>
      ) : (
        <p className={SUMMARY}>
          {[
            `${filesCount(estimate.files)} · ${t('export.panel.framesCount', { count: formatNumber(estimate.frames) })}`,
            estimate.bytes > 0 && `≈ ${formatMegabytes(estimate.bytes)}`,
            estimate.seconds !== null && t('export.panel.renderTime', { time: formatClock(estimate.seconds) }),
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      <p className="type-hint">
        {[
          t('export.panel.batchHint', { fps: video.fps, quality: QUALITIES.find((q) => q.value === video.quality)?.label.toLowerCase() ?? '' }),
          t(toFolder ? 'export.panel.folderAsked' : 'export.panel.downloadEach'),
          !perTrack && estimate.seconds === null && films.length > 0 && t('export.panel.estimateLater'),
        ]
          .filter(Boolean)
          .join(' ')}
      </p>
      {warnsInMemory(estimate.bytes, toFolder) && (
        <p className="type-hint">{t('export.panel.memoryBatch', { limit: formatLimit(deviceBudget().memoryWarnBytes) })}</p>
      )}
      {unencodable.length > 0 && (
        <p className="type-hint" role="alert">
          {t('export.panel.unencodable', { formats: unencodable.map((j) => j.label).join(', ') })} {videoEncoderMissingHint() ?? ''}
        </p>
      )}

      {!busy && (
        <div className="start-actions">
          <Button variant="primary" onClick={perTrack ? startPerTrack : start} disabled={jobs.length === 0 || (perTrack ? sources.length === 0 : !track)}>
            <Icon name="download" size={18} />
            {t(extract && !perTrack ? 'export.panel.exportAllExtract' : 'export.panel.exportAll')}
          </Button>
        </div>
      )}

      {running && (
        <div className="field">
          {trackRuns.length > 0 ? (
            <>
              <progress
                className="progress-bar"
                aria-label={t('export.panel.perTrackProgress')}
                max={trackRuns.length}
                value={tracksFinished + (runningTrack ? trackFraction(runningTrack, fraction) : 0)}
              />
              <p className="type-hint">{trackProgressLabel(trackRuns, fraction)}</p>
            </>
          ) : (
            <>
              <progress
                className="progress-bar"
                aria-label={t('export.panel.batchProgress')}
                max={Math.max(1, states.length)}
                value={finished + (states.some((s) => s.status === 'running') ? fraction : 0)}
              />
              <p className="type-hint">{batchProgressLabel(states, fraction) || t('export.panel.preparing')}</p>
            </>
          )}
          <Button block onClick={() => useBatchStore.getState().cancel()} disabled={cancelRequested}>
            {t('export.panel.cancelAll')}
          </Button>
        </div>
      )}

      {trackRuns.length > 0 && (
        <div className="field">
          {folderName && <p className="type-hint">{t('export.panel.folderName', { folder: folderName })}</p>}
          <ul className="grid gap-2">
            {trackRuns.map((t, i) => (
              <li key={i} className="grid justify-items-start gap-0.5 wrap-anywhere">
                <span className="text-body font-semibold text-text-1">{t.name}</span>
                <span className="type-hint">{trackStatusText(t)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {states.length > 0 && (
        <div className="field">
          {folderName && <p className="type-hint">{t('export.panel.folderName', { folder: folderName })}</p>}
          <ul className="grid gap-2">
            {states.map((s) => (
              <li key={s.job.key} className="grid justify-items-start gap-0.5 wrap-anywhere">
                <span className="text-body font-semibold text-text-1">{s.job.label}</span>
                <span className="type-hint">{jobStatusText(s)}</span>
                {s.result?.url && (
                  <Button size="sm" onClick={() => s.result?.url && download(s.result.url, s.result.fileName)}>
                    {t('export.panel.saveAgain')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <RenderQueue selection={selection} extract={perTrack ? undefined : extract} save={(r) => r.url && download(r.url, r.fileName)} />

      <ExportHistory />

      <p className="sr-only" role="status">
        {running ? (trackRuns.length > 0 ? trackProgressLabel(trackRuns, 0) : batchProgressLabel(states, 0)) : ''}
      </p>
    </section>
  )
}

type ExportMode = 'video' | 'loop' | 'batch' | 'poster'

/**
 * "Exporter" drawer in four modes: « Vidéo » (film), « Boucle » (`export/dayLoop.ts`), « Plusieurs formats » (batch) and « Affiche » (poster and still
 * image, src/poster). All stay mounted, so the result of a single export is always handled once, by the video mode
 * (download, toast); a batch saves and announces its own files.
 */
/** What « Vidéo » and « Plusieurs formats » get from the drawer. */
interface ModePanelProps {
  onClose?: () => void
  /** the switch between the modes, in the mode shown */
  modes: ReactNode
  hidden: boolean
  /** the choice « Étendue » (`extract` is its answer), shared so that both modes export the same part of the film */
  extent: ReactNode
  extract: FilmWindow | undefined
}

export function ExportPanel({ onClose }: { onClose?: () => void }) {
  const t = useT()
  const touch = useCoarsePointer()
  const [mode, setMode] = useState<ExportMode>('video')
  /**
   * « Étendue »: the whole film, or only the work area of the timeline (keys I and O), without the frames held at the
   * ends. Never on by itself: the work area is first a way to watch one stretch in a loop. Kept in the store, so the
   * timeline can open the drawer on the area (« Exporter l'extrait »).
   */
  const totalS = useFilmClock().totalTime()
  const workArea = clampWorkArea(
    useAppStore((s) => s.workArea),
    totalS,
  )
  const zoneOnly = useAppStore((s) => s.exportWorkArea)
  const setZoneOnly = useAppStore((s) => s.setExportWorkArea)
  const extract = zoneOnly && workArea ? { fromS: workArea.inS, toS: workArea.outS } : undefined
  // « Exporter l'extrait » of the timeline: the poster and the loop have no extract, so the drawer shows the film
  const zoneAsked = useAppStore((s) => s.exportZoneAsked)
  useEffect(() => {
    if (zoneAsked > 0) setMode((shown) => (shown === 'poster' || shown === 'loop' ? 'video' : shown))
  }, [zoneAsked])
  const exporting = useExportStore((s) => isExportBusy(s.phase))
  const batching = useBatchStore((s) => s.phase === 'running')
  const busy = exporting || batching
  // several formats and the poster come with « Confirmé »: « Débutant » exports the film
  const more = useModeShows('confirme')
  const modes = more && (
    <fieldset className="field min-w-0" disabled={busy}>
      <legend className="sr-only">{t('export.panel.modeType')}</legend>
      <RadioGroup wrap aria-label={t('export.panel.modeType')} value={mode} onChange={(next) => setMode(next)}>
        {(
          [
            ['video', t('export.panel.modeVideo')],
            ['loop', t('export.panel.modeLoop')],
            ['poster', t('export.panel.modePoster')],
            ['batch', t('export.panel.modeBatch')],
          ] as const
        ).map(([value, label]) => (
          <Radio key={value} value={value}>
            {label}
          </Radio>
        ))}
      </RadioGroup>
    </fieldset>
  )
  // « Débutant » sees the choice once there is a work area; from « Confirmé » it is always there, and says how to get one
  const extent = (workArea || more) && (
    <fieldset className="field min-w-0" disabled={busy}>
      <legend className="type-label">{t('export.panel.extent')}</legend>
      <RadioGroup wrap aria-label={t('export.panel.extent')} value={extract ? 'zone' : 'film'} onChange={(next) => setZoneOnly(next === 'zone')}>
        <Radio value="film">{t('export.panel.extentFilm')}</Radio>
        <Radio value="zone" disabled={!workArea}>
          {workArea
            ? t('export.panel.extentZone', { from: formatFilmTime(workArea.inS), to: formatFilmTime(workArea.outS) })
            : t('export.panel.extentZoneNone')}
        </Radio>
      </RadioGroup>
      <p className="type-hint">{t(workArea ? 'export.panel.extentHint' : touch ? 'export.panel.extentNoZoneTouch' : 'export.panel.extentNoZone')}</p>
    </fieldset>
  )
  const shown = more ? mode : 'video'
  return (
    <>
      <VideoExportPanel onClose={onClose} modes={mode === 'video' && modes} hidden={shown !== 'video'} extent={extent} extract={extract} />
      <LoopExportPanel onClose={onClose} modes={mode === 'loop' && modes} hidden={shown !== 'loop'} />
      <BatchExportPanel onClose={onClose} modes={mode === 'batch' && modes} hidden={shown !== 'batch'} extent={extent} extract={extract} />
      <PosterPanel onClose={onClose} modes={mode === 'poster' && modes} hidden={shown !== 'poster'} />
    </>
  )
}
