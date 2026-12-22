/**
 * What the app does once when it comes up: the render window runs its queue, the main window runs a batch asked on the
 * command line or opens the files the system started it with, follows the render queue and takes the files the system
 * opens with it later.
 * Apart from App.tsx: none of it reads the shell.
 */
import { useEffect } from 'react'
import { runInRenderWindow } from '../export/renderWindow'
import { t as translate } from '../i18n'
import { getPlatform } from '../platform'
import { takeOpenedFiles, watchOpenedFiles } from '../platform/openedFiles'
import { openFiles, openStartupFiles, reportOpenFailure } from './projectActions'
import { isExporting, renderWindow } from './shellEnv'
import { showToast } from './toast'

/** its run starts once (StrictMode mounts the effects twice in development) */
let renderWindowStarted = false

export function useStartup(): void {
  // desktop: a batch asked on the command line runs once the app is up, then the app quits (export/cliRender.ts);
  // otherwise the files the system started the app with are opened (none: the home screen and its latest projects)
  useEffect(() => {
    if (renderWindow) {
      if (!renderWindowStarted) void runInRenderWindow()
      renderWindowStarted = true
      return
    }
    const rendering = getPlatform().capabilities.isDesktop ? import('../export/cliRender').then((m) => m.runCliRenderIfAsked()) : Promise.resolve(false)
    void openStartupFiles(rendering, () => takeOpenedFiles(reportOpenFailure))
  }, [])

  // desktop: the queue rendered in the « File de rendus » window shows here as it goes
  useEffect(() => {
    if (!getPlatform().capabilities.isDesktop || renderWindow) return
    let stop: (() => void) | null = null
    let live = true
    void import('../export/queue').then(({ installQueueSync }) => {
      if (live) stop = installQueueSync(false)
    })
    return () => {
      live = false
      stop?.()
    }
  }, [])

  // desktop: a project or track the system opens with the app while it runs (macOS; elsewhere each file starts an instance)
  useEffect(
    () =>
      renderWindow
        ? undefined
        : watchOpenedFiles((files) => {
            if (isExporting()) showToast({ kind: 'info', text: translate('shell.exportBusy') })
            else void openFiles(files)
          }, reportOpenFailure),
    [],
  )
}
