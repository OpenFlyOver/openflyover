/**
 * « Nouveautés »: what changed, in the words of the people who use the application (features, not code), newest version
 * first. A minor version stands for its patches, unless a patch has its own entry. Each item is an icon, a title and a
 * sentence; the texts are in `i18n/<language>/news.ts`. Adding a version: its items first in `WHATS_NEW` and its keys
 * in the five languages; the dot of the logo button shows again until the new version is opened
 * (`Preferences.whatsNewSeen`).
 */
import { t } from '../i18n'
import type { IconName } from './icons'

export interface NewsItem {
  icon: IconName
  readonly title: string
  readonly text: string
}

export interface NewsVersion {
  version: string
  items: readonly NewsItem[]
}

export const WHATS_NEW: readonly NewsVersion[] = [
  {
    version: '1.9',
    items: [
      {
        icon: 'satellite',
        get title() {
          return t('news.v19.imagery.title')
        },
        get text() {
          return t('news.v19.imagery.text')
        },
      },
      {
        icon: 'circle-alert',
        get title() {
          return t('news.v19.confirm.title')
        },
        get text() {
          return t('news.v19.confirm.text')
        },
      },
      {
        icon: 'gauge',
        get title() {
          return t('news.v19.clock.title')
        },
        get text() {
          return t('news.v19.clock.text')
        },
      },
      {
        icon: 'upload',
        get title() {
          return t('news.v19.files.title')
        },
        get text() {
          return t('news.v19.files.text')
        },
      },
    ],
  },
  {
    version: '1.8',
    items: [
      {
        icon: 'clapperboard',
        get title() {
          return t('news.v18.opening.title')
        },
        get text() {
          return t('news.v18.opening.text')
        },
      },
      {
        icon: 'spline',
        get title() {
          return t('news.v18.ending.title')
        },
        get text() {
          return t('news.v18.ending.text')
        },
      },
      {
        icon: 'navigation',
        get title() {
          return t('news.v18.horizon.title')
        },
        get text() {
          return t('news.v18.horizon.text')
        },
      },
      {
        icon: 'orbit',
        get title() {
          return t('news.v18.loop.title')
        },
        get text() {
          return t('news.v18.loop.text')
        },
      },
      {
        icon: 'sun',
        get title() {
          return t('news.v18.poster.title')
        },
        get text() {
          return t('news.v18.poster.text')
        },
      },
      {
        icon: 'image',
        get title() {
          return t('news.v18.images.title')
        },
        get text() {
          return t('news.v18.images.text')
        },
      },
    ],
  },
  {
    version: '1.7',
    items: [
      {
        icon: 'route',
        get title() {
          return t('news.v17.stages.title')
        },
        get text() {
          return t('news.v17.stages.text')
        },
      },
      {
        icon: 'sun',
        get title() {
          return t('news.v17.looks.title')
        },
        get text() {
          return t('news.v17.looks.text')
        },
      },
      {
        icon: 'sparkles',
        get title() {
          return t('news.v17.harmony.title')
        },
        get text() {
          return t('news.v17.harmony.text')
        },
      },
      {
        icon: 'type',
        get title() {
          return t('news.v17.texts.title')
        },
        get text() {
          return t('news.v17.texts.text')
        },
      },
      {
        icon: 'map-pin',
        get title() {
          return t('news.v17.labels.title')
        },
        get text() {
          return t('news.v17.labels.text')
        },
      },
      {
        icon: 'mountain',
        get title() {
          return t('news.v17.scene.title')
        },
        get text() {
          return t('news.v17.scene.text')
        },
      },
    ],
  },
  {
    version: '1.6',
    items: [
      {
        icon: 'scissors',
        get title() {
          return t('news.v16.extract.title')
        },
        get text() {
          return t('news.v16.extract.text')
        },
      },
      {
        icon: 'map',
        get title() {
          return t('news.v16.boundaries.title')
        },
        get text() {
          return t('news.v16.boundaries.text')
        },
      },
      {
        icon: 'mountain',
        get title() {
          return t('news.v16.summit.title')
        },
        get text() {
          return t('news.v16.summit.text')
        },
      },
      {
        icon: 'spline',
        get title() {
          return t('news.v16.keys.title')
        },
        get text() {
          return t('news.v16.keys.text')
        },
      },
      {
        icon: 'search',
        get title() {
          return t('news.v16.ui.title')
        },
        get text() {
          return t('news.v16.ui.text')
        },
      },
    ],
  },
  {
    version: '1.5',
    items: [
      {
        icon: 'save',
        get title() {
          return t('news.v15.projects.title')
        },
        get text() {
          return t('news.v15.projects.text')
        },
      },
      {
        icon: 'sliders-horizontal',
        get title() {
          return t('news.v15.ui.title')
        },
        get text() {
          return t('news.v15.ui.text')
        },
      },
      {
        icon: 'gauge',
        get title() {
          return t('news.v15.map.title')
        },
        get text() {
          return t('news.v15.map.text')
        },
      },
    ],
  },
  {
    version: '1.2',
    items: [
      {
        icon: 'mountain',
        get title() {
          return t('news.v12.altitude.title')
        },
        get text() {
          return t('news.v12.altitude.text')
        },
      },
    ],
  },
  {
    version: '1.1',
    items: [
      {
        icon: 'sparkles',
        get title() {
          return t('news.v11.film.title')
        },
        get text() {
          return t('news.v11.film.text')
        },
      },
      {
        icon: 'search',
        get title() {
          return t('news.v11.ui.title')
        },
        get text() {
          return t('news.v11.ui.text')
        },
      },
      {
        icon: 'gauge',
        get title() {
          return t('news.v11.draft.title')
        },
        get text() {
          return t('news.v11.draft.text')
        },
      },
      {
        icon: 'folder-open',
        get title() {
          return t('news.v11.files.title')
        },
        get text() {
          return t('news.v11.files.text')
        },
      },
      {
        icon: 'image',
        get title() {
          return t('news.v11.colours.title')
        },
        get text() {
          return t('news.v11.colours.text')
        },
      },
    ],
  },
  {
    version: '1.0',
    items: [
      {
        icon: 'mountain',
        get title() {
          return t('news.v10.film.title')
        },
        get text() {
          return t('news.v10.film.text')
        },
      },
      {
        icon: 'clapperboard',
        get title() {
          return t('news.v10.timeline.title')
        },
        get text() {
          return t('news.v10.timeline.text')
        },
      },
      {
        icon: 'cloud-sun',
        get title() {
          return t('news.v10.light.title')
        },
        get text() {
          return t('news.v10.light.text')
        },
      },
      {
        icon: 'layers',
        get title() {
          return t('news.v10.overlay.title')
        },
        get text() {
          return t('news.v10.overlay.text')
        },
      },
      {
        icon: 'download',
        get title() {
          return t('news.v10.export.title')
        },
        get text() {
          return t('news.v10.export.text')
        },
      },
    ],
  },
]

/** The newest version of the list: what `Preferences.whatsNewSeen` is compared with. */
export const LATEST_NEWS = WHATS_NEW[0].version
