import { Suspense, lazy, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { useBatchStore } from '../export/batch'
import { isExportBusy, useExportStore } from '../export/store'
import { useLanguage, useT } from '../i18n'
import type { LanguageCode } from '../i18n'
import { useAppStore } from '../state/store'
import { Icon } from './icons'
import { unsavedChangesText } from './library'
import { askUnsavedChanges } from './openChoice'
import { Button, Menu, Tip } from './primitives'
import type { MenuItem } from './primitives'
import { setPreferences, usePreferences } from './preferences'
import { closeProject } from './projectActions'
import { BOTTOM_SHEET_QUERY, matchesQuery } from './shell'
import { usePhoneAny } from './shellEnv'
import { startTour } from './tourSteps'
import { LATEST_NEWS } from './whatsNew'

// opened on demand only: loaded when first asked for, out of the first screen (the updates check, the performance readout, the news texts)
const AboutDialog = lazy(() => import('./AboutDialog').then((m) => ({ default: m.AboutDialog })))
const WhatsNewDialog = lazy(() => import('./WhatsNewDialog').then((m) => ({ default: m.WhatsNewDialog })))

/** The user guide, published with the website (pages.yml): in French for the French interface, in English for every other language. */
export function guideUrl(language: LanguageCode): string {
  return `https://openflyover.github.io/openflyover/docs/user-guide${language === 'fr' ? '.fr' : ''}.html`
}

/** Opens `url` in a new tab (the system browser on the desktop, see `platform/externalLinks.ts`, which listens to such links): a menu row is not a link. */
function openInNewTab(url: string) {
  const link = Object.assign(document.createElement('a'), { href: url, target: '_blank', rel: 'noreferrer' })
  document.body.append(link)
  link.click()
  link.remove()
}

const subscribePhone = (onChange: () => void) => {
  const query = window.matchMedia?.(BOTTOM_SHEET_QUERY)
  query?.addEventListener('change', onChange)
  return () => query?.removeEventListener('change', onChange)
}
/** The portrait phone layout: the logo is hidden there, the menu goes to « Plus d'actions ». */
export const usePortraitPhone = () => useSyncExternalStore(subscribePhone, () => matchesQuery(BOTTOM_SHEET_QUERY))

export interface AppMenu {
  /** « Mes projets », « Nouveautés », « Guide d'utilisation », « Raccourcis clavier » (not on a phone), « À propos et mises à jour » */
  items: MenuItem[]
  /** the newest « Nouveautés » have not been opened yet */
  newsUnseen: boolean
  /** the dialogs the entries open: render them once, next to the menu */
  dialogs: ReactNode
}

/**
 * The entries of the OpenFlyover menu: what is about the application itself and not used all the time. The top bar shows
 * them under the logo, and at the top of « Plus d'actions » on a portrait phone. `onHelp` opens « Raccourcis clavier ».
 */
export function useAppMenu(onHelp: () => void): AppMenu {
  const t = useT()
  const language = useLanguage()
  const phone = usePhoneAny()
  const [newsOpen, setNewsOpen] = useState(false)
  const [aboutOpen, setAboutOpen] = useState(false)
  const newsUnseen = usePreferences((s) => s.whatsNewSeen !== LATEST_NEWS)
  // « Mes projets » is the home screen: nothing to leave without a track, nor while a film renders
  const hasTracks = useAppStore((s) => s.tracks.length > 0)
  const exporting = useExportStore((s) => isExportBusy(s.phase))
  const batchRunning = useBatchStore((s) => s.phase === 'running')

  const items: MenuItem[] = [
    {
      id: 'projects',
      label: t('project.panel.library'),
      icon: <Icon name="folder" size={18} />,
      disabled: !hasTracks || exporting || batchRunning,
      // the waiting change is written first; the question comes only when changes would still be lost
      onSelect: () => void closeProject(() => askUnsavedChanges(unsavedChangesText())),
    },
    {
      id: 'news',
      label: t('news.title'),
      icon: <Icon name="sparkles" size={18} />,
      onSelect: () => {
        setNewsOpen(true)
        setPreferences({ whatsNewSeen: LATEST_NEWS })
      },
    },
    { id: 'guide', label: t('topbar.menu.guide'), icon: <Icon name="circle-help" size={18} />, onSelect: () => openInNewTab(guideUrl(language)) },
    { id: 'tour', label: t('shell.tour.restart'), icon: <Icon name="play" size={18} />, disabled: exporting || batchRunning, onSelect: startTour },
    // a phone has no keyboard
    ...(phone ? [] : [{ id: 'shortcuts', label: t('topbar.shortcuts'), icon: <Icon name="keyboard" size={18} />, onSelect: onHelp }]),
    { id: 'about', label: t('status.about'), icon: <Icon name="info" size={18} />, onSelect: () => setAboutOpen(true) },
  ]
  // each dialog stays mounted once loaded, so that it closes with its own animation
  const [newsLoaded, setNewsLoaded] = useState(false)
  const [aboutLoaded, setAboutLoaded] = useState(false)
  if (newsOpen && !newsLoaded) setNewsLoaded(true)
  if (aboutOpen && !aboutLoaded) setAboutLoaded(true)
  const dialogs = (
    <Suspense fallback={null}>
      {newsLoaded && <WhatsNewDialog open={newsOpen} onClose={() => setNewsOpen(false)} />}
      {aboutLoaded && <AboutDialog open={aboutOpen} onClose={() => setAboutOpen(false)} />}
    </Suspense>
  )
  return { items, newsUnseen, dialogs }
}

/**
 * The dot that tells of news, at the bottom right corner of the button that holds it (`relative`). Not the accent orange: next
 * to the logo, whose summit is that orange, it would read as a second sun. The ring of the bar detaches it from what is under it.
 */
export function NewsDot() {
  // small and in the very corner: the chevron of the logo button stays clear
  return <span className="absolute right-0 bottom-0 size-1.5 rounded-full bg-moss-light ring-1 ring-chrome" data-testid="news-dot" aria-hidden="true" />
}

/**
 * The logo and a chevron in one button of the bar: it opens the OpenFlyover menu. A dot tells that there is something new.
 * Not a drag region of the desktop title bar: a click on it must open the menu.
 */
export function LogoMenu({ items, newsUnseen }: Pick<AppMenu, 'items' | 'newsUnseen'>) {
  const t = useT()
  return (
    <Menu
      label={t('topbar.menu')}
      placement="bottom start"
      items={items}
      trigger={
        <Tip text={t('topbar.menu')}>
          <Button
            variant="icon"
            className="btn-chrome relative w-auto gap-0.5 px-1.5 phone:hidden"
            data-testid="logo-menu"
            aria-label={newsUnseen ? `${t('topbar.menu')} · ${t('news.title')}` : t('topbar.menu')}
          >
            <img className="size-6 flex-none" src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width={24} height={24} />
            <Icon name="chevron-down" size={14} />
            {newsUnseen && <NewsDot />}
          </Button>
        </Tip>
      }
    />
  )
}
