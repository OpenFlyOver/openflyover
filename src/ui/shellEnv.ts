/**
 * What the shell asks of the window and of the export, outside React state: the width classes of the layout, whether a
 * film is being made, whether this page is the render window. Apart from App.tsx: its hooks (`useShell`,
 * `useShellShortcuts`...) and the components taken out of it read the same answers.
 */
import { useSyncExternalStore } from 'react'
import { useBatchStore } from '../export/batch'
import { isRenderWindow } from '../export/renderWindow'
import { isExportBusy, useExportStore } from '../export/store'
import { BOTTOM_SHEET_QUERY, COMPACT_QUERY, ONE_SIDE_MAX_WIDTH, matchesQuery } from './shell'

export const isNarrow = () => window.innerWidth < ONE_SIDE_MAX_WIDTH
/** below this width the panel is a drawer over the view (`panel-frame`): it starts closed and closes on Escape or outside */
const DRAWER_MAX_WIDTH = 1024
export const isDrawer = () => window.innerWidth < DRAWER_MAX_WIDTH
/** Desktop: this page is the « File de rendus » window (export/renderWindow.ts): the 3D view and a progress bar only. */
export const renderWindow = isRenderWindow()

// a batch keeps the shell locked between its jobs too (the export store is idle for a moment between two)
export const isExporting = () => isExportBusy(useExportStore.getState().phase) || useBatchStore.getState().phase === 'running'

const subscribeTo = (media: string) => (onChange: () => void) => {
  const query = window.matchMedia?.(media)
  query?.addEventListener('change', onChange)
  return () => query?.removeEventListener('change', onChange)
}
/** The portrait phone layout (`BOTTOM_SHEET_QUERY`): preview on top, timeline, tab bar, half sheets. */
const subscribePhone = subscribeTo(BOTTOM_SHEET_QUERY)
export const usePhone = () => useSyncExternalStore(subscribePhone, () => matchesQuery(BOTTOM_SHEET_QUERY))
/** A phone, either way up (`COMPACT_QUERY`, the `phone-any` variant): no keyboard, the search of the settings is in « ⋯ ». */
const subscribePhoneAny = subscribeTo(COMPACT_QUERY)
export const usePhoneAny = () => useSyncExternalStore(subscribePhoneAny, () => matchesQuery(COMPACT_QUERY))
