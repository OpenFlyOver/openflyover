/**
 * The state of the shell (`shellReducer` of shell.ts: open tab, folded panel, export drawer, inspector) and the effects
 * that keep it in step with the tracks, the mode, the device and the stored choice. Apart from App.tsx, which draws it;
 * the effects stay in one hook, in their order (the tab is corrected before it is scrolled into sight).
 */
import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { getPlatform } from '../platform'
import { useAppStore } from '../state/store'
import { BOTTOM_SHEET_QUERY, groupOf, matchesQuery, parseShellPrefs, shellReducer, shownTabs } from './shell'
import type { ShellTab, TabGroup } from './shell'
import { isDrawer, isNarrow, renderWindow } from './shellEnv'
import { useModeTabs } from './uiMode'
import { useScrollEdges } from './useScrollEdges'

const PREFS_KEY = 'openflyover.shell.v1'

function loadPrefs() {
  try {
    return parseShellPrefs(getPlatform().storage.get(PREFS_KEY))
  } catch {
    return parseShellPrefs(null)
  }
}

/** `hasTracks`, `express` (the express mode) and `phone` (the portrait phone layout) are the app's, read by App. */
export function useShell(hasTracks: boolean, express: boolean, phone: boolean) {
  const [shell, dispatch] = useReducer(shellReducer, undefined, () =>
    shellReducer(
      { ...loadPrefs(), ...(isDrawer() && { collapsed: true }), dockOpen: false, collapsedByDock: false, inspecting: false, editing: false, home: null },
      { type: 'tracks', loaded: useAppStore.getState().tracks.length > 0 },
    ),
  )
  const tabs = shownTabs(shell)
  // the rail leaves out the tabs the mode hides (the search still finds their sections)
  const railTabs = useModeTabs(tabs)
  // the tab of a group opens the one of its tabs last shown
  const [lastShown, setLastShown] = useState<Partial<Record<TabGroup, ShellTab>>>({})
  if (lastShown[groupOf(shell.tab)] !== shell.tab) setLastShown({ ...lastShown, [groupOf(shell.tab)]: shell.tab })
  const dockOpen = useRef(shell.dockOpen)
  const collapsedRef = useRef(shell.collapsed)
  const tabList = useRef<HTMLDivElement>(null)
  // on a phone the rail is a row that scrolls sideways: its hidden side fades
  const railFade = useScrollEdges(phone)
  const railRef = useCallback(
    (el: HTMLDivElement | null) => {
      tabList.current = el
      railFade(el)
    },
    [railFade],
  )

  // remember the tab and the folded panel chosen by the user (not a fold caused by the export drawer)
  const keptCollapsed = shell.collapsed && !shell.collapsedByDock
  const home = shell.home !== null
  useEffect(() => {
    // the drawer of a narrow window opens and closes on its own: only the tab is worth keeping then; the home
    // screen's folded « Projet » is not a choice
    if (isDrawer() || home || renderWindow) return
    try {
      getPlatform().storage.set(PREFS_KEY, JSON.stringify({ tab: shell.tab, collapsed: keptCollapsed }))
    } catch {
      // storage unavailable: the choice lasts for the session
    }
  }, [shell.tab, keptCollapsed, home])

  // no track: only « Projet » in the rail; the first track brings the other tabs back
  useEffect(() => dispatch({ type: 'tracks', loaded: hasTracks }), [hasTracks])

  // the tab open is one the mode now hides: the first tab takes its place
  useEffect(() => {
    if (!railTabs.includes(shell.tab) && !shell.collapsed) dispatch({ type: 'select-tab', tab: railTabs[0], narrow: isNarrow() })
  }, [railTabs, shell.tab, shell.collapsed])

  // a phone in the express mode: no timeline under the preview, « Mon film » takes its room as soon as there is a film
  useEffect(() => {
    if (express && phone && hasTracks) dispatch({ type: 'select-tab', tab: 'film', narrow: isNarrow() })
  }, [express, phone, hasTracks])

  useEffect(() => {
    dockOpen.current = shell.dockOpen
  }, [shell.dockOpen])

  // the phone tab bar scrolls: the open tab stays in sight (also when restored at startup)
  useEffect(() => {
    tabList.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [shell.tab, railTabs])

  useEffect(() => {
    collapsedRef.current = shell.collapsed
    if (shell.collapsed) return
    // drawer mode: a press outside the panel and its rail closes it (a bottom sheet leaves the view usable)
    const onPointerDown = (e: PointerEvent) => {
      if (!isDrawer() || matchesQuery(BOTTOM_SHEET_QUERY) || !(e.target instanceof Element)) return
      if (e.target.closest('#side-panel, [data-rail]')) return
      dispatch({ type: 'toggle-panel', narrow: true })
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [shell.collapsed])

  return { shell, dispatch, tabs, railTabs, lastShown, railRef, dockOpen, collapsedRef }
}

/**
 * Phone: the back button or gesture of the system closes what is open over the view (the export drawer, the
 * inspector, a selection, a panel) instead of leaving the app, and does nothing more while a track is loaded. While
 * `open`, the history holds one entry for it. `close` closes the topmost and says whether the entry must stay.
 */
export function useBackCloses(open: boolean, close: () => boolean): void {
  const closeRef = useRef(close)
  useEffect(() => void (closeRef.current = close))
  useEffect(() => {
    if (!open) return
    const entry = () => history.pushState({ ...(history.state as object | null), sheet: true }, '')
    entry()
    let left = false
    const onPopState = () => {
      if (closeRef.current()) entry()
      else left = true
    }
    window.addEventListener('popstate', onPopState)
    return () => {
      window.removeEventListener('popstate', onPopState)
      // closed by a button of the app: the entry kept for it goes
      if (!left && (history.state as { sheet?: boolean } | null)?.sheet) history.back()
    }
  }, [open])
}
