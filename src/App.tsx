/**
 * The shell: top bar, rail of tabs, side panel, stage, timeline, export drawer and inspector. What it does besides
 * drawing them is in hooks of src/ui, called here in the order their effects must run: `useStartup`, `useShell`,
 * `useSessionGuards`, `useInspectSelection`, `useShellShortcuts`, `useFileDrop`.
 */
import { createElement, useCallback, useEffect, useMemo, useState } from 'react'
import type { ComponentType, ReactNode } from 'react'
import { useBatchStore } from './export/batch'
import { isExportBusy, useExportStore } from './export/store'
import { useAppStore } from './state/store'
import { BlockTools } from './ui/BlockTools'
import { CameraPanel } from './ui/CameraPanel'
import { DiagnosticDialog } from './ui/DiagnosticDialog'
import { OpenChoiceDialog } from './ui/OpenChoiceDialog'
import { EmptyState } from './ui/EmptyState'
import { ErrorBoundary } from './ui/ErrorBoundary'
import { GradingPanel } from './ui/GradingPanel'
import { HelpDialog } from './ui/HelpDialog'
import { ModeQuestion } from './ui/ModeChoice'
import { MyFilmPanel } from './ui/MyFilmPanel'
import { Tour } from './ui/Tour'
import { SeekShortcuts } from './ui/SeekShortcuts'
import { SettingsSearch } from './ui/SettingsSearch'
import { SectionOpener, isSectionShown, revealSection } from './ui/searchSections'
import type { SectionMatch } from './ui/searchSections'
import { Icon } from './ui/icons'
import type { IconName } from './ui/icons'
import { LabelSection } from './ui/LabelSettings'
import { LandmarkPanel } from './ui/LandmarkPanel'
import { LensPanel } from './ui/LensPanel'
import { OverlayPanel } from './ui/OverlayPanel'
import { ModeHint, PanelSection } from './ui/PanelSection'
import { PreferencesPanel } from './ui/PreferencesPanel'
import { chooseFilesToOpen } from './ui/projectActions'
import { ProjectPanel } from './ui/ProjectPanel'
import { LightSettings, MapSettings, WeatherSettings } from './ui/SettingsPanel'
import { COMPACT_QUERY, SHELL_TABS, TAB_GROUPS, TAB_GROUP_IDS, groupOf, matchesQuery, openExportDock } from './ui/shell'
import type { ShellTab, TabGroup } from './ui/shell'
import { isExporting, isNarrow, renderWindow, usePhone } from './ui/shellEnv'
import { SheetHandle } from './ui/SheetHandle'
import { withShortcut } from './ui/shortcuts'
import { Stage } from './ui/Stage'
import { StatusBar } from './ui/StatusBar'
import { Timeline } from './ui/Timeline'
import { TimelineResizer } from './ui/TimelineResizer'
import { Toaster } from './ui/Toaster'
import { t as translate, useT } from './i18n'
import { setPreferences, usePreferences } from './ui/preferences'
import { PlaybackBar } from './ui/PlaybackBar'
import { showToast } from './ui/toast'
import { TopBar } from './ui/TopBar'
import { TrackList } from './ui/TrackList'
import { MarkerSection, TrackStyleSection } from './ui/TrackMarkerSection'
import { useFileDrop } from './ui/useFileDrop'
import { useInspectSelection } from './ui/useInspectSelection'
import { useSessionGuards } from './ui/useSessionGuards'
import { useBackCloses, useShell } from './ui/useShell'
import { useShellShortcuts } from './ui/useShellShortcuts'
import { useStartup } from './ui/useStartup'
import { WeatherSection } from './ui/WeatherPanel'
import { Tab, TabList, TabPanel, Tabs, Tip, ToggleButton, ToggleButtonGroup } from './ui/primitives'

/**
 * A component in its own chunk, drawn once the chunk is there (`Loading` meanwhile). Not `lazy` + Suspense: React draws
 * a suspended tree again at its lowest priority, and that turn never came while the map loads (seen in the browser, not explained), so the export drawer stayed on « Chargement… » and the inspector empty.
 */
function deferred<P extends object>(load: () => Promise<ComponentType<P>>, Loading?: ComponentType): ComponentType<P> {
  let loaded: ComponentType<P> | null = null
  let failure: unknown
  let pending: Promise<void> | null = null
  return function Deferred(props: P) {
    const [, redraw] = useState(0)
    useEffect(() => {
      let mounted = true
      pending ??= load().then(
        (component) => void (loaded = component),
        (error: unknown) => void (failure = error ?? new Error('chunk')),
      )
      void pending.then(() => mounted && redraw((n) => n + 1))
      return () => void (mounted = false)
    }, [])
    // a chunk that did not load is an error of this zone (`ErrorBoundary`), as with `lazy`
    if (failure) throw failure
    return loaded ? createElement(loaded, props) : Loading ? <Loading /> : null
  }
}
const Loading = () => <p className="type-hint px-4">{useT()('shell.loading')}</p>

// Loaded in their own chunks: the offline packs right after the first paint, the export drawer (video, batch,
// poster) when it is first opened, as its codec check pulls mediabunny (~700 kB). They stay mounted once loaded
// (side effects, see the side panel).
const ExportPanel = deferred(() => import('./ui/ExportPanel').then((m) => m.ExportPanel), Loading)
const OfflinePanel = deferred(() => import('./ui/OfflinePanel').then((m) => m.OfflinePanel))
const RenderWindowBar = deferred(() => import('./ui/RenderWindowBar').then((m) => m.RenderWindowBar))
// the film inspector only opens on a selected timeline block
const FilmInspector = deferred(() => import('./ui/FilmInspector').then((m) => m.FilmInspector), Loading)

const TAB_LABELS: Record<ShellTab, { label: string; icon: IconName }> = {
  film: {
    get label() {
      return translate('shell.tab.film')
    },
    icon: 'clapperboard',
  },
  trace: {
    get label() {
      return translate('shell.tab.trace')
    },
    icon: 'route',
  },
  carte: {
    get label() {
      return translate('shell.tab.carte')
    },
    icon: 'map',
  },
  meteo: {
    get label() {
      return translate('shell.tab.meteo')
    },
    icon: 'cloud-sun',
  },
  lumiere: {
    get label() {
      return translate('shell.tab.lumiere')
    },
    icon: 'sun',
  },
  survol: {
    get label() {
      return translate('shell.tab.survol')
    },
    icon: 'video',
  },
  objectif: {
    get label() {
      return translate('shell.tab.objectif')
    },
    icon: 'aperture',
  },
  habillage: {
    get label() {
      return translate('shell.tab.habillage')
    },
    icon: 'layers',
  },
  projet: {
    get label() {
      return translate('shell.tab.projet')
    },
    icon: 'folder',
  },
  reglages: {
    get label() {
      return translate('shell.tab.reglages')
    },
    icon: 'settings',
  },
}

/** The tabs of the rail, in groups (`TAB_GROUPS`), on every device: Trace, Habillage and Projet keep the name of their first tab. */
const GROUP_LABELS: Record<TabGroup, { label: string; icon: IconName }> = {
  film: TAB_LABELS.film,
  trace: TAB_LABELS.trace,
  decor: {
    get label() {
      return translate('shell.group.decor')
    },
    icon: 'mountain',
  },
  camera: {
    get label() {
      return translate('shell.group.camera')
    },
    icon: 'video',
  },
  habillage: TAB_LABELS.habillage,
  projet: TAB_LABELS.projet,
}

/** The tabs of the rail (five groups of tabs, `TAB_GROUPS`): a column on the side, a row in the phone bar (it still scrolls if a language makes them wider). */
const TAB_LIST =
  'flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto [scrollbar-width:none] ' +
  'phone:scroll-fade-x phone:flex-1 phone:flex-row phone:gap-0 phone:overflow-x-auto phone:overflow-y-hidden phone:overscroll-x-contain phone:px-1'

export default function App() {
  const t = useT()
  const hasTracks = useAppStore((s) => s.tracks.length > 0)
  const exportBusy = useExportStore((s) => isExportBusy(s.phase))
  const batchRunning = useBatchStore((s) => s.phase === 'running')
  const exporting = exportBusy || batchRunning
  const phone = usePhone()
  // the express mode: its own tab for the film and a playback bar, in place of the editor's tabs and timeline
  const express = usePreferences((s) => s.uiMode === 'debutant')
  // the effects of these hooks run in the order of the calls: the startup first, then the shell (see useShell.ts)
  useStartup()
  const { shell, dispatch, tabs, railTabs, lastShown, railRef, dockOpen, collapsedRef } = useShell(hasTracks, express, phone)
  // on a computer « Réglages » is the gear above « Replier le panneau », not a tab of « Projet »; the phone bar keeps it in « Projet »
  const gear = !phone && railTabs.includes('reglages')
  const groupTabs = (group: TabGroup) => (TAB_GROUPS[group] as readonly ShellTab[]).filter((tab) => railTabs.includes(tab) && !(gear && tab === 'reglages'))
  const railItems = TAB_GROUP_IDS.filter((group) => groupTabs(group).length > 0).map((group) => {
    const members = groupTabs(group)
    const last = lastShown[group]
    const id = members.includes(shell.tab) ? shell.tab : last && members.includes(last) ? last : members[0]!
    return { key: group, id, members, ...GROUP_LABELS[group] }
  })
  /** the tabs of the open group, switched at the top of the panel */
  const siblings = groupTabs(groupOf(shell.tab))
  // the export drawer is mounted on its first opening, or on the first export (« Capturer cette image »), and kept (export
  // progress, result, batch): it is what saves the file
  const [dockMounted, setDockMounted] = useState(false)
  if ((shell.dockOpen || exportBusy) && !dockMounted) setDockMounted(true)
  const [helpOpen, setHelpOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  useSessionGuards()
  useInspectSelection(dispatch, shell.inspecting)
  useShellShortcuts(dispatch, dockOpen, collapsedRef, setHelpOpen, setSearchOpen)
  // portrait phone: what the back button closes, topmost first (`useBackCloses`)
  const backLayers = [
    // an export keeps its drawer: back then does nothing rather than leave the app with a film half made
    shell.dockOpen && (() => exporting || dispatch({ type: 'close-dock' })),
    shell.editing && (() => dispatch({ type: 'edit', open: false })),
    shell.inspecting && (() => useAppStore.getState().setFilmSelection(null)),
    !shell.collapsed && !shell.home && (() => dispatch({ type: 'toggle-panel', narrow: true })),
  ].filter((layer) => layer !== false)
  useBackCloses(phone && backLayers.length > 0, () => {
    backLayers[0]?.()
    // the panel the drawer or the inspector folded comes back when they close (`collapsedByDock`): still one layer
    return backLayers.length > 1 || (shell.dockOpen && exporting) || shell.collapsedByDock
  })
  const dragging = useFileDrop()

  /** shows the section found by the search, or asked by a panel's `SectionLink` */
  const openSection = useCallback(
    ({ tab, title, needs }: SectionMatch) => {
      // a section the mode hides: the mode that has it comes on, and says so
      if (needs && (tab === 'export' || !isSectionShown(title) || !railTabs.includes(tab))) {
        setPreferences({ uiMode: needs })
        showToast({ kind: 'info', text: translate('shell.mode.switched', { mode: translate(`shell.mode.${needs}`) }) })
      }
      if (tab === 'export') return openExportDock()
      dispatch({ type: 'select-tab', tab, narrow: isNarrow() })
      // the tab is drawn (the event is discrete: React has committed it) before the next frame: then the section opens
      requestAnimationFrame(() => revealSection(title))
    },
    // `dispatch` never changes (a reducer's): named for the lint only
    [railTabs, dispatch],
  )

  const panel = (tab: ShellTab, children: ReactNode) => (
    <TabPanel key={tab} id={tab} data-testid={`tab-panel-${tab}`} className="tabpanel-frame">
      {/* a panel that crashes takes only its tab down */}
      <ErrorBoundary zone>{children}</ErrorBoundary>
    </TabPanel>
  )

  // the tab contents, the stage and the timeline are built once per track state: React skips the same elements when
  // only the shell changes (else a tab switch re-renders the nine panels and reconciles the 3D scene; slow on a phone)
  const contents = useMemo(
    () => ({
      film: <MyFilmPanel />,
      trace: (
        <>
          <TrackList />
          <TrackStyleSection hidden={!hasTracks} />
          <MarkerSection hidden={!hasTracks} />
          <ModeHint panel="trace" />
        </>
      ),
      carte: (
        <>
          <MapSettings />
          <LandmarkPanel />
          <LabelSection />
          <ModeHint panel="carte" />
        </>
      ),
      meteo: (
        <>
          <WeatherSection hidden={!hasTracks} />
          <WeatherSettings />
          <ModeHint panel="meteo" />
        </>
      ),
      lumiere: (
        <>
          <LightSettings />
          <GradingPanel />
          <ModeHint panel="lumiere" />
        </>
      ),
      survol: (
        <>
          <CameraPanel />
          <ModeHint panel="survol" />
        </>
      ),
      objectif: <LensPanel />,
      habillage: (
        <>
          <OverlayPanel />
          <ModeHint panel="habillage" />
        </>
      ),
      projet: (
        <>
          <ProjectPanel />
          <PanelSection title={t('shell.section.offline')} hidden={!hasTracks}>
            <OfflinePanel />
          </PanelSection>
        </>
      ),
      reglages: <PreferencesPanel />,
    }),
    // `t`: the titles passed down are worded here, the panels render again on their own
    [hasTracks, t],
  )
  // the landscape phone timeline folds under a sheet; the portrait one stays (the sheet lies over it)
  const sheetOpen = (!shell.collapsed || shell.dockOpen) && !phone
  // a sheet of the portrait phone, open: the preview shrinks to stay whole above it
  const phoneSheetOpen = phone && (!shell.collapsed || shell.dockOpen || (shell.inspecting && shell.editing))
  const stage = useMemo(
    () => (
      <Stage sheetOpen={phoneSheetOpen}>
        {!hasTracks && <EmptyState />}
        <Toaster />
      </Stage>
    ),
    [hasTracks, phoneSheetOpen],
  )
  const timeline = useMemo(
    () =>
      express ? (
        <PlaybackBar />
      ) : (
        <Timeline
          sheetOpen={sheetOpen}
          centred={phone}
          onUnfold={() => {
            if (matchesQuery(COMPACT_QUERY) && !isExporting()) dispatch({ type: 'fold' })
          }}
        />
      ),
    [sheetOpen, phone, express, dispatch],
  )

  return (
    <div className="shell-frame">
      {renderWindow ? (
        <RenderWindowBar />
      ) : (
        <TopBar
          onOpen={() => void chooseFilesToOpen()}
          exportOpen={shell.dockOpen}
          onToggleExport={() => dispatch({ type: 'toggle-dock', narrow: isNarrow() })}
          onHelp={() => setHelpOpen(true)}
          onSearch={express ? undefined : () => setSearchOpen(true)}
        />
      )}

      <div className="relative flex min-h-0 phone:flex-col" data-collapsed={shell.collapsed || undefined}>
        <Tabs
          value={shell.tab}
          onChange={(tab) => dispatch({ type: 'select-tab', tab: tab as ShellTab, narrow: isNarrow() })}
          onReselect={(tab) => dispatch({ type: 'click-tab', tab: tab as ShellTab, narrow: isNarrow() })}
          orientation={phone ? 'horizontal' : 'vertical'}
        >
          {/* portrait phone: a selected block's actions take the place of the tab bar */}
          <nav
            className="rail-frame chrome-focus justify-between"
            data-rail=""
            aria-label={t('shell.rail.aria')}
            hidden={(phone && shell.inspecting) || renderWindow}
          >
            <TabList label={t('shell.rail.tablist')} className={TAB_LIST} ref={railRef}>
              {railItems.map((item) => (
                <Tab key={item.id} id={item.id} data-testid={`tab-${item.key}`} className="rail-tab" disabled={exporting} tip={item.label} tipDisabled={phone}>
                  <Icon name={item.icon} />
                  <span className="rail-label">{item.label}</span>
                </Tab>
              ))}
              {gear && (
                <Tab id="reglages" data-testid="tab-reglages" className="rail-tab mt-auto" disabled={exporting} tip={TAB_LABELS.reglages.label}>
                  <Icon name="settings" />
                  <span className="sr-only">{TAB_LABELS.reglages.label}</span>
                </Tab>
              )}
            </TabList>
            {/* the search reaches every setting of the editor: the express path has none of them to find */}
            {!express && (
              <Tip text={withShortcut(t('shell.search.title'), 'search')} side="right">
                <button
                  type="button"
                  className="rail-toggle"
                  data-testid="rail-search"
                  onClick={() => setSearchOpen(true)}
                  disabled={exporting}
                  aria-label={t('shell.search.title')}
                >
                  <Icon name="search" />
                </button>
              </Tip>
            )}
            <Tip text={withShortcut(shell.collapsed ? t('shell.rail.expand') : t('shell.rail.collapse'), 'toggle-panel')} side="right">
              <button
                type="button"
                className="rail-toggle"
                onClick={() => dispatch({ type: 'toggle-panel', narrow: isNarrow() })}
                disabled={exporting}
                aria-expanded={!shell.collapsed}
                aria-controls="side-panel"
                aria-label={shell.collapsed ? t('shell.rail.expand') : t('shell.rail.collapse')}
              >
                <Icon name={shell.collapsed ? 'panel-left-open' : 'panel-left-close'} />
              </button>
            </Tip>
          </nav>

          {/* every tab stays mounted: weather, landmarks and export have side effects */}
          {/* no change to the tracks or the settings while a film is being made: the export reads them live */}
          <aside
            id="side-panel"
            data-testid="side-panel"
            className="panel-frame"
            aria-label={t('shell.panel.aria')}
            hidden={shell.collapsed || renderWindow}
            inert={exporting}
          >
            <SheetHandle title={GROUP_LABELS[groupOf(shell.tab)].label} onClose={() => dispatch({ type: 'fold' })} />
            {siblings.length > 1 && (
              <div className="sticky top-0 z-1 flex-none bg-surface-panel px-4 pt-2 pb-2 phone-any:px-3" data-sheet-fixed="" data-testid="tab-group-switch">
                <ToggleButtonGroup<ShellTab>
                  value={shell.tab}
                  onChange={(tab) => dispatch({ type: 'select-tab', tab, narrow: isNarrow() })}
                  aria-label={GROUP_LABELS[groupOf(shell.tab)].label}
                >
                  {siblings.map((tab) => (
                    <ToggleButton key={tab} value={tab}>
                      {TAB_LABELS[tab].label}
                    </ToggleButton>
                  ))}
                </ToggleButtonGroup>
              </div>
            )}
            <SectionOpener value={openSection}>{SHELL_TABS.map((tab) => panel(tab, contents[tab]))}</SectionOpener>
          </aside>
        </Tabs>

        <main className="flex min-h-0 min-w-0 flex-auto flex-col bg-chrome phone:order-1 phone-any:relative">
          {stage}
          {hasTracks && !renderWindow && !express && <TimelineResizer disabled={exporting} />}
          {!renderWindow && timeline}
        </main>

        <aside id="export-dock" data-testid="export-dock" className="dock-frame" aria-label={t('shell.dock.export')} hidden={!shell.dockOpen || renderWindow}>
          <SheetHandle title={t('shell.dock.export')} onClose={() => !exporting && dispatch({ type: 'close-dock' })} />
          <ErrorBoundary zone>{dockMounted && <ExportPanel onClose={exporting ? undefined : () => dispatch({ type: 'close-dock' })} />}</ErrorBoundary>
        </aside>
        {phone && shell.inspecting && <BlockTools disabled={exporting} onEdit={() => dispatch({ type: 'edit', open: true })} />}
        {/* the export drawer goes first; on a portrait phone the inspector waits for « Modifier » */}
        <aside
          className="dock-frame"
          aria-label={t('shell.dock.inspector')}
          hidden={shell.dockOpen || !shell.inspecting || (phone && !shell.editing)}
          inert={exporting}
        >
          <SheetHandle title={t('shell.dock.inspector')} onClose={() => dispatch({ type: 'edit', open: false })} />
          {shell.inspecting && !shell.dockOpen && (!phone || shell.editing) && (
            <ErrorBoundary zone>
              <FilmInspector />
            </ErrorBoundary>
          )}
        </aside>
      </div>

      {!renderWindow && <StatusBar />}
      <HelpDialog open={helpOpen} onClose={() => setHelpOpen(false)} />
      {!renderWindow && <ModeQuestion />}
      {!renderWindow && <Tour />}
      <SettingsSearch
        open={searchOpen}
        tabs={tabs}
        onClose={() => setSearchOpen(false)}
        onPick={(match) => {
          setSearchOpen(false)
          openSection(match)
        }}
      />
      <DiagnosticDialog />
      <OpenChoiceDialog />
      <SeekShortcuts />
      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-100 flex items-center justify-center bg-ink/60 p-8 fade-in" aria-hidden="true">
          <div className="flex w-[min(520px,100%)] flex-col items-center gap-2 rounded-md border-2 border-dashed border-white bg-chrome px-6 py-8 text-center text-white">
            <Icon name="upload" size={32} />
            <p className="m-0 font-heading text-[20px]/[1.2] font-semibold">{t('shell.drop.title')}</p>
            <p className="m-0 text-[13px] text-glacier">{t('shell.drop.hint')}</p>
          </div>
        </div>
      )}
    </div>
  )
}
