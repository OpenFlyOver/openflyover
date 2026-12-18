/**
 * The right-click menu of the lanes and the ruler: what it offers on a block (cut, duplicate, copy, zoom, delete) and
 * elsewhere (add a key, a stop, a text, media, paste, set an end of the work area), at the film time of the click.
 * Apart from Timeline.tsx: built at each render from what is listed below.
 */
import type { MouseEvent as ReactMouseEvent, RefObject } from 'react'
import type { FilmClock } from '../../film/clock'
import { isJunctionItem, isStageCardItem, isStageItem } from '../../film/junctions'
import { useMediaStore } from '../../film/media'
import type { Film } from '../../film/model'
import { addText, copyBlocks, duplicateFilmItem, pasteBlocks, splitFilmItem, rippleRemove } from '../../film/timeline'
import type { TimelineItem } from '../../film/timeline'
import { clampWorkArea, markIn, markOut } from '../../film/workArea'
import { getBlockClip, setBlockClip } from '../blockClipboard'
import { editFilm, getFilmSource } from '../../scene/usePacing'
import { pickFiles } from '../projectActions'
import type { MenuItem } from '../primitives'
import type { Translate } from '../../i18n'
import { MEDIA_FILTERS } from './constants'
import type { Hover } from './shared'

export function contextMenuOpener({
  t,
  hover,
  contentRef,
  centred,
  clock,
  film,
  lengthM,
  group,
  keyIds,
  blockIds,
  reading,
  workArea,
  timeAt,
  seek,
  zoomToSelection,
  remove,
  removeKeys,
  addKeyAt,
  addStopAt,
  addMediaFiles,
  setSelected,
  setKeys,
  setWorkArea,
  setContextMenu,
}: {
  t: Translate
  hover: Hover
  contentRef: RefObject<HTMLDivElement | null>
  centred: boolean
  clock: FilmClock
  film: Film
  lengthM: number
  group: readonly string[]
  keyIds: readonly string[]
  blockIds: readonly string[]
  /** files are being read: « Ajouter des médias » waits */
  reading: boolean
  workArea: Parameters<typeof clampWorkArea>[0]
  timeAt(clientX: number): number
  seek(timeS: number): void
  zoomToSelection(item?: TimelineItem | null): void
  remove(item: TimelineItem): void
  removeKeys(ids: readonly string[]): void
  addKeyAt(lane: string, timeS: number): void
  addStopAt(atM: number): void
  addMediaFiles(files: readonly File[]): Promise<void>
  setSelected(id: string | null): void
  setKeys(ids: readonly string[]): void
  setWorkArea(area: ReturnType<typeof clampWorkArea>): void
  setContextMenu(menu: { x: number; y: number; items: MenuItem[] } | null): void
}) {
  /** the cut or the copy of a text or a photo, selected (one undo step) */
  const editItem = (done: (f: Film) => { film: Film; id: string } | null) =>
    editFilm((f) => {
      const result = done(f)
      return result ? { film: result.film, id: result.id } : { film: f }
    })
  /**
   * Right click on the lanes or the ruler, instead of the browser's menu, acting where it is made: on a block, to cut it
   * there, duplicate, copy or zoom on it, and to delete it (a key of the selected group: the whole group, like Delete);
   * elsewhere, to add a key (a lane that holds keys), a stop, a text or photos there, paste the copied blocks there, or
   * set an end of the work area there.
   */
  const onContentContextMenu = (e: ReactMouseEvent<HTMLDivElement>) => {
    e.preventDefault()
    hover.set(null)
    const target = e.target instanceof Element ? e.target : null
    const item = target?.closest<HTMLElement>('[data-item]')?.dataset.item
    const lane = target?.closest<HTMLElement>('[data-lane]')?.dataset.lane
    const end = clock.totalTime()
    const timeS = Math.min(end, Math.max(0, timeAt(e.clientX)))
    const items: MenuItem[] = []
    if (item && !isStageItem(item) && !isJunctionItem(item) && !isStageCardItem(item)) {
      const together = group.length > 1 && group.includes(item) ? group : null
      if (!together) setSelected(item)
      const picked = together ?? [item]
      if (!together && splitFilmItem(film, item, timeS))
        items.push({ id: 'split', label: t('timeline.menu.split'), onSelect: () => editItem((f) => splitFilmItem(f, item, timeS)) })
      if (!together && duplicateFilmItem(film, item))
        items.push({ id: 'duplicate', label: t('timeline.menu.duplicate'), onSelect: () => editItem((f) => duplicateFilmItem(f, item)) })
      const copied = picked.every((id) => blockIds.includes(id)) ? copyBlocks(film, picked) : null
      if (copied) items.push({ id: 'copy', label: t('timeline.menu.copy'), onSelect: () => setBlockClip(copied) })
      if (!together && !centred) items.push({ id: 'zoom', label: t('timeline.menu.zoom'), onSelect: () => zoomToSelection(item) })
      items.push({
        id: 'remove',
        label: together
          ? t('timeline.menu.removeKeys', { count: together.length })
          : t(keyIds.includes(item) ? 'timeline.menu.removeKey' : 'timeline.menu.remove'),
        onSelect: () => (together ? removeKeys(together) : remove(item)),
      })
      if (picked.every((id) => blockIds.includes(id))) {
        items.push({
          id: 'remove-close',
          label: t('timeline.menu.removeClose', { count: picked.length }),
          onSelect: () => editFilm((f) => ({ film: rippleRemove(f, picked), id: null })),
        })
      }
    } else if (!item) {
      if (lane) items.push({ id: 'add-key', label: t('timeline.menu.addKey'), onSelect: () => addKeyAt(lane, timeS) })
      // a stop is a place of the track: only during the flyover
      if (timeS >= clock.openingS && timeS <= clock.openingS + clock.flightS) {
        items.push({ id: 'add-stop', label: t('timeline.menu.addStop'), onSelect: () => addStopAt(Math.round(clock.progressAtTime(timeS) * lengthM)) })
      }
      items.push({ id: 'add-text', label: t('timeline.menu.addText'), onSelect: () => editFilm((f) => addText(f, timeS)) })
      items.push({
        id: 'add-media',
        label: t('timeline.menu.addMedia'),
        disabled: reading,
        onSelect: () => {
          // the media go at the playhead
          seek(timeS)
          void pickFiles({ filters: MEDIA_FILTERS, multiple: true }).then((files) => (files.length > 0 ? addMediaFiles(files) : undefined))
        },
      })
      const clip = getBlockClip()
      const hasMedia = (src: string) => useMediaStore.getState().table[src] !== undefined
      if (clip && pasteBlocks(film, clip, timeS, hasMedia)) {
        items.push({
          id: 'paste',
          label: t('timeline.menu.paste'),
          // as Ctrl+V (`SeekShortcuts`), at the place of the click instead of the playhead
          onSelect: () => {
            const pasted = pasteBlocks(getFilmSource().film, clip, timeS, hasMedia)
            if (!pasted) return
            editFilm((f) => ({ film: pasteBlocks(f, clip, timeS, hasMedia)?.film ?? f }))
            setKeys(pasted.ids)
          },
        })
      }
      const area = clampWorkArea(workArea, end)
      items.push({ id: 'mark-in', label: t('timeline.menu.markIn'), onSelect: () => setWorkArea(markIn(area, timeS, end)) })
      items.push({ id: 'mark-out', label: t('timeline.menu.markOut'), onSelect: () => setWorkArea(markOut(area, timeS, end)) })
    }
    const box = contentRef.current?.getBoundingClientRect()
    setContextMenu(items.length > 0 && box ? { x: e.clientX - box.left, y: e.clientY - box.top, items } : null)
  }
  return onContentContextMenu
}
