/**
 * The keys of the shell, heard in the capture phase: Escape (export drawer, selection, drawer panel), help, search, save,
 * open, export, fit, safe zones, fold the panel. Apart from App.tsx: one listener, installed once; it reads the open
 * drawer and the folded panel through the refs `useShell` keeps.
 */
import { useEffect } from 'react'
import type { Dispatch, RefObject } from 'react'
import { useAppStore } from '../state/store'
import { isModalOpen } from './primitives'
import { chooseFilesToOpen, saveProject, saveProjectAs } from './projectActions'
import { useSafeZonesStore } from './SafeZones'
import type { ShellEvent } from './shell'
import { isDrawer, isExporting, isNarrow } from './shellEnv'
import { keyFocus, matchShortcut } from './shortcuts'
import type { ShortcutAction } from './shortcuts'

/** Escape is left to an open menu inside this element (it closes itself first). */
const handlesOwnEscape = (target: EventTarget | null) => target instanceof Element && target.closest('[data-local-escape]') !== null

/** The shortcuts this hook handles; every other one of `matchShortcut` is left untouched for `SeekShortcuts`. */
const SHELL_ACTIONS: ReadonlySet<ShortcutAction> = new Set([
  'save',
  'save-as',
  'open',
  'export',
  'fit',
  'safe-zones',
  'toggle-panel',
  'help',
  'search',
  'close',
])

/** `setHelpOpen` and `setSearchOpen`: the state setters of the two dialogs (stable: the listener is installed once). */
export function useShellShortcuts(
  dispatch: Dispatch<ShellEvent>,
  dockOpen: RefObject<boolean>,
  collapsedRef: RefObject<boolean>,
  setHelpOpen: (open: boolean) => void,
  setSearchOpen: (open: boolean) => void,
): void {
  useEffect(() => {
    // capture phase: Escape closes the export drawer, else deselects the timeline block (the dialogs close themselves)
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.isComposing || isModalOpen()) return
      const action = matchShortcut(e, keyFocus(e.target))
      // the others are for `SeekShortcuts` (bubble phase), which leaves a key already taken: Delete without the focus on the block removed nothing
      if (!action || !SHELL_ACTIONS.has(action)) return
      if (action === 'close') {
        if (handlesOwnEscape(e.target)) return
        const store = useAppStore.getState()
        if (dockOpen.current && !isExporting()) dispatch({ type: 'close-dock' })
        else if (store.filmSelection !== null || store.filmKeys.length > 0) store.setFilmSelection(null)
        else if (isDrawer() && !collapsedRef.current) dispatch({ type: 'toggle-panel', narrow: true })
        else return
        e.stopPropagation()
      } else if (action === 'help') {
        setHelpOpen(true)
      } else if (action === 'search') {
        if (!isExporting()) setSearchOpen(true)
      } else if (action === 'save') {
        if (!isExporting()) saveProject()
      } else if (action === 'save-as') {
        if (!isExporting()) void saveProjectAs()
      } else if (action === 'open') {
        if (!isExporting()) void chooseFilesToOpen()
      } else if (action === 'export') {
        if (!isExporting()) dispatch({ type: 'toggle-dock', narrow: isNarrow() })
      } else if (action === 'fit') {
        if (e.repeat || isExporting() || useAppStore.getState().tracks.length === 0) return
        useAppStore.getState().requestFit()
      } else if (action === 'safe-zones') {
        if (!e.repeat) useSafeZonesStore.getState().toggle()
      } else if (action === 'toggle-panel') {
        if (e.repeat || isExporting()) return
        dispatch({ type: 'toggle-panel', narrow: isNarrow() })
      }
      e.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
    // none of these changes (a reducer's dispatch, refs, state setters): named for the lint only
  }, [dispatch, dockOpen, collapsedRef, setHelpOpen, setSearchOpen])
}
