import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useMediaStore } from '../film/media'
import type { MediaAsset } from '../film/media'
import { buildTrack } from '../import/stats'
import { rememberFileTarget } from '../platform'
import type { DocumentOutcome, FileTarget, OpenFilesOptions, ProjectFiles, ProjectLibrary, SaveDocumentOptions } from '../platform'
import { createProjectLibrary } from '../platform/projectLibrary'
import type { LibraryFiles } from '../platform/projectLibrary'
import { decodeProjectFile } from '../project/file'
import { getSettingsHistory } from '../project/history'
import { DEFAULT_SETTINGS, resetAppStore, useAppStore } from '../state/store'
import { installLibraryAutosave, keepOpenProject, libraryFile, saveOpenVersion, useLibraryStore } from './library'
import { resetExportStore, useExportStore } from '../export/store'
import { useOpenChoiceStore } from './openChoice'
import type { CloseAnswer } from './projectActions'
import { isProjectDirty } from './shell'
import { useToastStore } from './toast'

const platform = vi.hoisted(() => ({
  saveDocument: vi.fn<(produce: () => Promise<Blob>, options: SaveDocumentOptions) => Promise<DocumentOutcome>>(),
  openFiles: vi.fn<(options: OpenFilesOptions) => Promise<File[]>>(),
  projectLibrary: null as ProjectLibrary | null,
  projectFiles: undefined as ProjectFiles | undefined,
}))
vi.mock('../platform', async (original) => ({ ...(await original<object>()), getPlatform: () => platform }))

// the GPX parser needs a DOM: a file becomes a track named after it
vi.mock('../import', async (original) => ({
  ...(await original<object>()),
  importFile: async (file: File) => {
    if (!/\.gpx$/.test(file.name)) throw new Error('Format non supporté')
    return [
      buildTrack({
        name: file.name.replace(/\.gpx$/, ''),
        source: 'gpx',
        segments: [
          {
            points: [
              { lon: 6.86, lat: 45.92, ele: 1000 },
              { lon: 6.87, lat: 45.93, ele: 1100 },
            ],
          },
        ],
      }),
    ]
  },
}))

const {
  chooseProjectToOpen,
  closeProject,
  newProject,
  openFiles,
  openProject,
  removeTrackOrCloseProject,
  openStartupFiles,
  restoreVersion,
  saveProject,
  saveProjectAs,
} = await import('./projectActions')

const rando = () =>
  buildTrack({
    name: 'Rando',
    source: 'gpx',
    segments: [
      {
        points: [
          { lon: 6.86, lat: 45.92, ele: 1000 },
          { lon: 6.87, lat: 45.93, ele: 1100 },
          { lon: 6.88, lat: 45.93, ele: 1150 },
        ],
      },
    ],
  })
const toasts = () => useToastStore.getState().toasts.map(({ kind, text }) => ({ kind, text }))
const dirty = () => {
  const s = useAppStore.getState()
  return isProjectDirty({ settings: s.settings, tracks: s.tracks, name: s.projectName }, s.savedProject)
}

/** a project with one track and a changed setting, saved through the fake platform */
async function savedFile(): Promise<File> {
  useAppStore.getState().addTracks([rando()])
  useAppStore.getState().setSetting('exaggeration', 2)
  useAppStore.getState().setProjectName('Rando')
  let blob: Blob | null = null
  platform.saveDocument.mockImplementationOnce(async (produce, options) => {
    blob = await produce()
    return { saved: true, fileName: options.fileName }
  })
  await saveProject()
  return new File([blob!], 'Rando.opnflvr')
}

/** a platform that keeps where the file went, like Chrome's handles or the desktop paths */
const rememberingPlatform = () =>
  platform.saveDocument.mockImplementation(async (produce, options) => {
    await produce()
    return { saved: true, fileName: options.fileName, target: { fileName: options.fileName } }
  })

beforeEach(() => {
  resetAppStore()
  useToastStore.setState({ toasts: [] })
  useLibraryStore.setState({ currentId: null, entries: [] })
  useOpenChoiceStore.setState({ choice: null, unsaved: null })
  resetExportStore()
  platform.saveDocument.mockReset()
  platform.openFiles.mockReset()
  platform.projectLibrary = null
})

/** An import (lazy parser, elevations completed) can take more than the 1 s of `vi.waitFor` while the whole suite runs. */
const IMPORTED = { timeout: 10_000 }

describe('saveProject', () => {
  it('saves <name>.opnflvr as a compressed project, marks the project saved and says where', async () => {
    const file = await savedFile()
    const [, options] = platform.saveDocument.mock.calls[0]
    expect(options.fileName).toBe('Rando.opnflvr')
    expect(options.filters).toEqual([{ name: 'Projet OpenFlyover', extensions: ['opnflvr'] }])
    expect(options).toMatchObject({ target: null, ask: false })
    expect(await file.slice(0, 7).text()).toBe('OPNFLVR')
    expect(JSON.parse(await decodeProjectFile(file))).toMatchObject({ format: 'openflyover-project', name: 'Rando', settings: { exaggeration: 2 } })
    expect(dirty()).toBe(false)
    expect(toasts()).toEqual([{ kind: 'success', text: 'Projet enregistré : Rando.opnflvr' }])
  })

  it('a cancelled dialog changes nothing; a failure says why and leaves the project unsaved', async () => {
    useAppStore.getState().setSetting('exaggeration', 2)
    platform.saveDocument.mockResolvedValueOnce({ saved: false })
    await saveProject()
    expect(dirty()).toBe(true)
    expect(toasts()).toEqual([])

    platform.saveDocument.mockRejectedValueOnce(new Error('disque plein'))
    await saveProject()
    expect(dirty()).toBe(true)
    expect(toasts()).toEqual([{ kind: 'error', text: "Impossible d'enregistrer le projet : disque plein" }])
  })

  describe('in place', () => {
    it('writes again where the file went, without asking, and « Enregistrer sous… » always asks', async () => {
      rememberingPlatform()
      useAppStore.getState().addTracks([rando()])
      useAppStore.getState().setProjectName('Rando')
      await saveProject()
      const first = useAppStore.getState().projectFile
      expect(first).toEqual({ fileName: 'Rando.opnflvr' })
      expect(platform.saveDocument.mock.calls[0][1]).toMatchObject({ target: null, ask: false })

      useAppStore.getState().setSetting('exaggeration', 2)
      expect(dirty()).toBe(true)
      await saveProject()
      expect(platform.saveDocument.mock.calls[1][1]).toMatchObject({ target: first, ask: false })
      expect(dirty()).toBe(false)

      await saveProjectAs()
      expect(platform.saveDocument.mock.calls[2][1]).toMatchObject({ target: first, ask: true })
      // the new place replaces the old one
      expect(useAppStore.getState().projectFile).not.toBe(first)
    })

    it('a closed « Enregistrer sous… » dialog keeps the place; a failed write keeps it and the project modified', async () => {
      rememberingPlatform()
      useAppStore.getState().addTracks([rando()])
      await saveProject()
      const place = useAppStore.getState().projectFile
      useAppStore.getState().setSetting('exaggeration', 2)

      platform.saveDocument.mockResolvedValueOnce({ saved: false })
      await saveProjectAs()
      expect(useAppStore.getState().projectFile).toBe(place)

      platform.saveDocument.mockRejectedValueOnce(new Error('accès refusé'))
      await saveProject()
      expect(useAppStore.getState().projectFile).toBe(place)
      expect(dirty()).toBe(true)
      expect(toasts().at(-1)).toEqual({ kind: 'error', text: "Impossible d'enregistrer le projet : accès refusé" })
    })

    it('a platform without handles (download) leaves no place: every save goes the same way and says « Projet enregistré »', async () => {
      await savedFile()
      expect(useAppStore.getState().projectFile).toBeNull()
      platform.saveDocument.mockImplementationOnce(async (_produce, options) => ({ saved: true, fileName: options.fileName }))
      await saveProject()
      expect(platform.saveDocument.mock.calls[1][1]).toMatchObject({ target: null })
      expect(toasts()).toEqual([{ kind: 'success', text: 'Projet enregistré : Rando.opnflvr' }])
    })

    it('a project opened from a file is written back to it; one from « Mes projets » is not', async () => {
      const file = await savedFile()
      const place: FileTarget = { fileName: 'Rando.opnflvr' }
      rememberFileTarget(file, place)
      resetAppStore()
      await openProject(file)
      expect(useAppStore.getState().projectFile).toBe(place)

      platform.saveDocument.mockResolvedValueOnce({ saved: true, fileName: 'Rando.opnflvr', target: place })
      await saveProject()
      expect(platform.saveDocument.mock.calls.at(-1)?.[1]).toMatchObject({ target: place })

      await openProject(file, { id: 'p-1', name: 'Mon tour', summary: '', updatedAt: 0, sizeBytes: 0 })
      expect(useAppStore.getState().projectFile).toBeNull()
      await openProject(new File([await file.arrayBuffer()], 'autre.opnflvr'))
      expect(useAppStore.getState().projectFile).toBeNull()
    })

    it('a file that cannot be opened keeps the place of the open project', async () => {
      const place: FileTarget = { fileName: 'A.opnflvr' }
      useAppStore.getState().setProjectFile(place)
      await openProject(new File(['pas un projet'], 'B.opnflvr'))
      expect(useAppStore.getState().projectFile).toBe(place)
    })
  })
})

describe('openProject', () => {
  it('a saved project opens back: tracks, settings and name, saved, history cleared', async () => {
    const file = await savedFile()
    const tracks = useAppStore.getState().tracks.map((t) => ({ name: t.name, points: t.segments.flatMap((s) => s.points).length }))
    resetAppStore()
    useToastStore.setState({ toasts: [] })
    const history = getSettingsHistory()
    useAppStore.getState().setSetting('exaggeration', 3)
    expect(history.getState().canUndo).toBe(true)

    await openProject(file)
    const s = useAppStore.getState()
    expect(s.tracks.map((t) => ({ name: t.name, points: t.segments.flatMap((seg) => seg.points).length }))).toEqual(tracks)
    expect(s.settings.exaggeration).toBe(2)
    expect(s.projectName).toBe('Rando')
    expect(dirty()).toBe(false)
    expect(history.getState().canUndo).toBe(false)
    expect(useLibraryStore.getState().currentId).toBeNull()
    expect(toasts()).toEqual([{ kind: 'success', text: 'Projet « Rando » ouvert' }])
  })

  it('from « Mes projets »: the entry name wins and the entry becomes the open one', async () => {
    const file = await savedFile()
    await openProject(file, { id: 'p-1', name: 'Mon tour', summary: '', updatedAt: 0, sizeBytes: 0 })
    expect(useAppStore.getState().projectName).toBe('Mon tour')
    expect(useLibraryStore.getState().currentId).toBe('p-1')
  })

  it('from « Mes projets »: « Enregistrer » writes the file the entry was saved to in an earlier session, without a dialog', async () => {
    const file = await savedFile()
    const kept = { fileName: 'Mon tour.opnflvr' }
    platform.projectFiles = { keep: vi.fn(async () => undefined), of: vi.fn(async (id) => (id === 'p-1' ? kept : null)) }
    await openProject(file, { id: 'p-1', name: 'Mon tour', summary: '', updatedAt: 0, sizeBytes: 0 })
    expect(useAppStore.getState().projectFile).toBe(kept)
    platform.saveDocument.mockResolvedValueOnce({ saved: true, fileName: kept.fileName, target: kept })
    await saveProject()
    expect(platform.saveDocument.mock.lastCall![1]).toMatchObject({ target: kept, ask: false })
    expect(platform.projectFiles.keep).toHaveBeenCalledWith('p-1', kept)
    // an entry that was never saved to a file has none
    await openProject(file, { id: 'p-2', name: 'Autre', summary: '', updatedAt: 0, sizeBytes: 0 })
    expect(useAppStore.getState().projectFile).toBeNull()
    platform.projectFiles = undefined
  })

  it('never keeps the file of one project with the entry of another when the open project changes', async () => {
    const file = await savedFile()
    const fileOfY = { fileName: 'Y.opnflvr' }
    const keep = vi.fn<ProjectFiles['keep']>(async () => undefined)
    platform.projectFiles = { keep, of: vi.fn(async (id) => (id === 'y' ? fileOfY : null)) }
    platform.projectLibrary = {} as ProjectLibrary
    const uninstall = installLibraryAutosave(() => false)
    const entry = (id: string) => ({ id, name: id, summary: '', updatedAt: 0, sizeBytes: 0 })
    try {
      await openProject(file, entry('x'))
      await openProject(file, entry('y'))
      // then a file from disk: no entry yet, X and Y keep what they had
      await openProject(file)
      await openProject(file, entry('x'))
      expect(keep.mock.calls.filter(([id]) => id === 'x')).toEqual([])
      expect(keep.mock.calls.every(([id, kept]) => id === 'y' && kept === fileOfY)).toBe(true)
      expect(useAppStore.getState().projectFile).toBeNull()
    } finally {
      uninstall()
      platform.projectFiles = undefined
    }
  })

  it('opens a compressed project and an older plain JSON one', async () => {
    const compressed = await savedFile()
    const plain = JSON.parse(await decodeProjectFile(compressed))
    resetAppStore()
    await openProject(new File([JSON.stringify(plain)], 'Vieux.openflyover.json'))
    expect(useAppStore.getState().projectName).toBe('Rando')
    expect(useAppStore.getState().tracks).toHaveLength(1)
  })

  it('lists the replaced settings in the message', async () => {
    const text = JSON.stringify({ format: 'openflyover-project', version: 2, name: 'Vieux', settings: { exaggeration: -1 }, tracks: [] })
    await openProject(new File([text], 'vieux.json'))
    expect(useAppStore.getState().settings.exaggeration).toBe(1)
    expect(toasts()).toEqual([{ kind: 'info', text: 'Projet « Vieux » ouvert.\nRéglages invalides remplacés par leur valeur par défaut : Carte.' }])
  })

  it('an unreadable file says why and leaves the open project as it was', async () => {
    useAppStore.getState().addTracks([rando()])
    const before = useAppStore.getState().tracks
    await openProject(new File(['pas du json'], 'notes.json'))
    expect(useAppStore.getState().tracks).toBe(before)
    expect(toasts()).toEqual([
      { kind: 'error', text: "Impossible d'ouvrir « notes.json » : Ce n'est pas un projet OpenFlyover (ni un fichier .opnflvr, ni un ancien projet JSON)." },
    ])
    await openProject(new File([], 'vide.opnflvr'))
    expect(toasts().at(-1)).toEqual({ kind: 'error', text: "Impossible d'ouvrir « vide.opnflvr » : Le fichier est vide." })
    await openProject(new File(['{"a":'], 'casse.json'))
    expect(toasts().at(-1)?.text).toContain('ce n’est pas un fichier de projet valide')
  })
})

describe('restoreVersion', () => {
  function memoryFiles(): LibraryFiles {
    const files = new Map<string, string>()
    return {
      names: async () => [...files.keys()],
      read: async (name) => (files.has(name) ? new Blob([files.get(name)!]) : null),
      write: async (name, body) => void files.set(name, typeof body === 'string' ? body : await body.text()),
      remove: async (name) => void files.delete(name),
    }
  }
  const exaggerationOf = async (blob: Blob) =>
    (JSON.parse(await decodeProjectFile(new File([blob], 'p.json'))) as { settings: { exaggeration: number } }).settings.exaggeration

  it('brings a version back into the open entry, the project as it was kept as a version first', async () => {
    let ids = 0
    const library = createProjectLibrary(
      memoryFiles(),
      () => 1,
      () => `id${++ids}`,
    )
    platform.projectLibrary = library
    useAppStore.getState().addTracks([rando()])
    useAppStore.getState().setProjectName('Rando')
    useAppStore.getState().setSetting('exaggeration', 2)
    await keepOpenProject()
    const entryId = useLibraryStore.getState().currentId!
    const version = await saveOpenVersion('Relief ×2')
    useAppStore.getState().setSetting('exaggeration', 3)
    useToastStore.setState({ toasts: [] })

    expect(await restoreVersion(version)).toBe(true)
    expect(useAppStore.getState().settings.exaggeration).toBe(2)
    expect(useAppStore.getState().projectName).toBe('Rando')
    expect(useLibraryStore.getState().currentId).toBe(entryId)
    expect(dirty()).toBe(false)
    // the entry holds the version now, and the project as it was is a version of its own
    expect(await exaggerationOf(await library.load(entryId))).toBe(2)
    const versions = await library.versions(entryId)
    expect(versions.map((v) => v.name)).toEqual(['Avant le retour à « Relief ×2 »', 'Relief ×2'])
    expect(await exaggerationOf(await library.loadVersion(entryId, versions[0].id))).toBe(3)
    expect(toasts()).toContainEqual({ kind: 'success', text: 'Retour à la version « Relief ×2 ». Le projet d’avant est gardé en version.' })
  })

  it('a version that cannot be read says why and leaves the project as it is', async () => {
    const library = createProjectLibrary(memoryFiles())
    platform.projectLibrary = library
    useAppStore.getState().addTracks([rando()])
    useAppStore.getState().setSetting('exaggeration', 3)
    await keepOpenProject()
    useToastStore.setState({ toasts: [] })
    expect(await restoreVersion({ id: 'gone', name: 'Perdue', createdAt: 1, sizeBytes: 1 })).toBe(false)
    expect(useAppStore.getState().settings.exaggeration).toBe(3)
    expect(toasts()).toEqual([{ kind: 'error', text: 'Impossible de revenir à la version « Perdue » : Cette version n’existe plus.' }])
    expect(await library.versions(useLibraryStore.getState().currentId!)).toEqual([])
  })
})

describe('chooseProjectToOpen', () => {
  it('asks the platform for one project file and opens it; nothing when the dialog is closed', async () => {
    const file = await savedFile()
    resetAppStore()
    platform.openFiles.mockResolvedValueOnce([])
    await chooseProjectToOpen()
    expect(useAppStore.getState().tracks).toEqual([])
    expect(platform.openFiles).toHaveBeenCalledWith({ filters: [{ name: 'Projet OpenFlyover', extensions: ['opnflvr', 'json'] }], rewritable: true })

    platform.openFiles.mockResolvedValueOnce([file])
    await chooseProjectToOpen()
    expect(useAppStore.getState().projectName).toBe('Rando')
    expect(useAppStore.getState().tracks).toHaveLength(1)
  })
})

describe('closeProject / newProject', () => {
  const answering = (answer: CloseAnswer) => vi.fn(async () => answer)
  /** back to an empty project: default settings and speed, no name, no entry, no picture, nothing to undo */
  const expectEmpty = () => {
    const s = useAppStore.getState()
    expect(s.tracks).toEqual([])
    expect(s.settings).toEqual(DEFAULT_SETTINGS)
    expect(s.playback.speed).toBe(1)
    expect(s.projectName).toBe('')
    expect(s.filmSelection).toBeNull()
    expect(s.projectFile).toBeNull()
    expect(dirty()).toBe(false)
    expect(getSettingsHistory().getState().canUndo).toBe(false)
    expect(useLibraryStore.getState().currentId).toBeNull()
    expect(useMediaStore.getState().table).toEqual({})
  }

  it('a saved project closes without a question, back to an empty project with the default settings', async () => {
    await savedFile()
    useAppStore.getState().setSpeed(2)
    useAppStore.getState().setFilmSelection('opening')
    useMediaStore.setState({ table: { 'photo-1': {} as MediaAsset } })
    useLibraryStore.setState({ currentId: 'p-1' })
    useToastStore.setState({ toasts: [] })
    const ask = answering('cancel')

    await closeProject(ask)
    expect(ask).not.toHaveBeenCalled()
    expectEmpty()
    expect(toasts()).toEqual([{ kind: 'success', text: 'Projet « Rando » fermé' }])
  })

  it('asks when changes would be lost: « Annuler » keeps the project, « Fermer sans enregistrer » drops them', async () => {
    useAppStore.getState().addTracks([rando()])
    useAppStore.getState().setSetting('exaggeration', 2)
    const cancel = answering('cancel')
    await closeProject(cancel)
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(useAppStore.getState().tracks).toHaveLength(1)
    expect(dirty()).toBe(true)
    expect(toasts()).toEqual([])

    await closeProject(answering('close'))
    expectEmpty()
    expect(platform.saveDocument).not.toHaveBeenCalled()
  })

  it('« Enregistrer » saves the file first; a closed dialog keeps the project open', async () => {
    useAppStore.getState().addTracks([rando()])
    useAppStore.getState().setSetting('exaggeration', 2)
    platform.saveDocument.mockResolvedValueOnce({ saved: false })
    await closeProject(answering('save'))
    expect(useAppStore.getState().tracks).toHaveLength(1)

    platform.saveDocument.mockImplementationOnce(async (_produce, options) => ({ saved: true, fileName: options.fileName }))
    await closeProject(answering('save'))
    expect(platform.saveDocument).toHaveBeenCalledTimes(2)
    expectEmpty()
  })

  it('closing the project or starting a new one forgets where it was saved', async () => {
    useAppStore.getState().setProjectFile({ fileName: 'Rando.opnflvr' })
    await closeProject(answering('cancel'))
    expect(useAppStore.getState().projectFile).toBeNull()
    useAppStore.getState().setProjectFile({ fileName: 'Rando.opnflvr' })
    platform.openFiles.mockResolvedValueOnce([])
    await newProject(answering('cancel'))
    expect(useAppStore.getState().projectFile).toBeNull()
  })

  it('a project emptied of its tracks closes without a question (its entry or file keeps them)', async () => {
    await savedFile()
    useAppStore.getState().clearTracks()
    expect(dirty()).toBe(true)
    const ask = answering('cancel')
    await closeProject(ask)
    expect(ask).not.toHaveBeenCalled()
    expectEmpty()
  })

  it('newProject closes the open project, then asks for GPX / FIT files to import; nothing when kept open', async () => {
    useAppStore.getState().addTracks([rando()])
    useAppStore.getState().setSetting('exaggeration', 2)
    await newProject(answering('cancel'))
    expect(platform.openFiles).not.toHaveBeenCalled()

    platform.openFiles.mockResolvedValueOnce([])
    await newProject(answering('close'))
    expectEmpty()
    expect(platform.openFiles).toHaveBeenCalledWith({
      filters: [{ name: 'Traces GPX, FIT, IGC ou KML', extensions: ['gpx', 'fit', 'igc', 'kml', 'kmz'] }],
      multiple: true,
    })
    expect(toasts()).toEqual([])
  })
})

describe('removeTrackOrCloseProject', () => {
  const answering = (answer: CloseAnswer) => vi.fn(async () => answer)
  const second = () => ({ ...rando(), id: 'second', name: 'Autre' })
  const closed = () => {
    const s = useAppStore.getState()
    expect(s.tracks).toEqual([])
    expect(s.settings).toEqual(DEFAULT_SETTINGS)
    expect(s.projectName).toBe('')
    expect(s.projectFile).toBeNull()
    expect(dirty()).toBe(false)
    expect(useLibraryStore.getState().currentId).toBeNull()
    expect(useMediaStore.getState().table).toEqual({})
  }

  it('the last track of a saved project closes it without a question: nothing left to save when quitting', async () => {
    await savedFile()
    useAppStore.getState().setProjectFile({ fileName: 'Rando.opnflvr' })
    useLibraryStore.setState({ currentId: 'p-1' })
    useToastStore.setState({ toasts: [] })
    const ask = answering('cancel')
    await removeTrackOrCloseProject(useAppStore.getState().tracks[0].id, ask)
    expect(ask).not.toHaveBeenCalled()
    closed()
    expect(toasts()).toEqual([{ kind: 'success', text: 'Projet « Rando » fermé' }])
  })

  it('a modified project asks first: « Annuler » keeps everything, « Fermer sans enregistrer » closes it', async () => {
    useAppStore.getState().addTracks([rando()])
    useAppStore.getState().setSetting('exaggeration', 2)
    const id = useAppStore.getState().tracks[0].id
    const cancel = answering('cancel')
    await removeTrackOrCloseProject(id, cancel)
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(useAppStore.getState().tracks).toHaveLength(1)
    expect(useAppStore.getState().settings.exaggeration).toBe(2)
    expect(dirty()).toBe(true)
    expect(toasts()).toEqual([])

    await removeTrackOrCloseProject(id, answering('close'))
    closed()
    expect(platform.saveDocument).not.toHaveBeenCalled()
  })

  it('Ctrl+Z puts the closed project back too, once: the message itself is gone after a few seconds', async () => {
    const listeners = new Set<(e: KeyboardEvent) => void>()
    vi.stubGlobal('window', {
      addEventListener: (_: string, fn: (e: KeyboardEvent) => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: (e: KeyboardEvent) => void) => listeners.delete(fn),
    })
    vi.stubGlobal('HTMLElement', class {})
    // no dialog is open
    vi.stubGlobal('document', { querySelector: () => null })
    await savedFile()
    const before = useAppStore.getState()
    await removeTrackOrCloseProject(before.tracks[0].id, answering('close'))
    useToastStore.setState({ toasts: [] })
    // even after a setting changed on the empty project
    useAppStore.getState().setSetting('exaggeration', 2)
    const key = { ctrlKey: true, key: 'z', target: null, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() }
    for (const fn of listeners) fn(key as unknown as KeyboardEvent)
    expect(useAppStore.getState().tracks).toBe(before.tracks)
    expect(key.stopImmediatePropagation).toHaveBeenCalled()
    expect(listeners.size).toBe(0)
    vi.unstubAllGlobals()
  })

  it('« Annuler » in the message puts the track and the project back as they were', async () => {
    await savedFile()
    useAppStore.getState().setProjectFile({ fileName: 'Rando.opnflvr' })
    useAppStore.getState().setSetting('exaggeration', 3)
    useMediaStore.setState({ table: { 'photo-1': {} as MediaAsset } })
    useLibraryStore.setState({ currentId: 'p-1', entries: [{ id: 'p-1' } as never] })
    const before = useAppStore.getState()
    const media = useMediaStore.getState().table
    useToastStore.setState({ toasts: [] })
    await removeTrackOrCloseProject(before.tracks[0].id, answering('close'))
    closed()

    const [toast] = useToastStore.getState().toasts
    expect(toast.action?.label).toBe('Annuler')
    toast.action!.run()
    const after = useAppStore.getState()
    expect(after.tracks).toBe(before.tracks)
    expect(after.settings).toBe(before.settings)
    expect(after.projectName).toBe('Rando')
    expect(after.projectFile).toEqual({ fileName: 'Rando.opnflvr' })
    expect(after.savedProject).toBe(before.savedProject)
    expect(dirty()).toBe(true)
    expect(useMediaStore.getState().table).toEqual(media)
    expect(useLibraryStore.getState().currentId).toBe('p-1')
    expect(getSettingsHistory().getState().canUndo).toBe(false)
  })

  it('a second click while the question is open asks nothing more; tracks that came meanwhile keep the project open', async () => {
    useAppStore.getState().addTracks([rando()])
    useAppStore.getState().setSetting('exaggeration', 2)
    const id = useAppStore.getState().tracks[0].id
    let answer!: (a: CloseAnswer) => void
    const ask = vi.fn(() => new Promise<CloseAnswer>((resolve) => (answer = resolve)))
    const first = removeTrackOrCloseProject(id, ask)
    await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1))
    await removeTrackOrCloseProject(id, ask)
    expect(ask).toHaveBeenCalledTimes(1)
    // an import arrives before the answer
    useAppStore.getState().addTracks([second()])
    answer('close')
    await first
    expect(useAppStore.getState().tracks).toHaveLength(2)
    expect(toasts()).toEqual([])
    expect(dirty()).toBe(true)
  })

  it('« Annuler » does not bring back an entry deleted from « Mes projets » meanwhile', async () => {
    await savedFile()
    useLibraryStore.setState({ currentId: 'p-1', entries: [{ id: 'p-1' } as never] })
    await removeTrackOrCloseProject(useAppStore.getState().tracks[0].id, answering('close'))
    useLibraryStore.setState({ entries: [] })
    useToastStore.getState().toasts.at(-1)!.action!.run()
    expect(useLibraryStore.getState().currentId).toBeNull()
  })

  it('a track that is not the last one just goes, with « Annuler » in the message: the project stays open', async () => {
    useAppStore.getState().addTracks([rando(), second()])
    useAppStore.getState().setProjectName('Rando')
    useToastStore.setState({ toasts: [] })
    const before = useAppStore.getState().tracks
    const ask = answering('cancel')
    await removeTrackOrCloseProject('second', ask)
    expect(ask).not.toHaveBeenCalled()
    expect(useAppStore.getState().tracks).toHaveLength(1)
    expect(useAppStore.getState().projectName).toBe('Rando')
    const [toast] = useToastStore.getState().toasts
    expect(toast).toMatchObject({ text: 'Trace « Autre » retirée', action: { label: 'Annuler' } })
    toast.action!.run()
    expect(useAppStore.getState().tracks).toBe(before)
  })
})

describe('openStartupFiles', () => {
  it('opens the files the system started the app with', async () => {
    const file = await savedFile()
    resetAppStore()
    const opened = vi.fn(async () => [file])
    await openStartupFiles(Promise.resolve(false), opened)
    expect(useAppStore.getState().projectName).toBe('Rando')
    expect(opened).toHaveBeenCalledTimes(1)
  })
})

describe('libraryFile', () => {
  it('refuses an entry another tab or window has open, with a message, and reads nothing', async () => {
    const load = vi.fn(async () => new Blob(['{}']))
    platform.projectLibrary = { load } as unknown as ProjectLibrary
    const entry = { id: 'p-1', name: 'Mon tour', summary: '', updatedAt: 0, sizeBytes: 0 }
    expect(await libraryFile(entry, { openElsewhere: async () => true })).toBeNull()
    expect(load).not.toHaveBeenCalled()
    expect(useToastStore.getState().toasts.at(-1)).toMatchObject({ kind: 'info', text: expect.stringContaining('est déjà ouvert dans un autre onglet') })
    // free again: its document is read
    expect(await libraryFile(entry, { openElsewhere: async () => false })).toBeInstanceOf(File)
    expect(load).toHaveBeenCalledWith('p-1')
  })
})

describe('openFiles with a project that holds tracks', () => {
  const gpx = (name: string) => new File(['<gpx/>'], `${name}.gpx`)
  const names = () => useAppStore.getState().tracks.map((track) => track.name)
  const choice = () => useOpenChoiceStore.getState().choice

  it('asks once for every file, and « Ajouter » adds them to the open project', async () => {
    useAppStore.getState().addTracks([rando()])
    const done = openFiles([gpx('a'), gpx('b')])
    expect(choice()?.names).toEqual(['a.gpx', 'b.gpx'])
    expect(names()).toEqual(['Rando'])
    choice()!.answer('add')
    await done
    await vi.waitFor(() => expect(names()).toEqual(['Rando', 'a', 'b']), IMPORTED)
  })

  it('« Annuler » changes nothing', async () => {
    useAppStore.getState().addTracks([rando()])
    const done = openFiles([gpx('a')])
    choice()!.answer('cancel')
    await done
    expect(names()).toEqual(['Rando'])
    expect(useAppStore.getState().loading).toBe(false)
  })

  it('« Commencer un nouveau projet » closes the open project, then imports the files into the empty one', async () => {
    useAppStore.getState().addTracks([rando()])
    useAppStore.getState().setSetting('exaggeration', 2)
    useAppStore.getState().markProjectSaved()
    const done = openFiles([gpx('a')])
    choice()!.answer('new')
    await done
    await vi.waitFor(() => expect(names()).toEqual(['a']), IMPORTED)
    expect(useAppStore.getState().settings.exaggeration).toBe(DEFAULT_SETTINGS.exaggeration)
  })

  it('a new project with unsaved changes asks « Fermer sans enregistrer ? » first; « Annuler » keeps everything', async () => {
    useAppStore.getState().addTracks([rando()])
    useAppStore.getState().setSetting('exaggeration', 2)
    const done = openFiles([gpx('a')])
    choice()!.answer('new')
    await vi.waitFor(() => expect(useOpenChoiceStore.getState().unsaved).not.toBeNull())
    expect(useOpenChoiceStore.getState().unsaved!.text).toBe('Les changements de « Rando » ne sont pas enregistrés.')
    useOpenChoiceStore.getState().unsaved!.answer('cancel')
    await done
    expect(names()).toEqual(['Rando'])
    expect(useAppStore.getState().settings.exaggeration).toBe(2)
  })

  it('« Annuler » of « Fermer sans enregistrer ? » says that nothing changed', async () => {
    useAppStore.getState().addTracks([rando()])
    useAppStore.getState().setSetting('exaggeration', 2)
    const done = openFiles([gpx('a')])
    choice()!.answer('new')
    await vi.waitFor(() => expect(useOpenChoiceStore.getState().unsaved).not.toBeNull())
    useOpenChoiceStore.getState().unsaved!.answer('cancel')
    await done
    expect(toasts()).toEqual([{ kind: 'info', text: "Rien n'a changé" }])
  })

  it('a second open while a question is shown cancels it: the first files never wipe the second ones', async () => {
    useAppStore.getState().addTracks([rando()])
    useAppStore.getState().setSetting('exaggeration', 2)
    const first = openFiles([gpx('a')])
    const firstQuestion = choice()
    const second = openFiles([gpx('b')])
    expect(choice()).not.toBe(firstQuestion)
    expect(choice()?.names).toEqual(['b.gpx'])
    await first
    // a drop while « Fermer sans enregistrer ? » is open
    choice()!.answer('new')
    await vi.waitFor(() => expect(useOpenChoiceStore.getState().unsaved).not.toBeNull())
    const third = openFiles([gpx('c')])
    expect(useOpenChoiceStore.getState().unsaved).toBeNull()
    await second
    expect(names()).toEqual(['Rando'])
    expect(choice()?.names).toEqual(['c.gpx'])
    choice()!.answer('cancel')
    await third
    expect(names()).toEqual(['Rando'])
  })

  it('lists the GPX / FIT files only; the others go along and the importer reports them', async () => {
    useAppStore.getState().addTracks([rando()])
    const done = openFiles([gpx('a'), new File(['x'], 'notes.txt')])
    expect(choice()?.names).toEqual(['a.gpx'])
    choice()!.answer('add')
    await done
    await vi.waitFor(() => expect(names()).toEqual(['Rando', 'a']), IMPORTED)
    expect(toasts().some((toast) => toast.kind === 'error' && toast.text.includes('notes.txt'))).toBe(true)
  })

  it('a project file that cannot be read stops the batch: its tracks do not go to the project it did not replace', async () => {
    useAppStore.getState().addTracks([rando()])
    await openFiles([new File(['not a project'], 'broken.opnflvr'), gpx('a')])
    expect(names()).toEqual(['Rando'])
    expect(choice()).toBeNull()
    expect(toasts().some((toast) => toast.kind === 'error' && toast.text.includes('broken.opnflvr'))).toBe(true)
  })

  it('opens nothing while an export runs, nor after an export started during the question', async () => {
    useAppStore.getState().addTracks([rando()])
    useExportStore.setState({ phase: 'rendering' })
    await openFiles([gpx('a')])
    expect(choice()).toBeNull()
    expect(toasts()).toEqual([{ kind: 'info', text: "Un export est en cours : le fichier n'a pas été ouvert." }])
    useExportStore.setState({ phase: 'idle' })
    useToastStore.setState({ toasts: [] })

    // « Ajouter » answered once the export started
    let done = openFiles([gpx('a')])
    useExportStore.setState({ phase: 'rendering' })
    choice()!.answer('add')
    await done
    expect(names()).toEqual(['Rando'])

    // « Commencer un nouveau projet » answered once the export started, then the unsaved question answered too
    useExportStore.setState({ phase: 'idle' })
    useAppStore.getState().setSetting('exaggeration', 2)
    done = openFiles([gpx('a')])
    choice()!.answer('new')
    await vi.waitFor(() => expect(useOpenChoiceStore.getState().unsaved).not.toBeNull())
    useExportStore.setState({ phase: 'rendering' })
    useOpenChoiceStore.getState().unsaved!.answer('close')
    await done
    expect(names()).toEqual(['Rando'])
    expect(useAppStore.getState().settings.exaggeration).toBe(2)
  })

  it('an empty project imports straight away, without a question', async () => {
    const done = openFiles([gpx('a')])
    expect(choice()).toBeNull()
    await done
    await vi.waitFor(() => expect(names()).toEqual(['a']), IMPORTED)
  })

  it('a project file is opened without a question, even with tracks open', async () => {
    const project = await savedFile()
    const done = openFiles([project])
    expect(choice()).toBeNull()
    await done
    expect(names()).toEqual(['Rando'])
  })
})
