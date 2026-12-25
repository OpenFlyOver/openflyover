/**
 * File actions shared by the top bar, its keyboard shortcuts, the window drop and the panels: save (in place, or as) and open
 * the project file, close it or start a new one, import GPX / FIT tracks and the sample, chain tracks into one, save an export on
 * the desktop (src/platform).
 * Outcomes are shown as toasts.
 */
import { errorMessage } from '../core/errors'
import { linesOf } from '../core/harmonies'
import type { Track } from '../core/types'
import { DEFAULT_VIDEO_SETTINGS } from '../export/schedule'
import { useBatchStore } from '../export/batch'
import { isExportBusy, useExportStore } from '../export/store'
import { useMediaStore } from '../film/media'
import { assignColors, importFile, importText, supportedExtension } from '../import'
import { chainTracks, followEachOther, replaceByChain } from '../import/chain'
import { fileTargetOf, getPlatform } from '../platform'
import type { OpenFilesOptions, ProjectEntry, ProjectVersion } from '../platform'
import { applyEmptyProject, applyProject } from '../project/apply'
import { parseProject, projectFileName, serializeProject } from '../project/document'
import { PROJECT_EXTENSION, decodeProjectFile, encodeProjectFile } from '../project/file'
import { getSettingsHistory, isTextEntry } from '../project/history'
import { useAppStore } from '../state/store'
import { figureOfActivity } from '../scene/markerSettings'
import { FIRST_AUTO_FILM } from '../film/autoFilm'
import { applyAutoFilm } from './autoFilm'
import { importFiles } from './importFlow'
import type { ImportJob } from './importFlow'
import {
  confirmClose,
  flushAutosave,
  openElsewhere,
  projectCloseLoss,
  saveOpenVersion,
  setOpenEntry,
  unsavedChangesText,
  useLibraryStore,
  writeOpenEntry,
} from './library'
import { usePreferences } from './preferences'
import { askOpenChoice, askUnsavedChanges, dismissOpenQuestions } from './openChoice'
import { effectiveProjectName, openedTracksAction, routeOpenedFiles } from './shell'
import { isModalOpen } from './primitives'
import { dismissToast, showToast } from './toast'
import type { ToastInput } from './toast'
import { t } from '../i18n'

/**
 * Write the project file and mark the project saved. `ask`: always through the dialog (« Enregistrer sous… »), else
 * where it was last saved or opened from when the platform kept that place (`projectFile`), else through the dialog or,
 * on browsers that have none, as a download. The place is remembered for the next save; a failed write says why and
 * leaves the project « Modifié ».
 */
async function writeProject(ask: boolean): Promise<void> {
  const state = useAppStore.getState()
  const name = effectiveProjectName(state.projectName, state.tracks[0]?.name)
  const text = serializeProject(state, name, useMediaStore.getState().table)
  try {
    const outcome = await getPlatform().saveDocument(() => encodeProjectFile(text), {
      fileName: projectFileName(name),
      filters: [{ name: t('project.actions.filterProject'), extensions: [PROJECT_EXTENSION] }],
      target: state.projectFile,
      ask,
    })
    if (!outcome.saved) return
    state.setProjectFile(outcome.target ?? null)
    // kept with its « Mes projets » entry: « Enregistrer » writes this file again in a later session
    const entry = useLibraryStore.getState().currentId
    if (entry !== null && outcome.target) void getPlatform().projectFiles?.keep(entry, outcome.target)
    state.markProjectSaved()
    showToast({ kind: 'success', text: t('project.actions.saved', { fileName: outcome.fileName }) })
  } catch (err) {
    const reason = errorMessage(err)
    showToast({ kind: 'error', text: t('project.actions.saveFailed', { reason }) })
  }
}

/** « Enregistrer » (Ctrl+S): the file the project was saved to or opened from is written again without a dialog. */
export function saveProject(): Promise<void> {
  return writeProject(false)
}

/** « Enregistrer sous… » (Ctrl+Maj+S): always asks where; the project is then saved there from now on. */
export function saveProjectAs(): Promise<void> {
  return writeProject(true)
}

/** Desktop: an export result (object URL) through the save dialog; says where it went, or why it failed. */
export async function saveExportedFile(url: string, fileName: string): Promise<void> {
  try {
    const outcome = await getPlatform().saveUrl(url, { fileName })
    if (outcome.saved) showToast({ kind: 'success', text: t('project.actions.fileSaved', { fileName: outcome.fileName }) })
  } catch (err) {
    const reason = errorMessage(err)
    showToast({ kind: 'error', text: t('project.actions.fileSaveFailed', { fileName, reason }) })
  }
}

/**
 * Replace everything by the project in `file`; says so, with the warnings of the file, or why it failed. `entry`: the
 * « Mes projets » entry it comes from (its name wins, it is saved automatically from now on); `restored`: the name of
 * the version of `entry` it is.
 */
export async function openProject(file: File, entry: ProjectEntry | null = null, restored?: string): Promise<boolean> {
  // a change of the project being replaced, still waiting for its autosave
  await flushAutosave()
  try {
    const project = parseProject(await decodeProjectFile(file))
    // a file opened from disk is written again by « Enregistrer » where the platform kept its place, and so is a project
    // of « Mes projets » that was saved to a file in an earlier session (`projectFiles`). Read before the switch: from
    // `applyProject` to `setOpenEntry` nothing waits, so no save can see one project with the entry or file of another
    const place = entry ? ((await getPlatform().projectFiles?.of(entry.id)) ?? null) : fileTargetOf(file)
    applyProject(project)
    getSettingsHistory().clear()
    const store = useAppStore.getState()
    const name = entry?.name ?? project.name
    store.setProjectName(name)
    store.markProjectSaved()
    // the file of the project left goes before the entry changes, the new one comes after: `installLibraryAutosave`
    // keeps the file it finds with an entry that opens
    store.setProjectFile(null)
    setOpenEntry(entry?.id ?? null)
    store.setProjectFile(place)
    const opened =
      restored !== undefined
        ? t('project.versions.restored', { name: restored })
        : t('project.actions.opened', { name: effectiveProjectName(name, store.tracks[0]?.name) })
    if (project.warnings.length > 0) showToast({ kind: 'info', text: t('project.actions.openedWarnings', { opened, warnings: project.warnings.join('\n') }) })
    else showToast({ kind: 'success', text: opened })
    return true
  } catch (err) {
    const reason = errorMessage(err)
    showToast({ kind: 'error', text: t('project.actions.openFailed', { fileName: file.name, reason }) })
    return false
  }
}

/**
 * Come back to a version of the open entry: the project as it is now is kept as a version first (so this can be undone
 * by coming back to that one), then the version replaces it and is written to the entry. False when nothing changed.
 */
export async function restoreVersion(version: ProjectVersion): Promise<boolean> {
  const library = getPlatform().projectLibrary
  const entry = useLibraryStore.getState().entries.find((e) => e.id === useLibraryStore.getState().currentId)
  if (!library || !entry) return false
  let file: File
  try {
    file = new File([await library.loadVersion(entry.id, version.id)], projectFileName(entry.name), { type: 'application/json' })
    await saveOpenVersion(t('project.versions.before', { name: version.name }))
  } catch (err) {
    showToast({ kind: 'error', text: t('project.versions.restoreFailed', { name: version.name, error: errorMessage(err) }) })
    return false
  }
  if (!(await openProject(file, entry, version.name))) return false
  try {
    await writeOpenEntry()
  } catch (err) {
    showToast({ kind: 'error', text: t('project.library.autosaveFailed', { error: errorMessage(err) }) })
  }
  return true
}

/** A file the system asked the app to open (double-click on a project) that could not be read. */
export function reportOpenFailure(fileName: string, reason: string): void {
  showToast({ kind: 'error', text: t('project.actions.openFailed', { fileName, reason }) })
}

/** The answer to « Fermer sans enregistrer ? »: save the file first, close anyway, or keep the project open. */
export type CloseAnswer = 'save' | 'close' | 'cancel'

/**
 * Replace the open project by an empty one with the default settings (the home screen shows): its waiting change is
 * written to « Mes projets » first, then `ask` only when changes would still be lost. False when it stays open.
 * `beforeEmptying`: called once it is decided, with the project still as it is; it may return false to keep it open.
 */
async function closeOpenProject(ask: () => Promise<CloseAnswer>, beforeEmptying?: () => boolean | void): Promise<boolean> {
  const closing = await confirmClose({ flush: flushAutosave, loss: projectCloseLoss, ask, save: saveProject })
  if (!closing) return false
  // the render may have started during the question: its project must not be emptied under it
  if (refuseWhileExporting()) return false
  if (beforeEmptying?.() === false) return false
  applyEmptyProject()
  getSettingsHistory().clear()
  const store = useAppStore.getState()
  store.setProjectName('')
  store.markProjectSaved()
  store.setProjectFile(null)
  setOpenEntry(null)
  return true
}

/** « Mes projets » (OpenFlyover menu): back to the home screen; a kept project stays in « Mes projets ». */
export async function closeProject(ask: () => Promise<CloseAnswer>): Promise<void> {
  const { projectName, tracks } = useAppStore.getState()
  const name = effectiveProjectName(projectName, tracks[0]?.name)
  if (await closeOpenProject(ask)) showToast({ kind: 'success', text: t('project.actions.closed', { name }) })
}

/**
 * « Nouveau projet » (Projet tab): the open project closed, the default settings, then GPX / FIT files to import (dialog).
 */
export async function newProject(ask: () => Promise<CloseAnswer>): Promise<void> {
  if (await closeOpenProject(ask)) await chooseTracksToImport()
}

/** `newProject` with the files already chosen; false (and says so) when the open project stays. */
async function newProjectWith(files: readonly File[], ask: () => Promise<CloseAnswer>): Promise<boolean> {
  const closed = await closeOpenProject(ask)
  if (closed) importTrackFiles(files)
  else if (!exportRunning()) showToast({ kind: 'info', text: t('project.openAsk.unchanged') })
  return closed
}

/** An export or a batch is running (it keeps the shell locked between its jobs too). */
function exportRunning(): boolean {
  return isExportBusy(useExportStore.getState().phase) || useBatchStore.getState().phase === 'running'
}

/** Says why nothing was opened when an export is running. */
function refuseWhileExporting(): boolean {
  if (!exportRunning()) return false
  showToast({ kind: 'info', text: t('shell.exportBusy') })
  return true
}

/** What the open project is made of, to put it back as it was (as the render queue does after a run). */
function keepProject(): () => void {
  const s = useAppStore.getState()
  const kept = {
    tracks: s.tracks,
    bounds: s.bounds,
    frameOrigin: s.frameOrigin,
    settings: s.settings,
    playback: s.playback,
    projectName: s.projectName,
    projectFile: s.projectFile,
    savedProject: s.savedProject,
    filmSelection: s.filmSelection,
    filmKeys: s.filmKeys,
    workArea: s.workArea,
  }
  const media = useMediaStore.getState().table
  const entry = useLibraryStore.getState().currentId
  return () => {
    // the settings coming back are not a step of the undo history
    const resume = getSettingsHistory().suspend()
    useMediaStore.getState().replace(media)
    useAppStore.setState(kept)
    // the entry may have been deleted from « Mes projets » meanwhile
    const still = useLibraryStore.getState().entries.some((e) => e.id === entry) ? entry : null
    setOpenEntry(still)
    // or opened in another window: the project then lets go of it, and is kept as a new entry
    if (still !== null) void openElsewhere(still).then((elsewhere) => elsewhere && useLibraryStore.getState().currentId === still && setOpenEntry(null))
    useAppStore.getState().requestFit()
    resume()
  }
}

/** true while the last track is being removed (awaiting the last write or the answer) */
let closingLastTrack = false

/**
 * The ✕ of a track card. The last track of the project goes with the project, as « Mes projets » of the OpenFlyover menu (the home screen
 * shows, nothing is left to save): the same question when changes would be lost, then « Annuler » in the message puts
 * the track and the project back. The other tracks go with the same « Annuler ».
 */
export async function removeTrackOrCloseProject(id: string, ask: () => Promise<CloseAnswer>): Promise<void> {
  const { tracks, projectName, removeTrack } = useAppStore.getState()
  if (tracks.length !== 1 || tracks[0].id !== id) {
    // the other tracks just go, with the same « Annuler » as the last one
    const removed = tracks.find((track) => track.id === id)
    const putBack = keepProject()
    removeTrack(id)
    if (removed && useAppStore.getState().tracks !== tracks) {
      showUntilTracksChange({
        kind: 'success',
        text: t('project.actions.trackRemoved', { name: removed.name }),
        action: { label: t('common.undo'), run: () => putBack() },
      })
    }
    return
  }
  // a second click, while the last write or the answer is awaited, would close (and keep) the project twice
  if (closingLastTrack) return
  closingLastTrack = true
  const name = effectiveProjectName(projectName, tracks[0].name)
  let putBack = () => {}
  try {
    const closed = await closeOpenProject(ask, () => {
      // other tracks came in meanwhile (import, opened project): that project is not the one asked about
      if (useAppStore.getState().tracks !== tracks) return false
      putBack = keepProject()
    })
    if (!closed) return
  } finally {
    closingLastTrack = false
  }
  showUntilTracksChange({ kind: 'success', text: t('project.actions.closed', { name }), action: { label: t('common.undo'), run: () => putBack() } }, true)
}

let startupFiles: Promise<void> | null = null

/**
 * At start-up, once: the files the system started the app with (`openedByOs`: double-click on a project, desktop),
 * unless the desktop app was started for a batch render (`rendering`). With no file the app stays on the home screen,
 * which lists the latest projects of « Mes projets »: the last one is not opened by itself, so that a second tab or
 * window never works on the project of the first.
 */
export function openStartupFiles(rendering: Promise<boolean>, openedByOs: () => Promise<File[]> = async () => []): Promise<void> {
  startupFiles ??= rendering.then(async (busy) => {
    const given = busy ? [] : await openedByOs().catch(() => [])
    if (given.length > 0) await openFiles(given)
  })
  return startupFiles
}

/**
 * Files picked with « Ouvrir », dropped on the window or opened by the system: the first project is opened, the tracks
 * are imported; when the open project holds tracks, « Que faire de ce fichier ? » first (added to it, or a new project).
 */
export async function openFiles(files: readonly File[]): Promise<void> {
  // a question still open is about the files before these: it is cancelled
  dismissOpenQuestions()
  if (refuseWhileExporting()) return
  const { project, tracks, extraProjects } = routeOpenedFiles(files)
  // an unreadable project: said by its message, the tracks of the same batch do not go to the project it did not replace
  if (project && !(await openProject(project))) return
  if (tracks.length > 0) {
    if (openedTracksAction({ project, tracks }, useAppStore.getState().tracks.length) === 'add') importTrackFiles(tracks)
    else {
      // the question names the tracks; the other files go along and the importer says what it cannot read
      const choice = await askOpenChoice(tracks.filter((file) => supportedExtension(file.name)).map((file) => file.name))
      // an export may have started during the question
      if (choice !== 'cancel' && refuseWhileExporting()) return
      if (choice === 'add') importTrackFiles(tracks)
      else if (choice === 'new') await newProjectWith(tracks, () => askUnsavedChanges(unsavedChangesText()))
    }
  }
  if (extraProjects.length > 0) {
    showToast({
      kind: 'info',
      text: t('project.actions.extraProjects', {
        count: extraProjects.length,
        names: extraProjects.map((f) => t('common.quoted', { text: f.name })).join(', '),
      }),
    })
  }
}

/** File dialog; a failure (unreadable file, refused access) is shown as a toast and gives no file. */
export async function pickFiles(options: OpenFilesOptions): Promise<File[]> {
  try {
    return await getPlatform().openFiles(options)
  } catch (err) {
    showToast({ kind: 'error', text: t('project.actions.readFailed', { error: errorMessage(err) }) })
    return []
  }
}

/** « Choisir un fichier », « Ajouter » : GPX / FIT files to import (dialog on the desktop). */
export async function chooseTracksToImport(): Promise<void> {
  importTrackFiles(await pickFiles({ filters: [{ name: t('project.actions.filterTracks'), extensions: ['gpx', 'fit', 'igc', 'kml', 'kmz'] }], multiple: true }))
}

/** « Ouvrir un projet… » : one project file (dialog on the desktop). */
export async function chooseProjectToOpen(): Promise<void> {
  const files = await pickFiles({ filters: [{ name: t('project.actions.filterProject'), extensions: [PROJECT_EXTENSION, 'json'] }], rewritable: true })
  if (files.length > 0) await openFiles(files)
}

/** « Ouvrir » : file picker (dialog on the desktop) for tracks and a project. */
export async function chooseFilesToOpen(): Promise<void> {
  const files = await pickFiles({
    filters: [{ name: t('project.actions.filterBoth'), extensions: ['gpx', 'fit', 'igc', 'kml', 'kmz', PROJECT_EXTENSION, 'json'] }],
    multiple: true,
    rewritable: true,
  })
  if (files.length > 0) await openFiles(files)
}

/** « Essayer avec l'exemple »: a real hike (Étang d'Ayguelongue and Pic de l'Homme, Ariège), every 10th point of the recording. */
const SAMPLE_URL = `${import.meta.env.BASE_URL}samples/etang-ayguelongue-pic-de-l-homme.gpx`
const SAMPLE_NAME = 'etang-ayguelongue-pic-de-l-homme.gpx'

/** the message of the last failed import, until an import succeeds (errors stay until closed) */
let importError: number | null = null

/** `importFiles` bound to the app store and the toasts (files, the sample, Strava activities). */
export async function runImport(jobs: ImportJob[]): Promise<void> {
  const { setLoading, addTracks } = useAppStore.getState()
  // the first track of a new project gets its film (never a track added to a film)
  let first = false
  const outcome = await importFiles(jobs, {
    trackCount: () => useAppStore.getState().tracks.length,
    setLoading,
    addTracks: (tracks) => {
      const loaded = useAppStore.getState().tracks
      first = loaded.length === 0
      // the colours follow those of the tracks already there (« Harmonie de couleurs »)
      addTracks(assignColors(tracks, loaded.length, linesOf(loaded[0]?.color)))
    },
    // one message for the first track, the one of its film: two of them hide the preview of a phone
    notify: (kind, text) => {
      if (kind === 'error') {
        // one at a time: a newer failure takes the place of the older one
        if (importError !== null) dismissToast(importError)
        importError = showToast({ kind, text })
      } else {
        // the failures of an earlier import no longer hold once tracks come in
        if (importError !== null) dismissToast(importError)
        importError = null
        if (!first) showToast({ kind, text })
      }
    },
  })
  const imported = outcome.tracks
  // its film is made at once and stays paused: « Standard », the marker of the activity read from the file, « Annuler » in the message
  // « Débutant »: no message either, « Mon film » opens with the same choices (the message, the panel and the tour hid the preview of a phone)
  const beginner = usePreferences.getState().uiMode === 'debutant'
  // a phone held upright starts in 9:16: its first film does not bring the project back to 16:9
  const keepFormat = DEFAULT_VIDEO_SETTINGS.aspect === '9:16'
  if (first && imported.length > 0)
    applyAutoFilm(FIRST_AUTO_FILM, { figure: figureOfActivity(imported[0].activityType), keepFormat, fastClouds: beginner, express: beginner })
  if (followEachOther(imported)) {
    showUntilTracksChange({
      kind: 'info',
      text: t('project.actions.chainQuestion', { count: imported.length }),
      action: { label: t('project.actions.chain'), run: () => chainLoadedTracks(imported) },
    })
  }
}

/**
 * Show `toast` until the tracks change: its action is meant for the tracks it was shown with. With `undoKey`, Ctrl/Cmd+Z
 * runs that action for as long, the message itself being gone after a few seconds (a closed project has no other step to undo);
 * with `settingsFirst`, the settings changed since are undone before it.
 */
export function showUntilTracksChange(toast: ToastInput, undoKey = false, settingsFirst = false): void {
  const tracks = useAppStore.getState().tracks
  const id = showToast(toast)
  const onKeyDown = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z' || isTextEntry(e.target) || isModalOpen()) return
    if (settingsFirst && getSettingsHistory().getState().canUndo) return
    e.preventDefault()
    // not also a step of the settings history
    e.stopImmediatePropagation()
    toast.action?.run()
  }
  // no window in a unit test
  const keys = undoKey ? globalThis.window : undefined
  keys?.addEventListener('keydown', onKeyDown, true)
  const stop = useAppStore.subscribe((state) => {
    if (state.tracks === tracks) return
    stop()
    dismissToast(id)
    keys?.removeEventListener('keydown', onKeyDown, true)
  })
}

/** « Enchaîner en un seul parcours » : `chained` (loaded tracks) become one track, with « Annuler » in the message. */
export function chainLoadedTracks(chained: readonly Track[]): void {
  const store = useAppStore.getState()
  const separate = store.tracks
  let merged: Track
  try {
    merged = chainTracks(chained)
  } catch (error) {
    showToast({ kind: 'error', text: errorMessage(error) })
    return
  }
  store.replaceTracks(replaceByChain(separate, chained, merged))
  showUntilTracksChange({
    kind: 'success',
    text: t('project.actions.chained', { name: merged.name }),
    action: { label: t('common.undo'), run: () => useAppStore.getState().replaceTracks(separate) },
  })
}

/** Import GPX / FIT files (the importer rejects other formats with an explicit message). */
export function importTrackFiles(files: readonly File[]): void {
  if (files.length === 0) return
  void runImport(files.map((file) => ({ label: file.name, run: (i) => importFile(file, i) })))
}

export function loadSample(): void {
  void runImport([
    {
      get label() {
        return t('project.actions.sample')
      },
      async run(colorIndex) {
        const response = await fetch(SAMPLE_URL)
        if (!response.ok) throw new Error(t('project.actions.sampleUnavailable', { status: response.status }))
        return importText(await response.text(), SAMPLE_NAME, colorIndex)
      },
    },
  ])
}
