/**
 * Adding files to the film from the timeline: photos and clips at the playhead (those taken along the track then placed
 * or synced there), sound files after the music. Apart from Timeline.tsx: two long functions that read files and word
 * the message, and need little of the timeline (listed below).
 */
import { errorMessage } from '../../core/errors'
import { fitFilmToMusic, readAudio } from '../../film/audio'
import { filmClockFor } from '../../film/clock'
import type { FilmClock } from '../../film/clock'
import { photoTimeMs } from '../../film/exif'
import { useMediaStore } from '../../film/media'
import { isMediaFile, readMedia } from '../../film/video'
import type { Film } from '../../film/model'
import { addMedia, addMusic, clipSyncOffsetS, photoFilmTime, syncClip, updateMedia } from '../../film/timeline'
import { buildTrackPath } from '../../flyover/path'
import { getSettingsHistory } from '../../project/history'
import { editFilm, getFilmSource } from '../../scene/usePacing'
import { useAppStore } from '../../state/store'
import { formatList } from '../../i18n/format'
import { showToast } from '../toast'
import type { Translate } from '../../i18n'

/** `commit`: the timeline's (one undo step); `setReading`: files are being read, the « + » of media and music wait. */
export function fileAdders({
  t,
  path,
  clock,
  playheadNow,
  setReading,
  commit,
  setSelected,
}: {
  t: Translate
  path: ReturnType<typeof buildTrackPath>
  clock: FilmClock
  playheadNow(): number
  setReading(reading: boolean): void
  commit(edited: Film): void
  setSelected(id: string | null): void
}) {
  /** photos and clips added at the playhead, one after the other (one undo step); the photos taken along the track are then placed there */
  const addMediaFiles = async (files: readonly File[]) => {
    const images = files.filter(isMediaFile)
    const others = files.length - images.length
    const unsupported = others > 0 ? ` ${t('timeline.unsupported', { count: others })}` : ''
    if (images.length === 0) {
      showToast({ kind: 'error', text: unsupported.trim() })
      return
    }
    const startS = playheadNow()
    setReading(true)
    const read: Awaited<ReturnType<typeof readMedia>>[] = []
    const failed: string[] = []
    for (const file of images) {
      try {
        read.push(await readMedia(file, file.name))
      } catch (err) {
        failed.push(t('timeline.fileFailed', { name: file.name, error: errorMessage(err) }))
      }
    }
    setReading(false)
    const errors = failed.length > 0 ? ` ${t('timeline.notAdded', { files: failed.join(' ; ') })}` : ''
    if (read.length === 0) {
      showToast({ kind: 'error', text: `${errors}${unsupported}`.trim() })
      return
    }
    const srcs = useMediaStore.getState().add(read.map((r) => r.asset))
    const added = addMedia(
      useAppStore.getState().settings.film,
      startS,
      srcs.map((src, k) => ({ src, videoS: read[k].asset.durationS })),
    )
    commit(added.film)
    setSelected(added.ids[0])
    const placements = added.ids.flatMap((photoId, k) => {
      const exif = read[k].exif
      const t = exif ? photoFilmTime(path, clock, { lon: exif.lon, lat: exif.lat, timeMs: photoTimeMs(exif) }) : undefined
      return t === undefined ? [] : [{ id: photoId, startS: t }]
    })
    // clips recorded during the outing (camera clock possibly set to local time: whole hours)
    const syncs = added.ids.flatMap((clipId, k) => {
      const { recordedMs, durationS } = read[k].asset
      const offsetS = recordedMs === undefined || durationS === undefined ? undefined : clipSyncOffsetS(path, recordedMs, durationS)
      return offsetS === undefined ? [] : [{ id: clipId, sync: { startMs: recordedMs!, offsetS, follow: false }, fileS: durationS! }]
    })
    const videos = read.filter((r) => r.asset.durationS !== undefined).length
    const photos = read.length - videos
    const n = placements.length
    const located =
      n === 0
        ? ''
        : n === 1
          ? ` ${t(photos === 1 ? 'timeline.located.single' : 'timeline.located.oneOf')}`
          : ` ${t('timeline.located.many', { count: n })}`
    const filmed =
      syncs.length === 0
        ? ''
        : syncs.length === 1
          ? ` ${t(videos === 1 ? 'timeline.filmed.single' : 'timeline.filmed.oneOf')}`
          : ` ${t('timeline.filmed.many', { count: syncs.length })}`
    // the photos taken along the track go where the marker passes there, in an undo step of their own
    if (n > 0) editFilm((f) => ({ film: placements.reduce((g, p) => updateMedia(g, p.id, { startS: p.startS }), f) }))
    const placed = useAppStore.getState().settings
    /** back at the playhead, only while nothing else has changed since */
    const unplace = () => {
      if (useAppStore.getState().settings === placed) getSettingsHistory().undo()
    }
    /** clips synced with the film clock of the moment (one undo step) */
    const sync = () =>
      editFilm((f) => {
        const clockNow = filmClockFor(getFilmSource())
        return { film: syncs.reduce((g, c) => syncClip(g, c.id, c.sync, path, clockNow, c.fileS) ?? g, f) }
      })
    const what = formatList([photos > 0 ? t('timeline.photoCount', { count: photos }) : '', videos > 0 ? t('timeline.videoCount', { count: videos }) : ''].filter(Boolean))
    showToast({
      kind: errors || unsupported ? 'info' : 'success',
      text: `${t('timeline.mediaAdded', { count: read.length, what })}${located}${filmed}${errors}${unsupported}`,
      action: syncs.length > 0 ? { label: t('timeline.syncWithRoute'), run: sync } : n > 0 ? { label: t('common.undo'), run: unplace } : undefined,
    })
  }
  /** sound files added after the music already there (one undo step); offers to fit the film to the music */
  const addMusicFiles = async (files: readonly File[]) => {
    setReading(true)
    const read: Awaited<ReturnType<typeof readAudio>>[] = []
    const failed: string[] = []
    for (const file of files) {
      try {
        read.push(await readAudio(file, file.name))
      } catch (err) {
        failed.push(t('timeline.fileFailed', { name: file.name, error: errorMessage(err) }))
      }
    }
    setReading(false)
    const errors = failed.length > 0 ? ` ${t('timeline.notAdded', { files: failed.join(' ; ') })}` : ''
    if (read.length === 0) {
      showToast({ kind: 'error', text: errors.trim() })
      return
    }
    const first = useAppStore.getState().settings.film.audio.length === 0
    const srcs = useMediaStore.getState().add(read.map((r) => r.asset))
    const added = addMusic(
      useAppStore.getState().settings.film,
      srcs.map((src, k) => ({ src, fileS: read[k].asset.durationS ?? 0 })),
    )
    commit(added.film)
    setSelected(added.ids[0])
    showToast({
      kind: errors ? 'info' : 'success',
      text: `${t(first ? 'timeline.musicAdded.first' : 'timeline.musicAdded.after', { count: read.length })}${errors}`,
      action: { label: t('timeline.fitFilm'), run: () => showToast(fitFilmToMusic()) },
    })
  }
  return { addMediaFiles, addMusicFiles }
}
