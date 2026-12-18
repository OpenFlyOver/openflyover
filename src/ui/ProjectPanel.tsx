import { errorMessage } from '../core/errors'
import { t as translate, useT } from '../i18n'
import { formatDate } from '../i18n/format'
import { useEffect, useId, useState } from 'react'
import { getPlatform } from '../platform'
import type { ProjectEntry, ProjectVersion } from '../platform'
import { applySettings } from '../project/apply'
import { getSettingsHistory } from '../project/history'
import { PRESETS_FILE_NAME, PRESET_NAME_MAX, PRESET_SCOPE_LABELS, PRESET_SCOPES, getPresetStore, mergePresets, normalizePresetName, parsePresetsFile, presetSettings, serializePresets } from '../project/presets'
import type { PresetScope } from '../project/presets'
import { useBatchStore } from '../export/batch'
import { isExportBusy, useExportStore } from '../export/store'
import { useAppStore } from '../state/store'
import { Icon } from './icons'
import {
  deleteEntry,
  formatProjectSize,
  keepOpenProject,
  libraryFile,
  refreshLibrary,
  renameEntry,
  saveOpenVersion,
  unsavedChangesText,
  useLibraryStore,
} from './library'
import { chooseFilesToOpen, newProject, openProject, pickFiles, restoreVersion, saveProject, saveProjectAs } from './projectActions'
import type { CloseAnswer } from './projectActions'
import { withShortcut } from './shortcuts'
import { showToast } from './toast'
import { Button, Select, TextField, Tip } from './primitives'

/** A section's body under its sticky header; a stack of buttons; a row of equal buttons; a field and its button. */
const BODY = 'flex flex-col gap-3'
const STACK = 'flex flex-col gap-2'
const ROW = 'flex gap-2 [&>*]:min-w-0 [&>*]:flex-1'
const FIELD_ROW = 'flex gap-2'
const THUMB = 'library-thumb col-start-1 row-span-3 row-start-1 self-start'
const EMPTY = 'rounded-md bg-surface-card p-3 text-center text-hint text-text-2'
/** « Mes projets »: a card per project, the view on the left of its name, summary and date, the buttons under both; the open one is outlined. */
const CARD = 'grid grid-cols-[96px_minmax(0,1fr)] gap-x-2 gap-y-0.5 rounded-md border p-2'

/**
 * "Projet" tab: the actions on the open project (new, open, save as a file; closing is « Mes projets » in the OpenFlyover menu), « Mes projets », the versions of
 * the open project, then the presets of the settings. Open and save are also in the top bar, with their shortcuts.
 */
export function ProjectPanel() {
  return (
    <>
      <ProjectSection />
      <LibrarySection />
      <VersionSection />
      <PresetSection />
    </>
  )
}

/** The open project: new, open, save as a file; « Fermer sans enregistrer ? » in place when changes would be lost. */
function ProjectSection() {
  const t = useT()
  const exporting = useExportStore((s) => isExportBusy(s.phase))
  // a batch is busy between two films too (the export store is idle then)
  const batchRunning = useBatchStore((s) => s.phase === 'running')
  /** « Nouveau projet » running (waiting for the last write or the answer) */
  const [closing, setClosing] = useState(false)
  /** the question in place, answered by its buttons */
  const [question, setQuestion] = useState<{ text: string; answer(a: CloseAnswer): void } | null>(null)
  const id = useId()
  const busy = exporting || batchRunning

  // the question is about the project it was asked for: another one opened or imported meanwhile, or an export
  // started, cancels it
  useEffect(() => {
    if (!question) return
    if (busy) {
      question.answer('cancel')
      return
    }
    return useAppStore.subscribe((state, previous) => {
      if (state.tracks !== previous.tracks || state.projectName !== previous.projectName) question.answer('cancel')
    })
  }, [question, busy])

  const ask = () =>
    new Promise<CloseAnswer>((resolve) =>
      setQuestion({
        text: unsavedChangesText(),
        answer(a) {
          setQuestion(null)
          resolve(a)
        },
      }),
    )
  const run = async (action: (ask: () => Promise<CloseAnswer>) => Promise<void>) => {
    setClosing(true)
    try {
      await action(ask)
    } finally {
      setClosing(false)
    }
  }

  return (
    <section aria-labelledby={`${id}-title`}>
      <div className="panel-head">
        <h2 id={`${id}-title`} className="panel-title">
          {t('project.panel.title')}
        </h2>
      </div>
      <div className={BODY}>
        {question ? (
          <>
            <p className="type-hint" role="alert">
              <strong>{t('project.library.closeQuestion')}</strong> {question.text}
            </p>
            <div className={STACK}>
              <Button autoFocus onClick={() => question.answer('save')}>
                {t('common.save')}
              </Button>
              <Button onClick={() => question.answer('close')}>
                {t('project.library.closeNoSave')}
              </Button>
              <Button onClick={() => question.answer('cancel')}>
                {t('common.cancel')}
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className={STACK}>
              <Button onClick={() => void run(newProject)} disabled={busy || closing}>
                <Icon name="plus" size={18} />
                {t('project.panel.new')}
              </Button>
              <Tip text={withShortcut(t('topbar.openTip'), 'open')}>
                <Button
                  onClick={() => void chooseFilesToOpen()}
                  disabled={busy || closing}
                >
                  <Icon name="folder-open" size={18} />
                  {t('project.panel.open')}
                </Button>
              </Tip>
              <Tip text={withShortcut(t('project.panel.saveTip'), 'save')}>
                <Button
                  onClick={() => void saveProject()}
                  disabled={busy || closing}
                >
                  <Icon name="save" size={18} />
                  {t('common.save')}
                </Button>
              </Tip>
              {/* without a file picker (Firefox, Safari, a phone) it would download a copy, like « Enregistrer » */}
              {getPlatform().capabilities.canStreamToDisk && (
              <Tip text={withShortcut(t('project.panel.saveAsTip'), 'save-as')}>
                <Button
                  onClick={() => void saveProjectAs()}
                  disabled={busy || closing}
                >
                  <Icon name="save" size={18} />
                  {t('project.panel.saveAs')}
                </Button>
              </Tip>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  )
}

/** « Mes projets »: the projects kept by the app, most recent first; the open one is highlighted and saved automatically. */
function LibrarySection() {
  const t = useT()
  const platform = getPlatform()
  const entries = useLibraryStore((s) => s.entries)
  const currentId = useLibraryStore((s) => s.currentId)
  const hasTracks = useAppStore((s) => s.tracks.length > 0)
  /** entry being renamed, with the name typed so far */
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  /** entry whose « Supprimer » waits for its confirmation */
  const [confirmingId, setConfirmingId] = useState<string | null>(null)
  const id = useId()

  useEffect(() => {
    void refreshLibrary()
  }, [])

  const open = async (entry: ProjectEntry) => {
    const file = await libraryFile(entry)
    if (file) await openProject(file, entry)
  }

  const rename = async () => {
    const entry = entries.find((e) => e.id === renaming?.id)
    if (!entry || !renaming) return
    await renameEntry(entry, renaming.name)
    setRenaming(null)
  }

  // a browser without the Cache Storage keeps no project: nothing to list
  if (!platform.projectLibrary) return null
  return (
    <section aria-labelledby={`${id}-title`}>
      <div className="panel-head">
        <h2 id={`${id}-title`} className="panel-title">
          {t('project.panel.library')}
        </h2>
      </div>
      <div className={BODY}>
        <>
            <p className="type-hint">{t(platform.capabilities.isDesktop ? 'project.panel.keptDesktop' : 'project.panel.keptBrowser')}</p>
            {currentId === null ? (
              <Button onClick={() => void keepOpenProject()} disabled={!hasTracks}>
                {t('project.panel.keep')}
              </Button>
            ) : (
              <p className="type-hint">{t('project.panel.keepOpen')}</p>
            )}

            {entries.length === 0 ? (
              <p className={EMPTY}>{t('project.panel.empty')}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {entries.map((entry) => {
                  const current = entry.id === currentId
                  return (
                    <li key={entry.id} className={`${CARD} ${current ? 'border-brand bg-accent-tint' : 'border-edge'}`} aria-current={current || undefined}>
                      {/* the view at the last save; an empty frame for older entries */}
                      {entry.thumbnail ? (
                        <img className={THUMB} src={entry.thumbnail} alt="" />
                      ) : (
                        <span className={THUMB} aria-hidden="true" />
                      )}
                      {renaming?.id === entry.id ? (
                        <form
                          className={`${FIELD_ROW} col-start-2`}
                          onSubmit={(e) => {
                            e.preventDefault()
                            void rename()
                          }}
                        >
                          <TextField
                            className="min-w-0 flex-1"
                            aria-label={t('project.panel.newName')}
                            value={renaming.name}
                            maxLength={120}
                            autoFocus
                            onChange={(name) => setRenaming({ id: entry.id, name })}
                            onKeyDown={(e) => e.key === 'Escape' && setRenaming(null)}
                          />
                          <Button type="submit" className="flex-none" disabled={!renaming.name.trim()}>
                            {t('project.panel.rename')}
                          </Button>
                        </form>
                      ) : (
                        <span className="col-start-2 font-semibold wrap-anywhere">
                          {entry.name}
                          {current && <span className="ml-2 text-hint font-normal text-(--text-info)">{t('project.panel.badgeOpen')}</span>}
                        </span>
                      )}
                      <span className="type-hint col-start-2">{entry.summary}</span>
                      <span className="type-hint col-start-2">
                        {formatDate(entry.updatedAt, { dateStyle: 'medium', timeStyle: 'short' })} · {formatProjectSize(entry.sizeBytes)}
                      </span>
                      {confirmingId === entry.id ? (
                        <div className={`${ROW} col-span-full mt-1`}>
                          <Button
                            size="sm"
                            className="px-2"
                            onClick={() => {
                              setConfirmingId(null)
                              void deleteEntry(entry)
                            }}
                          >
                            {t('project.panel.deleteForever')}
                          </Button>
                          <Button size="sm" className="px-2" onClick={() => setConfirmingId(null)}>
                            {t('common.cancel')}
                          </Button>
                        </div>
                      ) : (
                        <div className={`${ROW} col-span-full mt-1`}>
                          <Button size="sm" className="px-2" onClick={() => void open(entry)} disabled={current}>
                            {t('project.panel.openEntry')}
                          </Button>
                          <Button size="sm" className="px-2" onClick={() => setRenaming({ id: entry.id, name: entry.name })}>
                            {t('project.panel.rename')}
                          </Button>
                          <Button size="sm" className="px-2" onClick={() => setConfirmingId(entry.id)}>
                            {t('common.delete')}
                          </Button>
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
        </>
      </div>
    </section>
  )
}

/**
 * Versions of the open project, when it is kept in « Mes projets »: a full copy of it saved under a name, to come back
 * to later (the project as it is then is kept as a version first). Not during an export.
 */
function VersionSection() {
  const t = useT()
  const library = getPlatform().projectLibrary
  const currentId = useLibraryStore((s) => s.currentId)
  const exporting = useExportStore((s) => isExportBusy(s.phase))
  const batchRunning = useBatchStore((s) => s.phase === 'running')
  /** versions read for an entry: those of another entry are not shown */
  const [read, setRead] = useState<{ id: string; versions: ProjectVersion[] } | null>(null)
  /** bumped after a change, to read the list again */
  const [changes, setChanges] = useState(0)
  const [name, setName] = useState('')
  /** a version being saved or brought back */
  const [working, setWorking] = useState(false)
  const [confirmingId, setConfirmingId] = useState<string | null>(null)
  const id = useId()
  const busy = exporting || batchRunning || working
  const versions = read !== null && read.id === currentId ? read.versions : []

  useEffect(() => {
    if (!library || currentId === null) return
    let live = true
    library.versions(currentId).then(
      (list) => live && setRead({ id: currentId, versions: list }),
      () => live && setRead({ id: currentId, versions: [] }),
    )
    return () => {
      live = false
    }
  }, [library, currentId, changes])

  if (!library) return null

  const run = async (action: () => Promise<void>) => {
    setWorking(true)
    try {
      await action()
    } finally {
      setWorking(false)
      setChanges((n) => n + 1)
    }
  }

  const save = () =>
    run(async () => {
      const named = name.trim() || translate('project.versions.defaultName', { date: formatDate(Date.now(), { dateStyle: 'medium', timeStyle: 'short' }) })
      try {
        await saveOpenVersion(named)
        setName('')
        showToast({ kind: 'success', text: translate('project.versions.saved', { name: named }) })
      } catch (err) {
        showToast({ kind: 'error', text: translate('project.versions.saveFailed', { error: errorMessage(err) }) })
      }
    })

  const remove = (version: ProjectVersion) =>
    run(async () => {
      if (currentId === null) return
      try {
        await library.removeVersion(currentId, version.id)
      } catch (err) {
        showToast({ kind: 'error', text: translate('project.versions.deleteFailed', { name: version.name, error: errorMessage(err) }) })
      }
    })

  return (
    <section aria-labelledby={`${id}-title`}>
      <div className="panel-head">
        <h2 id={`${id}-title`} className="panel-title">
          {t('project.versions.title')}
        </h2>
      </div>
      <div className={BODY}>
        {currentId === null ? (
          <p className={EMPTY}>{t('project.versions.notKept')}</p>
        ) : (
          <>
            <p className="type-hint">{t('project.versions.hint')}</p>
            <form
              className={FIELD_ROW}
              onSubmit={(e) => {
                e.preventDefault()
                void save()
              }}
            >
              <TextField
                className="min-w-0 flex-1"
                aria-label={t('project.versions.name')}
                placeholder={t('project.versions.name')}
                value={name}
                maxLength={120}
                onChange={setName}
              />
              <Button type="submit" className="flex-none" disabled={busy}>
                {t('project.versions.save')}
              </Button>
            </form>
            {versions.length === 0 ? (
              <p className={EMPTY}>{t('project.versions.empty')}</p>
            ) : (
              <ul className="flex flex-col gap-2" data-testid="project-versions">
                {versions.map((version) => (
                  <li key={version.id} className="flex flex-col gap-0.5 rounded-md border border-edge p-2">
                    <span className="font-semibold wrap-anywhere">{version.name}</span>
                    <span className="type-hint">
                      {formatDate(version.createdAt, { dateStyle: 'medium', timeStyle: 'short' })} · {formatProjectSize(version.sizeBytes)}
                    </span>
                    <div className={`${ROW} mt-1`}>
                      {confirmingId === version.id ? (
                        <>
                          <Button
                            size="sm"
                            className="px-2"
                            onClick={() => {
                              setConfirmingId(null)
                              void remove(version)
                            }}
                          >
                            {t('project.panel.deleteForever')}
                          </Button>
                          <Button size="sm" className="px-2" onClick={() => setConfirmingId(null)}>
                            {t('common.cancel')}
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button size="sm" className="px-2" disabled={busy} onClick={() => void run(async () => void (await restoreVersion(version)))}>
                            {t('project.versions.restore')}
                          </Button>
                          <Button size="sm" className="px-2" disabled={busy} onClick={() => setConfirmingId(version.id)}>
                            {t('common.delete')}
                          </Button>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </section>
  )
}

/** Presets of the settings. */
function PresetSection() {
  const t = useT()
  const history = getSettingsHistory()
  const presetStore = getPresetStore()
  const [presets, setPresets] = useState(() => presetStore.list())
  const [selectedPreset, setSelectedPreset] = useState('')
  const [presetName, setPresetName] = useState('')
  const [presetScope, setPresetScope] = useState<PresetScope>('tout')
  const id = useId()

  const selected = presets.find((p) => p.name === selectedPreset)

  const applyPreset = () => {
    if (!selected) return
    history.transaction(() => applySettings(presetSettings(selected, useAppStore.getState().settings)))
    showToast({ kind: 'success', text: translate('project.panel.presetApplied', { name: selected.name }) })
  }

  const savePreset = () => {
    try {
      const name = normalizePresetName(presetName)
      const replaced = presetStore.list().find((p) => p.name === name)
      const stored = presetStore.save(presetName, useAppStore.getState().settings, presetScope)
      setPresets(presetStore.list())
      setSelectedPreset(name)
      setPresetName('')
      const undo = replaced
        ? () => {
            presetStore.restore(replaced)
            setPresets(presetStore.list())
          }
        : null
      showToast(
        !stored
          ? { kind: 'error', text: translate('project.panel.presetFull') }
          : undo
            ? { kind: 'info', text: translate('project.panel.presetReplaced', { name }), action: { label: translate('common.undo'), run: undo } }
            : { kind: 'success', text: translate('project.panel.presetSaved', { name }) },
      )
    } catch (err) {
      showToast({ kind: 'error', text: errorMessage(err) })
    }
  }

  const deletePreset = () => {
    if (!selected) return
    const removed = selected
    presetStore.remove(removed.name)
    setPresets(presetStore.list())
    setSelectedPreset('')
    showToast({
      kind: 'info',
      text: translate('project.panel.presetDeleted', { name: removed.name }),
      action: {
        label: translate('common.undo'),
        run: () => {
          presetStore.restore(removed)
          setPresets(presetStore.list())
          setSelectedPreset(removed.name)
        },
      },
    })
  }

  // to take the presets to another device: one JSON file, saved and opened as a project file is
  const filters = () => [{ name: translate('project.panel.presetsFilter'), extensions: ['json'] }]
  const exportPresets = async () => {
    try {
      const outcome = await getPlatform().saveDocument(async () => new Blob([serializePresets(presetStore.list())], { type: 'application/json' }), { fileName: PRESETS_FILE_NAME, filters: filters() })
      if (outcome.saved) showToast({ kind: 'success', text: translate('project.actions.fileSaved', { fileName: outcome.fileName }) })
    } catch (err) {
      showToast({ kind: 'error', text: translate('project.actions.fileSaveFailed', { fileName: PRESETS_FILE_NAME, reason: errorMessage(err) }) })
    }
  }
  const importPresets = async () => {
    const [file] = await pickFiles({ filters: filters() })
    if (!file) return
    try {
      const { added, replaced, stored } = mergePresets(presetStore, parsePresetsFile(await file.text()))
      setPresets(presetStore.list())
      const count = added.length + replaced.length
      const undo = () => {
        for (const name of added) presetStore.remove(name)
        for (const preset of replaced) presetStore.restore(preset)
        setPresets(presetStore.list())
      }
      showToast(
        !stored
          ? { kind: 'error', text: translate('project.panel.presetFull') }
          : { kind: 'success', text: translate(replaced.length > 0 ? 'project.panel.presetsImportedReplacing' : 'project.panel.presetsImported', { count }), action: { label: translate('common.undo'), run: undo } },
      )
    } catch (err) {
      showToast({ kind: 'error', text: errorMessage(err) })
    }
  }

  return (
    <section aria-labelledby={`${id}-title`}>
      <div className="panel-head">
        <h2 id={`${id}-title`} className="panel-title">
          {t('project.panel.presets')}
        </h2>
      </div>
      <div className={BODY}>
        <p className="type-hint">{t(getPlatform().capabilities.isDesktop ? 'project.panel.presetsHintDesktop' : 'project.panel.presetsHintBrowser')}</p>

        {presets.length === 0 ? (
          <p className={EMPTY}>{t('project.panel.noPreset')}</p>
        ) : (
          <>
            <div className="flex flex-col gap-1">
              <label className="type-label" htmlFor={`${id}-preset`}>
                {t('project.panel.preset')}
              </label>
              <Select
                id={`${id}-preset`}
                value={selectedPreset}
                options={[
                  { value: '', label: t('project.panel.choose') },
                  ...presets.map((preset) => ({
                    value: preset.name,
                    label: preset.scope && preset.scope !== 'tout' ? t('project.panel.presetOption', { name: preset.name, scope: PRESET_SCOPE_LABELS[preset.scope] }) : preset.name,
                  })),
                ]}
                onChange={(name) => setSelectedPreset(name)}
              />
            </div>
            <div className={ROW}>
              <Button onClick={applyPreset} disabled={!selected}>
                {t('project.panel.apply')}
              </Button>
              <Button onClick={deletePreset} disabled={!selected}>
                {t('common.delete')}
              </Button>
            </div>
          </>
        )}

        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            savePreset()
          }}
        >
          <label className="type-label" htmlFor={`${id}-preset-scope`}>
            {t('project.panel.newPreset')}
          </label>
          <Select
            id={`${id}-preset-scope`}
            value={presetScope}
            options={PRESET_SCOPES.map((scope) => ({ value: scope, label: PRESET_SCOPE_LABELS[scope] }))}
            onChange={(scope) => setPresetScope(scope)}
          />
          <div className={FIELD_ROW}>
            <TextField
              className="min-w-0 flex-1"
              id={`${id}-preset-name`}
              aria-label={t('project.panel.presetName')}
              value={presetName}
              placeholder={t('project.panel.presetName')}
              maxLength={PRESET_NAME_MAX}
              onChange={setPresetName}
            />
            <Button type="submit" className="flex-none" disabled={!presetName.trim()}>
              {t('common.save')}
            </Button>
          </div>
        </form>

        <div className={ROW}>
          <Button onClick={() => void exportPresets()} disabled={presets.length === 0}>
            {t('project.panel.exportPresets')}
          </Button>
          <Button onClick={() => void importPresets()}>{t('project.panel.importPresets')}</Button>
        </div>
      </div>
    </section>
  )
}
