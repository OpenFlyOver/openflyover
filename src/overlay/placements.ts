/**
 * What the preview can move and resize with the pointer: for the id of a box `drawOverlay` returns, where its anchor,
 * size and « Position libre » live in the settings, and the edit that writes them back. One table for the photo cards,
 * the texts, the day cards, the track legend and the placed widgets of the overlay (logos included), so the panels,
 * which read the same values, stay in step. Pure: the caller applies the edit.
 */
import { DEFAULT_DAY_CARDS } from '../film/model'
import type { Film } from '../film/model'
import { updateMedia, updateText } from '../film/timeline'
import type { Settings } from '../state/store'
import type { OverlayExtras } from './draw'
import { PLACED_WIDGETS, placedSettings, withWidgetOffset, type OverlayAnchor, type OverlaySettings, type PlacedWidget, type WidgetOffset } from './settings'

/** What a gesture changes: the free position, and the size when it resizes. */
export interface PlacementPatch {
  free?: WidgetOffset
  size?: number
}

/** The edit that writes a patch: the film (through `editFilm`, which keeps the stops' attachments) or settings. */
export type PlacementEdit = { film: (film: Film) => Film } | { settings: Partial<Settings> }

export interface Placement {
  anchor: OverlayAnchor
  /** absent: it can be moved but not resized (the track legend) */
  size?: number
  edit(patch: PlacementPatch): PlacementEdit
}

const OTHER_PLACED = PLACED_WIDGETS.filter((key) => key !== 'logo')

/** The ids of the draggable boxes: `media:<id>`, `text:<id>`, `logo<n>`, `day`, `legend` and the placed widgets by name. */
export const DRAGGABLE_ID = new RegExp(`^(media:|text:|logo\\d+$|day$|legend$|(${OTHER_PLACED.join('|')})$)`)

export function placementOf(id: string, settings: Settings): Placement | null {
  const { film, overlay } = settings
  const key = id.slice(id.indexOf(':') + 1)
  if (id.startsWith('text:')) {
    const text = film.texts.find((t) => t.id === key)
    return text ? { anchor: text.anchor, size: text.size, edit: (p) => ({ film: (f) => updateText(f, text.id, p) }) } : null
  }
  if (id.startsWith('media:')) {
    const media = film.media.find((m) => m.id === key)
    return media ? { anchor: media.anchor, size: media.size, edit: (p) => ({ film: (f) => updateMedia(f, media.id, p) }) } : null
  }
  if (id === 'day') {
    const cards = film.dayCards ?? DEFAULT_DAY_CARDS
    return { anchor: cards.anchor, size: cards.size, edit: (p) => ({ film: (f) => ({ ...f, dayCards: { ...(f.dayCards ?? DEFAULT_DAY_CARDS), ...p } }) }) }
  }
  if (id === 'legend') return { anchor: settings.trackLegendAnchor, edit: (p) => ({ settings: { trackLegendFree: p.free ?? settings.trackLegendFree } }) }
  const logo = /^logo(\d+)$/.exec(id)
  const placed = logo ? 'logo' : OTHER_PLACED.find((k) => k === id)
  const index = logo ? Number(logo[1]) : 0
  if (!placed || (placed === 'logo' && !overlay.logos[index])) return null
  const current = placedSettings(overlay, placed, index)
  return {
    anchor: current.anchor,
    size: 'size' in current ? current.size : undefined,
    edit: (p) => ({ settings: { overlay: withPlacedPatch(overlay, placed, index, p) } }),
  }
}

/** `overlay` with widget `key` (logo number `index`) at the patch's free position and size. */
function withPlacedPatch(overlay: OverlaySettings, key: PlacedWidget, index: number, { free, size }: PlacementPatch): OverlaySettings {
  const moved = free ? withWidgetOffset(overlay, key, free, index) : overlay
  // the profile has a free position but no size
  if (size === undefined || (key !== 'logo' && !('size' in moved[key]))) return moved
  if (key === 'logo') return { ...moved, logos: moved.logos.map((logo, i) => (i === index ? { ...logo, size } : logo)) }
  return { ...moved, [key]: { ...moved[key], size } }
}

/**
 * What a frame is drawn from, with a gesture's provisional patch applied on top of it: the preview draws it while the
 * pointer is down, without writing the settings (every write recomputes the film clock, the timeline and the history).
 */
export function withPlacementPatch(
  override: { id: string; patch: PlacementPatch } | null,
  overlay: OverlaySettings,
  extras: OverlayExtras,
): { overlay: OverlaySettings; extras: OverlayExtras } {
  if (!override) return { overlay, extras }
  const { id, patch } = override
  const key = id.slice(id.indexOf(':') + 1)
  if (id.startsWith('text:')) return { overlay, extras: { ...extras, texts: extras.texts?.map((t) => (t.id === key ? { ...t, ...patch } : t)) } }
  if (id.startsWith('media:')) return { overlay, extras: { ...extras, media: extras.media?.map((m) => (m.id === key ? { ...m, ...patch } : m)) } }
  if (id === 'day') return { overlay, extras: { ...extras, day: extras.day && { ...extras.day, ...patch } } }
  if (id === 'legend') {
    const moved = <L extends { free?: WidgetOffset }>(legend: L | null | undefined) => legend && { ...legend, free: patch.free }
    return { overlay, extras: { ...extras, trackLegend: moved(extras.trackLegend), ribbonLegend: moved(extras.ribbonLegend) } }
  }
  const logo = /^logo(\d+)$/.exec(id)
  const placed = logo ? 'logo' : OTHER_PLACED.find((k) => k === id)
  return placed ? { overlay: withPlacedPatch(overlay, placed, logo ? Number(logo[1]) : 0, patch), extras } : { overlay, extras }
}
