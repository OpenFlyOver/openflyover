/**
 * « Harmonie de couleurs »: the colours of one row of `core/harmonies.ts` given to the film as a single undo step. It
 * only writes settings that exist (track colours, halo, marker, overlay, labels), so the harmony in use is not saved: it
 * is found again from the colours. The colours chosen for one element alone (a widget, a text, a marker key) are left.
 */
import { HARMONIES } from '../core/harmonies'
import type { Harmony } from '../core/harmonies'
import { withHarmony, wearsHarmony } from '../overlay/settings'
import { DEFAULT_MARKER } from '../scene/markerSettings'
import type { MarkerSettings } from '../scene/markerSettings'
import { useAppStore } from '../state/store'
import type { AppState } from '../state/store'
import { getSettingsHistory } from './history'

function markerColors({ marker, overlay }: Harmony): Pick<MarkerSettings, 'color' | 'figureColor' | 'accentColor'> {
  return {
    color: marker,
    figureColor: overlay?.background ?? DEFAULT_MARKER.figureColor,
    accentColor: overlay?.accent ?? DEFAULT_MARKER.accentColor,
  }
}

const sameColor = (a: string, b: string) => a.toUpperCase() === b.toUpperCase()

/**
 * The harmony of the film, undefined once a colour was changed by hand (« Personnalisée »). A track may have any line
 * colour of the harmony: moving, removing or splitting tracks changes no colour, so it stays the same harmony.
 */
export function harmonyOf({ tracks, settings }: Pick<AppState, 'tracks' | 'settings'>): Harmony | undefined {
  return HARMONIES.find((harmony) => {
    const marker = markerColors(harmony)
    return (
      tracks.every((track) => harmony.lines.includes(track.color.toUpperCase())) &&
      sameColor(settings.trackStyle.glowColor, harmony.halo) &&
      (Object.keys(marker) as (keyof typeof marker)[]).every((key) => sameColor(settings.marker[key], marker[key])) &&
      wearsHarmony(settings.overlay, harmony)
    )
  })
}

/** Gives the film the colours of `harmony`: the tracks take its line colours in the order of the list. */
export function applyHarmony(harmony: Harmony): void {
  const { tracks, settings, setSetting, setTrackColors } = useAppStore.getState()
  getSettingsHistory().transaction(() => {
    setTrackColors(Object.fromEntries(tracks.map((track, i) => [track.id, harmony.lines[i % harmony.lines.length]])))
    setSetting('trackStyle', { ...settings.trackStyle, glowColor: harmony.halo })
    setSetting('marker', { ...settings.marker, ...markerColors(harmony) })
    setSetting('overlay', withHarmony(settings.overlay, harmony))
  })
}
