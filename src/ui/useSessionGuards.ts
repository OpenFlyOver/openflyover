/**
 * What protects the work in progress for as long as the app is up: undo and redo, the autosave of the project, the
 * question before closing, the pause of a hidden page. Apart from App.tsx: installed once, none of it reads the shell.
 */
import { useEffect } from 'react'
import { getSettingsHistory, installHistoryShortcuts, installSliderGestures } from '../project/history'
import { useAppStore } from '../state/store'
import { installCloseGuard, installLibraryAutosave } from './library'
import { saveProject } from './projectActions'
import { isExporting, renderWindow } from './shellEnv'

export function useSessionGuards(): void {
  // no undo during an export: the film being rendered would change under it
  useEffect(() => installHistoryShortcuts(getSettingsHistory(), window, () => !isExporting()), [])
  useEffect(() => installSliderGestures(getSettingsHistory()), [])
  // a project emptied of its tracks is not written over the kept one (it waits for a track)
  // the render window shows the queue's projects, never the one being edited: nothing of it is kept
  useEffect(() => (renderWindow ? undefined : installLibraryAutosave(() => !isExporting() && useAppStore.getState().tracks.length > 0)), [])
  useEffect(() => (renderWindow ? undefined : installCloseGuard(isExporting, saveProject)), [])
  // a hidden page draws no frame: the film pauses, and its music and video clips with it (an export goes on hidden)
  useEffect(() => {
    const pause = () => {
      if (document.hidden && !isExporting() && useAppStore.getState().playback.playing) useAppStore.getState().setPlaying(false)
    }
    document.addEventListener('visibilitychange', pause)
    return () => document.removeEventListener('visibilitychange', pause)
  }, [])
}
